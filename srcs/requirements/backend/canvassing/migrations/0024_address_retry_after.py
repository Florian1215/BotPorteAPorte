from datetime import timedelta

from django.conf import settings
from django.db import migrations, models
from django.db.models import OuterRef, Subquery
from django.utils import timezone

TO_VISIT = 0
ADDRESS_TO_RETRY = "address_to_retry"


def backfill(apps, schema_editor):
    """Addresses whose last feedback, during the current election, was "personne absente" less than a month ago
    leave the tours until a month after that visit."""
    Address = apps.get_model("canvassing", "Address")
    Visit = apps.get_model("canvassing", "Visit")
    Election = apps.get_model("canvassing", "Election")
    election = Election.objects.filter(is_current=True).first()
    delay = timedelta(days=settings.CANVASSING_RETRY_DELAY_DAYS)
    last = Visit.objects.filter(address=OuterRef("pk")).order_by("-created_at", "-id")
    rows = (
        Address.objects.filter(status=TO_VISIT)
        .annotate(last_result=Subquery(last.values("result")[:1]), last_at=Subquery(last.values("created_at")[:1]))
        .annotate(last_election=Subquery(last.values("election_id")[:1]))
        .filter(last_result=ADDRESS_TO_RETRY, last_at__gt=timezone.now() - delay)
    )
    if election is not None:
        rows = rows.filter(last_election=election.id)
    for pk, last_at in rows.values_list("pk", "last_at"):
        Address.objects.filter(pk=pk).update(retry_after=last_at + delay)


class Migration(migrations.Migration):
    dependencies = [
        ("canvassing", "0023_zone_cities"),
    ]

    operations = [
        migrations.AddField(
            model_name="address",
            name="retry_after",
            field=models.DateTimeField(blank=True, null=True, verbose_name="à repasser à partir du"),
        ),
        migrations.RunPython(backfill, migrations.RunPython.noop),
    ]
