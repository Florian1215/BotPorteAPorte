"""Outings of the old Telegram bot, rebuilt for the tour history.

The bot kept no tours: for each address, only its last visit (who, when, result), imported as a `Visit` with the
Telegram id of who made it and no tour. The visits of one person less than 2 hours apart are taken as one outing,
like the web tours grouped in the history.
"""
from collections import Counter
from datetime import timedelta

from ..models import SUCCESS_RESULTS, Visit, VisitResult

OUTING_GAP = timedelta(hours=2)


def bot_visits():
    """Visits imported from the bot: a Telegram author, no tour."""
    return Visit.objects.filter(tour__isnull=True, telegram_user_id__isnull=False)


def outings(visits) -> list[dict]:
    """History rows (like `TourHistoryView`'s), newest first, one per outing of the bot."""
    rows = (
        visits.select_related("user", "user__organization")
        .order_by("created_at", "id")
        .values_list(
            "id", "created_at", "result", "address__city", "telegram_user_id", "user_id", "user__first_name",
            "user__last_name", "user__email", "user__organization__code", "user__organization__name",
            "election__name",
        )
    )
    groups: list[list[tuple]] = []
    last_of: dict[int, list[tuple]] = {}  # each person's latest outing so far
    for row in rows:
        person = row[5] or -row[4]  # account, else the Telegram id of an account not linked yet
        group = last_of.get(person)
        if group is not None and row[1] - group[-1][1] <= OUTING_GAP:
            group.append(row)
        else:
            group = [row]
            groups.append(group)
            last_of[person] = group

    result = []
    for group in groups:
        first, last = group[0], group[-1]
        _, _, _, _, telegram_id, user_id, first_name, last_name, email, org_code, org_name, _ = first
        name = " ".join(filter(None, [first_name, last_name])) or email if user_id else f"Telegram {telegram_id}"
        counts = Counter(row[2] for row in group)
        results = {r.value: counts.get(r.value, 0) for r in VisitResult}
        cities = Counter(row[3] for row in group if row[3])
        elections = Counter(row[11] for row in group if row[11])
        result.append(
            {
                # Negative ids: not a web tour, it cannot be opened.
                "id": -first[0],
                "kind": "bot",
                "status": "completed",
                "started_at": first[1],
                "ended_at": last[1],
                "user": {"id": user_id or -telegram_id, "name": name},
                "organization": {"code": org_code or "", "name": org_name or ""},
                "area": None,
                "city": cities.most_common(1)[0][0] if cities else "",
                "n_stops": len(group),
                "doors": len(group),
                "success": sum(results[r.value] for r in SUCCESS_RESULTS),
                "results": results,
                "distance_m": None,
                "election": elections.most_common(1)[0][0] if elections else None,
            }
        )
    result.sort(key=lambda r: r["started_at"], reverse=True)
    return result
