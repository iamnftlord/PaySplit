"""Tests for Termii mock and live verification providers and endpoints."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from unittest.mock import MagicMock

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
from app.providers.termii import (
    LiveTermiiProvider,
    MockTermiiProvider,
    TermiiEmailOtpRequest,
    TermiiSmsOtpSendRequest,
    TermiiSmsOtpVerifyRequest,
    get_termii_provider,
)
from app.services.email import TermiiEmailSender, get_email_sender


def _termii_settings(**overrides) -> Settings:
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
        "email_provider": "termii",
        "termii_mode": "mock",
        "termii_base_url": "https://api.ng.termii.com",
        "termii_api_key": None,
        "termii_email_configuration_id": "cfg-123",
        "termii_sender_id": "PaySplit",
    }
    kwargs.update(overrides)
    return Settings(**kwargs)


def test_mock_termii_email_otp_and_outbox() -> None:
    provider = MockTermiiProvider()
    res = provider.send_email_otp(
        TermiiEmailOtpRequest(
            email_address="Ada@Example.com",
            code="092471",
            email_configuration_id="0a53c416-uocj-95af-ab3c306aellc",
        )
    )
    assert res.code == "ok"
    assert res.message == "Email sent successfully"
    assert res.message_id.startswith("trm_mock_msg_")

    outbox = provider.get_outbox()
    assert len(outbox) == 1
    assert outbox[0].channel == "email"
    assert outbox[0].recipient == "ada@example.com"
    assert outbox[0].code == "092471"


def test_mock_termii_sms_send_and_verify_flow() -> None:
    provider = MockTermiiProvider()
    send_res = provider.send_token(
        TermiiSmsOtpSendRequest(
            to="2347065250817",
            sender_id="PaySplit",
            channel="dnd",
            pin_type="NUMERIC",
            pin_attempts=2,
            pin_time_to_live=5,
            pin_length=6,
            pin_placeholder="< 1234 >",
            message_text="Your verification code is < 1234 >. It expires in 5 minutes.",
        )
    )
    assert send_res.code == "Ok"
    assert send_res.sms_status == "Success"
    assert send_res.to == "2347065250817"

    otp = provider.get_outbox()[0].code
    assert len(otp) == 6 and otp.isdigit()

    wrong_pin = "000000" if otp != "000000" else "999999"
    bad_verify = provider.verify_token(
        TermiiSmsOtpVerifyRequest(pin_id=send_res.pin_id, pin=wrong_pin)
    )
    assert bad_verify.verified is False
    assert bad_verify.status == "Failed"

    ok_verify = provider.verify_token(
        TermiiSmsOtpVerifyRequest(pin_id=send_res.pin_id, pin=otp)
    )
    assert ok_verify.verified is True
    assert ok_verify.status == "Verified"
    assert ok_verify.msisdn == "2347065250817"

    # Verified token cannot be reused.
    reuse_verify = provider.verify_token(
        TermiiSmsOtpVerifyRequest(pin_id=send_res.pin_id, pin=otp)
    )
    assert reuse_verify.verified is False
    assert reuse_verify.status == "Failed"


def test_mock_termii_expired_token_returns_expired_status() -> None:
    provider = MockTermiiProvider()
    send_res = provider.send_token(
        TermiiSmsOtpSendRequest(to="2348012345678", sender_id="PaySplit")
    )
    otp = provider.get_outbox()[0].code
    provider._pins[send_res.pin_id].expires_at = datetime.now(UTC) - timedelta(minutes=1)

    res = provider.verify_token(
        TermiiSmsOtpVerifyRequest(pin_id=send_res.pin_id, pin=otp)
    )
    assert res.verified is False
    assert res.status == "Expired"


def test_mock_termii_rejects_invalid_sms_payload() -> None:
    provider = MockTermiiProvider()
    with pytest.raises(ProviderValidationError, match="international phone number"):
        provider.send_token(
            TermiiSmsOtpSendRequest(to="+2348012345678", sender_id="PaySplit")
        )
    with pytest.raises(ProviderValidationError, match="pin_placeholder"):
        provider.send_token(
            TermiiSmsOtpSendRequest(
                to="2348012345678",
                sender_id="PaySplit",
                pin_placeholder="<1234>",
                message_text="Missing placeholder",
            )
        )


def test_mock_termii_http_endpoints_and_register_end_to_end(
    client: TestClient,
) -> None:
    provider = get_termii_provider(_termii_settings())
    assert isinstance(provider, MockTermiiProvider)
    provider.clear()

    # Wire TermiiEmailSender into /auth/register for this test.
    settings = _termii_settings()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_email_sender] = lambda: TermiiEmailSender(
        settings, provider
    )

    reg_res = client.post(
        "/auth/register",
        json={
            "first_name": "Ada",
            "last_name": "Lovelace",
            "email": "termii-user@example.com",
            "password": "StrongPass!123",
            "confirm_password": "StrongPass!123",
        },
    )
    assert reg_res.status_code == 202

    # Add another recipient to verify outbox recipient/channel filtering returns only the target user's code.
    client.post(
        "/auth/register",
        json={
            "first_name": "Grace",
            "last_name": "Hopper",
            "email": "grace@example.com",
            "password": "StrongPass!123",
            "confirm_password": "StrongPass!123",
        },
    )

    outbox_res = client.get(
        "/mock/termii/outbox",
        params={"recipient": "TERMII-USER@example.com", "channel": "email"},
    )
    assert outbox_res.status_code == 200
    items = outbox_res.json()
    assert len(items) == 1
    assert items[0]["channel"] == "email"
    assert items[0]["recipient"] == "termii-user@example.com"
    code = items[0]["code"]
    assert reg_res.json()["dev_verification_code"] == code

    verify_res = client.post(
        "/auth/verify-email",
        json={"email": "termii-user@example.com", "code": code},
    )
    assert verify_res.status_code == 200

    # Also test Termii SMS mock HTTP mirror endpoints.
    sms_send = client.post(
        "/mock/termii/api/sms/otp/send",
        json={
            "api_key": "mock-key",
            "pin_type": "NUMERIC",
            "to": "2347065250817",
            "from": "PaySplit",
            "channel": "dnd",
            "pin_attempts": 3,
            "pin_time_to_live": 5,
            "pin_length": 6,
            "pin_placeholder": "< 1234 >",
            "message_text": "Your PaySplit code is < 1234 >.",
        },
    )
    assert sms_send.status_code == 200
    pin_id = sms_send.json()["pinId"]
    sms_pin = client.get("/mock/termii/outbox").json()[0]["code"]

    sms_verify = client.post(
        "/mock/termii/api/sms/otp/verify",
        json={"api_key": "mock-key", "pin_id": pin_id, "pin": sms_pin},
    )
    assert sms_verify.status_code == 200
    assert sms_verify.json()["status"] == "Verified"
    assert sms_verify.json()["verified"] is True


def test_live_termii_provider_posts_documented_payloads(monkeypatch) -> None:
    mock_response = MagicMock()
    mock_response.status_code = 200
    mock_response.json.return_value = {
        "code": "ok",
        "message": "Email sent successfully",
        "message_id": "trm_live_1",
    }
    mock_client = MagicMock()
    mock_client.__enter__.return_value = mock_client
    mock_client.post.return_value = mock_response
    monkeypatch.setattr(httpx, "Client", MagicMock(return_value=mock_client))

    live = LiveTermiiProvider(
        _termii_settings(
            termii_mode="live",
            termii_api_key="live-api-key",
            termii_base_url="https://api.ng.termii.com",
        )
    )
    res = live.send_email_otp(
        TermiiEmailOtpRequest(
            email_address="ada@example.com",
            code="123456",
            email_configuration_id="cfg-123",
        )
    )
    assert res.code == "ok"
    assert res.message_id == "trm_live_1"
    mock_client.post.assert_called_once_with(
        "https://api.ng.termii.com/api/email/otp/send",
        json={
            "api_key": "live-api-key",
            "email_address": "ada@example.com",
            "code": "123456",
            "email_configuration_id": "cfg-123",
        },
        headers={"Content-Type": "application/json"},
    )

    mock_response.status_code = 401
    with pytest.raises(ProviderAuthError):
        live.send_email_otp(
            TermiiEmailOtpRequest(
                email_address="ada@example.com",
                code="123456",
                email_configuration_id="cfg-123",
            )
        )

    mock_client.post.side_effect = httpx.ConnectTimeout("timeout")
    with pytest.raises(ProviderUnavailableError):
        live.send_email_otp(
            TermiiEmailOtpRequest(
                email_address="ada@example.com",
                code="123456",
                email_configuration_id="cfg-123",
            )
        )


def test_production_disables_mock_termii_routes_and_blocks_mock_mode() -> None:
    with pytest.raises(ValueError, match="Mock Termii provider"):
        _termii_settings(
            app_env="production",
            jwt_secret_key="a-very-strong-production-secret-32chars!",
            email_provider="termii",
            termii_mode="mock",
        )

    prod_settings = _termii_settings(
        app_env="production",
        jwt_secret_key="a-very-strong-production-secret-32chars!",
        email_provider="termii",
        termii_mode="live",
        termii_api_key="live-key",
        termii_email_configuration_id="live-cfg",
    )
    prod_app = create_app(prod_settings)
    prod_client = TestClient(prod_app)
    assert prod_client.get("/mock/termii/outbox").status_code == 404


def test_production_mock_otp_feature_flag_and_cors(
    client: TestClient,
) -> None:
    provider = get_termii_provider(_termii_settings())
    assert isinstance(provider, MockTermiiProvider)
    provider.clear()

    prod_flag_settings = _termii_settings(
        app_env="production",
        jwt_secret_key="a-very-strong-production-secret-32chars!",
        payment_provider="paystack",
        paystack_secret_key="sk_test_example_secret_12345",
        email_provider="termii",
        termii_mode="mock",
        feature_mock_otp_preview=True,
        cors_origins=("http://localhost:5173", "https://pay-split-psi.vercel.app"),
    )
    prod_flag_app = create_app(prod_flag_settings)
    prod_flag_client = TestClient(prod_flag_app)
    outbox_check = prod_flag_client.get(
        "/mock/termii/outbox",
        headers={"Origin": "https://pay-split-psi.vercel.app"},
    )
    assert outbox_check.status_code == 200
    assert (
        outbox_check.headers.get("access-control-allow-origin")
        == "https://pay-split-psi.vercel.app"
    )

    app.dependency_overrides[get_settings] = lambda: prod_flag_settings
    app.dependency_overrides[get_email_sender] = lambda: TermiiEmailSender(
        prod_flag_settings, provider
    )

    reg_res = client.post(
        "/auth/register",
        headers={"Origin": "https://pay-split-psi.vercel.app"},
        json={
            "first_name": "Ada",
            "last_name": "Vercel",
            "email": "vercel-otp@example.com",
            "password": "StrongPass!123",
            "confirm_password": "StrongPass!123",
        },
    )
    assert reg_res.status_code == 202
    reg_body = reg_res.json()
    assert len(reg_body["dev_verification_code"]) == 6
    assert (
        reg_res.headers.get("access-control-allow-origin")
        == "https://pay-split-psi.vercel.app"
    )

    outbox_items = client.get(
        "/mock/termii/outbox",
        params={"recipient": "vercel-otp@example.com", "channel": "email"},
    ).json()
    assert len(outbox_items) == 1
    assert outbox_items[0]["code"] == reg_body["dev_verification_code"]

    verify_res = client.post(
        "/auth/verify-email",
        json={"email": "vercel-otp@example.com", "code": reg_body["dev_verification_code"]},
    )
    assert verify_res.status_code == 200
    assert verify_res.json()["user"]["email_verified"] is True
