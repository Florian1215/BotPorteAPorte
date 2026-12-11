import django.db.models.deletion
from django.db import migrations, models

# 7th constituency of the French living abroad: the one the existing organizations canvass for.
SEVENTH = {
    "number": 7,
    "name": "Allemagne, Europe centrale et orientale",
    "countries": ["DE", "AL", "AT", "BA", "BG", "HR", "HU", "XK", "MK", "ME", "PL", "CZ", "RO", "RS", "SK", "SI"],
}


def attach_existing(apps, schema_editor):
    Circonscription = apps.get_model("accounts", "Circonscription")
    Organization = apps.get_model("accounts", "Organization")
    seventh, _ = Circonscription.objects.get_or_create(number=SEVENTH["number"], defaults=SEVENTH)
    Organization.objects.filter(circonscription__isnull=True).update(circonscription=seventh)


class Migration(migrations.Migration):
    dependencies = [("accounts", "0024_temporary_access_shares")]

    operations = [
        migrations.CreateModel(
            name="Circonscription",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("number", models.PositiveSmallIntegerField(unique=True, verbose_name="numéro")),
                ("name", models.CharField(blank=True, default="", max_length=128, verbose_name="nom")),
                (
                    "countries",
                    models.JSONField(blank=True, default=list, help_text="Codes pays ISO 3166-1 alpha-2.", verbose_name="pays"),
                ),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={"ordering": ["number"], "verbose_name": "circonscription"},
        ),
        migrations.AddField(
            model_name="organization",
            name="circonscription",
            field=models.ForeignKey(
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="organizations",
                to="accounts.circonscription",
                verbose_name="circonscription",
            ),
        ),
        migrations.RunPython(attach_existing, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="organization",
            name="circonscription",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.PROTECT,
                related_name="organizations",
                to="accounts.circonscription",
                verbose_name="circonscription",
            ),
        ),
    ]
