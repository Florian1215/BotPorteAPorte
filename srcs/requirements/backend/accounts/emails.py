"""Emails sent by the site: login code (+ link), invitation of a member added beforehand, sign-up request / approval."""
from datetime import timedelta

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.db.models import Q
from django.utils import timezone
from django.utils.formats import date_format
from django.utils.html import escape

from .models import LoginCode, Organization, Role, User

BRAND = "#d1271c"


def site_url(request) -> str:
    return settings.PUBLIC_URL or request.build_absolute_uri("/").rstrip("/")


def _layout(title: str, body_html: str, button_label: str, button_url: str, footer: str) -> str:
    return f"""<!doctype html>
<html lang="fr"><body style="margin:0;background:#f4f4f5;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px;background:#fff;border-radius:20px;padding:32px 28px">
        <tr><td>
          <p style="margin:0 0 4px;font-size:13px;font-weight:600;color:{BRAND}">Porte-à-porte militant</p>
          <h1 style="margin:0 0 16px;font-size:22px;line-height:1.25">{title}</h1>
          {body_html}
          <p style="margin:24px 0 8px"><a href="{escape(button_url)}" style="display:inline-block;background:{BRAND};color:#fff;text-decoration:none;font-weight:600;padding:13px 22px;border-radius:14px">{button_label}</a></p>
          <p style="margin:24px 0 0;font-size:12px;line-height:1.5;color:#71717a">{footer}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>"""


def send_login_code(request, email: str, code: str, token: str, organization: Organization | None) -> None:
    link = f"{site_url(request)}/login/verify?token={token}"
    pretty_code = f"{code[:3]} {code[3:]}"
    minutes = settings.LOGIN_CODE_TTL_MINUTES
    where = f" à {organization.name}" if organization else ""
    subject = f"{pretty_code} — ton code de connexion"
    text = (
        f"Voici ton code pour te connecter{where} : {pretty_code}\n\n"
        f"Ou clique directement sur ce lien :\n{link}\n\n"
        f"Le code et le lien sont valables {minutes} minutes et ne servent qu'une fois.\n"
        "Si tu n'as pas demandé à te connecter, ignore simplement cet email."
    )
    body = f"""<p style="margin:0 0 16px;font-size:15px;line-height:1.5">Voici ton code pour te connecter{escape(where)} :</p>
          <p style="margin:0;font-size:34px;font-weight:700;letter-spacing:6px;font-variant-numeric:tabular-nums">{pretty_code}</p>"""
    html = _layout(
        "Ton code de connexion",
        body,
        "Me connecter directement",
        link,
        f"Le code et le lien sont valables {minutes} minutes et ne servent qu'une fois. "
        "Si tu n'as pas demandé à te connecter, ignore simplement cet email.",
    )
    message = EmailMultiAlternatives(subject, text, settings.DEFAULT_FROM_EMAIL, [email])
    message.attach_alternative(html, "text/html")
    message.send()


def send_invitation(
    request, email: str, organization: Organization, invited_by: str, role_label: str | None = None, access_until=None
) -> None:
    """`role_label`: shown when the person is not a plain militant·e ("comme Responsable d'organisation").

    The link logs in directly (the email and the organization are known): the person only gives their name and
    accepts the confidentiality agreement. Single use, valid `INVITATION_LINK_TTL_DAYS`; afterwards, the usual login.
    """
    days = settings.INVITATION_LINK_TTL_DAYS
    _, _, token = LoginCode.issue(email, organization, ttl=timedelta(days=days))
    link = f"{site_url(request)}/login/verify?token={token}"
    as_role = f" comme {role_label.lower() if role_label.startswith('Militant') else role_label}" if role_label else ""
    if access_until is not None:  # one-day member: until the next morning
        as_role += f" pour la journée du {date_format(timezone.localtime(access_until) - timedelta(days=1), 'l j F')}"
    subject = f"Tu as été ajouté·e à {organization.name}"
    text = (
        f"{invited_by} t'a ajouté·e à {organization.name}{as_role} pour faire du porte-à-porte.\n\n"
        f"Pour rejoindre l'équipe, ouvre ce lien : tu n'auras plus qu'à indiquer ton nom.\n{link}\n\n"
        f"Le lien est valable {days} jours et ne sert qu'une fois. Ensuite, connecte-toi sur {site_url(request)}/login "
        f"en choisissant « {organization.name} » et cette adresse email : pas de mot de passe à retenir."
    )
    body = f"""<p style="margin:0;font-size:15px;line-height:1.5"><strong>{escape(invited_by)}</strong> t'a ajouté·e à
          <strong>{escape(organization.name)}</strong>{escape(as_role)} pour faire du porte-à-porte.</p>
          <p style="margin:12px 0 0;font-size:15px;line-height:1.5">Clique sur le bouton pour rejoindre l'équipe :
          tu n'auras plus qu'à indiquer ton nom. Pas de mot de passe à retenir.</p>"""
    html = _layout("Bienvenue dans l'équipe", body, "Rejoindre l'équipe", link, "Tu reçois cet email parce qu'un·e responsable de ton groupe d'action a ajouté ton adresse.")
    message = EmailMultiAlternatives(subject, text, settings.DEFAULT_FROM_EMAIL, [email])
    message.attach_alternative(html, "text/html")
    message.send()


def send_email_change_code(request, new_email: str, code: str, token: str) -> None:
    link = f"{site_url(request)}/account/verify-email?token={token}"
    pretty_code = f"{code[:3]} {code[3:]}"
    minutes = settings.LOGIN_CODE_TTL_MINUTES
    subject = f"{pretty_code} — confirme ta nouvelle adresse email"
    text = (
        f"Pour confirmer que cette adresse est bien la tienne, entre ce code dans ton compte : {pretty_code}\n\n"
        f"Ou clique directement sur ce lien :\n{link}\n\n"
        f"Le code et le lien sont valables {minutes} minutes et ne servent qu'une fois.\n"
        "Si tu n'as rien demandé, ignore simplement cet email : ton adresse ne sera pas utilisée."
    )
    body = f"""<p style="margin:0 0 16px;font-size:15px;line-height:1.5">Pour confirmer que cette adresse est bien la tienne, entre ce code dans ton compte :</p>
          <p style="margin:0;font-size:34px;font-weight:700;letter-spacing:6px;font-variant-numeric:tabular-nums">{pretty_code}</p>"""
    html = _layout(
        "Confirme ta nouvelle adresse",
        body,
        "Confirmer cette adresse",
        link,
        f"Le code et le lien sont valables {minutes} minutes et ne servent qu'une fois. "
        "Si tu n'as rien demandé, ignore simplement cet email : ton adresse ne sera pas utilisée.",
    )
    message = EmailMultiAlternatives(subject, text, settings.DEFAULT_FROM_EMAIL, [new_email])
    message.attach_alternative(html, "text/html")
    message.send()


def send_email_changed_notice(request, old_email: str, new_email: str) -> None:
    """Security notice to the previous address."""
    subject = "Ton adresse email de connexion a changé"
    text = (
        f"L'adresse de connexion de ton compte Porte-à-porte est maintenant {new_email}.\n"
        f"Tu ne pourras plus te connecter avec {old_email}.\n\n"
        "Si ce n'est pas toi, préviens au plus vite un·e responsable de ton organisation."
    )
    body = f"""<p style="margin:0;font-size:15px;line-height:1.5">L'adresse de connexion de ton compte est maintenant
          <strong>{escape(new_email)}</strong>. Tu ne pourras plus te connecter avec {escape(old_email)}.</p>"""
    html = _layout(
        "Adresse email modifiée",
        body,
        "Ouvrir le site",
        f"{site_url(request)}/login",
        "Si ce n'est pas toi, préviens au plus vite un·e responsable de ton organisation.",
    )
    message = EmailMultiAlternatives(subject, text, settings.DEFAULT_FROM_EMAIL, [old_email])
    message.attach_alternative(html, "text/html")
    message.send()


def _send(subject: str, text: str, html: str, to: str) -> None:
    message = EmailMultiAlternatives(subject, text, settings.DEFAULT_FROM_EMAIL, [to])
    message.attach_alternative(html, "text/html")
    message.send()


def sign_up_reviewers(organization: Organization):
    """Who is told about a new sign-up: the responsables of the organization, else the site admins."""
    active = User.objects.filter(is_active=True)
    managers = active.filter(organization=organization, role=Role.MANAGER, is_approved=True, suspended_at__isnull=True)
    if managers.exists():
        return managers
    return active.filter(Q(is_superuser=True) | Q(role=Role.ADMIN))


def send_sign_up_request(request, member, organization: Organization) -> None:
    """Tell the responsables of `organization` that `member` asks to join (one email each, recipients not shared)."""
    link = f"{site_url(request)}/members"
    subject = f"Nouvelle demande d'accès à {organization.name} : {member.email}"
    text = (
        f"{member.email} demande à rejoindre {organization.name} pour faire du porte-à-porte.\n\n"
        f"Acceptes-tu cette demande ? Valide-la ou refuse-la ici :\n{link}"
    )
    body = f"""<p style="margin:0;font-size:15px;line-height:1.5"><strong>{escape(member.email)}</strong> demande à rejoindre
          <strong>{escape(organization.name)}</strong> pour faire du porte-à-porte.</p>
          <p style="margin:12px 0 0;font-size:15px;line-height:1.5">Acceptes-tu cette demande ?</p>"""
    html = _layout(
        "Nouvelle demande d'accès",
        body,
        "Valider ou refuser",
        link,
        f"Tu reçois cet email parce que tu es responsable de {escape(organization.name)}.",
    )
    for reviewer in sign_up_reviewers(organization).exclude(pk=member.pk):
        try:
            _send(subject, text, html, reviewer.email)
        except Exception:
            pass  # the request is listed on the site anyway


def send_account_approved(request, member) -> None:
    organization = member.organization
    where = f" à {organization.name}" if organization else ""
    link = f"{site_url(request)}/login"
    subject = "C'est bon, ton compte est validé !"
    text = (
        f"Ta demande pour rejoindre{where} a été acceptée : tu as maintenant accès au porte-à-porte.\n\n"
        f"Connecte-toi ici :\n{link}"
    )
    body = f"""<p style="margin:0;font-size:15px;line-height:1.5">Ta demande pour rejoindre{escape(where)} a été acceptée :
          tu as maintenant accès au porte-à-porte. Bonne tournée !</p>"""
    html = _layout("Ton compte est validé", body, "Me connecter", link, "Tu reçois cet email parce que tu as demandé à rejoindre un groupe d'action.")
    _send(subject, text, html, member.email)


def send_temporary_access(request, access) -> None:
    """Summary sent to the member when a site admin (or a member sharing theirs) gives them a temporary access."""
    member = access.user
    by = f" de la part de {access.created_by.display_name}" if access.parent_id and access.created_by else ""
    hello = f"Bonjour {member.first_name}" if member.first_name else "Bonjour"
    if access.starts_on == access.ends_on:
        when = f"le {date_format(access.starts_on, 'l j F Y')}"
    else:
        when = f"du {date_format(access.starts_on, 'l j F')} au {date_format(access.ends_on, 'l j F Y')}"
    zone = f"{access.place} (dans un rayon de {access.radius_km} km)"
    link = f"{site_url(request)}/"
    subject = f"Accès au porte-à-porte à {access.place} {when}"
    text = (
        f"{hello},\n\n"
        f"Tu as reçu une autorisation{by} pour faire du porte-à-porte à {zone}, {when}.\n\n"
        "Pendant cette période, les adresses de cette zone s'ajoutent à celles de ton organisation : "
        f"lance une tournée libre sur place depuis le site.\n{link}"
    )
    body = f"""<p style="margin:0 0 12px;font-size:15px;line-height:1.5">{escape(hello)},</p>
          <p style="margin:0;font-size:15px;line-height:1.5">Tu as reçu une autorisation{escape(by)} pour faire du porte-à-porte à
          <strong>{escape(access.place)}</strong> (dans un rayon de {access.radius_km} km), <strong>{escape(when)}</strong>.</p>
          <p style="margin:12px 0 0;font-size:15px;line-height:1.5">Pendant cette période, les adresses de cette zone
          s'ajoutent à celles de ton organisation : lance une tournée libre sur place depuis le site.</p>"""
    html = _layout(
        "Autorisation temporaire",
        body,
        "Ouvrir le site",
        link,
        "Tu reçois cet email parce qu'on t'a donné cet accès sur le site.",
    )
    _send(subject, text, html, member.email)
