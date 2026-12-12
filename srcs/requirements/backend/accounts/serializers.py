from datetime import timedelta

from django.utils import timezone
from django.utils.text import slugify
from rest_framework import serializers

from .models import Circonscription, Organization, Role, TemporaryAccess, User, VoterList, normalize_email


class CirconscriptionSerializer(serializers.ModelSerializer):
    """A constituency, for the site admins: with how many organizations belong to it."""

    label = serializers.CharField(read_only=True)
    n_organizations = serializers.IntegerField(read_only=True, required=False)

    class Meta:
        model = Circonscription
        fields = ["id", "number", "name", "label", "countries", "n_organizations"]

    def validate_number(self, value: int) -> int:
        if not 1 <= value <= 99:
            raise serializers.ValidationError("Numéro entre 1 et 99.")
        if Circonscription.objects.filter(number=value).exclude(pk=getattr(self.instance, "pk", None)).exists():
            raise serializers.ValidationError("Cette circonscription existe déjà.")
        return value

    def validate_name(self, value: str) -> str:
        return " ".join(value.split())

    def validate_countries(self, value) -> list[str]:
        if not isinstance(value, list):
            raise serializers.ValidationError("Liste de codes pays.")
        codes = []
        for item in value:
            code = str(item).strip().upper()
            if len(code) != 2 or not code.isalpha():
                raise serializers.ValidationError(f"« {item} » : code pays à 2 lettres (ex. DE, AT, PL).")
            if code not in codes:
                codes.append(code)
        taken = {
            code: other
            for other in Circonscription.objects.exclude(pk=getattr(self.instance, "pk", None))
            for code in other.countries
        }
        clash = [f"{code} ({taken[code].label})" for code in codes if code in taken]
        if clash:
            raise serializers.ValidationError(f"Déjà dans une autre circonscription : {', '.join(clash)}.")
        return codes


class OrganizationSerializer(serializers.ModelSerializer):
    logo_url = serializers.CharField(read_only=True)
    circonscription_label = serializers.CharField(source="circonscription.label", read_only=True, default=None)
    circonscription_number = serializers.IntegerField(source="circonscription.number", read_only=True, default=None)

    class Meta:
        model = Organization
        fields = [
            "code", "name", "country_code", "city", "city_lat", "city_lon", "logo_url", "circonscription",
            "circonscription_label", "circonscription_number",
        ]
        read_only_fields = ["circonscription"]


class OrganizationAdminSerializer(OrganizationSerializer):
    """Create / edit an organization.

    `code` is an internal identifier (URLs, login, `make import ORG=…`): generated from the name, never typed.
    """

    n_members = serializers.IntegerField(read_only=True, required=False)
    n_pending = serializers.IntegerField(read_only=True, required=False)
    # Voter list (LEC) the organization depends on, and how far around its city: chosen by the site admins only
    # (see `OrganizationAdminDetailView`).
    # Optional at creation: attached later from the organization's settings (`OrganizationVoterListView`).
    voter_list = serializers.PrimaryKeyRelatedField(queryset=VoterList.objects.all(), allow_null=True, required=False)
    voter_list_name = serializers.CharField(source="voter_list.name", read_only=True, default=None)
    # Date (from the consulate's file name, else the import day) and file of the LEC the bot uses.
    voter_list_date = serializers.DateField(source="voter_list.list_date", read_only=True, default=None)
    voter_list_filename = serializers.CharField(source="voter_list.imported_filename", read_only=True, default=None)
    # null: the city only (inside its OpenStreetMap boundary).
    radius_km = serializers.IntegerField(min_value=1, max_value=500, required=False, allow_null=True)
    # Other organizations depend on the same LEC: only site admins import it then.
    voter_list_shared = serializers.SerializerMethodField()

    class Meta(OrganizationSerializer.Meta):
        fields = OrganizationSerializer.Meta.fields + [
            "n_members", "n_pending", "voter_list", "voter_list_name", "voter_list_date", "voter_list_filename",
            "radius_km",
            "voter_list_shared",
        ]
        # The constituency comes from the URL the organization is created from (/circo<number>/).
        read_only_fields = ["code", "circonscription"]

    def get_voter_list_shared(self, organization) -> bool:
        if organization.voter_list_id is None:
            return False
        return Organization.objects.filter(voter_list_id=organization.voter_list_id).exclude(pk=organization.pk).exists()

    def create(self, validated_data):
        base = slugify(validated_data["name"])[:56] or "organisation"
        code, n = base, 2
        while Organization.objects.filter(code=code).exists():
            code, n = f"{base}-{n}", n + 1
        return super().create({**validated_data, "code": code})

    def validate_country_code(self, value: str) -> str:
        if len(value) != 2 or not value.isalpha():
            raise serializers.ValidationError("Code pays à 2 lettres (ex. DE, BE, GB).")
        return value.upper()

    def validate(self, attrs):
        # The city comes from the search: name, coordinates and country together.
        city_fields = {"city", "city_lat", "city_lon", "country_code"}
        if city_fields & set(attrs):
            missing = [f for f in sorted(city_fields) if attrs.get(f) in (None, "")]
            if missing:
                raise serializers.ValidationError({"city": "Choisis la ville dans la liste des résultats."})
        if self.instance is None and not attrs.get("city"):
            raise serializers.ValidationError({"city": "Choisis la ville de l'organisation."})
        radius = attrs["radius_km"] if "radius_km" in attrs else getattr(self.instance, "radius_km", 30)
        if radius is None and ({"radius_km"} | city_fields) & set(attrs):
            from canvassing.services.city_boundary import boundary_for

            get = lambda f: attrs[f] if f in attrs else getattr(self.instance, f, None)  # noqa: E731
            boundary, problem = boundary_for(get("city"), get("country_code"), get("city_lat"), get("city_lon"))
            if problem:
                raise serializers.ValidationError({"radius_km": problem})
            attrs["city_boundary"] = boundary
        return attrs


class VoterListSerializer(serializers.ModelSerializer):
    """A voter list (LEC), for the site admins: with its address counts and the organizations depending on it."""

    n_active = serializers.IntegerField(read_only=True, required=False)
    n_disabled = serializers.IntegerField(read_only=True, required=False)
    organizations = serializers.SerializerMethodField()

    class Meta:
        model = VoterList
        fields = ["id", "name", "country_code", "created_at", "imported_at", "imported_filename", "list_date",
            "n_active", "n_disabled", "organizations"]
        read_only_fields = ["id", "created_at", "imported_at", "imported_filename"]

    def get_organizations(self, voter_list) -> list[dict]:
        return [
            {"code": o.code, "name": o.name, "city": o.city, "logo_url": o.logo_url} for o in voter_list.organizations.all()
        ]

    def validate_list_date(self, value):
        return value.replace(day=1) if value else value  # month and year only

    def validate_name(self, value: str) -> str:
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Donne un nom à la LEC (ex. LEC Berlin).")
        return value

    def validate_country_code(self, value: str) -> str:
        if len(value) != 2 or not value.isalpha():
            raise serializers.ValidationError("Code pays à 2 lettres (ex. DE, BE, GB).")
        return value.upper()



class TemporaryAccessSerializer(serializers.ModelSerializer):
    """A temporary access to a zone (site admins give them, see `TemporaryAccess`)."""

    voter_list = serializers.PrimaryKeyRelatedField(queryset=VoterList.objects.all(), required=False)
    voter_list_name = serializers.CharField(source="voter_list.name", read_only=True)
    radius_km = serializers.IntegerField(min_value=1, max_value=100)
    ends_at = serializers.DateTimeField(read_only=True)
    status = serializers.SerializerMethodField()
    created_by_name = serializers.CharField(source="created_by.display_name", read_only=True, default=None)
    # Shared by another member (null: given by a site admin).
    shared_by = serializers.SerializerMethodField()
    # People this access was shared with.
    shares = serializers.SerializerMethodField()
    can_share = serializers.BooleanField(source="can_be_shared", read_only=True)

    class Meta:
        model = TemporaryAccess
        fields = [
            "id", "place", "lat", "lon", "radius_km", "voter_list", "voter_list_name", "starts_on", "ends_on", "ends_at",
            "status", "created_by_name", "created_at", "shared_by", "shares", "can_share",
        ]
        read_only_fields = ["id", "created_at"]

    def get_shared_by(self, access) -> str | None:
        return access.parent.user.display_name if access.parent_id else None

    def get_shares(self, access) -> list[dict]:
        if access.parent_id:
            return []
        return [
            {"id": share.id, "name": share.user.display_name, "email": share.user.email}
            for share in access.shares.select_related("user").order_by("id")
        ]

    def get_status(self, access) -> str:
        """upcoming / active / past."""
        now = timezone.now()
        if access.ends_at <= now:
            return "past"
        return "active" if access.starts_at <= now else "upcoming"

    def validate_place(self, value: str) -> str:
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Choisis le lieu dans la liste des résultats.")
        return value

    def validate(self, attrs):
        starts_on = attrs.get("starts_on", getattr(self.instance, "starts_on", None))
        ends_on = attrs.get("ends_on", getattr(self.instance, "ends_on", None))
        if starts_on and ends_on:
            if ends_on < starts_on:
                raise serializers.ValidationError({"ends_on": "La date de fin doit suivre la date de début."})
            if (ends_on - starts_on).days > 365:
                raise serializers.ValidationError({"ends_on": "Un accès temporaire dure au plus un an."})
            if self.instance is None and ends_on < timezone.localdate():
                raise serializers.ValidationError({"ends_on": "Cette période est déjà passée."})
        return attrs


class SiteUserSerializer(serializers.ModelSerializer):
    """Any account of the site, for the site admins' "Utilisateurs" list."""

    role = serializers.CharField(source="effective_role", read_only=True)
    organization_name = serializers.CharField(source="organization.name", read_only=True, default=None)
    organization_logo_url = serializers.CharField(source="organization.logo_url", read_only=True, default=None)
    organization_code = serializers.CharField(source="organization.code", read_only=True, default=None)
    organization = serializers.SlugRelatedField(slug_field="code", read_only=True)
    n_accesses = serializers.IntegerField(read_only=True, required=False)
    n_doors = serializers.IntegerField(read_only=True, required=False)

    class Meta:
        model = User
        fields = [
            "id", "email", "first_name", "last_name", "role", "is_approved", "suspended_at", "access_until",
            "organization", "organization_name", "organization_logo_url", "organization_code", "date_joined", "last_login", "n_accesses",
            "n_doors",
        ]


class MeSerializer(serializers.ModelSerializer):
    organization = OrganizationSerializer(read_only=True)
    role = serializers.CharField(source="effective_role", read_only=True)
    can_canvass = serializers.BooleanField(read_only=True)
    can_validate = serializers.BooleanField(read_only=True)
    can_manage_organization = serializers.BooleanField(read_only=True)
    is_site_admin = serializers.BooleanField(read_only=True)
    # The administration panel: site admins and circo admins (theirs only).
    is_circo_admin = serializers.BooleanField(read_only=True)
    is_administrator = serializers.BooleanField(read_only=True)
    # Running and coming temporary accesses (shown on the home page).
    temporary_accesses = serializers.SerializerMethodField()
    # The current organization has an imported voter list (LEC): otherwise a warning on the home page.
    has_voter_list = serializers.SerializerMethodField()
    # Member since: the account's creation, or their first door with the old Telegram bot when earlier.
    member_since = serializers.SerializerMethodField()
    # Site admins: the constituency of the admin lists.

    class Meta:
        model = User
        fields = [
            "id",
            "email",
            "first_name",
            "last_name",
            "is_approved",
            "suspended_at",
            "is_staff",
            "member_since",
            "role",
            "can_canvass",
            "can_validate",
            "can_manage_organization",
            "is_site_admin",
            "is_circo_admin",
            "is_administrator",
            "organization",
            "navigation_app",
            "route_display",
            "confidentiality_accepted_at",
            "access_until",
            "temporary_accesses",
            "has_voter_list",
        ]
        read_only_fields = ["confidentiality_accepted_at", "access_until"]

    def get_member_since(self, user):
        first_visit = user.visits.order_by("created_at").values_list("created_at", flat=True).first()
        return min(filter(None, [user.date_joined, first_visit]))

    def get_has_voter_list(self, user) -> bool:
        organization = user.organization
        return bool(organization and organization.voter_list_id and organization.voter_list.imported_at)

    def get_temporary_accesses(self, user) -> list[dict]:
        accesses = [
            a for a in TemporaryAccess.objects.filter(user=user, ends_on__gte=timezone.localdate() - timedelta(days=1))
            .select_related("voter_list")
            .order_by("starts_on", "id")
            if a.ends_at > timezone.now()
        ]
        return TemporaryAccessSerializer(accesses, many=True).data


class ProfileSerializer(serializers.ModelSerializer):
    first_name = serializers.CharField(max_length=150)
    # Ticked box of the confidentiality agreement: its date is kept as proof.
    accept_confidentiality = serializers.BooleanField(write_only=True, required=False)

    class Meta:
        model = User
        fields = ["first_name", "last_name", "navigation_app", "route_display", "accept_confidentiality"]

    def validate(self, attrs):
        accepted = attrs.pop("accept_confidentiality", False)
        if self.instance.confidentiality_accepted_at is None:
            if not accepted:
                raise serializers.ValidationError(
                    {"accept_confidentiality": "Tu dois accepter l'engagement de confidentialité pour continuer."}
                )
            attrs["confidentiality_accepted_at"] = timezone.now()
        return attrs


class MemberSerializer(serializers.ModelSerializer):
    role = serializers.CharField(source="effective_role", read_only=True)
    organization = serializers.SlugRelatedField(slug_field="code", read_only=True)
    # Temporary accesses running or coming (annotated by the members list; counted otherwise).
    n_accesses = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id", "email", "first_name", "last_name", "role", "is_approved", "suspended_at", "access_until", "organization",
            "date_joined", "last_login", "n_accesses",
        ]

    def get_n_accesses(self, user) -> int:
        n = getattr(user, "n_accesses", None)
        if n is None:
            n = user.temporary_accesses.filter(ends_on__gte=timezone.localdate() - timedelta(days=1)).count()
        return n


class MemberCreateSerializer(serializers.Serializer):
    """A validator adds an email beforehand: that person is approved as soon as they log in."""

    email = serializers.EmailField()
    first_name = serializers.CharField(max_length=150, required=False, allow_blank=True, default="")
    last_name = serializers.CharField(max_length=150, required=False, allow_blank=True, default="")
    role = serializers.ChoiceField(choices=Role.choices, default=Role.MILITANT)
    organization = serializers.SlugRelatedField(slug_field="code", queryset=Organization.objects.all(), required=False)
    send_invitation = serializers.BooleanField(default=True)
    # Temporary member: access for that day only (until the next morning, see `one_day_access_until`).
    access_day = serializers.DateField(required=False, allow_null=True, default=None)

    def validate_email(self, value: str) -> str:
        return normalize_email(value)

    def validate_access_day(self, value):
        if value is not None:
            today = timezone.localdate()
            if not today <= value <= today + timedelta(days=90):
                raise serializers.ValidationError("Choisis un jour entre aujourd'hui et dans 3 mois.")
        return value

    def validate(self, attrs):
        # A one-day access is a plain militant·e, never a role.
        if attrs.get("access_day") and attrs.get("role", Role.MILITANT) != Role.MILITANT:
            raise serializers.ValidationError({"role": "Un accès d'une journée est forcément militant·e."})
        return attrs


class MemberUpdateSerializer(serializers.Serializer):
    """Validators / responsables change the role or access; name and email belong to the member (Mon compte)."""

    role = serializers.ChoiceField(choices=Role.choices, required=False)
    is_approved = serializers.BooleanField(required=False)
    # null: the temporary member becomes a permanent one.
    access_until = serializers.DateTimeField(required=False, allow_null=True)


class LoginRequestSerializer(serializers.Serializer):
    organization = serializers.SlugRelatedField(
        slug_field="code", queryset=Organization.objects.all(), required=False, allow_null=True
    )
    email = serializers.EmailField()

    def validate_email(self, value: str) -> str:
        return normalize_email(value)


class LoginCodeSerializer(serializers.Serializer):
    email = serializers.EmailField()
    code = serializers.CharField(max_length=16)

    def validate_email(self, value: str) -> str:
        return normalize_email(value)


class LoginLinkSerializer(serializers.Serializer):
    token = serializers.CharField(max_length=128)


class EmailChangeRequestSerializer(serializers.Serializer):
    email = serializers.EmailField()

    def validate_email(self, value: str) -> str:
        return normalize_email(value)


class EmailChangeCodeSerializer(serializers.Serializer):
    code = serializers.CharField(max_length=16)
