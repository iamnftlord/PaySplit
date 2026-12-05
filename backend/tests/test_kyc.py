"""Phase 3 tests: KYC BVN/NIN flow, masking, async liveness, status mapping, and eligibility gate."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.kyc_record import KycRecord
from app.models.user import User
from app.providers.kyc import map_provider_kyc_status
from app.services.kyc import MAX_KYC_OTP_ATTEMPTS
from tests.conftest import FakeEmailSender


def _register_verify_and_setup_profile(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    *,
    email: str,
    country: str = "NG",
    phone_number: str = "08031234567",
    setup_profile: bool = True,
) -> dict[str, str]:
    reg_res = client.post(
        "/auth/register",
        json={
            "first_name": "Paul",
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
    headers = {"Authorization": f"Bearer {verify_res.json()['access_token']}"}

    if setup_profile:
        prof_res = client.put(
            "/profile/setup",
            headers=headers,
            json={"country": country, "phone_number": phone_number},
        )
        assert prof_res.status_code == 200

    return headers


@pytest.mark.parametrize(
    ("raw_status", "expected"),
    [
        ("INITIATED", "in_progress"),
        ("IDENTITY_PASSED", "in_progress"),
        ("OTP_REQUIRED", "action_required"),
        ("RETRY_LIVENESS", "action_required"),
        ("PENDING", "pending_review"),
        ("IN_REVIEW", "pending_review"),
        ("VERIFIED", "approved"),
        ("PASSED", "approved"),
        ("FAILED", "rejected"),
        ("MISMATCH", "rejected"),
        ("EXPIRED", "re_verification_required"),
        ("REVERIFY", "re_verification_required"),
        ("UNKNOWN_VENDOR_CODE", "pending_review"),
        (None, "pending_review"),
    ],
)
def test_provider_status_mapping_layer_handles_known_and_unknown_statuses(
    raw_status: str | None,
    expected: str,
) -> None:
    assert map_provider_kyc_status(raw_status) == expected


def test_direct_call_to_restricted_endpoint_blocked_until_kyc_approved(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    # 1. Unauthenticated caller gets 401.
    assert client.get("/kyc/eligibility").status_code == 401

    # 2. User without completed profile setup gets 403 + reason.
    headers = _register_verify_and_setup_profile(
        client,
        fake_email_sender,
        email="gate-noprofile@example.com",
        setup_profile=False,
    )
    no_profile = client.get("/kyc/eligibility", headers=headers)
    assert no_profile.status_code == 403
    assert "profile setup" in no_profile.json()["detail"].lower()

    # 3. Profile completed, KYC not started -> 403 + reason.
    client.put(
        "/profile/setup",
        headers=headers,
        json={"country": "NG", "phone_number": "08031234567"},
    )
    not_started = client.get("/kyc/eligibility", headers=headers)
    assert not_started.status_code == 403
    assert "not_started" in not_started.json()["detail"]

    # 4. Identity passed (in_progress) -> still blocked (403).
    id_res = client.post(
        "/kyc/identity",
        headers=headers,
        json={"id_type": "bvn", "id_number": "22233344455"},
    )
    assert id_res.status_code == 200
    assert id_res.json()["status"] == "in_progress"
    in_progress = client.get("/kyc/eligibility", headers=headers)
    assert in_progress.status_code == 403
    assert "in_progress" in in_progress.json()["detail"]

    # 5. Liveness submitted -> stays pending_review -> STILL blocked (403)!
    live_res = client.post(
        "/kyc/liveness",
        headers=headers,
        json={"selfie_token": "mock-selfie-1", "simulated_outcome": "approved"},
    )
    assert live_res.status_code == 202
    assert live_res.json()["status"] == "pending_review"
    assert live_res.json()["liveness_status"] == "pending_review"
    assert live_res.json()["restricted_actions_unlocked"] is False
    pending_gate = client.get("/kyc/eligibility", headers=headers)
    assert pending_gate.status_code == 403
    assert "pending_review" in pending_gate.json()["detail"]

    # 6. Provider result arrives -> Approved -> restricted endpoint passes (200)!
    sync_res = client.post("/kyc/liveness/sync", headers=headers)
    assert sync_res.status_code == 200
    assert sync_res.json()["status"] == "approved"
    assert sync_res.json()["restricted_actions_unlocked"] is True

    allowed = client.get("/kyc/eligibility", headers=headers)
    assert allowed.status_code == 200
    assert allowed.json()["eligible"] is True
    assert allowed.json()["kyc_status"] == "approved"

    onboarding = client.get("/profile/onboarding-status", headers=headers)
    assert onboarding.status_code == 200
    assert onboarding.json()["kyc_status"] == "approved"
    assert onboarding.json()["restricted_actions_unlocked"] is True
    assert onboarding.json()["next_step"] == "complete"


def test_bvn_and_nin_identifiers_are_masked_and_never_stored_plaintext(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    headers = _register_verify_and_setup_profile(
        client,
        fake_email_sender,
        email="masking@example.com",
    )
    secret_nin = "98765432109"
    res = client.post(
        "/kyc/identity",
        headers=headers,
        json={"id_type": "nin", "id_number": secret_nin},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["id_type"] == "nin"
    assert body["masked_identifier"] == "*******2109"
    assert secret_nin not in str(body)

    user = db_session.scalar(select(User).where(User.email == "masking@example.com"))
    assert user is not None
    record = db_session.scalar(select(KycRecord).where(KycRecord.user_id == user.id))
    assert record is not None
    assert record.masked_identifier == "*******2109"
    assert record.identifier_hash is not None
    assert len(record.identifier_hash) == 64
    assert record.identifier_hash != secret_nin


def test_optional_identity_verification_code_step_enforces_valid_code_and_attempts(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    headers = _register_verify_and_setup_profile(
        client,
        fake_email_sender,
        email="kyc-otp@example.com",
    )

    # Trigger verification code flow.
    sub_res = client.post(
        "/kyc/identity",
        headers=headers,
        json={
            "id_type": "bvn",
            "id_number": "12345678901",
            "require_verification_code": True,
        },
    )
    assert sub_res.status_code == 200
    sub_body = sub_res.json()
    assert sub_body["status"] == "action_required"
    assert sub_body["identity_status"] == "code_required"
    otp = sub_body["dev_verification_code"]
    assert otp is not None and len(otp) == 6

    # Cannot jump to liveness while OTP is still pending.
    premature_liveness = client.post(
        "/kyc/liveness",
        headers=headers,
        json={"selfie_token": "tok"},
    )
    assert premature_liveness.status_code == 400

    # Wrong code fails and does not advance status.
    wrong_otp = "000000" if otp != "000000" else "999999"
    bad_verify = client.post(
        "/kyc/identity/verify-code",
        headers=headers,
        json={"code": wrong_otp},
    )
    assert bad_verify.status_code == 400

    # Valid code advances identity to passed and status to in_progress.
    good_verify = client.post(
        "/kyc/identity/verify-code",
        headers=headers,
        json={"code": otp},
    )
    assert good_verify.status_code == 200
    assert good_verify.json()["identity_status"] == "passed"
    assert good_verify.json()["status"] == "in_progress"

    # Brute-force attempt lockout check on a fresh submission.
    headers2 = _register_verify_and_setup_profile(
        client,
        fake_email_sender,
        email="kyc-otp-lock@example.com",
    )
    sub2 = client.post(
        "/kyc/identity",
        headers=headers2,
        json={"id_type": "nin", "id_number": "12345671111"},
    )
    otp2 = sub2.json()["dev_verification_code"]
    wrong2 = "000000" if otp2 != "000000" else "999999"
    for _ in range(MAX_KYC_OTP_ATTEMPTS):
        assert (
            client.post(
                "/kyc/identity/verify-code",
                headers=headers2,
                json={"code": wrong2},
            ).status_code
            == 400
        )
    # Real code also rejected once locked out.
    assert (
        client.post(
            "/kyc/identity/verify-code",
            headers=headers2,
            json={"code": otp2},
        ).status_code
        == 400
    )


def test_liveness_retry_and_webhook_approval_rule(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    headers = _register_verify_and_setup_profile(
        client,
        fake_email_sender,
        email="retry-liveness@example.com",
    )
    client.post(
        "/kyc/identity",
        headers=headers,
        json={"id_type": "bvn", "id_number": "22233344455"},
    )

    # First liveness check results in action_required -> retry permitted without redoing BVN.
    first_live = client.post(
        "/kyc/liveness",
        headers=headers,
        json={"simulated_outcome": "action_required"},
    )
    assert first_live.status_code == 202
    sync_retry = client.post("/kyc/liveness/sync", headers=headers)
    assert sync_retry.status_code == 200
    assert sync_retry.json()["status"] == "action_required"
    assert sync_retry.json()["identity_status"] == "passed"
    assert sync_retry.json()["can_retry_liveness"] is True
    assert client.get("/kyc/eligibility", headers=headers).status_code == 403

    # Retry liveness and resolve via provider webhook.
    retry_live = client.post(
        "/kyc/liveness",
        headers=headers,
        json={"simulated_outcome": "pending_review"},
    )
    assert retry_live.status_code == 202
    assert retry_live.json()["status"] == "pending_review"
    liveness_ref = client.get("/kyc/status", headers=headers)
    assert liveness_ref.json()["status"] == "pending_review"

    # Sync with approved outcome.
    final_sync = client.post(
        "/kyc/liveness/sync",
        headers=headers,
        json={"simulated_outcome": "approved"},
    )
    assert final_sync.status_code == 200
    assert final_sync.json()["status"] == "approved"
    assert client.get("/kyc/eligibility", headers=headers).status_code == 200


def test_international_user_receives_jurisdiction_placeholder(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    headers = _register_verify_and_setup_profile(
        client,
        fake_email_sender,
        email="intl-kyc@example.com",
        country="GB",
        phone_number="07700900123",
    )

    status_res = client.get("/kyc/status", headers=headers)
    assert status_res.status_code == 200
    assert status_res.json()["jurisdiction"]["flow"] == "international"
    assert status_res.json()["jurisdiction"]["enabled"] is False
    assert "placeholder" in status_res.json()["jurisdiction"]["placeholder_message"].lower()

    submit_res = client.post(
        "/kyc/identity",
        headers=headers,
        json={"id_type": "bvn", "id_number": "22233344455"},
    )
    assert submit_res.status_code == 400
    assert "placeholder" in submit_res.json()["detail"].lower()
