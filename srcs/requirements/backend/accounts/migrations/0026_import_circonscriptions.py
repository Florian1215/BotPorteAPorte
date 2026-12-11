"""The 11 constituencies of the French living abroad (legislative elections), with their countries.

From the table of the ordonnance n° 2009-935 (art. L.O. 394-1 of the electoral code), also used for the 2024
elections. Kosovo, South Sudan, Hong Kong and Macao are added where their consulates report.
"""
from django.db import migrations

CIRCONSCRIPTIONS = {
    1: ("Canada et États-Unis", "CA US"),
    2: (
        "Amérique latine et Caraïbes",
        "AG AR BS BB BZ BO BR CL CO CR CU DM DO EC SV GD GT GY HT HN JM MX NI PA PY PE KN LC VC SR TT UY VE",
    ),
    3: ("Europe du Nord", "GB IE IS NO SE FI DK EE LV LT"),
    4: ("Benelux", "BE NL LU"),
    5: ("Péninsule ibérique, Andorre et Monaco", "ES PT AD MC"),
    6: ("Suisse et Liechtenstein", "CH LI"),
    7: ("Allemagne, Europe centrale et Balkans", "DE AL AT BA BG HR HU XK MK ME PL CZ RO RS SK SI"),
    8: ("Italie, Grèce, Turquie, Israël", "IT GR TR IL PS CY MT SM VA"),
    9: ("Maghreb et Afrique de l'Ouest", "DZ MA TN LY MR SN ML BF NE CI GN GW GM SL LR CV"),
    10: (
        "Afrique centrale, australe et orientale, Moyen-Orient",
        "AO BJ BW BI CM CF KM CG CD DJ ER SZ ET GA GH GQ KE LS MG MW MU MZ NA NG UG RW ST SC SO ZA SS SD TZ TD TG "
        "ZM ZW SA AE BH EG IQ JO KW LB OM QA SY YE",
    ),
    11: (
        "Europe orientale, Asie et Océanie",
        "BY MD UA RU AM AZ GE KZ KG TJ TM UZ AF PK IN BD LK NP BT MV IR CN HK MO MN KP KR JP TW VN LA KH TH MM MY SG "
        "ID BN PH TL AU NZ PG FJ VU SB WS TO KI TV NR PW FM MH",
    ),
}


def import_all(apps, schema_editor):
    Circonscription = apps.get_model("accounts", "Circonscription")
    official = {code for _, countries in CIRCONSCRIPTIONS.values() for code in countries.split()}
    # A country belongs to one constituency only: take the official ones out of constituencies made by hand.
    for other in Circonscription.objects.exclude(number__in=CIRCONSCRIPTIONS):
        other.countries = [c for c in other.countries if c not in official]
        other.save(update_fields=["countries"])
    for number, (name, countries) in CIRCONSCRIPTIONS.items():
        Circonscription.objects.update_or_create(number=number, defaults={"name": name, "countries": countries.split()})


class Migration(migrations.Migration):
    dependencies = [("accounts", "0025_circonscription")]

    operations = [migrations.RunPython(import_all, migrations.RunPython.noop)]
