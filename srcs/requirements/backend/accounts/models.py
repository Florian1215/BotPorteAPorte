import hmac
import re
import secrets
from datetime import date, datetime, time, timedelta

from django.conf import settings
from django.contrib.gis.db import models as gis_models
from django.contrib.auth.models import AbstractUser, BaseUserManager
from django.db import models
from django.utils import timezone
from django.utils.crypto import salted_hmac


# Consulate file name, e.g. "LEC-communiquee-BERLIN-20260508-1347.xls": the list's date is 2026-05-08.
LEC_FILENAME_DATE = re.compile(r"-(\d{4})(\d{2})(\d{2})-\d{4}(?:\.\w+)?$")


def lec_month(filename: str, imported_at) -> date | None:
    """Month of a list (stored as its 1st day): from the consulate's file name, else the import day."""
    match = LEC_FILENAME_DATE.search(filename or "")
    if match:
        year, month, day = map(int, match.groups())
        try:
            date(year, month, day)
            return date(year, month, 1)
        except ValueError:
            pass
    if imported_at is None:
        return None
    day = timezone.localdate(imported_at)
    return day.replace(day=1)


def one_day_access_until(day: date) -> datetime:
    """End of a one-day access for `day`: the next morning at CANVASSING_TOURS_CLOSE_TIME (when the tours close)."""
    hour, minute = (int(x) for x in settings.CANVASSING_TOURS_CLOSE_TIME.split(":"))
    return datetime.combine(day + timedelta(days=1), time(hour, minute), tzinfo=timezone.get_current_timezone())


class VoterList(models.Model):
    """A consular voter list (LEC), imported and managed by the site admins only.

    Several organizations can depend on the same list (e.g. the groups of Berlin and Leipzig both canvass people
    of the Berlin consulate's list): its addresses, and their visits, are shared. Each organization only works on
    the addresses of its list around its city (`Organization.radius_km`).
    """

    name = models.CharField("nom", max_length=128)
    country_code = models.CharField(
        "pays", max_length=2, default="DE", help_text="Code pays ISO 3166-1 alpha-2 des adresses, pour le géocodage."
    )
    created_at = models.DateTimeField(auto_now_add=True)
    # Last successful import of its addresses: how recent the list canvassed by the bot is.
    imported_at = models.DateTimeField("dernier import", null=True, blank=True)
    # File of that import (the consulate names it with the list's date, see `list_date`).
    imported_filename = models.CharField("fichier importé", max_length=255, blank=True, default="")
    # Month and year of the list (1st day of the month): set at each import from the file name, else the import
    # day (`lec_month`); a site admin can correct it.
    list_date = models.DateField("mois de la LEC", null=True, blank=True)

    class Meta:
        ordering = ["name"]
        verbose_name = "liste électorale consulaire (LEC)"
        verbose_name_plural = "listes électorales consulaires (LEC)"

    def __str__(self) -> str:
        return self.name


class Circonscription(models.Model):
    """A constituency of the French living abroad (e.g. the 7th: Germany and Central / Eastern Europe).

    Every organization (groupe d'action) belongs to one. `countries` lists the ISO codes of its countries: a new
    organization gets the constituency of its city's country by default.
    """

    number = models.PositiveSmallIntegerField("numéro", unique=True)
    name = models.CharField("nom", max_length=128, blank=True, default="")
    countries = models.JSONField("pays", default=list, blank=True, help_text="Codes pays ISO 3166-1 alpha-2.")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["number"]
        verbose_name = "circonscription"

    def __str__(self) -> str:
        return self.label

    @property
    def label(self) -> str:
        """"7e circonscription", "1re circonscription"."""
        return f"{self.number}{'re' if self.number == 1 else 'e'} circonscription"

    # Every page of the site is under /circo<number>/ (default /circo7/): the frontend sends that number with
    # each API call. It is the constituency an organization is created in, the one the login page lists, and the
    # one the admin lists show.
    DEFAULT_NUMBER = 7
    HEADER = "HTTP_X_CIRCONSCRIPTION"

    @classmethod
    def from_request(cls, request) -> "Circonscription | None":
        """The constituency of the page the request comes from (its /circo<number>/ URL), else the 7th; for a circo
        admin, always theirs."""
        user = getattr(request, "user", None)
        if user is not None and user.is_authenticated and user.is_circo_admin:
            return user.organization.circonscription  # circo admins never leave theirs, whatever the URL
        raw = str(request.META.get(cls.HEADER, "")).strip()
        number = int(raw) if raw.isdigit() else cls.DEFAULT_NUMBER
        return (
            cls.objects.filter(number=number).first()
            or cls.objects.filter(number=cls.DEFAULT_NUMBER).first()
            or cls.objects.order_by("number").first()
        )

    @classmethod
    def for_country(cls, country_code: str) -> "Circonscription | None":
        code = (country_code or "").upper()
        return next((c for c in cls.objects.all() if code in c.countries), None)


class Organization(models.Model):
    """A local unit (groupe d'action) running its own canvassing: its areas, tours and members.

    The addresses come from the voter list (LEC) it depends on, limited to `radius_km` around its city.
    """

    code = models.SlugField(max_length=64, unique=True)
    name = models.CharField("nom", max_length=128)
    # City of the organization (picked from a search): default map position, and country for geocoding.
    city = models.CharField("ville", max_length=128, blank=True, default="")
    city_lat = models.FloatField(null=True, blank=True)
    city_lon = models.FloatField(null=True, blank=True)
    country_code = models.CharField(
        "pays", max_length=2, default="DE", help_text="Code pays ISO 3166-1 alpha-2 (déduit de la ville)."
    )
    # Constituency of the French abroad the organization canvasses for.
    circonscription = models.ForeignKey(
        Circonscription, on_delete=models.PROTECT, related_name="organizations", verbose_name="circonscription"
    )
    # Voter list the organization canvasses (chosen by a site admin), and how far from its city.
    voter_list = models.ForeignKey(
        VoterList, null=True, blank=True, on_delete=models.SET_NULL, related_name="organizations", verbose_name="LEC"
    )
    # Empty: the city only (its OpenStreetMap boundary, `city_boundary`), not a circle around it.
    radius_km = models.PositiveIntegerField(
        "rayon (km)",
        default=30,
        null=True,
        blank=True,
        help_text="Adresses de la LEC prises en compte autour de la ville de l'organisation (vide : la ville seulement).",
    )
    # Administrative area of the city (OpenStreetMap), used when `radius_km` is empty.
    city_boundary = gis_models.MultiPolygonField("limites de la ville", srid=4326, null=True, blank=True)
    # Logo stored in the database (small image) and served by /api/auth/organizations/<code>/logo/:
    # no media volume to share between containers.
    # Weight of each criterion in the score of the polling districts (see canvassing/services/scoring.py).
    score_weights = models.JSONField("pondération du score", default=dict, blank=True)
    # The party standing in for LFI in the country (Die Linke, KPÖ, PTB…): its votes are summed from the parties
    # of the imported results whose names are listed in `reference_party_columns` (several for joint lists).
    reference_party = models.CharField("parti de référence", max_length=128, blank=True, default="Die Linke")
    reference_party_columns = models.JSONField("colonnes du parti de référence", default=list, blank=True)
    # Social indicator of the zones (share of low-income residents, poverty rate, median income…).
    social_label = models.CharField("indicateur social", max_length=128, blank=True, default="Bas revenus")
    social_higher_is_poorer = models.BooleanField("plus haut = plus pauvre", default=True)
    # Social indicator uploaded from the zones (`canvassing/services/social.py`): file, description and the value
    # of each district by code, applied again when the pack is re-imported.
    social_upload = models.JSONField("indicateur social importé", default=dict, blank=True, editable=False)
    logo = models.BinaryField(null=True, blank=True, editable=False)
    logo_content_type = models.CharField(max_length=32, blank=True, default="", editable=False)
    logo_updated_at = models.DateTimeField(null=True, blank=True, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]
        verbose_name = "organisation"

    def __str__(self) -> str:
        return self.name

    def save(self, *args, **kwargs):
        # Not chosen: the constituency of the city's country, else the first one.
        if self.circonscription_id is None:
            default = Circonscription.for_country(self.country_code) or Circonscription.objects.first()
            if default is not None:
                self.circonscription = default
        super().save(*args, **kwargs)

    @property
    def logo_url(self) -> str | None:
        if not self.logo_updated_at:
            return None
        return f"/api/auth/organizations/{self.code}/logo/?v={int(self.logo_updated_at.timestamp())}"


class Role(models.TextChoices):
    MILITANT = "militant", "Militant·e"
    EXPERIENCED = "experienced", "Militant·e aguerri·e"
    MANAGER = "manager", "Responsable GA"
    # The whole administration panel, but only for the constituency of their organization (no Django admin,
    # no switching to another constituency, no change of the site-wide election). Given in the admin panel only.
    CIRCO_ADMIN = "circo_admin", "Admin de la circo"
    ADMIN = "admin", "Admin du site"


class NavigationApp(models.TextChoices):
    GOOGLE = "google", "Google Maps"
    APPLE = "apple", "Apple Plans"


class RouteDisplay(models.TextChoices):
    """How a tour's path is drawn on the map."""

    STREET = "street", "Suivre les rues"
    STRAIGHT = "straight", "Lignes droites"


ROLE_RANK = {Role.MILITANT: 0, Role.EXPERIENCED: 1, Role.MANAGER: 2, Role.CIRCO_ADMIN: 3, Role.ADMIN: 4}


def normalize_email(email: str) -> str:
    return (email or "").strip().lower()


class UserManager(BaseUserManager):
    """Accounts are identified by their email; there are no passwords (login codes sent by email)."""

    use_in_migrations = True

    def create_user(self, email, password=None, **extra_fields):
        if not email:
            raise ValueError("L'adresse email est obligatoire.")
        user = self.model(email=normalize_email(email), **extra_fields)
        if password:
            user.set_password(password)
        else:
            user.set_unusable_password()
        user.save(using=self._db)
        return user

    def create_superuser(self, email, password=None, **extra_fields):
        extra_fields.update(is_staff=True, is_superuser=True, is_approved=True, role=Role.ADMIN)
        return self.create_user(email, password, **extra_fields)


class User(AbstractUser):
    """A militant, identified by their email (login with a one-time code, no password).

    Accounts must be approved (by an experienced militant, a manager or an admin) before they can canvass,
    unless their email was added beforehand by one of them.
    Site admins are not tied to one organization: `organization` is the one they picked when logging in.
    """

    username = None
    email = models.EmailField("adresse email", unique=True)

    organization = models.ForeignKey(
        Organization,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="members",
        verbose_name="organisation",
    )
    role = models.CharField("rôle", max_length=16, choices=Role.choices, default=Role.MILITANT)
    is_approved = models.BooleanField("compte validé", default=False)
    # Suspended by a responsable (not approved any more, but not a sign-up to validate either).
    suspended_at = models.DateTimeField("suspendu·e le", null=True, blank=True)
    # Temporary member (e.g. added for one day of canvassing): no access any more after this moment.
    access_until = models.DateTimeField("accès jusqu'au", null=True, blank=True)
    # Telegram account used with the old bot, set by a site admin in the Django admin: the visits made with it are
    # theirs (see `link_telegram_visits`).
    telegram_id = models.BigIntegerField(
        "identifiant Telegram",
        null=True,
        blank=True,
        unique=True,
        help_text="Identifiant numérique du compte Telegram utilisé avec l'ancien bot : ses portes lui sont attribuées.",
    )
    # App opened when tapping an address during a tour.
    navigation_app = models.CharField(
        "application de navigation", max_length=16, choices=NavigationApp.choices, default=NavigationApp.GOOGLE
    )
    # Tour map: the walking route along the streets, or straight lines from door to door.
    route_display = models.CharField(
        "tracé des tournées", max_length=16, choices=RouteDisplay.choices, default=RouteDisplay.STREET
    )
    # Proof of the signed confidentiality agreement (RGPD), asked once with the name at sign-up.
    confidentiality_accepted_at = models.DateTimeField(
        "engagement de confidentialité accepté le", null=True, blank=True, editable=False
    )

    USERNAME_FIELD = "email"
    EMAIL_FIELD = "email"
    REQUIRED_FIELDS: list[str] = []

    objects = UserManager()

    class Meta:
        verbose_name = "membre"
        ordering = ["first_name", "email"]

    def __str__(self) -> str:
        return f"{self.first_name} <{self.email}>" if self.first_name else self.email

    def save(self, *args, **kwargs):
        self.email = normalize_email(self.email)
        super().save(*args, **kwargs)

    @property
    def display_name(self) -> str:
        return " ".join(filter(None, [self.first_name, self.last_name])) or self.email

    @property
    def is_site_admin(self) -> bool:
        return self.is_superuser or self.role == Role.ADMIN

    @property
    def is_circo_admin(self) -> bool:
        """Administers the constituency of their organization (and only that one)."""
        return not self.is_site_admin and self.role == Role.CIRCO_ADMIN and self.organization_id is not None

    @property
    def is_administrator(self) -> bool:
        """Has the administration panel: site admins (every constituency) and circo admins (theirs)."""
        return self.is_site_admin or self.is_circo_admin

    @property
    def administered_circonscription_id(self) -> int | None:
        """Circo admins: the only constituency they administer (None for anyone else)."""
        return self.organization.circonscription_id if self.is_circo_admin else None

    def administers(self, organization: "Organization | None") -> bool:
        """May administer `organization`: site admins any, circo admins those of their constituency."""
        if self.is_site_admin:
            return True
        return bool(self.is_circo_admin and organization is not None and organization.circonscription_id == self.administered_circonscription_id)

    def administers_user(self, other: "User") -> bool:
        """May administer the account `other` (admin panel): site admins anyone; circo admins the members of the
        organizations of their constituency, never a site admin."""
        if self.is_site_admin:
            return True
        return self.administers(other.organization) and not other.is_site_admin

    @property
    def effective_role(self) -> str:
        return Role.ADMIN if self.is_site_admin else self.role

    def has_role(self, minimum: str) -> bool:
        return ROLE_RANK[Role(self.effective_role)] >= ROLE_RANK[Role(minimum)]

    @property
    def access_expired(self) -> bool:
        return self.access_until is not None and self.access_until <= timezone.now()

    @property
    def is_active_member(self) -> bool:
        return (self.is_approved and not self.access_expired) or self.is_site_admin

    @property
    def can_canvass(self) -> bool:
        return self.is_active_member and self.organization_id is not None

    @property
    def can_validate(self) -> bool:
        """Approve / reject sign-up requests of their organization."""
        return self.can_canvass and self.has_role(Role.EXPERIENCED)

    @property
    def can_manage_organization(self) -> bool:
        """Manage every member of their organization and its name / logo."""
        return self.can_canvass and self.has_role(Role.MANAGER)

    def anonymize(self) -> None:
        """Account deleted by its owner: personal data erased, tours and doors knocked kept (statistics).

        The row stays (tours and visits point to it) but cannot log in any more and is listed nowhere;
        the email is freed, so the person can sign up again later.
        """
        from canvassing.models import Tour  # avoid an import cycle
        from canvassing.services.tours import finish_tour

        for tour in Tour.objects.filter(user=self, status=Tour.TourStatus.ACTIVE):
            finish_tour(tour)  # releases the addresses still reserved
        Tour.objects.filter(user=self, status=Tour.TourStatus.DRAFT).delete()
        LoginCode.objects.filter(models.Q(user=self) | models.Q(email=self.email)).delete()

        self.email = f"compte-supprime-{self.pk}@supprime.invalid"
        self.first_name = ""
        self.telegram_id = None
        self.last_name = ""
        self.set_unusable_password()
        self.is_active = False
        self.is_approved = False
        self.suspended_at = None
        self.confidentiality_accepted_at = None
        self.is_staff = False
        self.role = Role.MILITANT
        self.save()

    def link_telegram_visits(self, previous_id: int | None = None) -> int:
        """Give this member the visits made with the old bot under `telegram_id`. Returns how many were given.

        When the id changes, the visits given for `previous_id` go back to nobody (until that id is set on someone).
        """
        from canvassing.models import Visit  # avoid an import cycle

        if previous_id is not None and previous_id != self.telegram_id:
            Visit.objects.filter(user=self, telegram_user_id=previous_id).update(user=None)
        if self.telegram_id is None:
            return 0
        return Visit.objects.filter(user__isnull=True, telegram_user_id=self.telegram_id).update(user=self)

    def can_give_role(self, role: str) -> bool:
        """Site admins give any role; the others only the roles below their own (a circo admin: up to Responsable
        GA, a Responsable GA: up to Militant·e aguerri·e, a Militant·e aguerri·e: Militant·e)."""
        return self.is_site_admin or ROLE_RANK[Role(role)] < ROLE_RANK[Role(self.effective_role)]

    def can_manage_member(self, other: "User") -> bool:
        """Change role / suspend `other` (never oneself; except for site admins, only someone of a lower rank)."""
        if other.pk == self.pk or not self.is_active_member:
            return False
        if self.is_site_admin:
            return True
        if ROLE_RANK[Role(other.effective_role)] >= ROLE_RANK[Role(self.effective_role)]:
            return False
        if self.administers_user(other):
            return True
        return (
            self.has_role(Role.MANAGER)
            and other.organization_id == self.organization_id
            and not other.is_site_admin
        )

    def can_validate_member(self, other: "User") -> bool:
        if other.pk == self.pk or not self.is_active_member:
            return False
        if self.is_site_admin or self.administers_user(other):
            return True
        return self.has_role(Role.EXPERIENCED) and other.organization_id == self.organization_id


class TemporaryAccess(models.Model):
    """Access given by a site admin to a member canvassing elsewhere for a while (e.g. a trip to another city).

    From `starts_on` to `ends_on` (until the next morning, when the tours close, like a one-day access), the member
    also gets the addresses of `voter_list` within `radius_km` of the zone's center, on top of their organization's.
    """

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="temporary_accesses", verbose_name="membre")
    voter_list = models.ForeignKey(
        VoterList, on_delete=models.CASCADE, related_name="temporary_accesses", verbose_name="LEC"
    )
    # Zone: a circle around a place picked from the city search.
    place = models.CharField("lieu", max_length=128)
    lat = models.FloatField()
    lon = models.FloatField()
    radius_km = models.PositiveIntegerField("rayon (km)", default=10)
    starts_on = models.DateField("du")
    ends_on = models.DateField("au")
    created_by = models.ForeignKey(
        User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+", verbose_name="donné par"
    )
    # Shared by the member who received `parent` from a site admin: same zone and dates, follows it (changed or
    # removed with it). A shared access cannot be shared again.
    parent = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.CASCADE, related_name="shares", verbose_name="partagé depuis"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    # Fields a shared access copies from its parent.
    SHARED_FIELDS = ("voter_list_id", "place", "lat", "lon", "radius_km", "starts_on", "ends_on")

    class Meta:
        ordering = ["-starts_on", "-id"]
        verbose_name = "accès temporaire"
        verbose_name_plural = "accès temporaires"

    def __str__(self) -> str:
        return f"{self.user} : {self.place} ({self.starts_on} → {self.ends_on})"

    def save(self, *args, **kwargs):
        super().save(*args, **kwargs)
        if self.parent_id is None:  # the shares follow the zone and dates of their access
            TemporaryAccess.objects.filter(parent=self).update(
                **{field: getattr(self, field) for field in self.SHARED_FIELDS}
            )

    def share_with(self, user: "User", by: "User") -> "TemporaryAccess":
        return TemporaryAccess.objects.create(
            user=user, created_by=by, parent=self, **{field: getattr(self, field) for field in self.SHARED_FIELDS}
        )

    @property
    def can_be_shared(self) -> bool:
        """Only an access given by a site admin, until it is over."""
        return self.parent_id is None and self.ends_at > timezone.now()

    @property
    def starts_at(self) -> datetime:
        return datetime.combine(self.starts_on, time.min, tzinfo=timezone.get_current_timezone())

    @property
    def ends_at(self) -> datetime:
        return one_day_access_until(self.ends_on)

    @classmethod
    def active(cls, at: datetime | None = None) -> models.QuerySet:
        """Accesses running at `at` (now by default)."""
        at = at or timezone.now()
        today = timezone.localdate(at)
        hour, minute = (int(x) for x in settings.CANVASSING_TOURS_CLOSE_TIME.split(":"))
        # The access of `ends_on` lasts until the next morning at the closing time.
        last_day = today if timezone.localtime(at).time() >= time(hour, minute) else today - timedelta(days=1)
        return cls.objects.filter(starts_on__lte=today, ends_on__gte=last_day)


def _digest(kind: str, value: str) -> str:
    return salted_hmac(f"accounts.login-code.{kind}", value, algorithm="sha256").hexdigest()


class LoginCode(models.Model):
    """One-time code (6 digits to type) + token (for the link in the same email), proving access to a mailbox.

    Used to log in, and to confirm a new email address (`purpose`). A code only ever works for its own purpose.
    Only hashes are stored. A code is valid `LOGIN_CODE_TTL_MINUTES`, can be used once, and is locked
    after `LOGIN_CODE_MAX_ATTEMPTS` wrong guesses.
    """

    class Purpose(models.TextChoices):
        LOGIN = "login", "Connexion"
        EMAIL_CHANGE = "email_change", "Changement d'email"

    email = models.EmailField()
    purpose = models.CharField(max_length=16, choices=Purpose.choices, default=Purpose.LOGIN)
    # Email change: the account whose address becomes `email` once confirmed.
    user = models.ForeignKey("User", null=True, blank=True, on_delete=models.CASCADE, related_name="+")
    organization = models.ForeignKey(Organization, null=True, blank=True, on_delete=models.CASCADE, related_name="+")
    code_hash = models.CharField(max_length=64)
    token_hash = models.CharField(max_length=64, unique=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["email", "created_at"])]

    @classmethod
    def issue(
        cls,
        email: str,
        organization: Organization | None = None,
        purpose: str = Purpose.LOGIN,
        user: "User | None" = None,
        ttl: timedelta | None = None,
    ) -> tuple["LoginCode", str, str]:
        """Create a code; returns (instance, code, token). Previous unused codes for the same thing are revoked.
        `ttl`: validity (default `LOGIN_CODE_TTL_MINUTES`; longer for the link of an invitation)."""
        email = normalize_email(email)
        now = timezone.now()
        previous = cls.objects.filter(purpose=purpose, used_at__isnull=True)
        previous = previous.filter(user=user) if purpose == cls.Purpose.EMAIL_CHANGE else previous.filter(email=email)
        previous.update(used_at=now)
        code = f"{secrets.randbelow(1_000_000):06d}"
        token = secrets.token_urlsafe(32)
        instance = cls.objects.create(
            email=email,
            purpose=purpose,
            user=user,
            organization=organization,
            code_hash=_digest("code", f"{email}:{code}"),
            token_hash=_digest("token", token),
            expires_at=now + (ttl or timedelta(minutes=settings.LOGIN_CODE_TTL_MINUTES)),
        )
        return instance, code, token

    @property
    def is_usable(self) -> bool:
        return (
            self.used_at is None
            and self.expires_at > timezone.now()
            and self.attempts < settings.LOGIN_CODE_MAX_ATTEMPTS
        )

    def _check(self, code: str) -> bool:
        """Compare `code`; counts the wrong guesses and marks the code used when it matches."""
        if not self.is_usable:
            return False
        if not hmac.compare_digest(self.code_hash, _digest("code", f"{self.email}:{code.strip().replace(' ', '')}")):
            self.attempts += 1
            self.save(update_fields=["attempts"])
            return False
        self.used_at = timezone.now()
        self.save(update_fields=["used_at"])
        return True

    @classmethod
    def consume_code(cls, email: str, code: str) -> "LoginCode | None":
        """Login code typed for `email`."""
        instance = (
            cls.objects.filter(email=normalize_email(email), purpose=cls.Purpose.LOGIN, used_at__isnull=True)
            .order_by("-created_at")
            .first()
        )
        return instance if instance is not None and instance._check(code) else None

    @classmethod
    def consume_email_change_code(cls, user: "User", code: str) -> "LoginCode | None":
        """Code received on the new address, typed by the logged-in `user`."""
        instance = (
            cls.objects.filter(user=user, purpose=cls.Purpose.EMAIL_CHANGE, used_at__isnull=True)
            .order_by("-created_at")
            .first()
        )
        return instance if instance is not None and instance._check(code) else None

    @classmethod
    def consume_token(cls, token: str, purpose: str = Purpose.LOGIN) -> "LoginCode | None":
        instance = cls.objects.filter(token_hash=_digest("token", token), purpose=purpose).first()
        if instance is None or not instance.is_usable:
            return None
        instance.used_at = timezone.now()
        instance.save(update_fields=["used_at"])
        return instance
