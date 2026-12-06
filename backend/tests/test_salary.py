"""Phase 5 tests: Salary account provisioning, incoming payment webhooks, and expected salary date."""

from __future__ import annotations

from dataclasses import replace
from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.main import app
from app.models.ledger import LedgerTransaction
from app.models.salary import IncomingPayment
from app.providers import (
    MockProvider,
    ProviderUnavailableError,
    VirtualAccountRequest,
    VirtualAccountResult,
    VirtualAccountStatus,
    get_active_payment_provider,
)
from app.services.ledger import verify_ledger_integrity
from app.services.salary import compute_next_expected_salary_date
from tests.conftest import FakeEmailSender


def _register_setup_and_kyc_user(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    *,
    email: str,
    complete_kyc: bool = True,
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

    verify_res = client.post("/auth/verify-email", json={"email": email, "code": code})
    assert verify_res.status_code == 200
    headers = {"Authorization": f"Bearer {verify_res.json()['access_token']}"}

    prof_res = client.put(
        "/profile/setup",
        headers=headers,
        json={"country": "NG", "phone_number": "08031234567"},
    )
    assert prof_res.status_code == 200

    if complete_kyc:
        id_res = client.post(
            "/kyc/identity",
            headers=headers,
            json={"id_type": "bvn", "id_number": "22233344455"},
        )
        assert id_res.status_code == 200
        live_res = client.post(
            "/kyc/liveness",
            headers=headers,
            json={"selfie_token": "tok_sal", "simulated_outcome": "approved"},
        )
        assert live_res.status_code == 202
        sync_res = client.post("/kyc/liveness/sync", headers=headers)
        assert sync_res.status_code == 200
        assert sync_res.json()["status"] == "approved"

    return headers


def test_salary_account_blocked_until_kyc_approved(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    headers = _register_setup_and_kyc_user(
        client, fake_email_sender, email="sal-gate@example.com", complete_kyc=False
    )

    for method, path in (
        ("GET", "/salary-account"),
        ("POST", "/salary-account/provision"),
        ("POST", "/salary-account/retry"),
    ):
        res = client.request(method, path, headers=headers)
        assert res.status_code == 403
        assert "kyc approval" in res.json()["detail"].lower()


def test_provision_handles_pending_failed_and_retry_without_duplicating_ledger(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    headers = _register_setup_and_kyc_user(
        client, fake_email_sender, email="sal-retry@example.com", complete_kyc=True
    )

    class FlakyProvider(MockProvider):
        def __init__(self) -> None:
            super().__init__()
            self.mode = "fail"

        def create_virtual_account(
            self, request: VirtualAccountRequest
        ) -> VirtualAccountResult:
            if self.mode == "fail":
                raise ProviderUnavailableError("Upstream banking partner timeout.")
            if self.mode == "pending":
                return VirtualAccountResult(
                    provider_ref="va_pending_001",
                    account_number="",
                    account_name="",
                    bank_name="",
                    bank_code="",
                    currency="NGN",
                    status=VirtualAccountStatus.PENDING,
                )
            return super().create_virtual_account(request)

    flaky = FlakyProvider()
    app.dependency_overrides[get_active_payment_provider] = lambda: flaky

    # 1. Failure preserves clear status & next step
    fail_res = client.post("/salary-account/provision", headers=headers)
    assert fail_res.status_code == 200
    fail_body = fail_res.json()
    assert fail_body["account"]["status"] == "failed"
    assert "timeout" in fail_body["account"]["failure_reason"].lower()
    assert "retry" in fail_body["next_step"].lower()
    first_acct_id = fail_body["account"]["id"]

    # 2. Retry yields pending status
    flaky.mode = "pending"
    pend_res = client.post("/salary-account/retry", headers=headers)
    assert pend_res.status_code == 200
    assert pend_res.json()["account"]["id"] == first_acct_id
    assert pend_res.json()["account"]["status"] == "pending"

    # 3. Retry succeeds cleanly and activates same account record
    flaky.mode = "active"
    ok_res = client.post("/salary-account/retry", headers=headers)
    assert ok_res.status_code == 200
    ok_body = ok_res.json()
    assert ok_body["account"]["id"] == first_acct_id
    assert ok_body["account"]["status"] == "active"
    assert ok_body["account"]["bank_name"] == "PaySplit Mock Bank"
    assert len(ok_body["account"]["account_number"]) == 10
    assert ok_body["balance"]["available_balance_kobo"] == 0


def test_incoming_payment_webhook_lifecycle_signature_and_duplicate_protection(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    secret_settings = replace(
        get_settings(),
        kyc_provider="mock",
        dojah_mode="mock",
        mock_webhook_secret="wh_salary_secret_123",
    )
    provider = MockProvider(webhook_secret="wh_salary_secret_123")
    app.dependency_overrides[get_settings] = lambda: secret_settings
    app.dependency_overrides[get_active_payment_provider] = lambda: provider

    headers = _register_setup_and_kyc_user(
        client, fake_email_sender, email="sal-webhook@example.com", complete_kyc=True
    )

    prov_res = client.post("/salary-account/provision", headers=headers)
    assert prov_res.status_code == 200
    account_number = prov_res.json()["account"]["account_number"]

    # 1. Invalid webhook signature is rejected (401)
    bad_sig = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wrong-signature"},
        json={
            "provider_ref": "pay_ref_1001",
            "account_number": account_number,
            "amount_kobo": 35_000_000,
            "status": "confirmed",
        },
    )
    assert bad_sig.status_code == 401

    # 2. 'received' payment stays pending confirmation -> available_balance stays 0
    received_res = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_salary_secret_123"},
        json={
            "provider_ref": "pay_ref_1001",
            "account_number": account_number,
            "amount_kobo": 35_000_000,
            "currency": "NGN",
            "status": "received",
            "narration": "Payroll December",
            "sender_name": "Acme Ltd",
        },
    )
    assert received_res.status_code == 200
    assert received_res.json()["duplicate"] is False
    assert received_res.json()["salary_account_balance_kobo"] == 0

    acct_pending = client.get("/salary-account", headers=headers).json()
    assert acct_pending["balance"]["available_balance_kobo"] == 0
    assert acct_pending["balance"]["pending_inflow_kobo"] == 35_000_000

    # 3. Same provider_ref transitions to 'confirmed' -> funds become available
    confirmed_res = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_salary_secret_123"},
        json={
            "provider_ref": "pay_ref_1001",
            "account_number": account_number,
            "amount_kobo": 35_000_000,
            "currency": "NGN",
            "status": "confirmed",
            "narration": "Payroll December",
            "sender_name": "Acme Ltd",
        },
    )
    assert confirmed_res.status_code == 200
    assert confirmed_res.json()["duplicate"] is False
    assert confirmed_res.json()["status_changed"] is True
    assert confirmed_res.json()["salary_account_balance_kobo"] == 35_000_000
    assert confirmed_res.json()["formatted_available_balance"] == "₦350,000.00"

    # 4. Duplicate confirmed webhook MUST be ignored without double-crediting
    dup_res = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_salary_secret_123"},
        json={
            "provider_ref": "pay_ref_1001",
            "account_number": account_number,
            "amount_kobo": 35_000_000,
            "currency": "NGN",
            "status": "confirmed",
        },
    )
    assert dup_res.status_code == 200
    assert dup_res.json()["duplicate"] is True
    assert dup_res.json()["status_changed"] is False
    assert dup_res.json()["salary_account_balance_kobo"] == 35_000_000

    # 5. Stale/out-of-order 'received' or 'failed' event after 'confirmed' cannot regress state
    stale_res = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_salary_secret_123"},
        json={
            "provider_ref": "pay_ref_1001",
            "account_number": account_number,
            "amount_kobo": 35_000_000,
            "currency": "NGN",
            "status": "received",
        },
    )
    assert stale_res.status_code == 200
    assert stale_res.json()["duplicate"] is True
    assert stale_res.json()["payment"]["status"] == "confirmed"

    # Verify exactly 1 IncomingPayment and 1 LedgerTransaction for pay_ref_1001
    count_payments = db_session.scalar(
        select(func.count(IncomingPayment.id)).where(
            IncomingPayment.provider_ref == "pay_ref_1001"
        )
    )
    count_txs = db_session.scalar(
        select(func.count(LedgerTransaction.id)).where(
            LedgerTransaction.provider_reference == "pay_ref_1001"
        )
    )
    assert count_payments == 1
    assert count_txs == 1
    assert verify_ledger_integrity(db_session).balanced is True


@pytest.mark.parametrize(
    ("expected_day", "today", "expected_next"),
    [
        # Short month fallback: Feb non-leap year clamps 31 -> Feb 28
        (31, date(2026, 2, 10), date(2026, 2, 28)),
        # Short month fallback: Feb leap year clamps 31 -> Feb 29
        (31, date(2024, 2, 10), date(2024, 2, 29)),
        # 30-day month clamps 31 -> Apr 30
        (31, date(2026, 4, 15), date(2026, 4, 30)),
        # On the exact expected day, returns today (awaited until confirmed)
        (28, date(2026, 2, 28), date(2026, 2, 28)),
        # After expected day passes, advances cleanly to next month and rolls over year boundary
        (10, date(2026, 12, 20), date(2027, 1, 10)),
        # From Jan 31 after day passed -> Feb 28
        (30, date(2026, 1, 31), date(2026, 2, 28)),
    ],
)
def test_short_month_and_next_expected_salary_date_calculation(
    expected_day: int,
    today: date,
    expected_next: date,
) -> None:
    assert compute_next_expected_salary_date(expected_day, today=today) == expected_next


def test_expected_salary_date_endpoints_are_estimate_only_and_never_trigger_ledger(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    headers = _register_setup_and_kyc_user(
        client, fake_email_sender, email="sal-schedule@example.com", complete_kyc=False
    )

    tx_before = db_session.scalar(select(func.count(LedgerTransaction.id)))
    pay_before = db_session.scalar(select(func.count(IncomingPayment.id)))

    # Reject out-of-range days
    for invalid_day in (0, 32, -5):
        bad = client.put(
            "/salary-account/expected-date",
            headers=headers,
            json={"expected_salary_day": invalid_day},
        )
        assert bad.status_code == 422

    # Save valid day 31
    save_res = client.put(
        "/salary-account/expected-date",
        headers=headers,
        json={"expected_salary_day": 31},
    )
    assert save_res.status_code == 200
    body = save_res.json()
    assert body["expected_salary_day"] == 31
    assert body["next_expected_date"] is not None
    assert body["is_estimate"] is True
    assert body["triggers_split"] is False
    assert body["salary_awaited"] is True

    get_res = client.get("/salary-account/expected-date", headers=headers)
    assert get_res.status_code == 200
    assert get_res.json()["expected_salary_day"] == 31

    # Confirm setting/updating expected date triggered zero ledger writes or incoming payments
    assert db_session.scalar(select(func.count(LedgerTransaction.id))) == tx_before
    assert db_session.scalar(select(func.count(IncomingPayment.id))) == pay_before
