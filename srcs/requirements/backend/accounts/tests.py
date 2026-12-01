from django.core import mail
from django.test import Client, TestCase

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
