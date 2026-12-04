"""Owner of polling districts: an organization (its zones), or a city without organization on a LEC (`ZoneCity`).

Both carry the same score settings (`score_weights`, reference party, social indicator) and a `voter_list_id`, so
the district services (import, census, score, progress) take either.
"""
from accounts.models import Organization

from ..models import District, ZoneCity

Owner = Organization | ZoneCity


def owner_column(owner: Owner) -> str:
    """Column of `District` (and `DistrictImport`) pointing to the owner, for raw SQL."""
    return "organization_id" if isinstance(owner, Organization) else "zone_city_id"


def owner_filter(owner: Owner) -> dict:
    return {"organization": owner} if isinstance(owner, Organization) else {"zone_city": owner}


def owner_districts(owner: Owner):
    return District.objects.filter(**owner_filter(owner))
