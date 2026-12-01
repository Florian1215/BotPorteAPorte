from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0020_voterlist_list_date"),
    ]

    operations = [
        migrations.AddField(
            model_name="user",
            name="access_until",
            field=models.DateTimeField(blank=True, null=True, verbose_name="accès jusqu'au"),
        ),
    ]
