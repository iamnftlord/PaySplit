"""Tests for email sender selection, SMTP delivery, and failure rollback."""

from __future__ import annotations

import smtplib
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.main import app
from app.models.user import User
from app.providers.resend import MockResendProvider
from app.services.email import (
    ConsoleEmailSender,
    EmailDeliveryError,
    EmailSender,
    ResendEmailSender,
    SMTPEmailSender,
    get_email_sender,
)


def _settings(**overrides) -> Settings:
    kwargs = {
        "app_env": "development",
        "app_name": "PaySplit",
        "log_level": "INFO",
        "database_url": "postgresql+psycopg2://user:pass@localhost:5432/paysplit",
        "jwt_secret_key": "dev-only-insecure-secret-change-me-32bytes",
        "jwt_algorithm": "HS256",
        "access_token_expire_minutes": 60,
        "email_verification_expire_minutes": 15,
        "resend_verification_cooldown_seconds": 60,
        "resend_verification_max_per_hour": 5,
        "payment_provider": "mock",
        "kyc_provider": "mock",
        "mock_webhook_secret": None,
        "cors_origins": ("http://localhost:5173",),
        "feature_wallet_to_salary_transfer": False,
        "email_provider": "auto",
        "smtp_host": None,
        "smtp_port": 587,
        "smtp_username": None,
        "smtp_password": None,
        "smtp_from_email": "noreply@paysplit.local",
        "smtp_from_name": "PaySplit",
        "smtp_use_tls": True,
        "smtp_use_ssl": False,
        "smtp_timeout_seconds": 10,
    }
    kwargs.update(overrides)
    return Settings(**kwargs)


def test_get_email_sender_selects_console_smtp_or_resend() -> None:
    console_sender = get_email_sender(_settings(email_provider="auto", smtp_host=None))
    assert isinstance(console_sender, ConsoleEmailSender)

    smtp_sender = get_email_sender(
        _settings(email_provider="auto", smtp_host="smtp.example.com")
    )
    assert isinstance(smtp_sender, SMTPEmailSender)

    resend_auto_sender = get_email_sender(
        _settings(
            email_provider="auto",
            resend_mode="live",
            resend_api_key="re_auto_key",
        )
    )
    assert isinstance(resend_auto_sender, ResendEmailSender)

    resend_mock_sender = get_email_sender(
        _settings(email_provider="resend", resend_mode="mock")
    )
    assert isinstance(resend_mock_sender, ResendEmailSender)
    assert isinstance(resend_mock_sender._provider, MockResendProvider)


def test_smtp_config_validation_rejects_invalid_combinations() -> None:
    with pytest.raises(ValueError, match="SMTP_USE_TLS and SMTP_USE_SSL"):
        _settings(smtp_use_tls=True, smtp_use_ssl=True)

    with pytest.raises(ValueError, match="SMTP_HOST is required"):
        _settings(email_provider="smtp", smtp_host=None)

    with pytest.raises(ValueError, match="Console email sender"):
        _settings(
            app_env="production",
            jwt_secret_key="a-very-strong-production-secret-32chars!",
            email_provider="console",
        )


def test_smtp_email_sender_sends_starttls_message(monkeypatch) -> None:
    mock_server = MagicMock()
    mock_cm = MagicMock()
    mock_cm.__enter__.return_value = mock_server
    smtp_ctor = MagicMock(return_value=mock_cm)
    monkeypatch.setattr(smtplib, "SMTP", smtp_ctor)

    sender = SMTPEmailSender(
        _settings(
            smtp_host="smtp.gmail.com",
            smtp_port=587,
            smtp_username="sender@gmail.com",
            smtp_password="app-password",
            smtp_from_email="sender@gmail.com",
        )
    )
    sender.send_verification_email(
        to_email="ada@example.com",
        first_name="Ada",
        code="482910",
        expires_minutes=15,
    )

    smtp_ctor.assert_called_once_with("smtp.gmail.com", 587, timeout=10)
    mock_server.starttls.assert_called_once()
    mock_server.login.assert_called_once_with("sender@gmail.com", "app-password")
    mock_server.send_message.assert_called_once()

    sent_msg = mock_server.send_message.call_args.args[0]
    assert sent_msg["To"] == "ada@example.com"
    assert sent_msg["Subject"] == "Verify your PaySplit email"
    assert "482910" in sent_msg.as_string()


def test_smtp_email_sender_wraps_smtp_errors(monkeypatch) -> None:
    monkeypatch.setattr(
        smtplib,
        "SMTP",
        MagicMock(side_effect=smtplib.SMTPConnectError(421, "Service unavailable")),
    )
    sender = SMTPEmailSender(_settings(smtp_host="smtp.example.com"))

    with pytest.raises(EmailDeliveryError, match="Unable to send verification email"):
        sender.send_verification_email(
            to_email="ada@example.com",
            first_name="Ada",
            code="123456",
            expires_minutes=15,
        )


def test_register_rolls_back_user_when_email_delivery_fails(
    client: TestClient,
    db_session: Session,
) -> None:
    class FailingEmailSender(EmailSender):
        def send_verification_email(
            self,
            *,
            to_email: str,
            first_name: str,
            code: str,
            expires_minutes: int,
        ) -> None:
            raise EmailDeliveryError("SMTP unreachable")

    app.dependency_overrides[get_email_sender] = lambda: FailingEmailSender()

    res = client.post(
        "/auth/register",
        json={
            "first_name": "Ada",
            "last_name": "Lovelace",
            "email": "rollback@example.com",
            "password": "StrongPass!123",
            "confirm_password": "StrongPass!123",
        },
    )
    assert res.status_code == 503

    count = db_session.scalar(
        select(func.count())
        .select_from(User)
        .where(User.email == "rollback@example.com")
    )
    assert count == 0
