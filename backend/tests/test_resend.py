"""Tests for Resend verification & transactional email integration."""

from __future__ import annotations

import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import app, create_app
from app.providers.exceptions import (
    ProviderAuthError,
    ProviderUnavailableError,
    ProviderValidationError,
)
from app.providers.resend import (
    LiveResendProvider,
    MockResendProvider,
    ResendEmailRequest,
    get_resend_provider,
)
from app.services.email import EmailDeliveryError, ResendEmailSender, get_email_sender


def _resend_settings(**overrides) -> Settings:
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
        "email_provider": "resend",
        "resend_mode": "mock",
        "resend_base_url": "https://api.resend.com",
        "resend_api_key": None,
        "resend_from_email": "onboarding@resend.dev",
        "resend_from_name": "PaySplit",
        "resend_timeout_seconds": 10,
    }
    kwargs.update(overrides)
    return Settings(**kwargs)


def test_mock_resend_provider_captures_verification_code_and_transactional_emails() -> None:
    provider = MockResendProvider()
    res = provider.send_email(
        ResendEmailRequest(
            to=("Ada@Example.com",),
            subject="Verify your PaySplit email",
            from_email="onboarding@resend.dev",
            from_name="PaySplit",
            text="Your PaySplit verification code is 492817.",
            html="<p>Code: <strong>492817</strong></p>",
            tags=(("category", "verification"),),
            code="492817",
        )
    )
    assert res.id.startswith("re_mock_")
    assert res.to == ("ada@example.com",)
    assert res.from_address == "PaySplit <onboarding@resend.dev>"

    outbox = provider.get_outbox()
    assert len(outbox) == 1
    assert outbox[0].code == "492817"
    assert outbox[0].tags == {"category": "verification"}

    # Fallback OTP code extraction from text body when `code` hint is omitted.
    provider.send_email(
        ResendEmailRequest(
            to=("admin@paysplit.local",),
            subject="PaySplit Admin Password Reset Code",
            from_email="onboarding@resend.dev",
            text="Your PaySplit Admin password reset code is: 731904",
        )
    )
    assert provider.get_outbox()[0].code == "731904"


def test_mock_resend_provider_rejects_invalid_payloads() -> None:
    provider = MockResendProvider()
    with pytest.raises(ProviderValidationError, match="at least one recipient"):
        provider.send_email(
            ResendEmailRequest(
                to=(),
                subject="Hello",
                from_email="onboarding@resend.dev",
                text="Test body",
            )
        )
    with pytest.raises(ProviderValidationError, match="valid email address"):
        provider.send_email(
            ResendEmailRequest(
                to=("not-an-email",),
                subject="Hello",
                from_email="onboarding@resend.dev",
                text="Test body",
            )
        )


def test_live_resend_provider_posts_expected_http_request_and_maps_errors() -> None:
    captured: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(request)
        return httpx.Response(
            200,
            json={"id": "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794"},
        )

    settings = _resend_settings(
        resend_mode="live",
        resend_api_key="re_test_secret_123",
        resend_from_email="noreply@paysplit.app",
        resend_from_name="PaySplit",
    )
    live = LiveResendProvider(settings, transport=httpx.MockTransport(handler))
    sender = ResendEmailSender(settings, live)

    sender.send_verification_email(
        to_email="samuel@example.com",
        first_name="Samuel",
        code="583920",
        expires_minutes=15,
    )

    assert len(captured) == 1
    req = captured[0]
    assert req.method == "POST"
    assert str(req.url) == "https://api.resend.com/emails"
    assert req.headers["Authorization"] == "Bearer re_test_secret_123"
    body = json.loads(req.content.decode("utf-8"))
    assert body["from"] == "PaySplit <noreply@paysplit.app>"
    assert body["to"] == ["samuel@example.com"]
    assert body["subject"] == "Verify your PaySplit email"
    assert "583920" in body["text"]
    assert "583920" in body["html"]
    assert body["tags"] == [{"name": "category", "value": "verification"}]

    # Error mapping: 401 -> ProviderAuthError -> EmailDeliveryError
    auth_fail = LiveResendProvider(
        settings,
        transport=httpx.MockTransport(
            lambda r: httpx.Response(401, json={"message": "API key is invalid"})
        ),
    )
    with pytest.raises(ProviderAuthError, match="authentication failed"):
        auth_fail.send_email(
            ResendEmailRequest(
                to=("samuel@example.com",),
                subject="Verify",
                from_email="noreply@paysplit.app",
                text="Code 123456",
            )
        )

    # Error mapping: 429/500 -> ProviderUnavailableError
    rate_limit = LiveResendProvider(
        settings,
        transport=httpx.MockTransport(
            lambda r: httpx.Response(429, json={"message": "Too many requests"})
        ),
    )
    with pytest.raises(ProviderUnavailableError, match="temporarily unavailable"):
        rate_limit.send_email(
            ResendEmailRequest(
                to=("samuel@example.com",),
                subject="Verify",
                from_email="noreply@paysplit.app",
                text="Code 123456",
            )
        )

    # ResendEmailSender wraps ProviderError into EmailDeliveryError for route rollback.
    wrapped_sender = ResendEmailSender(settings, rate_limit)
    with pytest.raises(EmailDeliveryError, match="Unable to send verification email"):
        wrapped_sender.send_verification_email(
            to_email="samuel@example.com",
            first_name="Samuel",
            code="583920",
            expires_minutes=15,
        )

    # Error mapping: 422 -> ProviderValidationError
    validation_fail = LiveResendProvider(
        settings,
        transport=httpx.MockTransport(
            lambda r: httpx.Response(
                422, json={"message": "The paysplit.app domain is not verified."}
            )
        ),
    )
    with pytest.raises(ProviderValidationError, match="domain is not verified"):
        validation_fail.send_email(
            ResendEmailRequest(
                to=("samuel@example.com",),
                subject="Verify",
                from_email="noreply@paysplit.app",
                text="Code 123456",
            )
        )

    # Error mapping: network error -> ProviderUnavailableError
    def raise_connect_error(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("DNS lookup failed", request=request)

    offline = LiveResendProvider(
        settings, transport=httpx.MockTransport(raise_connect_error)
    )
    with pytest.raises(ProviderUnavailableError, match="temporarily unavailable"):
        offline.send_email(
            ResendEmailRequest(
                to=("samuel@example.com",),
                subject="Verify",
                from_email="noreply@paysplit.app",
                text="Code 123456",
            )
        )


def test_mock_resend_end_to_end_register_resend_and_verify_code(
    client: TestClient,
) -> None:
    settings = _resend_settings()
    provider = get_resend_provider(settings)
    assert isinstance(provider, MockResendProvider)
    provider.clear_outbox()

    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_email_sender] = lambda: ResendEmailSender(
        settings, provider
    )

    reg_res = client.post(
        "/auth/register",
        json={
            "first_name": "Ada",
            "last_name": "Lovelace",
            "email": "resend-user@example.com",
            "password": "StrongPassword!123",
            "confirm_password": "StrongPassword!123",
        },
    )
    assert reg_res.status_code == 202

    outbox_res = client.get("/mock/resend/outbox")
    assert outbox_res.status_code == 200
    items = outbox_res.json()
    assert len(items) == 1
    assert items[0]["recipients"] == ["resend-user@example.com"]
    assert items[0]["tags"] == {"category": "verification"}
    code = items[0]["code"]
    assert code is not None and len(code) == 6 and code.isdigit()

    verify_res = client.post(
        "/auth/verify-email",
        json={"email": "resend-user@example.com", "code": code},
    )
    assert verify_res.status_code == 200
    assert verify_res.json()["user"]["email_verified"] is True
    assert verify_res.json()["access_token"]

    # Also test mock mirror POST /mock/resend/emails and transactional dispatch.
    direct_res = client.post(
        "/mock/resend/emails",
        json={
            "from": "PaySplit <onboarding@resend.dev>",
            "to": ["alerts@example.com"],
            "subject": "Salary Split Complete",
            "text": "Your salary split has been completed.",
        },
    )
    assert direct_res.status_code == 200
    assert direct_res.json()["id"].startswith("re_mock_")

    sender = ResendEmailSender(settings, provider)
    sender.send_transactional_email(
        template_key="admin_password_reset",
        to_email="admin@paysplit.local",
        subject="PaySplit Admin Password Reset Code",
        text_body="Your PaySplit Admin password reset code is: 654321",
        html_body="<p>Code: <strong>654321</strong></p>",
    )
    latest = client.get("/mock/resend/outbox").json()[0]
    assert latest["recipients"] == ["admin@paysplit.local"]
    assert latest["code"] == "654321"
    assert latest["tags"] == {"category": "admin_password_reset"}


def test_production_blocks_mock_resend_and_hides_mock_resend_routes() -> None:
    with pytest.raises(ValueError, match="Mock Resend provider"):
        _resend_settings(
            app_env="production",
            jwt_secret_key="prod-secret-at-least-32-characters-long!",
            payment_provider="paystack",
            paystack_secret_key="sk_live_prod_secret",
            email_provider="resend",
            resend_mode="mock",
        )

    prod_settings = _resend_settings(
        app_env="production",
        jwt_secret_key="prod-secret-at-least-32-characters-long!",
        payment_provider="paystack",
        paystack_secret_key="sk_live_prod_secret",
        email_provider="resend",
        resend_mode="live",
        resend_api_key="re_live_key",
        resend_from_email="noreply@paysplit.app",
    )
    prod_app = create_app(settings=prod_settings)
    prod_client = TestClient(prod_app)
    assert prod_client.get("/mock/resend/outbox").status_code == 404
