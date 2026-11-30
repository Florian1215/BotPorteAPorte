from django.db import migrations, models


def backfill(apps, schema_editor):
    """File of the last successful web import (lists imported from the command line keep no file name)."""
    VoterList = apps.get_model("accounts", "VoterList")
    AddressImport = apps.get_model("canvassing", "AddressImport")
    for voter_list in VoterList.objects.all():
        last = (
            AddressImport.objects.filter(voter_list=voter_list, status="done").exclude(filename="")
            .order_by("-finished_at", "-created_at").first()
        )
        if last is not None:
            VoterList.objects.filter(pk=voter_list.pk).update(imported_filename=last.filename)


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0018_voterlist_imported_at"),
    ]

    operations = [
        migrations.AddField(
            model_name="voterlist",
            name="imported_filename",
            field=models.CharField(blank=True, default="", max_length=255, verbose_name="fichier importé"),
        ),
        migrations.RunPython(backfill, migrations.RunPython.noop),
    ]
