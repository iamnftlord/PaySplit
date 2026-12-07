"""Shared pytest fixtures for transactional PostgreSQL tests and test doubles."""

from __future__ import annotations

from collections.abc import Generator
from dataclasses import dataclass, replace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import engine, get_db
from app.core.rate_limit import resend_rate_limiter
from app.main import app
from app.providers import MockKycProvider, get_kyc_provider
from app.services.email import EmailSender, get_email_sender


@dataclass(frozen=True)
class SentEmail:
    to_email: str
    first_name: str = ""
    code: str = ""
    expires_minutes: int = 0
    template_key: str = "welcome_verify"
    subject: str = "Verify your PaySplit email"
    text_body: str = ""
    html_body: str = ""


class FakeEmailSender(EmailSender):
    """In-memory email capture double for automated tests."""

    def __init__(self) -> None:
        self.sent: list[SentEmail] = []

    def send_verification_email(
        self,
        *,
        to_email: str,
        first_name: str,
        code: str,
        expires_minutes: int,
    ) -> None:
        self.sent.append(
            SentEmail(
                to_email=to_email,
                first_name=first_name,
                code=code,
                expires_minutes=expires_minutes,
                template_key="welcome_verify",
                subject="Verify your PaySplit email",
            )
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
        self.sent.append(
            SentEmail(
                to_email=to_email,
                template_key=template_key,
                subject=subject,
                text_body=text_body,
                html_body=html_body,
            )
        )


@pytest.fixture()
def db_session() -> Generator[Session, None, None]:
    """Provide a PostgreSQL session wrapped in a rolled-back outer transaction."""
    connection = engine.connect()
    transaction = connection.begin()
    session = Session(bind=connection, join_transaction_mode="create_savepoint")
    try:
        yield session
    finally:
        session.close()
        transaction.rollback()
        connection.close()


@pytest.fixture()
def fake_email_sender() -> FakeEmailSender:
    return FakeEmailSender()


@pytest.fixture()
def client(
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> Generator[TestClient, None, None]:
    """FastAPI TestClient wired to rolled-back DB session and fake email sender."""
    resend_rate_limiter.clear()

    def _override_get_db() -> Generator[Session, None, None]:
        yield db_session

    test_settings = replace(get_settings(), kyc_provider="mock", dojah_mode="mock")
    mock_kyc_provider = MockKycProvider()
    app.dependency_overrides[get_db] = _override_get_db
    app.dependency_overrides[get_email_sender] = lambda: fake_email_sender
    app.dependency_overrides[get_settings] = lambda: test_settings
    app.dependency_overrides[get_kyc_provider] = lambda: mock_kyc_provider

    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        app.dependency_overrides.clear()
        resend_rate_limiter.clear()
