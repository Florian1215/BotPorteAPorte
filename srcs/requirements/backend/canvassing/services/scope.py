"""Which addresses an organization works on: those of its voter list (LEC) around its city.

Several organizations can share one list (e.g. Berlin and Leipzig, both on the Berlin consulate's list): the
addresses and their visits are shared, and each organization only sees the ones within `radius_km` of its city,
or, without a radius, the ones inside its city's boundary (`city_boundary`).

A member can also get a temporary access to a zone elsewhere (`TemporaryAccess`, given by a site admin): during
it, `user_addresses` adds that zone's addresses to their organization's.
"""
from django.contrib.gis.geos import Polygon
from django.db.models import BooleanField, Q, QuerySet
from django.db.models.expressions import RawSQL

from accounts.models import Organization, TemporaryAccess

from ..models import Address
from .geo import bbox_around


def organization_addresses(organization: Organization | None, queryset: QuerySet | None = None) -> QuerySet:
    """Addresses of the organization (active ones by default; pass `Address.all_objects.all()` for every one)."""
    queryset = Address.objects.all() if queryset is None else queryset
    if organization is None or organization.voter_list_id is None:
        return queryset.none()
    queryset = queryset.filter(voter_list_id=organization.voter_list_id)
    if organization.city_lat is None or organization.city_lon is None:
        return queryset  # no city: the whole list
    if organization.radius_km is None:  # the city only
        if organization.city_boundary is None:
            return queryset.none()
        return queryset.filter(location__within=organization.city_boundary)
    return within_radius(queryset, organization.city_lat, organization.city_lon, organization.radius_km)


def within_radius(queryset: QuerySet, lat: float, lon: float, radius_km: float) -> QuerySet:
    """Addresses of `queryset` less than `radius_km` from (lat, lon)."""
    return (
        queryset.filter(location__within=Polygon.from_bbox(bbox_around([(lat, lon)], radius_km)))
        .alias(
            in_radius=RawSQL(
                "ST_DWithin(location::geography, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography, %s)",
                (lon, lat, radius_km * 1000),
                output_field=BooleanField(),
            )
        )
        .filter(in_radius=True)
    )


def access_addresses(access: TemporaryAccess, queryset: QuerySet | None = None) -> QuerySet:
    """Addresses of a temporary access's zone."""
    queryset = Address.objects.all() if queryset is None else queryset
    return within_radius(queryset.filter(voter_list_id=access.voter_list_id), access.lat, access.lon, access.radius_km)


def user_addresses(user, queryset: QuerySet | None = None) -> QuerySet:
    """Addresses a member can canvass: their organization's, plus the zones of their running temporary accesses."""
    queryset = Address.objects.all() if queryset is None else queryset
    own = organization_addresses(user.organization, queryset)
    accesses = list(TemporaryAccess.active().filter(user=user))
    if not accesses:
        return own
    allowed = Q(id__in=own.values("id"))
    for access in accesses:
        allowed |= Q(id__in=access_addresses(access, queryset).values("id"))
    return queryset.filter(allowed)


# Same rule in raw SQL, for an address `a` and an organization `o` (accounts_organization).
ADDRESS_IN_ORGANIZATION_SQL = """
    a.voter_list_id = o.voter_list_id
    AND (
        o.city_lat IS NULL OR o.city_lon IS NULL
        OR (o.radius_km IS NULL AND ST_Within(a.location, o.city_boundary))
        OR ST_DWithin(a.location::geography, ST_SetSRID(ST_MakePoint(o.city_lon, o.city_lat), 4326)::geography, o.radius_km * 1000)
    )
"""


def access_districts(user) -> list[tuple[object, list[int]]]:
    """Polling districts the member can canvass through their running temporary accesses, with their owner: those
    on the access's LEC touching its zone, of other organizations or of cities without organization (`ZoneCity`),
    for the predefined tours. [(owner, district ids)]."""
    from ..models import District

    owners: dict[tuple[str, int], object] = {}
    ids: dict[tuple[str, int], set[int]] = {}
    for access in TemporaryAccess.active().filter(user=user):
        districts = (
            District.objects.filter(
                Q(organization__voter_list_id=access.voter_list_id) | Q(zone_city__voter_list_id=access.voter_list_id)
            )
            .exclude(organization_id=user.organization_id)
            .filter(geometry__bboverlaps=Polygon.from_bbox(bbox_around([(access.lat, access.lon)], access.radius_km)))
            .alias(
                near=RawSQL(
                    "ST_DWithin(geometry::geography, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography, %s)",
                    (access.lon, access.lat, access.radius_km * 1000),
                    output_field=BooleanField(),
                )
            )
            .filter(near=True)
            .select_related("organization", "zone_city")
            .only("id", "organization", "zone_city")
        )
        for district in districts:
            owner = district.owner
            k = (type(owner).__name__, owner.id)
            owners[k] = owner
            ids.setdefault(k, set()).add(district.id)
    return [(owners[k], sorted(ids[k])) for k in owners]
