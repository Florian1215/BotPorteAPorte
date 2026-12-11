from django.core import mail
from django.test import Client, TestCase
from rest_framework.test import APIClient

from .models import LoginCode, Organization, Role, User


class InvitationLinkTests(TestCase):
    def test_invitation_link_logs_in_the_added_member(self):
        import re

        organization = Organization.objects.create(code="o", name="GA Berlin")
        manager = User.objects.create_user(email="resp@demo.test", organization=organization, role=Role.MANAGER, is_approved=True)
        client = Client()
        client.force_login(manager)
        response = client.post(
            "/api/manage/members/",
            {"email": "invite@demo.test", "first_name": "", "last_name": "", "role": Role.MILITANT},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual([m.to for m in mail.outbox], [["invite@demo.test"]])
        token = re.search(r"/login/verify\?token=([\w-]+)", mail.outbox[0].body).group(1)

        invited = Client()
        response = invited.post("/api/auth/login/link/", {"token": token}, content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        me = response.json()
        self.assertEqual((me["email"], me["organization"]["code"]), ("invite@demo.test", "o"))
        self.assertIsNone(me["confidentiality_accepted_at"])  # next step: name + agreement
        # Single use.
        self.assertNotEqual(Client().post("/api/auth/login/link/", {"token": token}, content_type="application/json").status_code, 200)


class OneDayMemberTests(TestCase):
    def test_one_day_member_loses_access_the_next_morning(self):
        from datetime import datetime, time, timedelta
        from unittest import mock

        from django.utils import timezone

        organization = Organization.objects.create(code="o", name="GA Berlin")
        manager = User.objects.create_user(email="resp@demo.test", organization=organization, role=Role.MANAGER, is_approved=True)
        client = Client()
        client.force_login(manager)
        today = timezone.localdate()
        response = client.post(
            "/api/manage/members/",
            {"email": "jour@demo.test", "access_day": today.isoformat()},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 201, response.content)
        member = User.objects.get(email="jour@demo.test")
        tz = timezone.get_current_timezone()
        self.assertEqual(member.access_until, datetime.combine(today + timedelta(days=1), time(6, 0), tzinfo=tz))
        self.assertIn("pour la journée du", mail.outbox[0].body)
        self.assertTrue(member.can_canvass)
        with mock.patch("django.utils.timezone.now", return_value=member.access_until + timedelta(minutes=1)):
            self.assertFalse(member.can_canvass)

        # A day in the past is refused.
        response = client.post(
            "/api/manage/members/",
            {"email": "hier@demo.test", "access_day": (today - timedelta(days=1)).isoformat()},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400)

        # Made permanent by the responsable.
        response = client.patch(f"/api/manage/members/{member.pk}/", {"access_until": None}, content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        member.refresh_from_db()
        self.assertIsNone(member.access_until)


class SignUpEmailTests(TestCase):
    def setUp(self):
        self.organization = Organization.objects.create(code="o", name="GA Berlin")
        self.manager = User.objects.create_user(
            email="resp@demo.test", organization=self.organization, role=Role.MANAGER, is_approved=True
        )
        User.objects.create_user(email="aguerri@demo.test", organization=self.organization, role=Role.EXPERIENCED, is_approved=True)
        User.objects.create_superuser(email="admin@demo.test")

    def sign_up(self, email="new@demo.test", organization=None):
        _, code, _ = LoginCode.issue(email, organization or self.organization)
        response = Client().post("/api/auth/login/code/", {"email": email, "code": code}, content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)

    def test_new_sign_up_emails_the_responsables(self):
        self.sign_up()
        self.assertEqual([m.to for m in mail.outbox], [["resp@demo.test"]])
        self.assertIn("new@demo.test", mail.outbox[0].body)

    def test_logging_in_again_while_pending_does_not_email_again(self):
        self.sign_up()
        self.sign_up()
        self.assertEqual(len(mail.outbox), 1)

    def test_without_responsable_the_site_admins_are_emailed(self):
        other = Organization.objects.create(code="p", name="GA Leipzig")
        self.sign_up(organization=other)
        self.assertEqual([m.to for m in mail.outbox], [["admin@demo.test"]])

    def test_approval_emails_the_member(self):
        self.sign_up()
        member = User.objects.get(email="new@demo.test")
        mail.outbox.clear()
        client = Client()
        client.force_login(self.manager)
        url = f"/api/manage/members/{member.pk}/"
        self.assertEqual(client.patch(url, {"is_approved": True}, content_type="application/json").status_code, 200)
        self.assertEqual([m.to for m in mail.outbox], [["new@demo.test"]])
        self.assertIn("validé", mail.outbox[0].subject)

        # Changing the role afterwards is not a new approval.
        client.patch(url, {"role": Role.EXPERIENCED}, content_type="application/json")
        self.assertEqual(len(mail.outbox), 1)


class CirconscriptionTests(TestCase):
    def setUp(self):
        from .models import Circonscription

        self.admin = User.objects.create_user(email="admin@example.org", is_superuser=True, is_staff=True, is_approved=True)
        self.client = APIClient()
        self.client.force_authenticate(self.admin)
        self.seventh = Circonscription.objects.get(number=7)  # created by the migration

    def test_constituencies_are_fixed_and_the_url_gives_the_organizations_one(self):
        from .models import Circonscription

        # The 11 constituencies of the French abroad are imported by the migrations; none is created on the site.
        self.assertEqual(list(Circonscription.objects.values_list("number", flat=True)), list(range(1, 12)))
        self.assertEqual(len(self.client.get("/api/manage/circonscriptions/").json()), 11)
        self.assertEqual(self.client.post("/api/manage/circonscriptions/", {"number": 12}, format="json").status_code, 405)

        # Created from /circo4/: in the 4th, whatever its country or a constituency sent along.
        body = {"name": "GA Berlin", "city": "Berlin", "city_lat": 52.52, "city_lon": 13.4, "country_code": "DE", "circonscription": self.seventh.id}
        response = self.client.post("/api/manage/organizations/", body, format="json", HTTP_X_CIRCONSCRIPTION="4")
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["circonscription_number"], 4)
        # Without the header (no /circo<number>/): the 7th.
        body["name"] = "GA Leipzig"
        self.assertEqual(self.client.post("/api/manage/organizations/", body, format="json").json()["circonscription_number"], 7)
        # Not movable afterwards (only from the Django admin).
        self.assertEqual(self.client.patch("/api/manage/organizations/berlin/", {"circonscription": self.seventh.id}).status_code, 405)

    def test_admin_lists_show_the_constituency_of_the_url(self):
        from .models import VoterList

        berlin = Organization.objects.create(code="berlin", name="GA Berlin", city="Berlin", country_code="DE")
        Organization.objects.create(code="bxl", name="GA Bruxelles", city="Bruxelles", country_code="BE")
        VoterList.objects.create(name="LEC Berlin", country_code="DE")
        VoterList.objects.create(name="LEC Bruxelles", country_code="BE")
        User.objects.create_user(email="m@berlin.test", organization=berlin, is_approved=True)

        # /circo7/ (or no /circo…/): the 7th.
        self.assertEqual([o["code"] for o in self.client.get("/api/manage/organizations/").json()], ["berlin"])
        self.assertEqual([v["name"] for v in self.client.get("/api/manage/voter-lists/").json()], ["LEC Berlin"])
        # /circo4/
        fourth = {"HTTP_X_CIRCONSCRIPTION": "4"}
        self.assertEqual([o["code"] for o in self.client.get("/api/manage/organizations/", **fourth).json()], ["bxl"])
        self.assertEqual([v["name"] for v in self.client.get("/api/manage/voter-lists/", **fourth).json()], ["LEC Bruxelles"])
        self.assertEqual(self.client.get("/api/manage/users/", **fourth).json()["total"], 0)
        # The login page lists the organizations of the constituency of its URL.
        public = APIClient()
        self.assertEqual([o["code"] for o in public.get("/api/auth/organizations/").json()], ["berlin"])
        self.assertEqual([o["code"] for o in public.get("/api/auth/organizations/", **fourth).json()], ["bxl"])

    def test_circo_admin_administers_their_constituency_only(self):
        from .models import Role, TemporaryAccess, VoterList

        berlin = Organization.objects.create(code="berlin", name="GA Berlin", city="Berlin", country_code="DE")
        bxl = Organization.objects.create(code="bxl", name="GA Bruxelles", city="Bruxelles", country_code="BE")
        lec_berlin = VoterList.objects.create(name="LEC Berlin", country_code="DE")
        lec_bxl = VoterList.objects.create(name="LEC Bruxelles", country_code="BE")
        member = User.objects.create_user(email="m@berlin.test", organization=berlin, is_approved=True)
        other = User.objects.create_user(email="m@bxl.test", organization=bxl, is_approved=True)
        circo = User.objects.create_user(email="c@berlin.test", organization=berlin, is_approved=True)

        # Given in the admin panel (a site admin, or a circo admin of the same constituency).
        response = self.client.patch(f"/api/manage/members/{circo.id}/", {"role": "circo_admin"}, format="json")
        self.assertEqual(response.status_code, 200, response.content)
        circo.refresh_from_db()
        self.assertTrue(circo.is_circo_admin)
        client = APIClient()
        client.force_authenticate(circo)
        me = client.get("/api/auth/me/").json()
        self.assertEqual((me["is_administrator"], me["is_site_admin"]), (True, False))

        # Their constituency, whatever the URL (no switching).
        fourth = {"HTTP_X_CIRCONSCRIPTION": "4"}
        self.assertEqual([o["code"] for o in client.get("/api/manage/organizations/", **fourth).json()], ["berlin"])
        self.assertEqual([v["name"] for v in client.get("/api/manage/voter-lists/", **fourth).json()], ["LEC Berlin"])
        self.assertEqual(client.get("/api/manage/circonscriptions/").status_code, 403)
        created = client.post("/api/manage/organizations/", {"name": "GA Leipzig", "city": "Leipzig", "city_lat": 51.3,
                                                             "city_lon": 12.4, "country_code": "DE"}, format="json", **fourth)
        self.assertEqual(created.json()["circonscription_number"], 7)
        # Nothing of another constituency.
        self.assertEqual(client.get(f"/api/manage/organizations/{bxl.code}/").status_code, 403)
        self.assertEqual(client.get(f"/api/manage/voter-lists/{lec_bxl.id}/").status_code, 403)
        self.assertEqual(client.get(f"/api/manage/voter-lists/{lec_berlin.id}/").status_code, 200)
        self.assertEqual(client.get(f"/api/manage/users/{other.id}/").status_code, 403)
        self.assertEqual(client.patch(f"/api/manage/members/{other.id}/", {"role": "manager"}, format="json").status_code, 403)
        self.assertEqual(client.get(f"/api/manage/users/{self.admin.id}/").status_code, 403)
        access = TemporaryAccess.objects.create(user=other, place="Gand", lat=51.05, lon=3.72, radius_km=5,
                                                starts_on="2026-01-01", ends_on="2026-01-02", voter_list=lec_bxl)
        self.assertEqual(client.delete(f"/api/manage/temporary-accesses/{access.id}/").status_code, 403)
        # Their members: roles below theirs (up to Responsable GA), never circo admin nor site admin.
        self.assertEqual(client.patch(f"/api/manage/members/{member.id}/", {"role": "manager"}, format="json").status_code, 200)
        self.assertEqual(client.patch(f"/api/manage/members/{member.id}/", {"role": "circo_admin"}, format="json").status_code, 403)
        self.assertEqual(client.patch(f"/api/manage/members/{member.id}/", {"role": "admin"}, format="json").status_code, 403)
        # The election is the same everywhere: seen, not changed.
        self.assertEqual(client.get("/api/site/elections/").status_code, 200)
        self.assertEqual(client.post("/api/site/elections/", {"name": "X"}, format="json").status_code, 403)
        self.assertEqual(User.objects.get(pk=member.pk).role, Role.MANAGER)

    def test_each_role_gives_only_the_roles_below_it(self):
        from rest_framework.test import APIClient

        from accounts.models import Circonscription

        org = Organization.objects.create(name="GA rôles", circonscription=Circonscription.objects.get(number=7))
        make = lambda email, role: User.objects.create_user(email=email, organization=org, role=role, is_approved=True)
        target = make("cible@example.org", Role.MILITANT)
        cases = {
            Role.EXPERIENCED: [Role.MILITANT],
            Role.MANAGER: [Role.MILITANT, Role.EXPERIENCED],
            Role.CIRCO_ADMIN: [Role.MILITANT, Role.EXPERIENCED, Role.MANAGER],
        }
        for giver_role, allowed in cases.items():
            giver = make(f"{giver_role}@example.org", giver_role)
            client = APIClient()
            client.force_authenticate(giver)
            for role in Role.values:
                User.objects.filter(pk=target.pk).update(role=Role.MILITANT)
                code = client.patch(f"/api/manage/members/{target.id}/", {"role": role}, format="json").status_code
                self.assertEqual(code == 200, role in allowed, (giver_role, role, code))
            # Nobody but a site admin changes someone of their own rank.
            peer = make(f"pair-{giver_role}@example.org", giver_role)
            self.assertEqual(client.patch(f"/api/manage/members/{peer.id}/", {"role": Role.MILITANT}, format="json").status_code, 403)
        # Site admins give any role.
        admin = User.objects.create_superuser(email="root-roles@example.org", password="x")
        client = APIClient()
        client.force_authenticate(admin)
        self.assertEqual(client.patch(f"/api/manage/members/{target.id}/", {"role": Role.CIRCO_ADMIN}, format="json").status_code, 200)
        self.assertEqual(client.patch(f"/api/manage/members/{target.id}/", {"role": Role.ADMIN}, format="json").status_code, 200)

    def test_experienced_militant_sees_the_members_but_changes_no_role(self):
        from rest_framework.test import APIClient

        org = Organization.objects.create(code="aguerri", name="GA aguerri")
        experienced = User.objects.create_user(email="ag@example.org", organization=org, role=Role.EXPERIENCED, is_approved=True)
        member = User.objects.create_user(email="mi@example.org", organization=org, is_approved=True)
        client = APIClient()
        client.force_authenticate(experienced)
        listed = client.get("/api/manage/members/", {"status": "active"})
        self.assertEqual(listed.status_code, 200)
        self.assertEqual({m["email"] for m in listed.json()}, {"ag@example.org", "mi@example.org"})
        self.assertEqual(client.patch(f"/api/manage/members/{member.id}/", {"role": "experienced"}, format="json").status_code, 403)
        # Militant·es: neither the list nor the sign-ups.
        client.force_authenticate(member)
        self.assertEqual(client.get("/api/manage/members/", {"status": "active"}).status_code, 403)

    def test_one_day_access_is_a_militant_only(self):
        from django.utils import timezone
        from rest_framework.test import APIClient

        admin = User.objects.create_superuser(email="root-day@example.org", password="x")
        org = Organization.objects.create(code="jour", name="GA jour")
        client = APIClient()
        client.force_authenticate(admin)
        day = timezone.localdate().isoformat()
        body = {"email": "jour@example.org", "organization": org.code, "access_day": day, "send_invitation": False}
        self.assertEqual(client.post("/api/manage/members/", {**body, "role": "manager"}, format="json").status_code, 400)
        ok = client.post("/api/manage/members/", {**body, "role": "militant"}, format="json")
        self.assertEqual(ok.status_code, 201, ok.content)

    def test_new_organization_can_create_its_voter_list(self):
        from .models import VoterList

        body = {"name": "GA Leipzig", "city": "Leipzig", "city_lat": 51.34, "city_lon": 12.37, "country_code": "DE",
                "radius_km": 30, "create_voter_list": "true"}
        response = self.client.post("/api/manage/organizations/", body, format="multipart")
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["voter_list_name"], "LEC Leipzig")
        self.assertEqual(VoterList.objects.get(name="LEC Leipzig").country_code, "DE")
        # Without asking for it: no LEC.
        body.update(name="GA Halle", city="Halle", create_voter_list="false")
        self.assertIsNone(self.client.post("/api/manage/organizations/", body, format="multipart").json()["voter_list"])
