from __future__ import annotations

import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formatdate, make_msgid

from backend.app.config import get_settings


def send_otp_email(to_email: str, code: str, recipient_name: str = "") -> None:
    """Send a clean 6-digit verification OTP email over Gmail SMTP (SSL 465 or STARTTLS 587)."""
    settings = get_settings()
    sender = settings.smtp_user.strip()
    app_password = settings.smtp_app_password.replace(" ", "").strip()
    if not sender or not app_password:
        raise RuntimeError("SMTP sender is not configured (set SMTP_USER and SMTP_APP_PASSWORD in .env).")

    ttl_min = max(1, settings.otp_ttl_seconds // 60)
    greeting = f"Hi {recipient_name}," if recipient_name else "Hi,"
    domain = sender.split("@", 1)[1] if "@" in sender else "twiggy.local"

    msg = EmailMessage()
    msg["Subject"] = f"Twiggy Genie sign-up code: {code}"
    msg["From"] = f"{settings.smtp_from_name} <{sender}>"
    msg["To"] = to_email
    msg["Reply-To"] = sender
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=domain)

    plain_text = (
        f"{greeting}\n\n"
        f"Thanks for signing up on Twiggy Genie.\n"
        f"Your 6-digit confirmation code is {code}.\n\n"
        f"It expires in {ttl_min} minutes. If you did not try to create an account, you can ignore this email.\n\n"
        f"Best,\n"
        f"Twiggy Genie"
    )
    html_body = (
        f"<html><body style=\"font-family: Arial, sans-serif; color:#222; font-size:14px; line-height:1.5;\">"
        f"<p>{greeting}</p>"
        f"<p>Thanks for signing up on Twiggy Genie.</p>"
        f"<p>Your 6-digit confirmation code is: <strong style=\"font-size:18px; letter-spacing:2px;\">{code}</strong></p>"
        f"<p>This code expires in {ttl_min} minutes. If you did not try to create an account, you can ignore this email.</p>"
        f"<p>Best,<br/>Twiggy Genie</p>"
        f"</body></html>"
    )
    msg.set_content(plain_text)
    msg.add_alternative(html_body, subtype="html")

    context = ssl.create_default_context()
    if settings.smtp_port == 465:
        with smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, context=context, timeout=15) as server:
            server.login(sender, app_password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as server:
            server.starttls(context=context)
            server.login(sender, app_password)
            server.send_message(msg)


def send_password_reset_email(to_email: str, code: str, recipient_name: str = "") -> None:
    """Send a clean 6-digit password reset OTP email via the configured SMTP sender."""
    settings = get_settings()
    sender = settings.smtp_user.strip()
    app_password = settings.smtp_app_password.replace(" ", "").strip()
    if not sender or not app_password:
        raise RuntimeError("SMTP sender is not configured (set SMTP_USER and SMTP_APP_PASSWORD in .env).")

    ttl_min = max(1, settings.otp_ttl_seconds // 60)
    greeting = f"Hi {recipient_name}," if recipient_name else "Hi,"
    domain = sender.split("@", 1)[1] if "@" in sender else "twiggy.local"

    msg = EmailMessage()
    msg["Subject"] = f"Twiggy Genie password reset code: {code}"
    msg["From"] = f"{settings.smtp_from_name} <{sender}>"
    msg["To"] = to_email
    msg["Reply-To"] = sender
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=domain)

    plain_text = (
        f"{greeting}\n\n"
        f"We received a request to reset your Twiggy Genie password.\n"
        f"Your 6-digit reset code is {code}.\n\n"
        f"This code expires in {ttl_min} minutes. If you did not request a password reset, you can safely ignore this email.\n\n"
        f"Best,\n"
        f"Twiggy Genie"
    )
    html_body = (
        f"<html><body style=\"font-family: Arial, sans-serif; color:#222; font-size:14px; line-height:1.5;\">"
        f"<p>{greeting}</p>"
        f"<p>We received a request to reset your Twiggy Genie password.</p>"
        f"<p>Your 6-digit reset code is: <strong style=\"font-size:18px; letter-spacing:2px;\">{code}</strong></p>"
        f"<p>This code expires in {ttl_min} minutes. If you did not request this, you can safely ignore this email.</p>"
        f"<p>Best,<br/>Twiggy Genie</p>"
        f"</body></html>"
    )
    msg.set_content(plain_text)
    msg.add_alternative(html_body, subtype="html")

    context = ssl.create_default_context()
    if settings.smtp_port == 465:
        with smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, context=context, timeout=15) as server:
            server.login(sender, app_password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as server:
            server.starttls(context=context)
            server.login(sender, app_password)
            server.send_message(msg)
