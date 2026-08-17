"""Transactional email sending for CyberPulse account verification via Brevo SMTP."""

import logging
import smtplib
from email.message import EmailMessage

from .config import settings

logger = logging.getLogger("cyberpulse.email")


def send_verification_email(to_email: str, to_name: str, token: str) -> None:
    verify_url = f"{settings.backend_url}/api/auth/verify-email?token={token}"

    subject = "Verify your CyberPulse account"

    text_body = (
        f"Hi {to_name},\n\n"
        "Thanks for signing up for CyberPulse! Please confirm your email address "
        f"by clicking the link below (expires in "
        f"{settings.email_verification_expire_hours} hours):\n\n"
        f"{verify_url}\n\n"
        "You won't be able to log in until you verify your email.\n\n"
        "If you didn't create this account, you can safely ignore this message."
    )

    html_body = (
        f"<p>Hi {to_name},</p>"
        "<p>Thanks for signing up for CyberPulse! Please confirm your email address "
        f"by clicking the link below (expires in "
        f"{settings.email_verification_expire_hours} hours):</p>"
        f'<p><a href="{verify_url}">Verify your CyberPulse account</a></p>'
        "<p>You won't be able to log in until you verify your email.</p>"
        "<p>If you didn't create this account, you can safely ignore this message.</p>"
    )

    if not settings.smtp_password:
        logger.info(
            "SMTP not configured — verification link for %s: %s",
            to_email,
            verify_url,
        )
        return

    message = EmailMessage()
    message["From"] = settings.smtp_from_email
    message["To"] = to_email
    message["Subject"] = subject

    message.set_content(text_body)
    message.add_alternative(html_body, subtype="html")

    try:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as server:
            server.starttls()
            server.login(settings.smtp_username, settings.smtp_password)
            server.send_message(message)

        logger.info("Verification email sent successfully to %s", to_email)

    except (smtplib.SMTPException, OSError):
        logger.exception(
            "Failed to send verification email to %s via Brevo SMTP",
            to_email,
        )