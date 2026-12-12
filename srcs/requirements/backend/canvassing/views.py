from collections import Counter
from datetime import timedelta

from django.contrib.gis.geos import Polygon
from django.db.models import BooleanField, Count, OuterRef, Q, Subquery
from django.db.models.expressions import RawSQL
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.manage_views import administered_voter_list
from accounts.models import Circonscription, Organization, Role, User
from accounts.permissions import IsAdministrator, IsCanvasser, IsSiteAdmin

from .models import (
    SUCCESS_RESULTS,
    Address,
    District,
    DistrictImport,
    Election,
    Status,
    Tour,
    TourStop,
    Visit,
    VisitResult,
    ZoneCity,
    ZoneRecommendation,
)
from .serializers import (
    CreateTourSerializer,
    NearbySerializer,
    ResultSerializer,
    StopsResultSerializer,
    FreeTourPreviewSerializer,
    address_to_dict,
    short_name,
    district_to_dict,
    with_outline,
    tour_to_dict,
)
from .services import bot_history, packs
from .services import districts as district_service
from .services import elections as election_service
from .services import scoring
from .services import social as social_service
from .services.scope import access_districts, organization_addresses, user_addresses
from .services import tours as tour_service
from .services.geo import bbox_around

NEARBY_LIMIT = 3000
TOP_AREAS = 10
AREAS_RADII_KM = (1, 3, 5, 10)  # "Tournée préparée": best zones around the militant, radius picked in the app
AREAS_DEFAULT_RADIUS_KM = 3
SOCIAL_MAX_BYTES = 20 * 1024 * 1024  # nginx's limit


def error(message: str, status_code: int = status.HTTP_400_BAD_REQUEST, **extra) -> Response:
    return Response({"detail": message, **extra}, status=status_code)


class CanvasserView(APIView):
    permission_classes = [IsCanvasser]

    def handle_exception(self, exc):
        if isinstance(exc, tour_service.TourError):
            return error(exc.message, exc.status_code, **exc.extra)
        return super().handle_exception(exc)


# --------------------------------------------------------------------------- tours


class TourListView(CanvasserView):
    def post(self, request):
        """Prepare a tour (draft): select and order addresses, compute the route."""
        tour_service.expire_stale_tours()
        serializer = CreateTourSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        if data["kind"] == Tour.Kind.FREE:
            tour = tour_service.prepare_free_tour(request.user, data["start"], data["end"], data["radius_km"])
        else:
            area = get_object_or_404(District, pk=data["area_id"])
            # Their organization's zones, or those of the city of a running temporary access.
            if area.organization_id != request.user.organization_id and area.id not in {
                pk for _, ids in access_districts(request.user) for pk in ids
            }:
                raise Http404
            tour = tour_service.prepare_predefined_tour(request.user, area, data["start"])
            # The zone recommended to them is being done: off their home page.
            ZoneRecommendation.objects.filter(user=request.user, district=area).delete()
        return Response(tour_to_dict(tour), status=status.HTTP_201_CREATED)


TOUR_HISTORY_PAGE = 30


def tour_history_row(tour) -> dict:
    results = {r.value: getattr(tour, f"n_{r.value}") for r in VisitResult}
    return {
        "id": tour.id,
        "kind": tour.kind,
        "status": tour.status,
        "started_at": tour.started_at or tour.created_at,
        "ended_at": tour.ended_at,
        "user": {"id": tour.user_id, "name": tour.user.display_name},
        "organization": {"code": tour.organization.code, "name": tour.organization.name},
        "area": tour.area.name if tour.area_id else None,
        "city": tour.city or "",
        "n_stops": tour.n_stops,
        "doors": sum(results.values()),
        "success": sum(results[r.value] for r in SUCCESS_RESULTS),
        "results": results,
        "distance_m": tour.route_distance_m,
        "election": tour.election_name,
    }


class TourHistoryView(APIView):
    """Tours done (started), newest first, TOUR_HISTORY_PAGE at a time, with the outings of the old Telegram bot
    (`services/bot_history.py`, kind "bot") among them.

    ?scope=mine (default): the user's own tours. ?scope=all: every tour of the site (site admins only).
    ?offset=: "<web tours>,<bot outings>" already shown (the `next_offset` of the previous page).
    ?page=N (from 1): that page instead, with `page` and `pages` (the admin tab's page numbers).
    """

    def get(self, request):
        user = request.user
        scope = request.query_params.get("scope", "mine")
        if not user.is_authenticated or not (user.can_canvass or user.is_administrator):
            raise PermissionDenied
        if scope == "all" and not user.is_administrator:
            raise PermissionDenied("Réservé aux administrateur·rices du site.")
        try:
            parts = [max(0, int(p)) for p in str(request.query_params.get("offset", "0")).split(",")]
        except ValueError:
            parts = [0]
        tour_offset, bot_offset = (parts + [0])[:2]
        try:
            page = max(1, int(request.query_params["page"])) if "page" in request.query_params else None
        except ValueError:
            page = 1
        if page is not None:  # the rows before that page are merged from the start, then dropped
            tour_offset = bot_offset = 0

        queryset = Tour.objects.exclude(status=Tour.TourStatus.DRAFT)
        visits = bot_history.bot_visits()
        if scope != "all":
            queryset = queryset.filter(user=user)
            visits = visits.filter(user=user)
        else:
            # Site admins: the tours of the constituency of the page (/circo<number>/).
            circonscription = Circonscription.from_request(request)
            if circonscription is not None:
                queryset = queryset.filter(organization__circonscription=circonscription)
                lists = Organization.objects.filter(circonscription=circonscription).values("voter_list_id")
                visits = visits.filter(address__voter_list_id__in=lists)
        wanted = TOUR_HISTORY_PAGE * (page or 1)  # rows to merge
        first_city = TourStop.objects.filter(tour=OuterRef("pk")).order_by("position").values("address__city")[:1]
        # The election its doors were knocked for (none knocked: none).
        election = Visit.objects.filter(tour=OuterRef("pk"), election__isnull=False).order_by("id").values("election__name")[:1]
        counts = {r.value: Count("stops", filter=Q(stops__result=r.value)) for r in VisitResult}
        tours = [
            tour_history_row(tour)
            for tour in queryset.select_related("user", "organization", "area")
            .annotate(
                n_stops=Count("stops"),
                city=Subquery(first_city),
                election_name=Subquery(election),
                **{f"n_{k}": v for k, v in counts.items()},
            )
            .order_by("-started_at", "-created_at")[tour_offset : tour_offset + wanted + 1]
        ]
        all_outings = bot_history.outings(visits)
        outings = all_outings[bot_offset : bot_offset + wanted + 1]

        # Merge both lists, newest first.
        rows, i, j = [], 0, 0
        while len(rows) < wanted and (i < len(tours) or j < len(outings)):
            if j >= len(outings) or (i < len(tours) and tours[i]["started_at"] >= outings[j]["started_at"]):
                rows.append(tours[i])
                i += 1
            else:
                rows.append(outings[j])
                j += 1
        has_more = i < len(tours) or j < len(outings)
        if page is not None:
            total = queryset.count() + len(all_outings)
            return Response(
                {
                    "tours": rows[(page - 1) * TOUR_HISTORY_PAGE :],
                    "next_offset": None,
                    "page": page,
                    "pages": max(1, -(-total // TOUR_HISTORY_PAGE)),
                }
            )
        next_offset = f"{tour_offset + i},{bot_offset + j}" if has_more else None
        return Response({"tours": rows, "next_offset": next_offset})


class FreeTourPreviewView(CanvasserView):
    def post(self, request):
        """Corridor shown on the map while choosing the radius of a free tour."""
        serializer = FreeTourPreviewSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        return Response(tour_service.preview_free_tour(request.user, data["start"], data["end"], data["radius_km"]))


class CurrentTourView(CanvasserView):
    def get(self, request):
        tour_service.expire_stale_tours()
        tour = tour_service.current_tour(request.user)
        return Response(tour_to_dict(tour) if tour else None)


class TourMixin:
    def get_tour(self, request, pk) -> Tour:
        return get_object_or_404(Tour.objects.select_related("area"), pk=pk, user=request.user)


class TourDetailView(TourMixin, CanvasserView):
    def get(self, request, pk):
        return Response(tour_to_dict(self.get_tour(request, pk)))

    def delete(self, request, pk):
        """Cancel a draft, or a started tour where no door was knocked yet (nothing is recorded)."""
        tour = self.get_tour(request, pk)
        if tour.status == Tour.TourStatus.COMPLETED:
            return error("Cette tournée est déjà terminée.", status.HTTP_409_CONFLICT)
        tour_service.discard_tour(tour)
        return Response(status=status.HTTP_204_NO_CONTENT)


class TourStartView(TourMixin, CanvasserView):
    def post(self, request, pk):
        tour = tour_service.start_tour(self.get_tour(request, pk))
        return Response(tour_to_dict(tour))


class TourFinishView(TourMixin, CanvasserView):
    def post(self, request, pk):
        tour = tour_service.finish_tour(self.get_tour(request, pk))
        return Response(tour_to_dict(tour))


class StopResultView(TourMixin, CanvasserView):
    def post(self, request, pk, stop_id):
        tour = self.get_tour(request, pk)
        stop = get_object_or_404(tour.stops.select_related("address"), pk=stop_id)
        serializer = ResultSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        tour_service.record_stop_result(
            tour, stop, serializer.validated_data["result"], serializer.validated_data["absent_detail"]
        )
        return Response(tour_to_dict(tour))


class StopsResultView(TourMixin, CanvasserView):
    def post(self, request, pk):
        """Same feedback for several people at once (everyone selected at one address)."""
        tour = self.get_tour(request, pk)
        serializer = StopsResultSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        ids = set(serializer.validated_data["stop_ids"])
        stops = list(tour.stops.select_related("address").filter(id__in=ids))
        if len(stops) != len(ids):
            return error("Certaines personnes ne font pas partie de cette tournée.", status.HTTP_404_NOT_FOUND)
        tour_service.record_stop_results(
            tour, stops, serializer.validated_data["result"], serializer.validated_data["absent_detail"]
        )
        return Response(tour_to_dict(tour))

    def delete(self, request, pk):
        """Remove the feedback of these people (tapped again on the selected one): to visit again."""
        tour = self.get_tour(request, pk)
        ids = {int(i) for i in request.query_params.get("stop_ids", "").split(",") if i.strip().isdigit()}
        stops = list(tour.stops.filter(id__in=ids))
        if not ids or len(stops) != len(ids):
            return error("Certaines personnes ne font pas partie de cette tournée.", status.HTTP_404_NOT_FOUND)
        tour_service.clear_stop_results(tour, stops)
        return Response(tour_to_dict(tour))


# --------------------------------------------------------------------------- areas & addresses


def point_param(request) -> tuple[float, float] | None:
    """(lat, lon) from the query string, or None when missing or invalid."""
    try:
        lat, lon = float(request.query_params["lat"]), float(request.query_params["lon"])
    except (KeyError, ValueError):
        return None
    return (lat, lon) if -90 <= lat <= 90 and -180 <= lon <= 180 else None


class AreaListView(CanvasserView):
    """Best polling districts of the user's organization (by score) that still have addresses to visit, plus those
    of the cities of their running temporary accesses (zones of the organizations there).

    ?lat=&lon=: only the districts within ?radius_km= (one of AREAS_RADII_KM) of that position.
    """

    def get(self, request):
        progress = district_service.progress(request.user.organization)
        for owner, district_ids in access_districts(request.user):
            progress.update(district_service.progress(owner, district_ids))
        candidates = [pk for pk, p in progress.items() if p["to_visit"] > 0]
        queryset = District.objects.filter(id__in=candidates)
        position = point_param(request)
        if position:
            lat, lon = position
            try:
                radius_km = int(request.query_params.get("radius_km", AREAS_DEFAULT_RADIUS_KM))
            except ValueError:
                radius_km = AREAS_DEFAULT_RADIUS_KM
            if radius_km not in AREAS_RADII_KM:
                radius_km = AREAS_DEFAULT_RADIUS_KM
            bbox = Polygon.from_bbox(bbox_around([(lat, lon)], radius_km))
            queryset = (
                queryset.filter(geometry__bboverlaps=bbox)
                .alias(
                    near=RawSQL(
                        "ST_DWithin(geometry::geography, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography, %s)",
                        (lon, lat, radius_km * 1000),
                        output_field=BooleanField(),
                    )
                )
                .filter(near=True)
            )
        districts = list(with_outline(queryset).order_by("-score")[:TOP_AREAS])
        # ?zone=<id>: a district picked on the zones map (responsables), even outside the top list.
        zone = request.query_params.get("zone")
        if zone and zone.isdigit() and int(zone) in candidates and all(d.id != int(zone) for d in districts):
            districts.insert(0, with_outline(District.objects.filter(id=int(zone))).get())
        return Response(
            [
                {
                    **district_to_dict(d, n_to_visit=progress[d.id]["to_visit"], done_pct=progress[d.id]["done_pct"]),
                    "n_total": progress[d.id]["total"],
                    "n_done": progress[d.id]["done"],
                }
                for d in districts
            ]
        )


class DistrictManagerView(CanvasserView):
    """Polling districts of the current organization: map, details, import, score weights (responsables)."""

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if not (request.user.can_manage_organization or request.user.is_administrator):
            raise PermissionDenied("Réservé aux responsables de l'organisation.")
        if request.user.organization_id is None:
            raise PermissionDenied("Choisis d'abord une organisation.")

    @property
    def organization(self):
        return self.request.user.organization



def progress_election(election: Election | None) -> dict:
    """The zones' progress is the one of the current election (chosen by the site admins)."""
    return {"progress_election": election.name if election else None}


class ManageDistrictListView(DistrictManagerView):
    def get(self, request):
        organization = self.organization
        election = Election.current()
        progress = district_service.progress(organization, election=election)
        districts = with_outline(District.objects.filter(organization=organization))
        first = District.objects.filter(organization=organization).only("election").first()
        return Response(
            {
                "election": first.election if first else "",
                "districts": [
                    {
                        **district_to_dict(d, done_pct=(p := progress.get(d.id, district_service.EMPTY_PROGRESS))["done_pct"]),
                        # Map labels in "% fait" mode: French voters of the election, and how many are done.
                        "n_total": p["total"],
                        "n_done": p["done"],
                    }
                    for d in districts
                ],
                "weights": scoring.weights_of(organization),
                "criteria": [{"key": c.key, "label": c.label} for c in scoring.criteria_for(organization)],
                **reference_party_to_dict(organization),
                "import": import_to_dict(last_import(organization)),
                "social_upload": social_service.upload_to_dict(organization),
                "packs": packs.catalog(organization),
                **progress_election(election),
            }
        )


class ManageDistrictDetailView(DistrictManagerView):
    def get(self, request, pk):
        district = get_object_or_404(District, pk=pk, organization_id=request.user.organization_id)
        election = Election.current()
        progress = district_service.progress(district.owner, [district.id], election=election).get(
            district.id, district_service.EMPTY_PROGRESS
        )
        return Response({**district_detail(district, progress), **progress_election(election)})


def party_options(organization) -> list[str]:
    """Parties found in the organization's results (to pick the reference party), most voted first."""
    from django.db import connection

    with connection.cursor() as cursor:
        cursor.execute(
            f"""
            SELECT p.key FROM {District._meta.db_table} d, jsonb_each_text(d.parties) p
            WHERE d.organization_id = %s
            GROUP BY p.key ORDER BY SUM(NULLIF(p.value, '')::float) DESC NULLS LAST
            """,
            [organization.id],
        )
        return [row[0] for row in cursor.fetchall()]


def reference_party_to_dict(organization) -> dict:
    return {
        "reference_party": organization.reference_party,
        "reference_party_columns": organization.reference_party_columns or [],
        "party_options": party_options(organization),
        "social_label": organization.social_label,
        "social_higher_is_poorer": organization.social_higher_is_poorer,
    }


def district_detail(d: District, progress: dict) -> dict:
    def pct(num, den):
        return round(100 * num / den, 1) if num is not None and den else None

    parties = sorted(d.parties.items(), key=lambda kv: -kv[1])
    # Same figures as in the score: the French voters of the list (density, ages), never the city's population.
    french = scoring.french_stats(d.owner, [d.id]).get(d.id)
    density = (french.count if french else 0) / d.area_km2 if d.area_km2 else None
    return {
        **district_to_dict(d, done_pct=progress["done_pct"]),
        "election": d.election,
        "eligible": d.eligible,
        "voters": d.voters,
        "valid": d.valid,
        "reference_party": d.owner.reference_party,
        "reference_party_columns": d.owner.reference_party_columns or [],
        "reference_votes": d.reference_votes,
        "reference_pct": pct(d.reference_votes, d.valid),
        "turnout_pct": pct(d.voters, d.eligible),
        "parties": [{"name": name, "votes": votes, "pct": pct(votes, d.valid)} for name, votes in parties[:6]],
        "area_km2": round(d.area_km2, 3),
        "density": round(density) if density is not None else None,
        "share_18_29": french.share_18_29 if french else None,
        "share_65_plus": french.share_65_plus if french else None,
        "age_lfi_vote": french.age_lfi_vote if french else None,
        "social_label": d.owner.social_label,
        "social_value": d.social_value,
        "score_parts": [
            {"key": c.key, "label": c.label, **(d.score_parts.get(c.key) or {"value": None, "rank": None, "weight": 0})}
            for c in scoring.criteria_for(d.owner)
        ],
        "progress": progress,
        "ages": district_service.age_pyramid(d),
    }


STALE_IMPORT = timedelta(minutes=30)


def last_import(organization) -> DistrictImport | None:
    """Last zones import of an organization (or of a city without organization)."""
    from .services.owners import owner_filter

    job = DistrictImport.objects.filter(**owner_filter(organization)).first()
    if job and job.status == DistrictImport.ImportStatus.RUNNING and timezone.now() - job.created_at > STALE_IMPORT:
        job.status = DistrictImport.ImportStatus.FAILED
        job.message = "L'import a été interrompu (redémarrage du serveur ?). Relance-le."
        DistrictImport.objects.filter(pk=job.pk).update(status=job.status, message=job.message)
    return job


def import_to_dict(job: DistrictImport | None) -> dict | None:
    if job is None:
        return None
    return {
        "id": job.id,
        "source": job.source,
        "status": job.status,
        "message": job.message,
        "report": job.report,
        "created_at": job.created_at,
        "finished_at": job.finished_at,
    }


class DistrictImportView(DistrictManagerView):
    """GET: the last import (polled while it runs). POST {pack}: one-click import of a city (`services/packs.py`)."""

    def get(self, request):
        return Response(import_to_dict(last_import(self.organization)))

    def post(self, request):
        pack = request.data.get("pack") or request.data.get("preset")
        if pack not in packs.PACKS:
            return error("Pack inconnu.")
        job = self.new_job(pack)
        district_service.start_import(job)
        return Response(import_to_dict(job), status=status.HTTP_202_ACCEPTED)

    def new_job(self, source: str) -> DistrictImport:
        running = last_import(self.organization)
        if running and running.status == DistrictImport.ImportStatus.RUNNING:
            raise tour_service.TourError("Un import est déjà en cours.", status.HTTP_409_CONFLICT)
        return DistrictImport.objects.create(organization=self.organization, user=self.request.user, source=source)


class SocialIndicatorView(DistrictManagerView):
    """POST a social indicator file (GeoJSON, one format for every city: see `services/social.py`)."""

    parser_classes = [MultiPartParser]

    def post(self, request):
        upload = request.FILES.get("file")
        if upload is None:
            return error("Choisis le fichier de l'indicateur social (.geojson).")
        if upload.size > SOCIAL_MAX_BYTES:
            return error("Le fichier ne doit pas dépasser 20 Mo.")
        running = last_import(self.organization)
        if running and running.status == DistrictImport.ImportStatus.RUNNING:
            return error("Un import des zones est en cours : réessaie quand il est terminé.", status.HTTP_409_CONFLICT)
        try:
            report = social_service.import_file(self.organization, upload.read(), upload.name)
        except social_service.SocialFileError as exc:
            return error(str(exc))
        return Response(report)


class ScoreWeightsView(DistrictManagerView):
    def get(self, request):
        return Response(scoring.weights_of(self.organization))

    def put(self, request):
        """Weights, and optionally the reference party: {reference_party_columns: [...], reference_party: "…"}."""
        data = request.data if isinstance(request.data, dict) else {}
        try:
            weights = scoring.clean_weights(data.get("weights", data))
        except ValueError as exc:
            return error(str(exc))
        organization = self.organization
        organization.score_weights = weights
        fields = ["score_weights"]
        if "reference_party_columns" in data:
            options = set(party_options(organization))
            columns = [str(c) for c in (data.get("reference_party_columns") or []) if str(c) in options]
            if not columns:
                return error("Choisis au moins un parti de référence parmi les résultats importés.")
            organization.reference_party_columns = columns
            organization.reference_party = (str(data.get("reference_party") or "").strip() or " + ".join(columns))[:128]
            fields += ["reference_party_columns", "reference_party"]
        organization.save(update_fields=fields)
        scoring.rescore_organization(organization)
        return Response({"weights": weights, **reference_party_to_dict(organization)})


class NearbyAddressesView(CanvasserView):
    def get(self, request):
        """Addresses still to visit around a point (the bot's /adresses_alentours): dots on the map only, never the
        street address or the names (any militant can query any point)."""
        serializer = NearbySerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        lat, lon, radius_km = (serializer.validated_data[k] for k in ("lat", "lon", "radius_km"))
        bbox = Polygon.from_bbox(bbox_around([(lat, lon)], radius_km))
        qs = (
            user_addresses(request.user)
            .available()
            .filter(location__within=bbox)
            .alias(
                near=RawSQL(
                    "ST_DWithin(location::geography, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography, %s)",
                    (lon, lat, radius_km * 1000),
                    output_field=BooleanField(),
                )
            )
            .filter(near=True)
        )
        total = qs.count()
        addresses = [{"id": a.id, "lat": a.location.y, "lon": a.location.x} for a in qs.only("id", "location")[:NEARBY_LIMIT]]
        return Response({"total": total, "truncated": total > len(addresses), "addresses": addresses})


# --------------------------------------------------------------------------- stats


_ALL_VISITS = object()


def ranked_members(queryset, election=_ALL_VISITS):
    """Members with their number of doors knocked (= feedbacks given) and successes, best first.
    With `election`, only the visits of that election count (None: visits without election)."""
    visits = Q() if election is _ALL_VISITS else Q(visits__election=election)
    return queryset.annotate(
        doors=Count("visits", filter=visits),
        successes=Count("visits", filter=visits & Q(visits__result__in=[r.value for r in SUCCESS_RESULTS])),
    ).order_by("-doors", "-successes", "first_name", "email")


def organization_members_all():
    """Approved members of every organization (site admins excluded)."""
    return User.objects.filter(organization__isnull=False, is_active=True, is_approved=True, is_superuser=False).exclude(
        role=Role.ADMIN
    )


def organization_members(organization_id):
    """Approved members of an organization (site admins only visit organizations: not ranked)."""
    return User.objects.filter(organization_id=organization_id, is_active=True, is_approved=True, is_superuser=False).exclude(
        role=Role.ADMIN
    )


class MyStatsView(CanvasserView):
    def get(self, request):
        counts = dict(
            Visit.objects.filter(user=request.user).values_list("result").annotate(n=Count("id")).order_by()
        )
        by_result = {r.value: counts.get(r.value, 0) for r in VisitResult}
        total_visits = sum(by_result.values())

        # Rank in the organization by doors knocked (ties share the same rank).
        doors = list(
            ranked_members(organization_members(request.user.organization_id).exclude(pk=request.user.pk)).values_list(
                "doors", flat=True
            )
        )
        rank = 1 + sum(1 for n in doors if n > total_visits)
        return Response(
            {
                "total_success": sum(by_result[r.value] for r in SUCCESS_RESULTS),
                "total_visits": total_visits,
                "by_result": by_result,
                "tours_completed": Tour.objects.filter(user=request.user, status=Tour.TourStatus.COMPLETED).count(),
                "rank": rank,
                "ranked_members": len(doors) + 1,
            }
        )


LEADERBOARD_SIZE = 100


def with_ranks(rows: list[dict]) -> list[dict]:
    """Competition ranking on "doors" (rows already sorted best first): ties share the same rank."""
    for i, row in enumerate(rows):
        row["rank"] = rows[i - 1]["rank"] if i and rows[i - 1]["doors"] == row["doors"] else i + 1
    return rows


def top_and_me(rows: list[dict], is_me) -> list[dict]:
    """The first LEADERBOARD_SIZE rows, plus the user's own row if they are further down."""
    top = rows[:LEADERBOARD_SIZE]
    if not any(is_me(r) for r in top):
        top += [r for r in rows[LEADERBOARD_SIZE:] if is_me(r)]
    return top


class LeaderboardView(CanvasserView):
    """Doors knocked for the current election: `scope=group` (my organization), `all` (every militant),
    `organizations` (organizations)."""

    def get(self, request):
        user = request.user
        scope = request.query_params.get("scope", "group")
        election = Election.current()
        election_name = election.name if election else None

        if scope == "organizations":
            from accounts.models import Organization

            # A door counts for the organization of the militant who knocked it, wherever it is (a temporary access
            # in another GA's city included). Doors of nobody's member (old bot, account gone): the GA of the place.
            orgs = list(Organization.objects.all())
            visits = Visit.objects.filter(election=election)
            by_member = dict(
                visits.filter(user__organization__isnull=False)
                .values_list("user__organization_id")
                .annotate(n=Count("id"))
                .order_by()
            )
            orphans = visits.filter(Q(user__isnull=True) | Q(user__organization__isnull=True))
            for o in orgs:
                o.doors = by_member.get(o.id, 0) + orphans.filter(
                    address_id__in=organization_addresses(o, Address.all_objects.all()).values("id")
                ).count()
            orgs.sort(key=lambda o: (-o.doors, o.name))
            # Every approved member of the organization, its admins included (the person ranking leaves them out).
            members = dict(
                User.objects.filter(organization__isnull=False, is_active=True, is_approved=True)
                .values_list("organization_id")
                .annotate(n=Count("id"))
                .order_by()
            )
            rows = with_ranks(
                [
                    {
                        "id": o.id,
                        "name": o.name,
                        "city": o.city,
                        "logo_url": o.logo_url,
                        "members": members.get(o.id, 0),
                        "doors": o.doors,
                        "is_me": o.id == user.organization_id,
                    }
                    for o in orgs
                ]
            )
            return Response({"scope": scope, "election": election_name, "rows": top_and_me(rows, lambda r: r["is_me"])})

        members = organization_members_all() if scope == "all" else organization_members(user.organization_id)
        rows = with_ranks(
            [
                {
                    "id": m.id,
                    "name": short_name(m),
                    "organization": m.organization.name,
                    "doors": m.doors,
                    "is_me": m.id == user.id,
                }
                for m in ranked_members(members.select_related("organization"), election=election)
            ]
        )
        return Response(
            {
                "scope": "all" if scope == "all" else "group",
                "election": election_name,
                "rows": top_and_me(rows, lambda r: r["is_me"]),
            }
        )


class OrganizationOverviewView(CanvasserView):
    def get(self, request):
        """Progress of the whole organization (shown on the home page)."""
        organization = request.user.organization
        counts = dict(
            organization_addresses(organization)
            .values_list("status")
            .annotate(n=Count("id"))
            .order_by()
        )
        # Every door knocked by anyone in the organization for the current election
        # (one feedback = one door, "absent" included).
        election = Election.current()
        visits = dict(
            Visit.objects.filter(
                address_id__in=organization_addresses(organization, Address.all_objects.all()).values("id"),
                election=election,
            )
            .values_list("result")
            .annotate(n=Count("id"))
            .order_by()
        )
        return Response(
            {
                "total": sum(counts.values()),
                "by_status": {s.name.lower(): counts.get(s.value, 0) for s in Status},
                "doors_knocked": sum(visits.values()),
                "doors_by_result": {r.value: visits.get(r.value, 0) for r in VisitResult},
                "election": election.name if election else None,
            }
        )


OVERVIEW_POINTS_LIMIT = 5000


class CirconscriptionOverviewView(APIView):
    """Administration → Général: progress of the canvassing of the constituency of the page (/circo<number>/) for
    the current election. Its addresses are those of the LECs its organizations depend on; the map gets the doors
    knocked (positions and result only, the latest first)."""

    permission_classes = [IsAdministrator]

    def get(self, request):
        circonscription = Circonscription.from_request(request)
        organizations = Organization.objects.filter(circonscription=circonscription)
        lists = organizations.exclude(voter_list__isnull=True).values("voter_list_id")
        addresses = Address.objects.filter(voter_list_id__in=lists)
        counts = dict(addresses.values_list("status").annotate(n=Count("id")).order_by())
        election = Election.current()
        visits = Visit.objects.filter(address__voter_list_id__in=lists, election=election) if election else Visit.objects.none()
        by_result = dict(visits.values_list("result").annotate(n=Count("id")).order_by())
        since = timezone.now() - timedelta(days=7)
        points = [
            [round(v.address.location.y, 5), round(v.address.location.x, 5), v.result]
            for v in visits.select_related("address").only("result", "address__location").order_by("-created_at")[
                :OVERVIEW_POINTS_LIMIT
            ]
        ]
        return Response(
            {
                "circonscription": circonscription.number if circonscription else None,
                "election": election.name if election else None,
                "n_organizations": organizations.count(),
                "addresses": sum(counts.values()),
                "to_visit": counts.get(Status.TO_VISIT, 0),
                "doors_knocked": sum(by_result.values()),
                "doors_by_result": {r.value: by_result.get(r.value, 0) for r in VisitResult},
                "doors_last_week": visits.filter(created_at__gte=since).count(),
                "militants": visits.exclude(user__isnull=True).values("user_id").distinct().count(),
                "points": points,
                "truncated": len(points) < sum(by_result.values()),
            }
        )


# --------------------------------------------------------------------------- site administration (elections)


def election_to_dict(election: Election, n_visits: int = 0) -> dict:
    return {
        "id": election.id,
        "name": election.name,
        "is_current": election.is_current,
        "created_at": election.created_at,
        "started_at": election.started_at,
        "n_visits": n_visits,
    }


class SiteElectionListView(APIView):
    """Elections of the whole site: list (every administrator), create (site admins only: one election for every
    constituency)."""

    def get_permissions(self):
        return [IsAdministrator() if self.request.method == "GET" else IsSiteAdmin()]

    def get(self, request):
        elections = Election.objects.annotate(n_visits=Count("visits"))
        return Response(
            {
                "elections": [election_to_dict(e, e.n_visits) for e in elections],
                # Addresses that would go back to "to visit" if another election became current.
                "to_reset": election_service.addresses_to_reset().count(),
            }
        )

    def post(self, request):
        name = " ".join(str(request.data.get("name") or "").split())[:128]
        if not name:
            return error("Donne un nom à l'élection (ex. « Élection présidentielle 2027 »).")
        if Election.objects.filter(name__iexact=name).exists():
            return error("Une élection porte déjà ce nom.")
        return Response(election_to_dict(Election.objects.create(name=name)), status=status.HTTP_201_CREATED)


class SiteElectionDetailView(APIView):
    permission_classes = [IsSiteAdmin]

    def patch(self, request, pk):
        election = get_object_or_404(Election, pk=pk)
        name = " ".join(str(request.data.get("name") or "").split())[:128]
        if not name:
            return error("Donne un nom à l'élection.")
        if Election.objects.filter(name__iexact=name).exclude(pk=pk).exists():
            return error("Une élection porte déjà ce nom.")
        election.name = name
        election.save(update_fields=["name"])
        return Response(election_to_dict(election, election.visits.count()))

    def delete(self, request, pk):
        election = get_object_or_404(Election, pk=pk)
        if election.is_current:
            return error("C'est l'élection en cours : choisis-en une autre avant de la supprimer.")
        if election.visits.exists():
            return error("Des portes ont déjà été frappées pour cette élection : elle ne peut plus être supprimée.")
        election.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class SiteElectionActivateView(APIView):
    """Make an election the current one for the whole site (starts the canvassing over)."""

    permission_classes = [IsSiteAdmin]

    def post(self, request, pk):
        election = get_object_or_404(Election, pk=pk)
        reset = election_service.set_current(election)
        return Response({**election_to_dict(election, election.visits.count()), "reset": reset})


# --------------------------------------------------------------------------- zones of cities without organization


def zone_city_to_dict(city: ZoneCity) -> dict:
    first = city.districts.only("election").first()
    pack = packs.PACKS.get(city.pack)
    return {
        "id": city.id,
        "city": city.city,
        "pack": city.pack,
        "pack_label": pack.to_dict()["label"] if pack else city.pack,
        "level": pack.level if pack else "",
        "election": first.election if first else "",
        "n_districts": city.districts.count(),
        "import": import_to_dict(last_import(city)),
    }


class ZoneCityListView(APIView):
    """Site admins: zones of cities without organization on a LEC (for the temporary accesses there).
    GET: those cities and the packs; POST {pack}: import (or re-import) a city pack on the LEC."""

    permission_classes = [IsAdministrator]

    def get(self, request, pk):
        from accounts.models import VoterList

        from accounts.models import Organization

        voter_list = administered_voter_list(request, pk)
        # Only the cities without a GA: those with one have their own zones (the GA's).
        with_ga = {
            packs.nearest(lat, lon)
            for lat, lon in Organization.objects.filter(city_lat__isnull=False).values_list("city_lat", "city_lon")
        }
        return Response(
            {
                "cities": [zone_city_to_dict(c) for c in voter_list.zone_cities.all()],
                "packs": sorted((p.to_dict() for p in packs.PACKS.values() if p.key not in with_ga), key=lambda p: p["city"]),
            }
        )

    def post(self, request, pk):
        from accounts.models import VoterList

        voter_list = administered_voter_list(request, pk)
        pack = packs.PACKS.get(request.data.get("pack") or "")
        if pack is None:
            return error("Pack inconnu.")
        city, _ = ZoneCity.objects.get_or_create(
            voter_list=voter_list,
            pack=pack.key,
            defaults={"city": pack.city, "city_lat": pack.lat, "city_lon": pack.lon, "country_code": pack.country},
        )
        running = last_import(city)
        if running and running.status == DistrictImport.ImportStatus.RUNNING:
            return error("Un import est déjà en cours pour cette ville.", status.HTTP_409_CONFLICT)
        job = DistrictImport.objects.create(zone_city=city, user=request.user, source=pack.key)
        district_service.start_import(job)
        return Response(zone_city_to_dict(city), status=status.HTTP_202_ACCEPTED)


class ZoneCityDetailView(APIView):
    permission_classes = [IsAdministrator]

    def delete(self, request, pk):
        city = get_object_or_404(ZoneCity, pk=pk)
        administered_voter_list(request, city.voter_list_id)  # circo admins: only on a LEC of their constituency
        city.delete()  # its districts with it (the tours keep their stops)
        return Response(status=status.HTTP_204_NO_CONTENT)


# --------------------------------------------------------------------------- zones recommended to a militant


def recommendable_district(request, pk: int) -> District:
    """A zone of the responsable's own GA (the zones map shows only those)."""
    me = request.user
    if not (me.can_manage_organization or me.is_administrator):
        raise PermissionDenied("Réservé aux responsables du groupe d'action.")
    return get_object_or_404(District, pk=pk, organization_id=me.organization_id)


class ZoneRecommendView(CanvasserView):
    """The members of the GA a zone can be recommended to (GET), recommend it to one (POST {user_id}) or take the
    recommendation back (DELETE ?user_id=)."""

    def get(self, request, pk):
        district = recommendable_district(request, pk)
        # Recommended: still on their home page (for a day, see MyRecommendationsView).
        since = timezone.now() - timedelta(days=RECOMMENDATION_DAYS)
        recommended = set(district.recommendations.filter(created_at__gte=since).values_list("user_id", flat=True))
        members = (
            User.objects.filter(organization_id=request.user.organization_id, is_active=True, is_approved=True)
            .exclude(pk=request.user.pk)
            .order_by("first_name", "last_name", "email")
        )
        return Response(
            [{"id": m.id, "name": m.display_name, "role": m.effective_role, "recommended": m.id in recommended} for m in members]
        )

    def member(self, request):
        try:
            user_id = int(request.data.get("user_id") if request.method == "POST" else request.query_params.get("user_id"))
        except (TypeError, ValueError):
            raise ValidationError({"user_id": "Choisis un·e militant·e."})
        return get_object_or_404(
            User, pk=user_id, organization_id=request.user.organization_id, is_active=True, is_approved=True
        )

    def post(self, request, pk):
        district = recommendable_district(request, pk)
        member = self.member(request)
        ZoneRecommendation.objects.update_or_create(
            district=district, user=member, defaults={"recommended_by": request.user, "created_at": timezone.now()}
        )
        return Response(status=status.HTTP_204_NO_CONTENT)

    def delete(self, request, pk):
        district = recommendable_district(request, pk)
        ZoneRecommendation.objects.filter(district=district, user=self.member(request)).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


RECOMMENDATION_DAYS = 1


class MyRecommendationsView(CanvasserView):
    """The zones recommended to me (home page): for a day (RECOMMENDATION_DAYS), those of my GA still having
    addresses to visit. Preparing a tour there takes it off (see `TourListView`)."""

    def get(self, request):
        since = timezone.now() - timedelta(days=RECOMMENDATION_DAYS)
        recommendations = list(
            ZoneRecommendation.objects.filter(
                user=request.user, district__organization_id=request.user.organization_id, created_at__gte=since
            )
            .select_related("district", "recommended_by")
        )
        if not recommendations:
            return Response([])
        progress = district_service.progress(request.user.organization, [r.district_id for r in recommendations])
        return Response(
            [
                {
                    "id": r.id,
                    "zone": {"id": r.district_id, "name": r.district.name, "score": r.district.score},
                    "to_visit": progress[r.district_id]["to_visit"],
                    "recommended_by": r.recommended_by.display_name if r.recommended_by else None,
                    "created_at": r.created_at,
                }
                for r in recommendations
                if progress.get(r.district_id, {}).get("to_visit", 0) > 0
            ]
        )


class MyRecommendationDetailView(CanvasserView):
    def delete(self, request, pk):
        """Dismiss a zone recommended to me."""
        get_object_or_404(ZoneRecommendation, pk=pk, user=request.user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


STORY_POINTS_LIMIT = 2000


class TourHistoryPointsView(CanvasserView):
    """For the story of some of my tours (?ids=1,2,-345: a negative id is an outing of the old bot): the doors
    knocked, in the order of time, as [lat, lon, result], and the election they were knocked for."""

    def get(self, request):
        try:
            ids = [int(i) for i in (request.query_params.get("ids") or "").split(",") if i.strip()]
        except ValueError:
            raise ValidationError({"ids": "Identifiants invalides."})
        mine = Visit.objects.filter(user=request.user)
        visits = list(
            # In the order they were knocked (the story links them with a line).
            mine.filter(tour_id__in=[i for i in ids if i > 0])
            .order_by("created_at", "id")
            .values_list("address__location", "result", "created_at", "election__name")[:STORY_POINTS_LIMIT]
        )
        # An old bot outing: its first visit, and the next ones of the same person less than 2 hours apart.
        for outing in [-i for i in ids if i < 0]:
            first = mine.filter(pk=outing, tour__isnull=True).first()
            if first is None:
                continue
            previous = first.created_at
            for location, result, created_at, election in mine.filter(tour__isnull=True, created_at__gte=first.created_at).order_by(
                "created_at", "id"
            ).values_list("address__location", "result", "created_at", "election__name")[:STORY_POINTS_LIMIT]:
                if created_at - previous > bot_history.OUTING_GAP:
                    break
                visits.append((location, result, created_at, election))
                previous = created_at
        visits.sort(key=lambda v: v[2])  # tours and old bot outings together, in the order of time
        elections = Counter(v[3] for v in visits if v[3])
        return Response(
            {
                "points": [[round(p.y, 5), round(p.x, 5), result] for p, result, _, _ in visits if p is not None],
                "election": elections.most_common(1)[0][0] if elections else None,
            }
        )
