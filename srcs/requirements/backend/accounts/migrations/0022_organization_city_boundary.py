import django.contrib.gis.db.models.fields
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0021_user_access_until"),
    ]

    operations = [
        migrations.AlterField(
            model_name="organization",
            name="radius_km",
            field=models.PositiveIntegerField(
                blank=True,
                default=30,
                help_text="Adresses de la LEC prises en compte autour de la ville de l'organisation (vide : la ville seulement).",
                null=True,
                verbose_name="rayon (km)",
            ),
        ),
        migrations.AddField(
            model_name="organization",
            name="city_boundary",
            field=django.contrib.gis.db.models.fields.MultiPolygonField(
                blank=True, null=True, srid=4326, verbose_name="limites de la ville"
            ),
        ),
    ]
