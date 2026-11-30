import re
from datetime import date

from django.db import migrations, models
from django.utils import timezone

LEC_FILENAME_DATE = re.compile(r"-(\d{4})(\d{2})(\d{2})-\d{4}(?:\.\w+)?$")


def backfill(apps, schema_editor):
    """Month of each list: from its file name, else the import day (same rule as `accounts.models.lec_month`)."""
    VoterList = apps.get_model("accounts", "VoterList")
    for voter_list in VoterList.objects.all():
        value = None
        match = LEC_FILENAME_DATE.search(voter_list.imported_filename or "")
        if match:
            year, month, day = map(int, match.groups())
            try:
                date(year, month, day)
                value = date(year, month, 1)
            except ValueError:
                pass
        if value is None and voter_list.imported_at is not None:
            value = timezone.localdate(voter_list.imported_at).replace(day=1)
        if value is not None:
            VoterList.objects.filter(pk=voter_list.pk).update(list_date=value)


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0019_voterlist_imported_filename"),
    ]

    operations = [
        migrations.AddField(
            model_name="voterlist",
            name="list_date",
            field=models.DateField(blank=True, null=True, verbose_name="mois de la LEC"),
        ),
        migrations.RunPython(backfill, migrations.RunPython.noop),
    ]
