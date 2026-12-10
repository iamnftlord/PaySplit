"""Transactional email abstraction, console dev sender, SMTP, Termii, and Resend."""

from __future__ import annotations

import html
import logging
import smtplib
import ssl
from abc import ABC, abstractmethod
from email.message import EmailMessage
from email.utils import formataddr

from fastapi import Depends

from app.core.config import Settings, get_settings
from app.providers.exceptions import ProviderError
from app.providers.resend import (
    ResendEmailRequest,
    ResendProvider,
    get_resend_provider,
)
from app.providers.termii import (
    TermiiEmailOtpRequest,
    TermiiProvider,
    get_termii_provider,
)

logger = logging.getLogger(__name__)


class EmailDeliveryError(Exception):
    """Raised when an email provider fails to deliver a message."""


def _build_verification_content(
    *,
    first_name: str,
    code: str,
    expires_minutes: int,
) -> tuple[str, str, str]:
    """Build subject, plain-text body, and HTML body for a 6-digit verification code."""
    safe_name = first_name.strip() or "there"
    escaped_name = html.escape(safe_name)
    escaped_code = html.escape(code)
    subject = "Verify your PaySplit email"
    text_body = (
        f"Hi {safe_name},\n\n"
        f"Your PaySplit email verification code is: {code}\n\n"
        f"This code expires in {expires_minutes} minutes.\n"
        "If you did not request this, you can safely ignore this email.\n"
    )
    html_body = f"""\
<!doctype html>
<html>
  <body style="font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #101828; line-height: 1.5;">
    <div style="max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #EAECF0; border-radius: 16px;">
      <h2 style="margin: 0 0 12px; font-size: 20px;">Verify your email</h2>
      <p style="margin: 0 0 16px; color: #475467;">Hi {escaped_name},</p>
      <p style="margin: 0 0 16px; color: #475467;">Use this 6-digit verification code to verify your PaySplit account:</p>
      <div style="margin: 20px 0; padding: 14px; text-align: center; background: #F9FAFB; border: 1px solid #D0D5DD; border-radius: 12px; font-size: 28px; font-weight: 600; letter-spacing: 6px; color: #101828;">
        {escaped_code}
      </div>
      <p style="margin: 0; font-size: 13px; color: #667085;">This code expires in {expires_minutes} minutes. If you did not create a PaySplit account, you can safely ignore this message.</p>
    </div>
  </body>
</html>
"""
    return subject, text_body, html_body


class EmailSender(ABC):
    """Contract for sending transactional emails."""

    @abstractmethod
    def send_verification_email(
        self,
        *,
        to_email: str,
        first_name: str,
        code: str,
        expires_minutes: int,
    ) -> None:
        """Send an email verification code to a newly registered or unverified user."""

    def send_transactional_email(
        self,
        *,
        template_key: str,
        to_email: str,
        subject: str,
        text_body: str,
        html_body: str,
    ) -> None:
        """Send a formatted transactional notification email."""
        logger.info(
            "EmailSender (%s) handled template=%s to=%s",
            type(self).__name__,
            template_key,
            to_email,
        )


class ConsoleEmailSender(EmailSender):
    """Development email sender that logs verification messages to the console."""

    def send_verification_email(
        self,
        *,
        to_email: str,
        first_name: str,
        code: str,
        expires_minutes: int,
    ) -> None:
        logger.info(
            "DEV EMAIL [verification] to=%s name=%s code=%s expires_in=%dm",
            to_email,
            first_name,
            code,
            expires_minutes,
        )

    def send_transactional_email(
        self,
        *,
        template_key: str,
        to_email: str,
        subject: str,
        text_body: str,
        html_body: str,
    ) -> None:
        logger.info(
            "DEV EMAIL [%s] to=%s subject=%s",
            template_key,
            to_email,
            subject,
        )


class ResendEmailSender(EmailSender):
    """Verification and transactional email sender backed by Resend's REST API."""

    def __init__(self, settings: Settings, provider: ResendProvider) -> None:
        self._from_email = settings.resend_from_email
        self._from_name = settings.resend_from_name
        self._provider = provider

    def send_verification_email(
        self,
        *,
        to_email: str,
        first_name: str,
        code: str,
        expires_minutes: int,
    ) -> None:
        subject, text_body, html_body = _build_verification_content(
            first_name=first_name,
            code=code,
            expires_minutes=expires_minutes,
        )
        try:
            self._provider.send_email(
                ResendEmailRequest(
                    to=(to_email,),
                    subject=subject,
                    from_email=self._from_email,
                    from_name=self._from_name,
                    text=text_body,
                    html=html_body,
                    tags=(("category", "verification"),),
                    code=code,
                )
            )
        except ProviderError as exc:
            logger.error("Resend verification email dispatch failed: %s", exc)
            raise EmailDeliveryError(
                "Unable to send verification email right now. Please try again shortly."
            ) from exc

    def send_transactional_email(
        self,
        *,
        template_key: str,
        to_email: str,
        subject: str,
        text_body: str,
        html_body: str,
    ) -> None:
        try:
            self._provider.send_email(
                ResendEmailRequest(
                    to=(to_email,),
                    subject=subject,
                    from_email=self._from_email,
                    from_name=self._from_name,
                    text=text_body,
                    html=html_body,
                    tags=(("category", template_key),),
                )
            )
        except ProviderError as exc:
            logger.error(
                "Resend transactional email dispatch failed template=%s: %s",
                template_key,
                exc,
            )
            raise EmailDeliveryError(
                "Unable to send email notification right now. Please try again shortly."
            ) from exc


class TermiiEmailSender(EmailSender):
    """Verification email sender backed by Termii's Email Token API."""

    def __init__(self, settings: Settings, provider: TermiiProvider) -> None:
        self._email_configuration_id = settings.termii_email_configuration_id
        self._provider = provider

    def send_verification_email(
        self,
        *,
        to_email: str,
        first_name: str,
        code: str,
        expires_minutes: int,
    ) -> None:
        try:
            self._provider.send_email_otp(
                TermiiEmailOtpRequest(
                    email_address=to_email,
                    code=code,
                    email_configuration_id=self._email_configuration_id,
                )
            )
        except ProviderError as exc:
            logger.error("Termii email OTP dispatch failed: %s", exc)
            raise EmailDeliveryError(
                "Unable to send verification email right now. Please try again shortly."
            ) from exc


class SMTPEmailSender(EmailSender):
    """Transactional email sender using standard SMTP (STARTTLS or SSL/TLS)."""

    def __init__(self, settings: Settings) -> None:
        if not settings.smtp_host:
            raise ValueError("SMTP_HOST must be configured for SMTPEmailSender.")
        self._host = settings.smtp_host
        self._port = settings.smtp_port
        self._username = settings.smtp_username
        self._password = settings.smtp_password
        self._from_email = settings.smtp_from_email
        self._from_name = settings.smtp_from_name
        self._use_tls = settings.smtp_use_tls
        self._use_ssl = settings.smtp_use_ssl
        self._timeout = settings.smtp_timeout_seconds

    def _build_verification_message(
        self,
        *,
        to_email: str,
        first_name: str,
        code: str,
        expires_minutes: int,
    ) -> EmailMessage:
        subject, text_body, html_body = _build_verification_content(
            first_name=first_name,
            code=code,
            expires_minutes=expires_minutes,
        )
        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = formataddr((self._from_name, self._from_email))
        msg["To"] = to_email
        msg.set_content(text_body)
        msg.add_alternative(html_body, subtype="html")
        return msg

    def _dispatch_smtp_message(
        self,
        msg: EmailMessage,
        *,
        to_email: str,
        log_label: str,
        error_message: str = "Unable to send email notification right now. Please try again shortly.",
    ) -> None:
        ssl_context = ssl.create_default_context()

        try:
            if self._use_ssl:
                with smtplib.SMTP_SSL(
                    self._host,
                    self._port,
                    timeout=self._timeout,
                    context=ssl_context,
                ) as server:
                    if self._username and self._password:
                        server.login(self._username, self._password)
                    server.send_message(msg)
            else:
                with smtplib.SMTP(
                    self._host,
                    self._port,
                    timeout=self._timeout,
                ) as server:
                    server.ehlo()
                    if self._use_tls:
                        server.starttls(context=ssl_context)
                        server.ehlo()
                    if self._username and self._password:
                        server.login(self._username, self._password)
                    server.send_message(msg)
        except (smtplib.SMTPException, OSError) as exc:
            logger.error(
                "SMTP email delivery failed host=%s port=%s error=%s",
                self._host,
                self._port,
                exc.__class__.__name__,
            )
            raise EmailDeliveryError(error_message) from exc

        logger.info("SMTP %s email sent to=%s", log_label, to_email)

    def send_verification_email(
        self,
        *,
        to_email: str,
        first_name: str,
        code: str,
        expires_minutes: int,
    ) -> None:
        msg = self._build_verification_message(
            to_email=to_email,
            first_name=first_name,
            code=code,
            expires_minutes=expires_minutes,
        )
        self._dispatch_smtp_message(
            msg,
            to_email=to_email,
            log_label="verification",
            error_message="Unable to send verification email right now. Please try again shortly.",
        )

    def send_transactional_email(
        self,
        *,
        template_key: str,
        to_email: str,
        subject: str,
        text_body: str,
        html_body: str,
    ) -> None:
        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = formataddr((self._from_name, self._from_email))
        msg["To"] = to_email
        msg.set_content(text_body)
        msg.add_alternative(html_body, subtype="html")
        self._dispatch_smtp_message(
            msg,
            to_email=to_email,
            log_label=template_key,
        )


def get_email_sender(
    settings: Settings = Depends(get_settings),
) -> EmailSender:
    """Return the configured EmailSender implementation."""
    provider_choice = settings.resolved_email_provider
    if provider_choice == "resend":
        return ResendEmailSender(settings, get_resend_provider(settings))
    if provider_choice == "termii":
        return TermiiEmailSender(settings, get_termii_provider(settings))
    if provider_choice == "smtp":
        return SMTPEmailSender(settings)
    if settings.is_production:
        raise RuntimeError("ConsoleEmailSender cannot be used in production.")
    return ConsoleEmailSender()
