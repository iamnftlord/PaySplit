"""Phase 13 tests: Settings profile updates, re-auth, closure policy, notifications, templates & dedupe."""

from __future__ import annotations

from dataclasses import replace

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.main import app
from app.models.ledger import LedgerTransaction
from app.providers import (
    MockProvider,
    TransferRequest,
    TransferResult,
    TransferStatus,
    get_active_payment_provider,
)
from tests.conftest import FakeEmailSender


class _FailingTransferProvider(MockProvider):
    """Mock provider whose outbound transfers fail cleanly for alert testing."""

    def initiate_transfer(self, request: TransferRequest) -> TransferResult:
        return TransferResult(
            provider_ref=f"mock_fail_{request.idempotency_key[:10]}",
            idempotency_key=request.idempotency_key,
            status=TransferStatus.FAILED,
            amount_kobo=request.amount_kobo,
            fee_kobo=0,
            failure_reason="Destination bank declined transaction",
        )


def _register_and_complete_kyc(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    *,
    email: str,
    bvn: str = "22233344455",
) -> tuple[dict[str, str], str]:
    reg = client.post(
        "/auth/register",
        json={
            "first_name": "Amaka",
            "last_name": "Okafor",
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

    assert (
        client.put(
            "/profile/setup",
            headers=headers,
            json={"country": "NG", "phone_number": "08031234567"},
        ).status_code
        == 200
    )
    assert (
        client.post(
            "/kyc/identity",
            headers=headers,
            json={"id_type": "bvn", "id_number": bvn},
        ).status_code
        == 200
    )
    assert (
        client.post(
            "/kyc/liveness",
            headers=headers,
            json={"selfie_token": "tok_p13", "simulated_outcome": "approved"},
        ).status_code
        == 202
    )
    sync_res = client.post("/kyc/liveness/sync", headers=headers)
    assert sync_res.status_code == 200
    assert sync_res.json()["status"] == "approved"

    prov = client.post("/salary-account/provision", headers=headers)
    assert prov.status_code == 200
    return headers, prov.json()["account"]["account_number"]


def test_profile_settings_reauth_password_rotation_and_closure_policy(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    secret_settings = replace(
        get_settings(),
        kyc_provider="mock",
        dojah_mode="mock",
        mock_webhook_secret="wh_p13_set",
    )
    provider = MockProvider(webhook_secret="wh_p13_set")
    app.dependency_overrides[get_settings] = lambda: secret_settings
    app.dependency_overrides[get_active_payment_provider] = lambda: provider

    headers, salary_acct_num = _register_and_complete_kyc(
        client, fake_email_sender, email="settings-user@example.com"
    )

    overview = client.get("/settings/account", headers=headers)
    assert overview.status_code == 200
    ov = overview.json()
    assert ov["user"]["first_name"] == "Amaka"
    assert ov["kyc"]["status"] == "approved"
    assert ov["can_close_account"] is True

    # Non-sensitive name + pay day + salary source + photo update succeeds without password
    up1 = client.put(
        "/settings/profile",
        headers=headers,
        json={
            "first_name": "Amaka-Grace",
            "last_name": "Okafor",
            "expected_salary_day": 25,
            "employer_name": "Talent Nation",
            "monthly_salary_baseline_kobo": 850_000_00,
            "salary_currency": "ngn",
            "profile_photo_data_url": "data:image/png;base64,iVBORw0KGgo=",
        },
    )
    assert up1.status_code == 200
    assert up1.json()["user"]["first_name"] == "Amaka-Grace"
    assert up1.json()["user"]["expected_salary_day"] == 25
    assert up1.json()["user"]["employer_name"] == "Talent Nation"
    assert up1.json()["user"]["monthly_salary_baseline_kobo"] == 850_000_00
    assert up1.json()["user"]["salary_currency"] == "NGN"
    assert up1.json()["user"]["profile_photo_data_url"] == "data:image/png;base64,iVBORw0KGgo="

    # Invalid photo URL scheme is rejected (422)
    bad_photo = client.put(
        "/settings/profile",
        headers=headers,
        json={"profile_photo_data_url": "https://example.com/evil.svg"},
    )
    assert bad_photo.status_code == 422

    # Changing phone number WITHOUT current_password is blocked (403)
    no_pw_phone = client.put(
        "/settings/profile",
        headers=headers,
        json={
            "first_name": "Amaka-Grace",
            "last_name": "Okafor",
            "country": "NG",
            "phone_number": "08099998888",
        },
    )
    assert no_pw_phone.status_code == 403

    # With valid current_password, phone update succeeds and emits mandatory security email
    sent_before_phone = len(fake_email_sender.sent)
    ok_phone = client.put(
        "/settings/profile",
        headers=headers,
        json={
            "first_name": "Amaka-Grace",
            "last_name": "Okafor",
            "country": "NG",
            "phone_number": "08099998888",
            "current_password": "StrongPass!123",
        },
    )
    assert ok_phone.status_code == 200
    assert ok_phone.json()["user"]["phone_number"] == "+2348099998888"
    assert len(fake_email_sender.sent) == sent_before_phone + 1
    assert fake_email_sender.sent[-1].template_key == "security_notice"

    # Change password requires valid current_password & rotates hash
    bad_pw = client.post(
        "/settings/security/change-password",
        headers=headers,
        json={
            "current_password": "WrongPassword!1",
            "new_password": "NewStrongPass!456",
            "confirm_password": "NewStrongPass!456",
        },
    )
    assert bad_pw.status_code == 403

    ok_pw = client.post(
        "/settings/security/change-password",
        headers=headers,
        json={
            "current_password": "StrongPass!123",
            "new_password": "NewStrongPass!456",
            "confirm_password": "NewStrongPass!456",
        },
    )
    assert ok_pw.status_code == 200
    assert fake_email_sender.sent[-1].template_key == "security_notice"
    ov_after_pw = client.get("/settings/account", headers=headers).json()
    assert ov_after_pw["user"]["password_updated_at"] is not None

    # Login with new password works
    login_new = client.post(
        "/auth/login",
        json={"email": "settings-user@example.com", "password": "NewStrongPass!456"},
    )
    assert login_new.status_code == 200
    headers = {"Authorization": f"Bearer {login_new.json()['access_token']}"}

    # Test closure guard: deposit funds -> account closure blocked (409) when balance > 0
    assert (
        client.post(
            "/webhooks/payments/incoming",
            headers={"X-Webhook-Signature": "wh_p13_set"},
            json={
                "provider_ref": "sal_closure_guard",
                "account_number": salary_acct_num,
                "amount_kobo": 100_000_00,
                "status": "confirmed",
            },
        ).status_code
        == 200
    )
    ov_funded = client.get("/settings/account", headers=headers).json()
    assert ov_funded["can_close_account"] is False

    blocked_close = client.post(
        "/settings/account/close",
        headers=headers,
        json={"current_password": "NewStrongPass!456", "confirmation_text": "CLOSE ACCOUNT"},
    )
    assert blocked_close.status_code == 409

    # Test successful closure on zero-balance account preserves historical records
    zero_headers, _ = _register_and_complete_kyc(
        client, fake_email_sender, email="close-clean@example.com", bvn="33344455566"
    )
    w_id = client.post(
        "/wallets",
        headers=zero_headers,
        json={"name": "Unused Vault", "category": "Savings"},
    ).json()["wallet"]["id"]
    r_id = client.post(
        "/split-rules",
        headers=zero_headers,
        json={
            "name": "Active Rule",
            "destination_type": "wallet",
            "destination_id": w_id,
            "method": "percentage",
            "value": 20,
            "priority": 1,
        },
    ).json()["rule"]["id"]
    assert client.post(f"/split-rules/{r_id}/activate", headers=zero_headers).status_code == 200

    close_ok = client.post(
        "/settings/account/close",
        headers=zero_headers,
        json={"current_password": "StrongPass!123", "confirmation_text": "CLOSE ACCOUNT"},
    )
    assert close_ok.status_code == 200
    assert fake_email_sender.sent[-1].template_key == "security_notice"

    # Closed account cannot access endpoints or log back in
    assert client.get("/settings/account", headers=zero_headers).status_code == 403
    assert (
        client.post(
            "/auth/login",
            json={"email": "close-clean@example.com", "password": "StrongPass!123"},
        ).status_code
        == 401
    )
    # Ledger transactions across session remain preserved
    assert len(db_session.scalars(select(LedgerTransaction)).all()) >= 1


def test_all_six_email_templates_deduplication_hygiene_and_preferences(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    secret_settings = replace(
        get_settings(),
        kyc_provider="mock",
        dojah_mode="mock",
        mock_webhook_secret="wh_p13_notif",
    )
    ok_provider = MockProvider(webhook_secret="wh_p13_notif")
    app.dependency_overrides[get_settings] = lambda: secret_settings
    app.dependency_overrides[get_active_payment_provider] = lambda: ok_provider

    raw_bvn = "22233344455"
    headers, salary_acct_num = _register_and_complete_kyc(
        client, fake_email_sender, email="notif-templates@example.com", bvn=raw_bvn
    )

    # Templates 1 & 2 already dispatched: welcome_verify + verification_result
    keys_so_far = [m.template_key for m in fake_email_sender.sent]
    assert "welcome_verify" in keys_so_far
    assert "verification_result" in keys_so_far

    # Data hygiene check: raw BVN and raw salary account must NOT leak in KYC email
    kyc_msg = [m for m in fake_email_sender.sent if m.template_key == "verification_result"][-1]
    assert raw_bvn not in kyc_msg.text_body
    assert raw_bvn not in kyc_msg.html_body

    # Deduplication check: calling /kyc/liveness/sync again does NOT emit duplicate KYC email
    count_before_resync = len(fake_email_sender.sent)
    assert client.post("/kyc/liveness/sync", headers=headers).status_code == 200
    assert len(fake_email_sender.sent) == count_before_resync

    # Create Wallet + Beneficiary + Active Rules (1 wallet + 1 beneficiary)
    w_id = client.post(
        "/wallets", headers=headers, json={"name": "Emergency Vault", "category": "Emergency"}
    ).json()["wallet"]["id"]
    b_id = client.post(
        "/beneficiaries",
        headers=headers,
        json={
            "name": "Mum Allowance",
            "category": "Family",
            "bank_code": "058",
            "account_number": "0123456789",
        },
    ).json()["beneficiary"]["id"]

    r1 = client.post(
        "/split-rules",
        headers=headers,
        json={
            "name": "Emergency 25%",
            "destination_type": "wallet",
            "destination_id": w_id,
            "method": "percentage",
            "value": 25,
            "priority": 1,
        },
    ).json()["rule"]["id"]
    assert client.post(f"/split-rules/{r1}/activate", headers=headers).status_code == 200

    r2 = client.post(
        "/split-rules",
        headers=headers,
        json={
            "name": "Mum 50k",
            "destination_type": "beneficiary",
            "destination_id": b_id,
            "method": "fixed",
            "value": 50_000_00,
            "priority": 2,
        },
    ).json()["rule"]["id"]
    assert client.post(f"/split-rules/{r2}/activate", headers=headers).status_code == 200

    # Confirmed salary triggers templates 3 (salary_received) + 4 (disbursement_receipt x2)
    wh1 = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_p13_notif"},
        json={
            "provider_ref": "sal_notif_01",
            "account_number": salary_acct_num,
            "amount_kobo": 200_000_00,
            "status": "confirmed",
        },
    )
    assert wh1.status_code == 200

    sent_templates = [m.template_key for m in fake_email_sender.sent]
    assert "salary_received" in sent_templates
    assert sent_templates.count("disbursement_receipt") == 2

    # Hygiene check: full salary account & beneficiary account numbers omitted from emails
    sal_email = [m for m in fake_email_sender.sent if m.template_key == "salary_received"][-1]
    assert salary_acct_num not in sal_email.text_body
    assert f"****{salary_acct_num[-4:]}" in sal_email.text_body
    receipt_email = [m for m in fake_email_sender.sent if m.template_key == "disbursement_receipt"][-1]
    assert "0123456789" not in receipt_email.html_body

    # Duplicate webhook must NOT re-send salary_received or disbursement_receipt
    count_after_wh1 = len(fake_email_sender.sent)
    assert (
        client.post(
            "/webhooks/payments/incoming",
            headers={"X-Webhook-Signature": "wh_p13_notif"},
            json={
                "provider_ref": "sal_notif_01",
                "account_number": salary_acct_num,
                "amount_kobo": 200_000_00,
                "status": "confirmed",
            },
        ).status_code
        == 200
    )
    assert len(fake_email_sender.sent) == count_after_wh1

    # Switch to failing transfer provider -> triggers template 5 (failed_transfer_alert)
    app.dependency_overrides[get_active_payment_provider] = lambda: _FailingTransferProvider(
        webhook_secret="wh_p13_notif"
    )
    wh2 = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_p13_notif"},
        json={
            "provider_ref": "sal_notif_fail_02",
            "account_number": salary_acct_num,
            "amount_kobo": 200_000_00,
            "status": "confirmed",
        },
    )
    assert wh2.status_code == 200
    assert any(m.template_key == "failed_transfer_alert" for m in fake_email_sender.sent)

    # Trigger template 6 (monthly_split_summary) + verify dedupe on second request
    ms1 = client.post("/notifications/monthly-summary/send", headers=headers)
    assert ms1.status_code == 200
    assert ms1.json()["deduplicated"] is False
    assert ms1.json()["email_status"] == "sent"
    assert fake_email_sender.sent[-1].template_key == "monthly_split_summary"

    count_before_ms2 = len(fake_email_sender.sent)
    ms2 = client.post("/notifications/monthly-summary/send", headers=headers)
    assert ms2.status_code == 200
    assert ms2.json()["deduplicated"] is True
    assert len(fake_email_sender.sent) == count_before_ms2

    # Verify Notification Preferences: turning off optional notifications suppresses emails
    # WITHOUT stopping salary deposits or ledger splits!
    prefs_get = client.get("/notifications/preferences", headers=headers)
    assert prefs_get.status_code == 200
    assert len(prefs_get.json()["mandatory_notices"]) == 3

    prefs_put = client.put(
        "/notifications/preferences",
        headers=headers,
        json={
            "email_salary_received": False,
            "email_disbursement_receipt": False,
            "email_failed_transfer_alert": False,
            "email_monthly_split_summary": False,
        },
    )
    assert prefs_put.status_code == 200
    assert prefs_put.json()["email_salary_received"] is False

    app.dependency_overrides[get_active_payment_provider] = lambda: ok_provider
    count_before_suppressed = len(fake_email_sender.sent)
    wallet_before = client.get(f"/wallets/{w_id}", headers=headers).json()["wallet"][
        "available_balance_kobo"
    ]
    wh3 = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_p13_notif"},
        json={
            "provider_ref": "sal_notif_suppressed_03",
            "account_number": salary_acct_num,
            "amount_kobo": 100_000_00,
            "status": "confirmed",
        },
    )
    assert wh3.status_code == 200
    wallet_after = client.get(f"/wallets/{w_id}", headers=headers).json()["wallet"][
        "available_balance_kobo"
    ]
    # Split still executed cleanly (25% of 100k = 25k)!
    assert wallet_after == wallet_before + 25_000_00
    # Zero optional emails were sent while disabled
    assert len(fake_email_sender.sent) == count_before_suppressed

    # Notifications feed + mark read
    feed = client.get("/notifications", headers=headers)
    assert feed.status_code == 200
    assert feed.json()["unread_count"] > 0
    assert any(
        n["email_status"] == "suppressed_by_preference"
        for n in feed.json()["notifications"]
    )

    read_res = client.post("/notifications/read", headers=headers)
    assert read_res.status_code == 200
    assert client.get("/notifications", headers=headers).json()["unread_count"] == 0
