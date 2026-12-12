"""Management screens: sign-up validation, members, organizations (creation).

Who can do what:
- militant·e aguerri·e: approve / reject the sign-ups of their organization;
- responsable d'organisation: every right on their organization (members, roles);
- administrateur·rice du site: every right on every organization, creates organizations.
"""
import json
from datetime import timedelta

import requests
from django.conf import settings
from django.core.cache import cache

from django.db import transaction
from django.db.models import Case, Count, F, IntegerField, Q, Value, When
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from canvassing.models import Address, AddressImport
from canvassing.services import address_import

from .emails import send_account_approved, send_invitation, send_temporary_access
from .images import InvalidImage, process_logo
from .models import ROLE_RANK, Circonscription, LoginCode, Organization, Role, TemporaryAccess, User, VoterList, one_day_access_until
from .permissions import CanValidate, IsAdministrator, IsSiteAdmin
from .serializers import (
    CirconscriptionSerializer,
    MemberCreateSerializer,
    MemberSerializer,
    MemberUpdateSerializer,
    MeSerializer,
    OrganizationAdminSerializer,
    SiteUserSerializer,
    TemporaryAccessSerializer,
    VoterListSerializer,
)

# Upload size only bounded by nginx (20 MB): the image is resized server-side anyway.
LOGO_MAX_BYTES = 20 * 1024 * 1024


def with_counts(queryset):
    active = Q(members__is_active=True)
    # Admins attached to the organization count as members (they are listed with them).
    is_admin = Q(members__role=Role.ADMIN) | Q(members__is_superuser=True)
    return queryset.select_related("voter_list", "circonscription").annotate(
        n_members=Count("members", filter=active & (Q(members__is_approved=True) | is_admin)),
        n_pending=Count(
            "members", filter=active & ~is_admin & Q(members__is_approved=False, members__suspended_at__isnull=True)
        ),
    )


def working_circonscription(request) -> Circonscription | None:
    """Constituency of the page (its /circo<number>/ URL): the admin lists only show it."""
    return Circonscription.from_request(request)


def in_circonscription(circonscription: Circonscription | None, prefix: str = "") -> Q:
    """Filter on the organizations of `circonscription` (`prefix` leads to the organization, e.g. "organization__")."""
    if circonscription is None:
        return Q()
    return Q(**{f"{prefix}circonscription": circonscription})


def managed_organization(request, code: str) -> Organization:
    """The organization `code`, if the user may manage it (its responsable, a site admin, or a circo admin of its
    constituency)."""
    organization = get_object_or_404(with_counts(Organization.objects.all()), code=code)
    user = request.user
    if user.administers(organization) or (user.can_manage_organization and user.organization_id == organization.id):
        return organization
    raise PermissionDenied("Tu ne peux gérer que ta propre organisation.")


# --------------------------------------------------------------------------- members


def notify_approved(request, member: User) -> None:
    try:
        send_account_approved(request, member)
    except Exception:
        pass  # the account is approved anyway


class MemberListView(APIView):
    permission_classes = [CanValidate]

    def get(self, request):
        user = request.user
        code = request.query_params.get("organization")
        if code and user.is_administrator:
            organization = get_object_or_404(Organization, code=code)
            if not user.administers(organization):
                raise PermissionDenied("Cette organisation n'est pas dans ta circonscription.")
        elif user.organization_id:
            organization = user.organization
        else:
            raise ValidationError({"organization": "Choisis une organisation."})

        # Militant·es aguerri·es (CanValidate) see the members too, with their roles; only responsables change them.
        pending = request.query_params.get("status", "pending") == "pending"

        yesterday = timezone.localdate() - timedelta(days=1)
        members = User.objects.filter(organization=organization, is_active=True).annotate(
            n_accesses=Count("temporary_accesses", filter=Q(temporary_accesses__ends_on__gte=yesterday))
        )
        # Suspended members stay in the members list (to reactivate them), not in the sign-ups to validate.
        if pending:
            members = members.filter(is_approved=False, suspended_at__isnull=True)
        else:
            members = members.filter(Q(is_approved=True) | Q(suspended_at__isnull=False))
        if not user.is_site_admin:  # site admins only "visit" organizations: they are not listed as members
            members = members.exclude(role=Role.ADMIN).exclude(is_superuser=True)
        members = members.order_by("-date_joined" if pending else "first_name", "email")
        return Response(MemberSerializer(members, many=True).data)

    def post(self, request):
        """Add an email beforehand: the person is approved and can canvass as soon as they log in."""
        me = request.user
        serializer = MemberCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        organization = data.get("organization") if me.is_administrator else None
        organization = organization or me.organization
        if organization is None:
            raise ValidationError({"organization": "Choisis une organisation."})
        if not (me.administers(organization) or organization.pk == me.organization_id):
            raise PermissionDenied("Cette organisation n'est pas dans ta circonscription.")
        if data["role"] != Role.MILITANT and not (me.is_administrator or me.can_manage_organization):
            raise PermissionDenied("Seul·es les responsables de l'organisation peuvent attribuer un rôle.")
        if not me.can_give_role(data["role"]):
            raise PermissionDenied("Tu ne peux donner que les rôles en dessous du tien.")

        access_until = one_day_access_until(data["access_day"]) if data["access_day"] else None
        member = User.objects.filter(email=data["email"]).first()
        if member is not None:
            if member.organization_id != organization.id:
                return Response(
                    {"detail": "Cette adresse a déjà un compte dans une autre organisation."}, status=status.HTTP_409_CONFLICT
                )
            if member.is_approved:
                return Response({"detail": "Cette personne est déjà membre."}, status=status.HTTP_409_CONFLICT)
            # Already signed up and waiting: adding them is approving them.
            member.is_approved = True
            member.access_until = access_until
            member.role = data["role"]
            member.first_name = member.first_name or data["first_name"]
            member.last_name = member.last_name or data["last_name"]
            member.save()
            notify_approved(request, member)
            return Response(MemberSerializer(member).data)

        member = User.objects.create_user(
            data["email"],
            first_name=data["first_name"],
            last_name=data["last_name"],
            organization=organization,
            role=data["role"],
            is_approved=True,
            access_until=access_until,
        )
        if data["send_invitation"]:
            try:
                send_invitation(
                    request, member.email, organization, invited_by=me.display_name,
                    role_label=Role(data["role"]).label if data["role"] != Role.MILITANT else None,
                    access_until=access_until,
                )
            except Exception:
                pass  # the account exists; they can still log in from the site
        return Response(MemberSerializer(member).data, status=status.HTTP_201_CREATED)


class MemberDetailView(APIView):
    permission_classes = [CanValidate]

    def get_member(self, request, pk) -> User:
        member = get_object_or_404(User, pk=pk, is_active=True)
        if not request.user.administers_user(member) and member.organization_id != request.user.organization_id:
            raise PermissionDenied("Ce compte n'appartient pas à ton organisation.")
        if member.is_superuser and not request.user.is_superuser:
            raise PermissionDenied("Ce compte ne peut pas être modifié.")
        return member

    def patch(self, request, pk):
        """Approve a sign-up, suspend a member or change their role."""
        me = request.user
        member = self.get_member(request, pk)
        serializer = MemberUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        approving = data.get("is_approved") is True and not member.is_approved and member.suspended_at is None
        reactivating = data.get("is_approved") is True and member.suspended_at is not None
        other_changes = (
            reactivating
            or ("role" in data and data["role"] != member.role)
            or (data.get("is_approved") is False and member.is_approved)
            or ("access_until" in data and data["access_until"] != member.access_until)
        )
        if approving and not me.can_validate_member(member):
            raise PermissionDenied("Tu ne peux pas valider ce compte.")
        if other_changes and not me.can_manage_member(member):
            raise PermissionDenied("Seul·es les responsables de l'organisation peuvent modifier les membres.")
        if "role" in data and data["role"] != member.role and not me.can_give_role(data["role"]):
            raise PermissionDenied("Tu ne peux donner que les rôles en dessous du tien.")
        if data.get("role") == Role.CIRCO_ADMIN and data["role"] != member.role:
            if member.organization_id is None:
                raise ValidationError({"role": "Rattache d'abord ce compte à un groupe d'action : il administrera sa circonscription."})

        for field, value in data.items():
            setattr(member, field, value)
        if "is_approved" in data:
            member.suspended_at = None if data["is_approved"] else (member.suspended_at or timezone.now())
            data = {**data, "suspended_at": member.suspended_at}
        member.save(update_fields=list(data) or None)
        if approving:
            notify_approved(request, member)
        return Response(MemberSerializer(member).data)

    def delete(self, request, pk):
        """Reject a sign-up (only accounts not yet approved; approved members are suspended instead)."""
        member = self.get_member(request, pk)
        if member.is_approved or member.suspended_at or member.is_site_admin:
            return Response(
                {"detail": "Seule une inscription en attente peut être refusée. Suspends plutôt ce compte."},
                status=status.HTTP_409_CONFLICT,
            )
        if not request.user.can_validate_member(member):
            raise PermissionDenied("Tu ne peux pas refuser ce compte.")
        # Nothing is kept: the account, and the login codes sent to that address (the only other trace of the email).
        with transaction.atomic():
            LoginCode.objects.filter(email=member.email).delete()
            member.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


# --------------------------------------------------------------------------- organizations


def processed_logo(upload) -> bytes:
    """Validate and shrink an uploaded logo (WebP bytes)."""
    if upload.size > LOGO_MAX_BYTES:
        raise ValidationError({"logo": "Image trop lourde (20 Mo maximum)."})
    try:
        return process_logo(upload)
    except InvalidImage as exc:
        raise ValidationError({"logo": str(exc)}) from None


class OrganizationAdminListView(APIView):
    """Organizations are created once, all at once (name, city, LEC, optional logo); only the logo changes afterwards."""

    permission_classes = [IsAdministrator]
    parser_classes = [JSONParser, MultiPartParser]

    def get(self, request):
        organizations = Organization.objects.filter(in_circonscription(working_circonscription(request)))
        return Response(OrganizationAdminSerializer(with_counts(organizations), many=True).data)

    def post(self, request):
        serializer = OrganizationAdminSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        upload = request.FILES.get("logo")
        logo = processed_logo(upload) if upload is not None else None
        extra = {"logo": logo, "logo_content_type": "image/webp", "logo_updated_at": timezone.now()} if logo else {}
        # The constituency of the URL the organization is created from: not a choice.
        organization = serializer.save(circonscription=Circonscription.from_request(request), **extra)
        # No LEC holds the city: a new empty one, named after it, to import afterwards.
        if organization.voter_list_id is None and str(request.data.get("create_voter_list", "")).lower() in ("1", "true"):
            organization.voter_list = new_voter_list_for(organization)
            organization.save(update_fields=["voter_list"])
        return Response(OrganizationAdminSerializer(organization).data, status=status.HTTP_201_CREATED)


class OrganizationAdminDetailView(APIView):
    def get(self, request, code):
        return Response(OrganizationAdminSerializer(managed_organization(request, code)).data)


# --------------------------------------------------------------------------- constituencies (site admins)


def circonscriptions_with_counts():
    return Circonscription.objects.annotate(n_organizations=Count("organizations"))


class CirconscriptionListView(APIView):
    """The constituencies of the French abroad, to switch between them (fixed: made by migrations)."""

    permission_classes = [IsSiteAdmin]

    def get(self, request):
        return Response(CirconscriptionSerializer(circonscriptions_with_counts(), many=True).data)


class OrganizationLogoUpdateView(APIView):
    """The organization's responsable (or a site admin) replaces or removes its logo."""

    parser_classes = [MultiPartParser]

    def put(self, request, code):
        organization = managed_organization(request, code)
        upload = request.FILES.get("logo")
        if upload is None:
            raise ValidationError({"logo": "Choisis une image."})
        organization.logo = processed_logo(upload)
        organization.logo_content_type = "image/webp"
        organization.logo_updated_at = timezone.now()
        organization.save(update_fields=["logo", "logo_content_type", "logo_updated_at"])
        return Response(OrganizationAdminSerializer(organization).data)

    def delete(self, request, code):
        organization = managed_organization(request, code)
        organization.logo = None
        organization.logo_content_type = ""
        organization.logo_updated_at = None
        organization.save(update_fields=["logo", "logo_content_type", "logo_updated_at"])
        return Response(OrganizationAdminSerializer(organization).data)


def new_voter_list_for(organization: Organization) -> VoterList:
    """A new empty LEC named after the organization's city ("LEC Leipzig", "LEC Leipzig 2"…)."""
    base = f"LEC {organization.city or organization.name}"
    name, n = base, 2
    while VoterList.objects.filter(name=name).exists():
        name, n = f"{base} {n}", n + 1
    return VoterList.objects.create(name=name, country_code=organization.country_code)


class OrganizationVoterListView(APIView):
    """Attach a LEC to an organization created without one (its responsable or a site admin): an existing list
    (shared with the organizations already on it; then only the site admins import it), or a new empty list
    named after its city. Once attached, only a site admin can replace it: the organization's open tours (on
    the former list's addresses) are closed; past visits stay on the former list."""

    def put(self, request, code):
        organization = managed_organization(request, code)
        create = bool(request.data.get("create"))
        replacing = organization.voter_list_id is not None
        if replacing and not request.user.administers(organization):
            raise ValidationError({"voter_list": "Cette organisation a déjà une LEC."})
        radius = request.data.get("radius_km", organization.radius_km)
        if radius is not None:  # None: the city only, inside its boundary
            try:
                radius = int(radius)
            except (TypeError, ValueError):
                radius = 0
            if not 1 <= radius <= 500:
                raise ValidationError({"radius_km": "Rayon entre 1 et 500 km."})
        boundary = organization.city_boundary
        if radius is None and (boundary is None or radius != organization.radius_km):
            from canvassing.services.city_boundary import boundary_for

            boundary, problem = boundary_for(
                organization.city, organization.country_code, organization.city_lat, organization.city_lon
            )
            if problem:
                raise ValidationError({"radius_km": problem})
        if create:
            voter_list = new_voter_list_for(organization)
        else:
            voter_list = VoterList.objects.filter(pk=request.data.get("voter_list") or 0).first()
            if voter_list is None:
                raise ValidationError({"voter_list": "Choisis la LEC dont dépend l'organisation."})
        if replacing and voter_list.id == organization.voter_list_id and radius == organization.radius_km:
            raise ValidationError({"voter_list": "C'est déjà la LEC de cette organisation."})
        with transaction.atomic():
            if replacing:
                from canvassing.services.tours import close_open_tours  # their stops are addresses of the former list

                close_open_tours(organization)
            organization.voter_list, organization.radius_km, organization.city_boundary = voter_list, radius, boundary
            organization.save(update_fields=["voter_list", "radius_km", "city_boundary"])
        if replacing or (not create and Address.objects.filter(voter_list=voter_list).exists()):
            from canvassing.services import scoring  # the zones' density and ages count the voters of the list

            scoring.rescore_organization(organization)
        return Response(OrganizationAdminSerializer(with_counts(Organization.objects.filter(pk=organization.pk)).get()).data)


def importable_voter_list(request, pk: int) -> VoterList:
    """The LEC `pk`, if the user may import it: site admins any list; an organization's responsable only the list
    of their organization, and only when no other organization depends on it (an import replaces the addresses)."""
    voter_list = get_object_or_404(VoterList, pk=pk)
    user = request.user
    if user.is_site_admin or (user.is_circo_admin and administered_voter_lists(user).filter(pk=voter_list.pk).exists()):
        return voter_list
    if not (user.can_manage_organization and voter_list.organizations.filter(pk=user.organization_id).exists()):
        raise PermissionDenied("Tu ne peux importer que la LEC de ton organisation.")
    if voter_list.organizations.exclude(pk=user.organization_id).exists():
        raise PermissionDenied("Cette LEC est partagée avec d'autres organisations : seul·es les administrateur·rices du site l'importent.")
    return voter_list


# --------------------------------------------------------------------------- voter lists (LEC, site admins)


IMPORT_MAX_BYTES = 20 * 1024 * 1024


def voter_lists_with_counts():
    return (
        VoterList.objects.annotate(
            n_active=Count("addresses", filter=Q(addresses__disabled_at__isnull=True)),
            n_disabled=Count("addresses", filter=Q(addresses__disabled_at__isnull=False)),
        )
        .prefetch_related("organizations")
        .order_by("name")
    )


class VoterListChoicesView(APIView):
    """The LECs to pick from when attaching one to an organization: site admins and GA responsables."""

    def get(self, request):
        user = request.user
        if not (user.is_administrator or user.can_manage_organization):
            raise PermissionDenied("Réservé aux responsables d'organisation.")
        return Response(
            [
                {"id": v.id, "name": v.name, "list_date": v.list_date}
                for v in VoterList.objects.order_by("name").only("id", "name", "list_date")
            ]
        )


def voter_lists_of(circonscription: Circonscription | None):
    """LECs of a constituency: used by one of its organizations, or of one of its countries."""
    lists = voter_lists_with_counts()
    if circonscription is None:
        return lists
    ids = VoterList.objects.filter(
        Q(organizations__circonscription=circonscription) | Q(country_code__in=circonscription.countries)
    ).values("pk")
    return lists.filter(pk__in=ids)


def administered_voter_lists(user):
    """The LECs a user may manage in the admin panel: all for site admins, those of their constituency for circo
    admins."""
    if user.is_site_admin:
        return VoterList.objects.all()
    return VoterList.objects.filter(pk__in=voter_lists_of(user.organization.circonscription).values("pk"))


def administered_voter_list(request, pk: int) -> VoterList:
    if not administered_voter_lists(request.user).filter(pk=pk).exists():
        raise PermissionDenied("Cette LEC n'est pas dans ta circonscription.") if VoterList.objects.filter(pk=pk).exists() else Http404()
    return VoterList.objects.get(pk=pk)


class VoterListListView(APIView):
    permission_classes = [IsAdministrator]

    def get(self, request):
        return Response(VoterListSerializer(voter_lists_of(working_circonscription(request)), many=True).data)

    def post(self, request):
        serializer = VoterListSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        voter_list = serializer.save()
        return Response(VoterListSerializer(voter_lists_with_counts().get(pk=voter_list.pk)).data, status=status.HTTP_201_CREATED)


class VoterListDetailView(APIView):
    permission_classes = [IsAdministrator]

    def get(self, request, pk):
        return Response(VoterListSerializer(voter_lists_with_counts().get(pk=administered_voter_list(request, pk).pk)).data)

    def patch(self, request, pk):
        voter_list = administered_voter_list(request, pk)
        serializer = VoterListSerializer(voter_list, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(VoterListSerializer(voter_lists_with_counts().get(pk=pk)).data)

    def delete(self, request, pk):
        """Only an empty list: deleting addresses would delete their visits (statistics) too."""
        voter_list = administered_voter_list(request, pk)
        if Address.all_objects.filter(voter_list=voter_list).exists():
            raise ValidationError({"detail": "Cette LEC contient des adresses : elle ne peut pas être supprimée."})
        voter_list.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


STALE_IMPORT = timedelta(hours=6)


def address_import_to_dict(job: AddressImport | None) -> dict | None:
    if job is None:
        return None
    return {
        "id": job.id,
        "filename": job.filename,
        "status": job.status,
        "message": job.message,
        "report": job.report,
        "geocode_total": job.geocode_total,
        "geocode_done": job.geocode_done,
        "created_at": job.created_at,
        "finished_at": job.finished_at,
    }


def last_address_import(voter_list) -> AddressImport | None:
    job = AddressImport.objects.filter(voter_list=voter_list).first()
    if job and job.status == AddressImport.ImportStatus.RUNNING and timezone.now() - job.created_at > STALE_IMPORT:
        job.status = AddressImport.ImportStatus.FAILED
        job.message = "L'import a été interrompu (redémarrage du serveur ?). Relance-le : les adresses déjà géocodées ne le seront pas une deuxième fois."
        AddressImport.objects.filter(pk=job.pk).update(status=job.status, message=job.message)
    return job


LEC_POINTS_LIMIT = 5000


class VoterListAddressesView(APIView):
    def get(self, request, pk):
        voter_list = importable_voter_list(request, pk)
        counts = Address.all_objects.filter(voter_list=voter_list).aggregate(
            active=Count("id", filter=Q(disabled_at__isnull=True)),
            disabled=Count("id", filter=Q(disabled_at__isnull=False)),
        )
        if request.query_params.get("points"):
            # The active addresses as dots for the LEC's map (positions only, no names nor street addresses).
            active = Address.objects.filter(voter_list=voter_list).only("location")[:LEC_POINTS_LIMIT]
            counts["points"] = [[round(a.location.y, 5), round(a.location.x, 5)] for a in active]
        return Response(counts)


class VoterListImportView(APIView):
    """Import a voter list: the consular list (.xls / .xlsx) or a JSON file.

    POST `dry_run=1`: what would change (shown before confirming). POST: start the import in the background
    (the addresses have to be geocoded). GET: the last import, polled while it runs.
    """

    parser_classes = [MultiPartParser]

    def get(self, request, pk):
        return Response(address_import_to_dict(last_address_import(importable_voter_list(request, pk))))

    def post(self, request, pk):
        voter_list = importable_voter_list(request, pk)
        upload = request.FILES.get("file")
        if upload is None:
            raise ValidationError({"file": "Choisis la liste électorale (.xls ou .xlsx)."})
        if upload.size > IMPORT_MAX_BYTES:
            raise ValidationError({"file": "Le fichier ne doit pas dépasser 20 Mo."})
        running = last_address_import(voter_list)
        if running and running.status == AddressImport.ImportStatus.RUNNING:
            raise ValidationError({"file": "Un import est déjà en cours pour cette LEC."})
        data = upload.read()
        dry_run = str(request.data.get("dry_run", "")).lower() in {"1", "true", "yes"}
        try:
            if dry_run:
                return Response({**address_import.preview_with_points(voter_list, data, upload.name), "dry_run": True})
            job = address_import.start_import(voter_list, request.user, data, upload.name)
        except address_import.ImportFileError as exc:
            raise ValidationError({"file": str(exc)}) from None
        return Response(address_import_to_dict(job), status=status.HTTP_202_ACCEPTED)


# --------------------------------------------------------------------------- city search

PHOTON_URL = "https://photon.komoot.io/api/"


class CityBoundaryView(APIView):
    """GeoJSON of a city's boundary (OpenStreetMap), to show the "city only" area on the map before choosing it."""

    def get(self, request):
        user = request.user
        if not (user.is_administrator or user.can_manage_organization):
            raise PermissionDenied("Réservé aux responsables d'organisation.")
        from canvassing.services.city_boundary import boundary_for

        params = request.query_params
        try:
            lat, lon = float(params["lat"]), float(params["lon"])
        except (KeyError, ValueError):
            lat = lon = None
        boundary, problem = boundary_for(params.get("name", "")[:128], params.get("country_code", "")[:2].upper(), lat, lon)
        if problem:
            return Response({"detail": problem}, status=404)
        return Response(json.loads(boundary.geojson))


class CitySearchView(APIView):
    """City autocomplete for the organization settings (Photon: OpenStreetMap search made for type-ahead)."""

    def get(self, request):
        user = request.user
        if not (user.is_administrator or user.can_manage_organization):
            raise PermissionDenied("Réservé aux responsables d'organisation.")
        query = " ".join(request.query_params.get("q", "").split())[:80]
        if len(query) < 2:
            return Response([])
        cache_key = f"city-search:{query.lower()}"
        results = cache.get(cache_key)
        if results is None:
            try:
                response = requests.get(
                    PHOTON_URL,
                    params={"q": query, "limit": 8, "lang": "fr", "layer": "city"},
                    headers={"User-Agent": settings.NOMINATIM_USER_AGENT},
                    timeout=5,
                )
                response.raise_for_status()
                features = response.json().get("features", [])
            except (requests.RequestException, ValueError):
                return Response({"detail": "La recherche de villes est indisponible, réessaie."}, status=503)
            results, seen = [], set()
            for feature in features:
                props = feature.get("properties", {})
                lon, lat = feature.get("geometry", {}).get("coordinates", [None, None])
                country_code = (props.get("countrycode") or "").upper()
                name = props.get("name")
                if not name or lat is None or len(country_code) != 2:
                    continue
                key = (name, props.get("state"), country_code)
                if key in seen:
                    continue
                seen.add(key)
                results.append(
                    {
                        "name": name,
                        "region": props.get("state") or props.get("county") or "",
                        "country": props.get("country") or country_code,
                        "country_code": country_code,
                        "lat": lat,
                        "lon": lon,
                    }
                )
            cache.set(cache_key, results, 60 * 60 * 24)
        return Response(results)


class EnterOrganizationView(APIView):
    """A site admin switches to another organization (canvasses / manages it as if they had logged into it)."""

    permission_classes = [IsAdministrator]

    def post(self, request, code):
        organization = get_object_or_404(Organization, code=code)
        if not request.user.administers(organization):
            raise PermissionDenied("Cette organisation n'est pas dans ta circonscription.")
        request.user.organization = organization
        request.user.save(update_fields=["organization"])
        return Response(MeSerializer(request.user).data)


# --------------------------------------------------------------------------- users of the whole site


USERS_LIMIT = 100

# Sorts of the users list (fields, in order of importance).
USER_ORDERS = {
    "name": ["first_name", "last_name", "email"],
    "organization": ["organization__name"],
    "role": ["role_rank"],
    "doors": ["n_doors"],
}
# The rank of the role that counts (a superuser is a site admin whatever their role field).
ROLE_RANK_SQL = Case(
    When(is_superuser=True, then=Value(ROLE_RANK[Role.ADMIN])),
    *[When(role=role, then=Value(rank)) for role, rank in ROLE_RANK.items()],
    default=Value(0),
    output_field=IntegerField(),
)


def site_users():
    """Every account (deleted ones excepted), with how many temporary accesses are running or coming and how many
    doors they knocked in all (every election, the old bot's included once their Telegram account is linked)."""
    from django.db.models import IntegerField, OuterRef, Subquery
    from django.db.models.functions import Coalesce

    from canvassing.models import Visit

    yesterday = timezone.localdate() - timedelta(days=1)
    # A subquery, not a second Count: two joins would multiply each other.
    doors = Visit.objects.filter(user=OuterRef("pk")).order_by().values("user").annotate(n=Count("id")).values("n")
    return User.objects.filter(is_active=True).select_related("organization").annotate(
        n_accesses=Count("temporary_accesses", filter=Q(temporary_accesses__ends_on__gte=yesterday)),
        n_doors=Coalesce(Subquery(doors, output_field=IntegerField()), 0),
    )


def administered_user(request, pk: int) -> User:
    """An account of the users' list, if the user may administer it (circo admins: their constituency's)."""
    user = get_object_or_404(site_users(), pk=pk)
    if not request.user.administers_user(user):
        raise PermissionDenied("Ce compte n'est pas dans ta circonscription.")
    return user


def administered_access(request, pk: int) -> TemporaryAccess:
    access = get_object_or_404(TemporaryAccess.objects.select_related("user__organization"), pk=pk)
    if not request.user.administers_user(access.user):
        raise PermissionDenied("Cet accès n'est pas dans ta circonscription.")
    return access


class SiteUserListView(APIView):
    """Site admins: every user of the site, whatever their organization (`?q=` searches name, email, organization)."""

    permission_classes = [IsAdministrator]

    def get(self, request):
        users = site_users().filter(in_circonscription(working_circonscription(request), "organization__"))
        query = (request.query_params.get("q") or "").strip()
        for word in query.split():
            users = users.filter(
                Q(first_name__icontains=word)
                | Q(last_name__icontains=word)
                | Q(email__icontains=word)
                | Q(organization__name__icontains=word)
            )
        total = users.count()
        # `?order=name|organization|role|doors` (`&desc=1`): the list is cut at USERS_LIMIT, so it is sorted here.
        order = USER_ORDERS.get(request.query_params.get("order") or "")
        if order is None:
            users = users.order_by("first_name", "email")
        else:
            desc = request.query_params.get("desc") == "1"
            users = users.annotate(role_rank=ROLE_RANK_SQL).order_by(
                *[(F(field).desc(nulls_last=True) if desc else F(field).asc(nulls_last=True)) for field in order], "first_name", "email"
            )
        users = users[:USERS_LIMIT]
        return Response({"total": total, "users": SiteUserSerializer(users, many=True).data})


class SiteUserDetailView(APIView):
    permission_classes = [IsAdministrator]

    def get(self, request, pk):
        user = administered_user(request, pk)
        accesses = user.temporary_accesses.select_related("voter_list", "created_by")
        return Response(
            {"user": SiteUserSerializer(user).data, "accesses": TemporaryAccessSerializer(accesses, many=True).data}
        )


def zone_voter_lists(lat: float, lon: float, radius_km: float) -> list[dict]:
    """LECs having addresses in a zone, the fullest first."""
    from canvassing.models import Status
    from canvassing.services.scope import within_radius

    rows = (
        within_radius(Address.objects.all(), lat, lon, radius_km)
        .values("voter_list_id", "voter_list__name")
        .annotate(n_addresses=Count("id"), n_to_visit=Count("id", filter=Q(status=Status.TO_VISIT) & (Q(retry_after__isnull=True) | Q(retry_after__lte=timezone.now()))))
        .order_by("-n_addresses")
    )
    return [
        {"id": r["voter_list_id"], "name": r["voter_list__name"], "n_addresses": r["n_addresses"], "n_to_visit": r["n_to_visit"]}
        for r in rows
    ]


class TemporaryAccessZoneView(APIView):
    """How many addresses a zone holds, per LEC (to pick the LEC of a temporary access)."""

    permission_classes = [IsAdministrator]

    def get(self, request):
        try:
            lat = float(request.query_params["lat"])
            lon = float(request.query_params["lon"])
            radius_km = float(request.query_params.get("radius_km", 10))
        except (KeyError, ValueError):
            raise ValidationError({"detail": "Position ou rayon invalide."})
        if not (-90 <= lat <= 90 and -180 <= lon <= 180 and 0 < radius_km <= 100):
            raise ValidationError({"detail": "Position ou rayon invalide."})
        return Response(zone_voter_lists(lat, lon, radius_km))


ZONE_POINTS_LIMIT = 3000


class TemporaryAccessZoneAddressesView(APIView):
    """Addresses still to visit in a zone, on the LEC a temporary access would get (the fullest there): dots for
    the pop-up's preview map only (positions, no street address nor names)."""

    permission_classes = [IsAdministrator]

    def get(self, request):
        from canvassing.services.scope import within_radius

        try:
            lat = float(request.query_params["lat"])
            lon = float(request.query_params["lon"])
            radius_km = float(request.query_params.get("radius_km", 10))
        except (KeyError, ValueError):
            raise ValidationError({"detail": "Position ou rayon invalide."})
        if not (-90 <= lat <= 90 and -180 <= lon <= 180 and 0 < radius_km <= 100):
            raise ValidationError({"detail": "Position ou rayon invalide."})
        lists = zone_voter_lists(lat, lon, radius_km)
        if not lists:
            return Response({"total": 0, "truncated": False, "addresses": []})
        qs = within_radius(Address.objects.filter(voter_list_id=lists[0]["id"]).available(), lat, lon, radius_km)
        total = qs.count()
        points = [[round(a.location.y, 6), round(a.location.x, 6)] for a in qs.only("location")[:ZONE_POINTS_LIMIT]]
        return Response({"total": total, "truncated": total > len(points), "addresses": points})


def check_voter_list(data: dict) -> dict:
    """The LEC of the zone: the one given, else the one with the most addresses there."""
    if data.get("voter_list") is None:
        lists = zone_voter_lists(data["lat"], data["lon"], data["radius_km"])
        if not lists:
            raise ValidationError({"place": "Attention, cette ville n'est pas rattachée à une LEC."})
        data["voter_list"] = VoterList.objects.get(pk=lists[0]["id"])
    return data


class SiteUserAccessListView(APIView):
    """Give a member a temporary access to a zone."""

    permission_classes = [IsAdministrator]

    def post(self, request, pk):
        user = administered_user(request, pk)
        serializer = TemporaryAccessSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = check_voter_list(dict(serializer.validated_data))
        access = TemporaryAccess.objects.create(user=user, created_by=request.user, **data)
        try:
            send_temporary_access(request, access)
        except Exception:
            pass  # the access is given anyway; it is shown on their home page
        return Response(TemporaryAccessSerializer(access).data, status=status.HTTP_201_CREATED)


class TemporaryAccessDetailView(APIView):
    permission_classes = [IsAdministrator]

    def patch(self, request, pk):
        access = administered_access(request, pk)
        serializer = TemporaryAccessSerializer(access, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        zone_changed = {"lat", "lon", "radius_km"} & set(data) and "voter_list" not in data
        if zone_changed:
            data = check_voter_list({
                "lat": data.get("lat", access.lat), "lon": data.get("lon", access.lon),
                "radius_km": data.get("radius_km", access.radius_km), **data,
            })
        for field, value in data.items():
            setattr(access, field, value)
        access.save()
        return Response(TemporaryAccessSerializer(access).data)

    def delete(self, request, pk):
        administered_access(request, pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
