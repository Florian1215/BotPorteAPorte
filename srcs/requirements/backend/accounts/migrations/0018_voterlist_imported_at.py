from django.db import migrations, models
from django.db.models import Max


def backfill(apps, schema_editor):
    """Date of the LEC = its last successful import (web imports are logged; else the newest address)."""
    VoterList = apps.get_model("accounts", "VoterList")
    AddressImport = apps.get_model("canvassing", "AddressImport")
    Address = apps.get_model("canvassing", "Address")
    for voter_list in VoterList.objects.all():
        last = (
            AddressImport.objects.filter(voter_list=voter_list, status="done", finished_at__isnull=False)
            .aggregate(at=Max("finished_at"))["at"]
        )
        if last is None and Address.objects.filter(voter_list=voter_list).exists():
            last = voter_list.created_at
        if last is not None:
            VoterList.objects.filter(pk=voter_list.pk).update(imported_at=last)


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0017_telegram_id_admin"),
        ("canvassing", "0022_enforce_kept_results"),
    ]

    operations = [
        migrations.AddField(
            model_name="voterlist",
            name="imported_at",
            field=models.DateTimeField(blank=True, null=True, verbose_name="dernier import"),
        ),
        migrations.RunPython(backfill, migrations.RunPython.noop),
    ]
