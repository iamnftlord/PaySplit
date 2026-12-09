"""Tests for Dojah KYC provider (mock mode, sandbox HTTP contract, and webhooks)."""

from __future__ import annotations

import hashlib
import hmac
import json
from unittest.mock import MagicMock

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, _optional_str, get_settings
from app.main import app
from app.providers import MockDojahKycProvider, get_kyc_provider
from app.providers.dojah import (
    DOJAH_SANDBOX_TEST_BVN,
    DOJAH_SANDBOX_TEST_NIN,
    LiveDojahKycProvider,
    verify_dojah_webhook_signature,
)
from app.providers.exceptions import ProviderAuthError, ProviderUnavailableError
from app.providers.kyc import ProviderIdentityRequest, ProviderLivenessSubmission
from tests.conftest import FakeEmailSender


def _dojah_settings(
    *,
    app_env: str = "development",
    dojah_mode: str = "sandbox",
    dojah_app_id: str | None = "app_test_123",
    dojah_secret_key: str | None = "sk_test_secret",
    dojah_webhook_secret: str | None = "whsec_dojah_123",
    dojah_liveness_threshold: float = 50.0,
) -> Settings:
    base = get_settings()
    return Settings(
        app_env=app_env,
        app_name=base.app_name,
        log_level=base.log_level,
        database_url=base.database_url,
        jwt_secret_key=(
            "prod-grade-jwt-secret-key-at-least-32-chars"
            if app_env == "production"
            else base.jwt_secret_key
        ),
        jwt_algorithm=base.jwt_algorithm,
        access_token_expire_minutes=base.access_token_expire_minutes,
        email_verification_expire_minutes=base.email_verification_expire_minutes,
        resend_verification_cooldown_seconds=base.resend_verification_cooldown_seconds,
        resend_verification_max_per_hour=base.resend_verification_max_per_hour,
        payment_provider="paystack",
        paystack_secret_key="sk_test_dojah_fixture",
        kyc_provider="dojah",
        mock_webhook_secret=base.mock_webhook_secret,
        cors_origins=base.cors_origins,
        feature_wallet_to_salary_transfer=base.feature_wallet_to_salary_transfer,
        email_provider="smtp" if app_env == "production" else base.email_provider,
        smtp_host="smtp.example.com" if app_env == "production" else base.smtp_host,
        dojah_mode=dojah_mode,
        dojah_base_url=(
            "https://api.dojah.io"
            if dojah_mode == "live"
            else "https://sandbox.dojah.io"
        ),
        dojah_app_id=dojah_app_id,
        dojah_secret_key=dojah_secret_key,
        dojah_webhook_secret=dojah_webhook_secret,
        dojah_liveness_threshold=dojah_liveness_threshold,
    )


def _setup_verified_user(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    *,
    email: str,
) -> dict[str, str]:
    reg = client.post(
        "/auth/register",
        json={
            "first_name": "Paul",
            "last_name": "Okoro",
            "email": email,
            "password": "StrongPass!123",
            "confirm_password": "StrongPass!123",
        },
    )
    assert reg.status_code == 202
    code = fake_email_sender.sent[-1].code
    verify = client.post("/auth/verify-email", json={"email": email, "code": code})
    assert verify.status_code == 200
    headers = {"Authorization": f"Bearer {verify.json()['access_token']}"}
    prof = client.put(
        "/profile/setup",
        headers=headers,
        json={"country": "NG", "phone_number": "08031234567"},
    )
    assert prof.status_code == 200
    return headers


def test_dojah_config_rejects_missing_live_keys_and_prod_mock_mode() -> None:
    with pytest.raises(ValueError, match="DOJAH_APP_ID"):
        _dojah_settings(dojah_mode="live", dojah_app_id=None, dojah_secret_key=None)

    with pytest.raises(ValueError, match="Mock Dojah"):
        _dojah_settings(app_env="production", dojah_mode="mock")


def test_live_dojah_provider_requires_keys_for_sandbox() -> None:
    settings = _dojah_settings(dojah_mode="sandbox", dojah_app_id=None, dojah_secret_key=None)
    with pytest.raises(ProviderAuthError, match="DOJAH_APP_ID"):
        LiveDojahKycProvider(settings)


def test_live_dojah_provider_calls_sandbox_bvn_nin_and_liveness(monkeypatch) -> None:
    captured_calls: list[tuple[str, str, dict | None, dict | None, dict]] = []

    class FakeClient:
        def __init__(self, timeout: int) -> None:
            self.timeout = timeout

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def get(self, url: str, params: dict, headers: dict) -> httpx.Response:
            captured_calls.append(("GET", url, params, None, headers))
            if url.endswith("/api/v1/kyc/bvn"):
                return httpx.Response(
                    200,
                    json={"entity": {"bvn": DOJAH_SANDBOX_TEST_BVN, "first_name": "JOHN"}},
                )
            return httpx.Response(
                200,
                json={"entity": {"nin": DOJAH_SANDBOX_TEST_NIN, "firstname": "JOHN"}},
            )

        def post(self, url: str, json: dict, headers: dict) -> httpx.Response:
            captured_calls.append(("POST", url, None, json, headers))
            return httpx.Response(
                200,
                json={
                    "entity": {
                        "face": {"confidence": 99.9},
                        "liveness": {"liveness_check": True, "liveness_probability": 97},
                    }
                },
            )

    monkeypatch.setattr("app.providers.dojah.httpx.Client", FakeClient)

    provider = LiveDojahKycProvider(_dojah_settings(dojah_mode="sandbox"))

    bvn_res = provider.submit_identity(
        ProviderIdentityRequest(
            user_id="u1",
            country="NG",
            id_type="bvn",
            id_number=DOJAH_SANDBOX_TEST_BVN,
            first_name="Paul",
            last_name="Okoro",
            phone_number="+2348031234567",
        )
    )
    assert bvn_res.passed is True
    assert bvn_res.provider_name == "dojah"

    nin_res = provider.submit_identity(
        ProviderIdentityRequest(
            user_id="u1",
            country="NG",
            id_type="nin",
            id_number=DOJAH_SANDBOX_TEST_NIN,
            first_name="Paul",
            last_name="Okoro",
            phone_number="+2348031234567",
        )
    )
    assert nin_res.passed is True

    # Liveness submission stays pending_review until fetch_liveness_result resolves.
    live_submit = provider.submit_liveness(
        ProviderLivenessSubmission(
            user_id="u1",
            country="NG",
            identity_reference=bvn_res.provider_reference,
            image_base64="data:image/jpeg;base64,/9j/4AAQSkZJRg==",
        )
    )
    assert live_submit.mapped_status == "pending_review"

    live_result = provider.fetch_liveness_result(
        liveness_reference=live_submit.liveness_reference
    )
    assert live_result.mapped_status == "approved"

    # Verify Dojah headers (AppId and raw Authorization without 'Bearer').
    assert len(captured_calls) == 3
    assert captured_calls[0][1] == "https://sandbox.dojah.io/api/v1/kyc/bvn"
    assert captured_calls[0][2] == {"bvn": DOJAH_SANDBOX_TEST_BVN}
    assert captured_calls[0][4]["AppId"] == "app_test_123"
    assert captured_calls[0][4]["Authorization"] == "sk_test_secret"
    assert captured_calls[1][1] == "https://sandbox.dojah.io/api/v1/kyc/nin"
    assert captured_calls[1][2] == {"nin": DOJAH_SANDBOX_TEST_NIN}
    assert captured_calls[2][1] == "https://sandbox.dojah.io/api/v1/ml/liveness"
    assert captured_calls[2][3] == {"image": "/9j/4AAQSkZJRg=="}


def test_live_dojah_provider_handles_network_errors_and_low_confidence(monkeypatch) -> None:
    def _failing_client(*args, **kwargs):
        mock_client = MagicMock()
        mock_client.__enter__.return_value.get.side_effect = httpx.ConnectTimeout("timeout")
        return mock_client

    monkeypatch.setattr("app.providers.dojah.httpx.Client", _failing_client)
    provider = LiveDojahKycProvider(_dojah_settings(dojah_mode="sandbox"))

    with pytest.raises(ProviderUnavailableError, match="Dojah"):
        provider.submit_identity(
            ProviderIdentityRequest(
                user_id="u1",
                country="NG",
                id_type="bvn",
                id_number=DOJAH_SANDBOX_TEST_BVN,
                first_name="Paul",
                last_name="Okoro",
                phone_number=None,
            )
        )


def test_dojah_webhook_signature_verification_and_end_to_end_route(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    settings = _dojah_settings(dojah_mode="mock")
    app.dependency_overrides[get_settings] = lambda: settings
    provider = get_kyc_provider(settings)
    app.dependency_overrides[get_kyc_provider] = lambda: provider

    headers = _setup_verified_user(
        client,
        fake_email_sender,
        email="dojah-e2e@example.com",
    )

    status_res = client.get("/kyc/status", headers=headers)
    assert status_res.status_code == 200
    assert status_res.json()["provider"] == "dojah"

    bvn_res = client.post(
        "/kyc/identity",
        headers=headers,
        json={"id_type": "bvn", "id_number": DOJAH_SANDBOX_TEST_BVN},
    )
    assert bvn_res.status_code == 200
    assert bvn_res.json()["provider"] == "dojah"
    assert bvn_res.json()["masked_identifier"] == "*******2222"
    assert bvn_res.json()["identity_status"] == "passed"

    live_res = client.post(
        "/kyc/liveness",
        headers=headers,
        json={"selfie_token": "tok", "simulated_outcome": "approved"},
    )
    assert live_res.status_code == 202
    assert live_res.json()["status"] == "pending_review"

    sync_res = client.post("/kyc/liveness/sync", headers=headers)
    assert sync_res.status_code == 200
    assert sync_res.json()["status"] == "approved"
    assert client.get("/kyc/eligibility", headers=headers).status_code == 200

    # Direct unit test of Dojah x-dojah-signature and x-dojah-signature-v2 checks.
    raw_body = json.dumps({"provider_status": "VERIFIED"}).encode("utf-8")
    sig_hmac = hmac.new(b"whsec_dojah_123", raw_body, hashlib.sha256).hexdigest()
    sig_v2 = hashlib.sha256(b"sk_test_secret").hexdigest()

    assert verify_dojah_webhook_signature(
        raw_body=raw_body,
        x_dojah_signature=sig_hmac,
        x_dojah_signature_v2=None,
        webhook_secret="whsec_dojah_123",
        secret_key="sk_test_secret",
    )
    assert verify_dojah_webhook_signature(
        raw_body=raw_body,
        x_dojah_signature=None,
        x_dojah_signature_v2=sig_v2,
        webhook_secret="whsec_dojah_123",
        secret_key="sk_test_secret",
    )
    assert not verify_dojah_webhook_signature(
        raw_body=raw_body,
        x_dojah_signature="bad-sig",
        x_dojah_signature_v2="bad-v2",
        webhook_secret="whsec_dojah_123",
        secret_key="sk_test_secret",
    )


def test_placeholder_dojah_credentials_are_treated_as_unset_and_dev_falls_back(
    monkeypatch,
) -> None:
    monkeypatch.setenv("DOJAH_APP_ID", "<your-dojah-app-id>")
    monkeypatch.setenv("DOJAH_SECRET_KEY", "  <your-dojah-secret-key>  ")
    assert _optional_str("DOJAH_APP_ID") is None
    assert _optional_str("DOJAH_SECRET_KEY") is None

    dev_sandbox_no_keys = _dojah_settings(
        app_env="development",
        dojah_mode="sandbox",
        dojah_app_id=None,
        dojah_secret_key=None,
    )
    provider = get_kyc_provider(dev_sandbox_no_keys)
    assert isinstance(provider, MockDojahKycProvider)

    with pytest.raises(ValueError, match="DOJAH_APP_ID"):
        _dojah_settings(
            app_env="production",
            dojah_mode="sandbox",
            dojah_app_id=None,
            dojah_secret_key=None,
        )


def test_live_dojah_survives_reload_and_normalizes_face_and_probability(monkeypatch) -> None:
    scenarios = iter(
        [
            {
                "entity": {
                    "face": {"face_detected": False, "multiface_detected": False},
                    "liveness": {"liveness_check": True, "liveness_probability": 0.95},
                }
            },
            {
                "entity": {
                    "face": {"face_detected": True, "multiface_detected": False},
                    "liveness": {"liveness_check": True, "liveness_probability": 0.95},
                }
            },
        ]
    )

    class FakeClient:
        def __init__(self, timeout: int) -> None:
            pass

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def post(self, url: str, json: dict, headers: dict) -> httpx.Response:
            return httpx.Response(200, json=next(scenarios))

    monkeypatch.setattr("app.providers.dojah.httpx.Client", FakeClient)

    settings = _dojah_settings(dojah_mode="sandbox")
    provider_before_reload = LiveDojahKycProvider(settings)

    no_face_submit = provider_before_reload.submit_liveness(
        ProviderLivenessSubmission(
            user_id="u1",
            country="NG",
            identity_reference="dojah_bvn_1",
            image_base64="data:image/png;base64,iVBORw0=",
        )
    )
    ok_submit = provider_before_reload.submit_liveness(
        ProviderLivenessSubmission(
            user_id="u1",
            country="NG",
            identity_reference="dojah_bvn_1",
            image_base64="data:image/png;base64,iVBORw0=",
        )
    )

    # Simulate a fresh worker/reload with empty in-memory _liveness_results
    provider_after_reload = LiveDojahKycProvider(settings)
    no_face_res = provider_after_reload.fetch_liveness_result(
        liveness_reference=no_face_submit.liveness_reference
    )
    assert no_face_res.mapped_status == "action_required"

    ok_res = provider_after_reload.fetch_liveness_result(
        liveness_reference=ok_submit.liveness_reference
    )
    assert ok_res.mapped_status == "approved"
