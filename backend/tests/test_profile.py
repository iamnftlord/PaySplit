"""Phase 2 tests: dashboard onboarding status, country-based phone validation, and profile setup."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from tests.conftest import FakeEmailSender


def _create_verified_user_headers(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    *,
    email: str = "phase2@example.com",
    first_name: str = "Paul",
) -> dict[str, str]:
    reg_res = client.post(
        "/auth/register",
        json={
            "first_name": first_name,
            "last_name": "Okoro",
            "email": email,
            "password": "StrongPass!123",
            "confirm_password": "StrongPass!123",
        },
    )
    assert reg_res.status_code == 202
    code = fake_email_sender.sent[-1].code

    verify_res = client.post(
        "/auth/verify-email",
        json={"email": email, "code": code},
    )
    assert verify_res.status_code == 200
    token = verify_res.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_supported_countries_lists_nigeria_first(client: TestClient) -> None:
    res = client.get("/profile/countries")
    assert res.status_code == 200
    countries = res.json()
    assert len(countries) >= 1
    assert countries[0]["code"] == "NG"
    assert countries[0]["dial_code"] == "+234"
    assert countries[0]["kyc_flow"] == "nigeria"


def test_profile_setup_requires_auth_and_verified_email(client: TestClient) -> None:
    unauth = client.put(
        "/profile/setup",
        json={"country": "NG", "phone_number": "08031234567"},
    )
    assert unauth.status_code == 401

    client.post(
        "/auth/register",
        json={
            "first_name": "Unverified",
            "last_name": "User",
            "email": "unverified-p2@example.com",
            "password": "StrongPass!123",
            "confirm_password": "StrongPass!123",
        },
    )
    login_res = client.post(
        "/auth/login",
        json={"email": "unverified-p2@example.com", "password": "StrongPass!123"},
    )
    assert login_res.status_code == 200
    headers = {"Authorization": f"Bearer {login_res.json()['access_token']}"}

    blocked = client.put(
        "/profile/setup",
        headers=headers,
        json={"country": "NG", "phone_number": "08031234567"},
    )
    assert blocked.status_code == 403
    assert "verification" in blocked.json()["detail"].lower()


@pytest.mark.parametrize(
    ("raw_phone", "expected_e164"),
    [
        ("08031234567", "+2348031234567"),
        ("0803 123 4567", "+2348031234567"),
        ("+234 803 123 4567", "+2348031234567"),
        ("2347065250817", "+2347065250817"),
        ("09123456789", "+2349123456789"),
    ],
)
def test_nigeria_phone_formats_normalize_to_e164_and_advance_onboarding(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    raw_phone: str,
    expected_e164: str,
) -> None:
    headers = _create_verified_user_headers(
        client,
        fake_email_sender,
        email=f"ng-{expected_e164[-4:]}@example.com",
    )

    before = client.get("/profile/onboarding-status", headers=headers)
    assert before.status_code == 200
    before_body = before.json()
    assert before_body["email_verified"] is True
    assert before_body["profile_completed"] is False
    assert before_body["next_step"] == "profile_setup"
    assert before_body["completed_steps_count"] == 1
    assert before_body["restricted_actions_unlocked"] is False

    setup_res = client.put(
        "/profile/setup",
        headers=headers,
        json={"country": "ng", "phone_number": raw_phone},
    )
    assert setup_res.status_code == 200
    body = setup_res.json()
    assert body["user"]["country"] == "NG"
    assert body["user"]["phone_number"] == expected_e164
    assert body["user"]["profile_completed"] is True
    assert body["user"]["profile_completed_at"] is not None

    status_body = body["onboarding_status"]
    assert status_body["profile_completed"] is True
    assert status_body["country"] == "NG"
    assert status_body["phone_number"] == expected_e164
    assert status_body["next_step"] == "kyc_verification"
    assert status_body["completed_steps_count"] == 2
    assert status_body["restricted_actions_unlocked"] is False
    assert [s["status"] for s in status_body["steps"]] == [
        "completed",
        "completed",
        "current",
    ]

    # Resuming onboarding later reflects completed profile setup via /auth/me and /onboarding-status.
    me_res = client.get("/auth/me", headers=headers)
    assert me_res.status_code == 200
    assert me_res.json()["profile_completed"] is True
    assert me_res.json()["phone_number"] == expected_e164


@pytest.mark.parametrize(
    ("country", "bad_phone"),
    [
        ("NG", "12345"),
        ("NG", "0803123456"),
        ("NG", "06031234567"),
        ("NG", "+447700900123"),
        ("NG", "0803-ABC-4567"),
        ("GB", "08031234567"),
        ("US", "1234567890"),
        ("ZZ", "+2348031234567"),
    ],
)
def test_invalid_country_or_phone_is_rejected(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    country: str,
    bad_phone: str,
) -> None:
    headers = _create_verified_user_headers(
        client,
        fake_email_sender,
        email="invalid-phone@example.com",
    )

    res = client.put(
        "/profile/setup",
        headers=headers,
        json={"country": country, "phone_number": bad_phone},
    )
    assert res.status_code == 422


def test_profile_update_supports_international_format_and_preserves_completion(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    headers = _create_verified_user_headers(
        client,
        fake_email_sender,
        email="intl-update@example.com",
    )

    first = client.put(
        "/profile/setup",
        headers=headers,
        json={"country": "NG", "phone_number": "08031234567"},
    )
    assert first.status_code == 200
    first_completed_at = first.json()["user"]["profile_completed_at"]

    second = client.put(
        "/profile/setup",
        headers=headers,
        json={"country": "GB", "phone_number": "07700 900123"},
    )
    assert second.status_code == 200
    assert second.json()["user"]["country"] == "GB"
    assert second.json()["user"]["phone_number"] == "+447700900123"
    assert second.json()["user"]["profile_completed"] is True
    assert second.json()["user"]["profile_completed_at"] == first_completed_at
