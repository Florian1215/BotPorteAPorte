import hashlib

from django.conf import settings
from django.utils import timezone
from django.contrib.gis.db import models

from accounts.models import Organization, VoterList


class Status(models.IntegerChoices):
    """Address status. Values are identical to the Telegram bot's `Status` enum."""

    TO_VISIT = 0, "À visiter"
    PLANNED = 1, "En cours de visite"
    FAILURE = 2, "Adresse introuvable"
    COMMITMENT_TO_VOTE = 4, "Promesse de vote"
    GOOD_CONVERSATION = 5, "Bonne conversation"
    DO_NOT_CONTACT = 6, "Ne plus contacter"
    NOT_INTERESTED = 7, "Personne peu intéressée"  # web app only (not in the bot)


class VisitResult(models.TextChoices):
    """Feedback a militant gives after ringing at a door (the bot's 5 options + "peu intéressée")."""

    COMMITMENT_TO_VOTE = "commitment_to_vote", "Promesse de vote"
    GOOD_CONVERSATION = "good_conversation", "Bonne conversation"
    # Met, but not interested: no need to come back during this election (unlike "ne plus déranger", it does not
    # carry over to the next one).
    NOT_INTERESTED = "not_interested", "Personne peu intéressée"
    DO_NOT_CONTACT = "do_not_contact", "Conversation stérile / Ne plus déranger"
    ADDRESS_TO_RETRY = "address_to_retry", "Personne absente / Repasser"
    ADDRESS_FAILURE = "address_failure", "Adresse introuvable"


class AbsentDetail(models.TextChoices):
    """What was done when nobody answered (only for `VisitResult.ADDRESS_TO_RETRY`)."""

    LEAFLET = "leaflet", "Tract boîté"
    MAILBOX_INACCESSIBLE = "mailbox_inaccessible", "Boîte aux lettres inaccessible"


RESULT_TO_STATUS = {
    VisitResult.COMMITMENT_TO_VOTE: Status.COMMITMENT_TO_VOTE,
    VisitResult.GOOD_CONVERSATION: Status.GOOD_CONVERSATION,
    VisitResult.NOT_INTERESTED: Status.NOT_INTERESTED,
    VisitResult.DO_NOT_CONTACT: Status.DO_NOT_CONTACT,
    VisitResult.ADDRESS_TO_RETRY: Status.TO_VISIT,  # released so that someone can come back later
    VisitResult.ADDRESS_FAILURE: Status.FAILURE,
}

SUCCESS_RESULTS = {VisitResult.COMMITMENT_TO_VOTE, VisitResult.GOOD_CONVERSATION}


def semi_anonymize_name(name: str, show_n_first_letters: int = 3) -> str:
    if len(name) <= show_n_first_letters:
        return name
    return name[:show_n_first_letters] + "*" * (len(name) - show_n_first_letters)


def address_key(name: str, first_names: str, address: str, zip_code: str, city: str) -> str:
    """Identity of an address across imports when the file gives no id.

    The name is semi-anonymized first: lists used to be stored that way ("Mar***"), so full names imported now
    still match those rows (and `semi_anonymize_name` is idempotent).
    """
    parts = [" ".join(str(p).lower().split()) for p in (semi_anonymize_name(name), first_names, address, zip_code, city)]
    return "k:" + hashlib.sha256("|".join(parts).encode()).hexdigest()[:40]


class AddressQuerySet(models.QuerySet):
    def available(self):
        """Free to be put in a tour right now: to visit, and not waiting after a "personne absente"."""
        return self.filter(status=Status.TO_VISIT).filter(
            models.Q(retry_after__isnull=True) | models.Q(retry_after__lte=timezone.now())
        )


class ActiveAddressManager(models.Manager.from_queryset(AddressQuerySet)):
    def get_queryset(self):
        return super().get_queryset().filter(disabled_at__isnull=True)


class Address(models.Model):
    """A voter to visit, from a voter list (LEC) shared by the organizations depending on it.
    Addresses that disappeared from the latest import are disabled (`disabled_at`): kept for history and
    statistics, but hidden everywhere (`Address.objects` excludes them)."""

    voter_list = models.ForeignKey(VoterList, on_delete=models.CASCADE, related_name="addresses", verbose_name="LEC")
    name = models.CharField("nom d'usage", max_length=255)
    first_names = models.CharField("prénoms", max_length=255, blank=True)
    address = models.CharField("adresse", max_length=255)
    zip_code = models.CharField("code postal", max_length=16)
    city = models.CharField("ville", max_length=128)
    location = models.PointField(srid=4326)
    status = models.IntegerField(choices=Status.choices, default=Status.TO_VISIT, db_index=True)
    visit_planned_at = models.DateTimeField(null=True, blank=True)
    # After "personne absente" (leaflet left or mailbox inaccessible): out of the tours until then.
    retry_after = models.DateTimeField("à repasser à partir du", null=True, blank=True)
    visit_planned_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    source_key = models.CharField(
        "clé d'import", max_length=255, blank=True, default="", help_text="Identifie l'adresse d'un import à l'autre."
    )
    disabled_at = models.DateTimeField(
        "désactivée le", null=True, blank=True, help_text="Absente du dernier import : plus visible par personne."
    )
    birth_year = models.PositiveSmallIntegerField("année de naissance", null=True, blank=True)
    # Address exactly as written in the imported list: tells whether a person moved since the last import
    # (the `address` field holds the geocoder's normalized spelling).
    source_address = models.CharField("adresse d'origine", max_length=512, blank=True, default="")

    objects = ActiveAddressManager()
    all_objects = models.Manager.from_queryset(AddressQuerySet)()

    class Meta:
        verbose_name = "adresse"
        base_manager_name = "all_objects"  # tour stops / visits keep pointing at disabled addresses
        indexes = [
            models.Index(fields=["voter_list", "status"], name="canvassing_address_list_status"),
            models.Index(fields=["voter_list", "source_key"], name="canvassing_address_list_key"),
        ]

    def save(self, *args, **kwargs):
        if not self.source_key:
            self.source_key = self.compute_key()
        super().save(*args, **kwargs)

    def compute_key(self) -> str:
        return address_key(self.name, self.first_names, self.address, self.zip_code, self.city)

    def __str__(self) -> str:
        return f"{self.name} — {self.full_address}"

    @property
    def lat(self) -> float:
        return self.location.y

    @property
    def lon(self) -> float:
        return self.location.x

    @property
    def full_address(self) -> str:
        return f"{self.address}, {self.zip_code} {self.city}"

    @property
    def first_name(self) -> str:
        return self.first_names.split(" ")[0] if self.first_names else ""


class ZoneCity(models.Model):
    """Polling districts of a city imported on a voter list (LEC) by a site admin, without any organization there.

    Used by members with a temporary access to that city (predefined tours). Same score settings as an organization
    (`score_weights`, reference party, social indicator: set by the pack), so the district services take either.
    """

    voter_list = models.ForeignKey(VoterList, on_delete=models.CASCADE, related_name="zone_cities", verbose_name="LEC")
    pack = models.CharField("pack", max_length=32)  # `services/packs.py`
    city = models.CharField("ville", max_length=128)
    city_lat = models.FloatField(null=True, blank=True)
    city_lon = models.FloatField(null=True, blank=True)
    country_code = models.CharField("pays", max_length=2, default="DE")
    score_weights = models.JSONField("pondération du score", default=dict, blank=True)
    reference_party = models.CharField("parti de référence", max_length=128, blank=True, default="Die Linke")
    reference_party_columns = models.JSONField("colonnes du parti de référence", default=list, blank=True)
    social_label = models.CharField("indicateur social", max_length=128, blank=True, default="Bas revenus")
    social_higher_is_poorer = models.BooleanField("plus haut = plus pauvre", default=True)
    social_upload = models.JSONField(default=dict, blank=True, editable=False)  # never set (organizations only)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["city"]
        verbose_name = "zones d'une ville sans GA"
        verbose_name_plural = "zones des villes sans GA"
        constraints = [models.UniqueConstraint(fields=["voter_list", "pack"], name="zone_city_unique_pack")]

    def __str__(self) -> str:
        return f"{self.city} ({self.voter_list})"


class District(models.Model):
    """A polling station district (Wahlbezirk), imported from the official electoral map: not editable.

    Carries the election result and census figures of the district, and a score (0–100) telling how likely
    canvassing there reaches our voters (see `services/scoring.py`).
    """

    # Owner: an organization, or a city without organization (`ZoneCity`), never both.
    organization = models.ForeignKey(
        Organization, null=True, blank=True, on_delete=models.CASCADE, related_name="districts"
    )
    zone_city = models.ForeignKey(ZoneCity, null=True, blank=True, on_delete=models.CASCADE, related_name="districts")
    code = models.CharField("numéro", max_length=32)
    name = models.CharField("nom", max_length=255)
    geometry = models.MultiPolygonField(srid=4326)
    # Lighter outline for the map, and a point inside the polygon to anchor its label.
    geometry_simple = models.MultiPolygonField(srid=4326, null=True, blank=True)
    label_point = models.PointField(srid=4326, null=True, blank=True)
    area_km2 = models.FloatField(default=0)

    # Election result (postal votes included when the source counts them separately).
    election = models.CharField("élection", max_length=128, blank=True, default="")
    eligible = models.FloatField("inscrit·es", null=True, blank=True)
    voters = models.FloatField("votant·es", null=True, blank=True)
    valid = models.FloatField("exprimés", null=True, blank=True)
    # Votes of the organization's reference party (sum of `Organization.reference_party_columns` in `parties`).
    reference_votes = models.FloatField("voix du parti de référence", null=True, blank=True)
    parties = models.JSONField("voix par parti", default=dict, blank=True)

    # Census 2022 (100 m grid cells whose centre lies in the district).
    population = models.IntegerField(null=True, blank=True)
    share_18_29 = models.FloatField(null=True, blank=True)
    share_65_plus = models.FloatField(null=True, blank=True)
    share_foreign = models.FloatField(null=True, blank=True)
    rent_m2 = models.FloatField("loyer net moyen (€/m²)", null=True, blank=True)
    # Social indicator of the organization (`Organization.social_label`): e.g. share of the residents living on
    # minimum social benefits (from `SocialArea`, weighted by census population), poverty rate, median income.
    social_value = models.FloatField("indicateur social", null=True, blank=True)

    score = models.FloatField(default=0, db_index=True)
    score_parts = models.JSONField(default=dict, blank=True)

    class Meta:
        verbose_name = "bureau de vote"
        verbose_name_plural = "bureaux de vote"
        ordering = ["-score", "code"]
        constraints = [
            models.UniqueConstraint(fields=["organization", "code"], name="district_unique_code"),
            models.UniqueConstraint(fields=["zone_city", "code"], name="district_unique_code_zone_city"),
            models.CheckConstraint(
                condition=models.Q(organization__isnull=False, zone_city__isnull=True)
                | models.Q(organization__isnull=True, zone_city__isnull=False),
                name="district_one_owner",
            ),
        ]

    def __str__(self) -> str:
        return self.name

    @property
    def owner(self) -> "Organization | ZoneCity":
        return self.organization if self.organization_id else self.zone_city


class DistrictImport(models.Model):
    """One import of the electoral map of an organization. Runs in a background thread (it takes a while)."""

    class ImportStatus(models.TextChoices):
        PENDING = "pending", "Fichiers reçus"
        RUNNING = "running", "En cours"
        DONE = "done", "Terminé"
        FAILED = "failed", "Échec"

    organization = models.ForeignKey(
        Organization, null=True, blank=True, on_delete=models.CASCADE, related_name="district_imports"
    )
    zone_city = models.ForeignKey(
        ZoneCity, null=True, blank=True, on_delete=models.CASCADE, related_name="district_imports"
    )
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    source = models.CharField(max_length=32)  # a city pack key (`services/packs.py`)
    status = models.CharField(max_length=16, choices=ImportStatus.choices, default=ImportStatus.PENDING)
    message = models.TextField(blank=True, default="")
    report = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    @property
    def owner(self) -> "Organization | ZoneCity":
        return self.organization if self.organization_id else self.zone_city


class CensusCell(models.Model):
    """A populated 100 m cell of the 2022 German census grid (shared by every organization)."""

    grid_id = models.CharField(max_length=40, unique=True)
    point = models.PointField(srid=4326)  # cell centre
    population = models.IntegerField()
    # Age counts are blank in small cells (statistical secrecy): `age_known` is the population they cover.
    age_known = models.IntegerField(default=0)
    age_18_29 = models.IntegerField(default=0)
    age_65_plus = models.IntegerField(default=0)
    share_foreign = models.FloatField(null=True)
    rent_m2 = models.FloatField(null=True)
    dwellings = models.IntegerField(null=True)


class SocialArea(models.Model):
    """A neighbourhood with a known social indicator.

    Shared by every organization (`organization` empty) - Berlin: the 542 "Planungsräume" of the Monitoring
    Soziale Stadtentwicklung (`manage.py load_social_index`), share of low-income residents - or found for one
    organization by the AI import (its own indicator, see `Organization.social_label`).
    Polling districts do not follow these borders: each district takes the population-weighted mean of the
    areas its census cells fall in.
    """

    organization = models.ForeignKey(
        Organization, null=True, blank=True, on_delete=models.CASCADE, related_name="social_areas"
    )
    source = models.CharField(max_length=32)
    code = models.CharField(max_length=32)
    name = models.CharField(max_length=255)
    geometry = models.MultiPolygonField(srid=4326)
    population = models.IntegerField(null=True)
    low_income = models.FloatField(null=True)  # the indicator's value; None: not published (too few residents)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["source", "code"], name="social_area_unique_code")]


class Tour(models.Model):
    class Kind(models.TextChoices):
        FREE = "free", "Tournée libre"
        PREDEFINED = "predefined", "Tournée préparée"

    class TourStatus(models.TextChoices):
        DRAFT = "draft", "Brouillon"
        ACTIVE = "active", "En cours"
        COMPLETED = "completed", "Terminée"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="tours")
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="tours")
    kind = models.CharField(max_length=16, choices=Kind.choices)
    status = models.CharField(max_length=16, choices=TourStatus.choices, default=TourStatus.DRAFT, db_index=True)
    area = models.ForeignKey(District, null=True, blank=True, on_delete=models.SET_NULL, related_name="tours")
    start_point = models.PointField(srid=4326)
    end_point = models.PointField(srid=4326, null=True, blank=True)
    radius_km = models.FloatField(null=True, blank=True)
    route = models.LineStringField(srid=4326, null=True, blank=True)
    route_distance_m = models.FloatField(null=True, blank=True)
    route_duration_s = models.FloatField(null=True, blank=True)
    route_approximate = models.BooleanField(default=False, help_text="Ligne droite (service d'itinéraire indisponible).")
    too_many_addresses = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    started_at = models.DateTimeField(null=True, blank=True)
    ended_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name = "tournée"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.get_kind_display()} #{self.pk} ({self.user})"


class TourStop(models.Model):
    tour = models.ForeignKey(Tour, on_delete=models.CASCADE, related_name="stops")
    address = models.ForeignKey(Address, on_delete=models.CASCADE, related_name="tour_stops")
    position = models.PositiveIntegerField()
    result = models.CharField(max_length=32, choices=VisitResult.choices, blank=True, default="")
    absent_detail = models.CharField(max_length=32, choices=AbsentDetail.choices, blank=True, default="")
    visited_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["position"]


class Election(models.Model):
    """An election campaign (consular, presidential, legislative…). One is current for the whole site: new
    visits belong to it, and choosing another one starts the canvassing over (see `services/elections.py`)."""

    name = models.CharField("nom", max_length=128, unique=True)
    is_current = models.BooleanField("en cours", default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    started_at = models.DateTimeField("en cours depuis", null=True, blank=True)

    class Meta:
        verbose_name = "élection"
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["is_current"], condition=models.Q(is_current=True), name="one_current_election")
        ]

    def __str__(self) -> str:
        return self.name

    @classmethod
    def current(cls) -> "Election | None":
        return cls.objects.filter(is_current=True).first()


class Visit(models.Model):
    """Log of every feedback given on an address (given during a tour). Used for statistics."""

    address = models.ForeignKey(Address, on_delete=models.CASCADE, related_name="visits")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="visits")
    tour = models.ForeignKey(Tour, null=True, blank=True, on_delete=models.SET_NULL, related_name="visits")
    stop = models.OneToOneField(TourStop, null=True, blank=True, on_delete=models.SET_NULL, related_name="visit")
    result = models.CharField(max_length=32, choices=VisitResult.choices)
    absent_detail = models.CharField(max_length=32, choices=AbsentDetail.choices, blank=True, default="")
    election = models.ForeignKey(Election, null=True, blank=True, on_delete=models.SET_NULL, related_name="visits")
    # Visits imported from the Telegram bot: who made it there. Given to the member whose Telegram id a site admin sets.
    telegram_user_id = models.BigIntegerField(null=True, blank=True, db_index=True)
    # Not auto_now_add: visits imported from the Telegram bot keep their date.
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        verbose_name = "visite"
        ordering = ["-created_at"]


class GeocodeCache(models.Model):
    """Result of geocoding one street address (shared by all imports): an address is only looked up once."""

    query = models.CharField(max_length=512, unique=True)
    found = models.BooleanField(default=False)
    street = models.CharField(max_length=255, blank=True, default="")
    zip_code = models.CharField(max_length=16, blank=True, default="")
    city = models.CharField(max_length=128, blank=True, default="")
    lat = models.FloatField(null=True)
    lon = models.FloatField(null=True)
    # When the address was sent to ArcGIS (only addresses OpenStreetMap could not locate): never sent twice.
    arcgis_tried_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class AddressImport(models.Model):
    """Import of a voter list (LEC), run in the background (geocoding takes a while)."""

    class ImportStatus(models.TextChoices):
        RUNNING = "running", "En cours"
        DONE = "done", "Terminé"
        FAILED = "failed", "Échec"

    voter_list = models.ForeignKey(VoterList, on_delete=models.CASCADE, related_name="imports")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    filename = models.CharField(max_length=255, blank=True, default="")
    status = models.CharField(max_length=16, choices=ImportStatus.choices, default=ImportStatus.RUNNING)
    message = models.TextField(blank=True, default="")
    report = models.JSONField(default=dict, blank=True)
    geocode_total = models.IntegerField(default=0)
    geocode_done = models.IntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]


class ZoneRecommendation(models.Model):
    """A responsable recommends a zone (polling district) to a militant of their GA: shown on the militant's home
    page until they prepare a tour there or dismiss it."""

    district = models.ForeignKey(District, on_delete=models.CASCADE, related_name="recommendations", verbose_name="zone")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="zone_recommendations", verbose_name="militant·e"
    )
    recommended_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+", verbose_name="recommandée par"
    )
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        verbose_name = "zone recommandée"
        verbose_name_plural = "zones recommandées"
        ordering = ["-created_at"]
        constraints = [models.UniqueConstraint(fields=["district", "user"], name="zone_recommendation_unique")]
