"""Administrative boundary of a city (OpenStreetMap, through Nominatim): for an organization working on its city
only (`Organization.radius_km` = None), and to show that area on the map when choosing it."""
import json
import logging

from django.conf import settings
from django.contrib.gis.geos import GEOSException, GEOSGeometry, MultiPolygon, Point
from django.core.cache import cache
from geopy.exc import GeopyError
from geopy.geocoders import Nominatim


log = logging.getLogger(__name__)


class BoundaryUnavailable(Exception):
    """Nominatim did not answer: retry later."""


def _geocoder(country_code: str) -> Nominatim:
    """NOMINATIM_DOMAIN when set, else the public server (not the per-country ones of the imports: their
    boundaries are not guaranteed). A few requests only, when choosing an area, cached a week."""
    domain = settings.NOMINATIM_DOMAIN or None
    kwargs = {"user_agent": settings.NOMINATIM_USER_AGENT, "timeout": 15}
    if domain:
        kwargs["domain"] = domain
    return Nominatim(**kwargs)


def city_boundary(name: str, country_code: str, lat: float | None, lon: float | None) -> MultiPolygon | None:
    """The city's area (MultiPolygon, SRID 4326), or None if OpenStreetMap has no boundary for it.

    Among the settlements found for the name, the one containing the city's point (picked in the city search)."""
    name = " ".join((name or "").split())
    if not name:
        return None
    key = f"city-boundary:{country_code}:{name.lower()}:{lat and round(lat, 3)}:{lon and round(lon, 3)}"
    cached = cache.get(key)
    if cached is not None:
        return GEOSGeometry(cached) if cached else None
    try:
        results = _geocoder(country_code).geocode(
            name,
            exactly_one=False,
            limit=5,
            country_codes=[country_code.lower()] if country_code else None,
            featuretype="settlement",
            geometry="geojson",
        ) or []
    except GeopyError as exc:
        raise BoundaryUnavailable(str(exc)) from exc
    point = Point(lon, lat, srid=4326) if lat is not None and lon is not None else None
    found = None
    for result in results:
        geojson = (result.raw or {}).get("geojson") or {}
        if geojson.get("type") not in ("Polygon", "MultiPolygon"):
            continue
        try:
            geometry = GEOSGeometry(json.dumps(geojson), srid=4326)
        except (GEOSException, ValueError):
            continue
        if point is None or geometry.covers(point):
            found = geometry.simplify(0.0003, preserve_topology=True)  # ~30 m: lighter to store and draw
            if found.geom_type == "Polygon":
                found = MultiPolygon(found, srid=4326)
            found.srid = 4326
            break
    cache.set(key, found.ewkt if found else "", 60 * 60 * 24 * 7)
    return found


CITY_ONLY_ERRORS = {
    "missing": "OpenStreetMap n'a pas les limites de cette ville : choisis plutôt un rayon.",
    "unavailable": "Impossible de récupérer les limites de la ville pour l'instant : réessaie, ou choisis un rayon.",
}


def boundary_for(name: str, country_code: str, lat, lon) -> tuple[MultiPolygon | None, str | None]:
    """(boundary, None), or (None, message to show) when the city only cannot be used."""
    try:
        boundary = city_boundary(name, country_code, lat, lon)
    except BoundaryUnavailable:
        log.warning("City boundary of %s (%s) unavailable", name, country_code)
        return None, CITY_ONLY_ERRORS["unavailable"]
    return (boundary, None) if boundary is not None else (None, CITY_ONLY_ERRORS["missing"])
