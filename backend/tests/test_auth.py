"""Phase 1 tests: registration, email verification, rate limits, and login."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.rate_limit import resend_rate_limiter
from app.main import app
from app.models.email_verification import EmailVerification
from app.models.user import User
from app.services.auth import MAX_VERIFICATION_ATTEMPTS, NEUTRAL_REGISTER_MESSAGE
from tests.conftest import FakeEmailSender


def _register_payload(
    *,
    email: str = "Ada@Example.com",
    password: str = "StrongPass!123",
    confirm_password: str | None = None,
) -> dict[str, str]:
    return {
        "first_name": "Ada",
        "last_name": "Lovelace",
        "email": email,
        "password": password,
        "confirm_password": confirm_password if confirm_password is not None else password,
    }


def test_full_register_verify_login_and_protected_route_flow(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    register_res = client.post("/auth/register", json=_register_payload())
    assert register_res.status_code == 202
    assert register_res.json() == {"message": NEUTRAL_REGISTER_MESSAGE}
    assert len(fake_email_sender.sent) == 1

    sent = fake_email_sender.sent[0]
    assert sent.to_email == "ada@example.com"
    assert len(sent.code) == 6 and sent.code.isdigit()

    verify_res = client.post(
        "/auth/verify-email",
        json={"email": "ADA@example.com", "code": sent.code},
    )
    assert verify_res.status_code == 200
    verify_body = verify_res.json()
    assert verify_body["token_type"] == "bearer"
    assert verify_body["expires_in"] > 0
    assert verify_body["user"]["first_name"] == "Ada"
    assert verify_body["user"]["email"] == "ada@example.com"
    assert verify_body["user"]["email_verified"] is True

    # Token issued on email verification immediately grants access to verified routes.
    verify_headers = {"Authorization": f"Bearer {verify_body['access_token']}"}
    assert client.get("/profile/onboarding-status", headers=verify_headers).status_code == 200

    # Code cannot be reused once verified.
    reuse_res = client.post(
        "/auth/verify-email",
        json={"email": "ada@example.com", "code": sent.code},
    )
    assert reuse_res.status_code == 400

    login_res = client.post(
        "/auth/login",
        json={"email": "ada@example.com", "password": "StrongPass!123"},
    )
    assert login_res.status_code == 200
    body = login_res.json()
    assert body["token_type"] == "bearer"
    assert body["user"]["email"] == "ada@example.com"
    assert body["user"]["email_verified"] is True

    headers = {"Authorization": f"Bearer {body['access_token']}"}
    me_res = client.get("/auth/me", headers=headers)
    assert me_res.status_code == 200
    assert me_res.json()["email_verified"] is True

    onboarding_res = client.get("/profile/onboarding-status", headers=headers)
    assert onboarding_res.status_code == 200
    assert onboarding_res.json()["email_verified"] is True


def test_duplicate_email_registration_is_safe_and_non_enumerating(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    first_res = client.post(
        "/auth/register",
        json=_register_payload(email="dupe@example.com", password="StrongPass!123"),
    )
    assert first_res.status_code == 202
    assert len(fake_email_sender.sent) == 1

    second_res = client.post(
        "/auth/register",
        json=_register_payload(email="DUPE@example.com", password="OtherPass!456"),
    )
    assert second_res.status_code == 202
    assert second_res.json() == first_res.json()
    # Second attempt must not send another email or overwrite password.
    assert len(fake_email_sender.sent) == 1

    user_count = db_session.scalar(
        select(func.count()).select_from(User).where(User.email == "dupe@example.com")
    )
    assert user_count == 1

    # Original password still works; attacker's new password does not.
    old_login = client.post(
        "/auth/login",
        json={"email": "dupe@example.com", "password": "StrongPass!123"},
    )
    assert old_login.status_code == 200
    new_login = client.post(
        "/auth/login",
        json={"email": "dupe@example.com", "password": "OtherPass!456"},
    )
    assert new_login.status_code == 401


@pytest.mark.parametrize(
    "weak_password",
    [
        "short1!",
        "alllowercase1!",
        "ALLUPPERCASE1!",
        "NoNumbersHere!",
        "NoSpecialChar123",
    ],
)
def test_weak_passwords_are_rejected(client: TestClient, weak_password: str) -> None:
    res = client.post(
        "/auth/register",
        json=_register_payload(email="weak@example.com", password=weak_password),
    )
    assert res.status_code == 422


def test_password_mismatch_and_invalid_email_rejected(client: TestClient) -> None:
    mismatch = client.post(
        "/auth/register",
        json=_register_payload(
            email="user@example.com",
            password="StrongPass!123",
            confirm_password="DifferentPass!123",
        ),
    )
    assert mismatch.status_code == 422

    bad_email = client.post(
        "/auth/register",
        json=_register_payload(email="not-an-email"),
    )
    assert bad_email.status_code == 422


def test_expired_verification_code_fails(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    client.post("/auth/register", json=_register_payload(email="exp@example.com"))
    sent_code = fake_email_sender.sent[0].code

    user = db_session.scalar(select(User).where(User.email == "exp@example.com"))
    assert user is not None
    verification = db_session.scalar(
        select(EmailVerification).where(EmailVerification.user_id == user.id)
    )
    assert verification is not None
    verification.expires_at = datetime.now(UTC) - timedelta(minutes=1)
    db_session.commit()

    res = client.post(
        "/auth/verify-email",
        json={"email": "exp@example.com", "code": sent_code},
    )
    assert res.status_code == 400
    db_session.refresh(user)
    assert user.email_verified is False


def test_invalid_verification_code_locks_after_max_attempts(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    client.post("/auth/register", json=_register_payload(email="brute@example.com"))
    real_code = fake_email_sender.sent[0].code
    wrong_code = "000000" if real_code != "000000" else "999999"

    for _ in range(MAX_VERIFICATION_ATTEMPTS):
        bad_res = client.post(
            "/auth/verify-email",
            json={"email": "brute@example.com", "code": wrong_code},
        )
        assert bad_res.status_code == 400

    # Even the real code fails once max attempts invalidated the record.
    after_lockout = client.post(
        "/auth/verify-email",
        json={"email": "brute@example.com", "code": real_code},
    )
    assert after_lockout.status_code == 400


def test_resend_verification_enforces_cooldown_and_hourly_limit(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    base = get_settings()
    test_settings = Settings(
        app_env=base.app_env,
        app_name=base.app_name,
        log_level=base.log_level,
        database_url=base.database_url,
        jwt_secret_key=base.jwt_secret_key,
        jwt_algorithm=base.jwt_algorithm,
        access_token_expire_minutes=base.access_token_expire_minutes,
        email_verification_expire_minutes=base.email_verification_expire_minutes,
        resend_verification_cooldown_seconds=60,
        resend_verification_max_per_hour=2,
        payment_provider=base.payment_provider,
        kyc_provider=base.kyc_provider,
        mock_webhook_secret=base.mock_webhook_secret,
        cors_origins=base.cors_origins,
        feature_wallet_to_salary_transfer=base.feature_wallet_to_salary_transfer,
    )
    app.dependency_overrides[get_settings] = lambda: test_settings

    reg = client.post("/auth/register", json=_register_payload(email="limit@example.com"))
    assert reg.status_code == 202

    # Immediate resend violates the 60s cooldown.
    too_soon = client.post(
        "/auth/resend-verification",
        json={"email": "limit@example.com"},
    )
    assert too_soon.status_code == 429
    assert int(too_soon.headers["Retry-After"]) >= 1

    # Simulate cooldown elapsed: 2nd send in hour succeeds, 3rd hits hourly cap (max=2).
    resend_rate_limiter.clear()
    first_resend = client.post(
        "/auth/resend-verification",
        json={"email": "limit@example.com"},
    )
    assert first_resend.status_code == 200

    # Bypass cooldown timestamp only by checking hourly max after 2 allowed sends.
    with resend_rate_limiter._lock:
        resend_rate_limiter._events["resend:limit@example.com"][-1] -= 120.0

    second_resend = client.post(
        "/auth/resend-verification",
        json={"email": "limit@example.com"},
    )
    assert second_resend.status_code == 200

    with resend_rate_limiter._lock:
        resend_rate_limiter._events["resend:limit@example.com"][-1] -= 120.0

    over_hourly = client.post(
        "/auth/resend-verification",
        json={"email": "limit@example.com"},
    )
    assert over_hourly.status_code == 429
    assert len(fake_email_sender.sent) == 3


def test_unverified_user_cannot_access_verified_routes(
    client: TestClient,
) -> None:
    client.post("/auth/register", json=_register_payload(email="gate@example.com"))

    login_res = client.post(
        "/auth/login",
        json={"email": "gate@example.com", "password": "StrongPass!123"},
    )
    assert login_res.status_code == 200
    token = login_res.json()["access_token"]
    assert login_res.json()["user"]["email_verified"] is False

    headers = {"Authorization": f"Bearer {token}"}
    me_res = client.get("/auth/me", headers=headers)
    assert me_res.status_code == 200

    blocked_res = client.get("/profile/onboarding-status", headers=headers)
    assert blocked_res.status_code == 403
    assert "verification" in blocked_res.json()["detail"].lower()

    unauth_res = client.get("/profile/onboarding-status")
    assert unauth_res.status_code == 401


def test_resend_invalidates_previous_code_and_rate_limits_unknown_emails(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    client.post("/auth/register", json=_register_payload(email="rotate@example.com"))
    old_code = fake_email_sender.sent[0].code

    with resend_rate_limiter._lock:
        resend_rate_limiter._events["resend:rotate@example.com"][-1] -= 120.0

    resend_res = client.post(
        "/auth/resend-verification",
        json={"email": "rotate@example.com"},
    )
    assert resend_res.status_code == 200
    new_code = fake_email_sender.sent[1].code

    # Old code was invalidated when new code was issued (unless RNG collided).
    if old_code != new_code:
        old_attempt = client.post(
            "/auth/verify-email",
            json={"email": "rotate@example.com", "code": old_code},
        )
        assert old_attempt.status_code == 400

    new_attempt = client.post(
        "/auth/verify-email",
        json={"email": "rotate@example.com", "code": new_code},
    )
    assert new_attempt.status_code == 200

    # Non-existent emails are rate-limited uniformly so resend cannot enumerate users.
    unknown_first = client.post(
        "/auth/resend-verification",
        json={"email": "nobody@example.com"},
    )
    assert unknown_first.status_code == 200
    unknown_second = client.post(
        "/auth/resend-verification",
        json={"email": "nobody@example.com"},
    )
    assert unknown_second.status_code == 429
