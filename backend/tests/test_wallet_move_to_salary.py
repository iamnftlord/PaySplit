"""Phase 12 tests: feature-flagged Wallet -> Salary Account movement (FR-11)."""

from __future__ import annotations

import uuid
from dataclasses import replace

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.main import app
from app.models.salary import SalaryAccount
from app.models.wallet import Wallet
from app.providers import MockProvider, get_active_payment_provider
from app.services.ledger import LedgerEntryInput, post_transaction, verify_ledger_integrity
from tests.conftest import FakeEmailSender


class _UnsupportedMoveProvider(MockProvider):
    """Provider override simulating an underlying rail that lacks wallet-to-salary support."""

    @property
    def supports_wallet_to_salary_transfer(self) -> bool:
        return False


def _setup_funded_wallet_user(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    *,
    email: str,
    feature_enabled: bool,
    provider: MockProvider | None = None,
) -> tuple[dict[str, str], str, str]:
    custom_settings = replace(
        get_settings(),
        kyc_provider="mock",
        dojah_mode="mock",
        mock_webhook_secret="wh_p12_secret",
        feature_wallet_to_salary_transfer=feature_enabled,
    )
    active_provider = provider or MockProvider(webhook_secret="wh_p12_secret")
    app.dependency_overrides[get_settings] = lambda: custom_settings
    app.dependency_overrides[get_active_payment_provider] = lambda: active_provider

    reg = client.post(
        "/auth/register",
        json={
            "first_name": "Bola",
            "last_name": "Adeyemi",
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
            json={"id_type": "bvn", "id_number": "22233344455"},
        ).status_code
        == 200
    )
    assert (
        client.post(
            "/kyc/liveness",
            headers=headers,
            json={"selfie_token": "tok_p12", "simulated_outcome": "approved"},
        ).status_code
        == 202
    )
    assert client.post("/kyc/liveness/sync", headers=headers).json()["status"] == "approved"

    prov = client.post("/salary-account/provision", headers=headers)
    assert prov.status_code == 200
    salary_acct_num = prov.json()["account"]["account_number"]

    wallet_id = client.post(
        "/wallets",
        headers=headers,
        json={"name": "Reserve Vault", "category": "Savings"},
    ).json()["wallet"]["id"]

    # Create active 50% rule -> wallet and credit NGN 300,000 salary -> NGN 150,000 in wallet + NGN 150,000 remaining
    rule_res = client.post(
        "/split-rules",
        headers=headers,
        json={
            "name": "Half Savings",
            "destination_type": "wallet",
            "destination_id": wallet_id,
            "method": "percentage",
            "value": 50,
            "priority": 1,
        },
    )
    assert rule_res.status_code == 201
    rule_id = rule_res.json()["rule"]["id"]
    assert client.post(f"/split-rules/{rule_id}/activate", headers=headers).status_code == 200

    wh = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_p12_secret"},
        json={
            "provider_ref": f"sal_p12_{email}",
            "account_number": salary_acct_num,
            "amount_kobo": 300_000_00,
            "status": "confirmed",
        },
    )
    assert wh.status_code == 200

    return headers, wallet_id, salary_acct_num


def test_wallet_to_salary_feature_flag_and_provider_capability_gating(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    # 1. Flag OFF with MockProvider
    headers, wallet_id, _ = _setup_funded_wallet_user(
        client,
        fake_email_sender,
        email="flag-off@example.com",
        feature_enabled=False,
    )

    list_res = client.get("/wallets", headers=headers)
    assert list_res.status_code == 200
    assert list_res.json()["move_to_salary_supported"] is False

    detail_res = client.get(f"/wallets/{wallet_id}", headers=headers)
    assert detail_res.status_code == 200
    assert detail_res.json()["move_to_salary_supported"] is False
    assert detail_res.json()["move_to_salary_eligible"] is False

    assert (
        client.get(f"/wallets/{wallet_id}/move-to-salary/preview", headers=headers).status_code
        == 403
    )
    assert (
        client.post(
            f"/wallets/{wallet_id}/move-to-salary",
            headers=headers,
            json={"amount_kobo": 10_000_00, "idempotency_key": "flag_off_key_1"},
        ).status_code
        == 403
    )

    # 2. Flag ON but provider capability is False -> still blocked cleanly
    headers2, wallet_id2, _ = _setup_funded_wallet_user(
        client,
        fake_email_sender,
        email="provider-unsupported@example.com",
        feature_enabled=True,
        provider=_UnsupportedMoveProvider(webhook_secret="wh_p12_secret"),
    )
    assert client.get(f"/wallets/{wallet_id2}", headers=headers2).json()["move_to_salary_supported"] is False
    assert (
        client.post(
            f"/wallets/{wallet_id2}/move-to-salary",
            headers=headers2,
            json={"amount_kobo": 10_000_00, "idempotency_key": "prov_off_key_1"},
        ).status_code
        == 403
    )


def test_wallet_to_salary_preview_execute_overbalance_and_idempotency(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    headers, wallet_id, salary_acct_num = _setup_funded_wallet_user(
        client,
        fake_email_sender,
        email="move-success@example.com",
        feature_enabled=True,
    )

    detail = client.get(f"/wallets/{wallet_id}", headers=headers).json()
    assert detail["move_to_salary_supported"] is True
    assert detail["move_to_salary_eligible"] is True
    assert detail["wallet"]["available_balance_kobo"] == 150_000_00

    # 1. Preview confirmation data with amount (12.1)
    preview = client.get(
        f"/wallets/{wallet_id}/move-to-salary/preview?amount_kobo=7500000",
        headers=headers,
    )
    assert preview.status_code == 200
    pjson = preview.json()
    assert pjson["eligible"] is True
    assert pjson["source_wallet_name"] == "Reserve Vault"
    assert pjson["destination_account_number"] == salary_acct_num
    assert pjson["fee_kobo"] == 0
    assert pjson["net_credit_kobo"] == 75_000_00
    assert pjson["projected_wallet_balance_kobo"] == 75_000_00
    assert pjson["is_internal_movement"] is True

    # 2. Over-balance preview & execute rejected (12.5)
    over_preview = client.get(
        f"/wallets/{wallet_id}/move-to-salary/preview?amount_kobo=20000000",
        headers=headers,
    )
    assert over_preview.status_code == 200
    assert over_preview.json()["eligible"] is False

    over_exec = client.post(
        f"/wallets/{wallet_id}/move-to-salary",
        headers=headers,
        json={"amount_kobo": 200_000_00, "idempotency_key": "overbalance_key_1"},
    )
    assert over_exec.status_code == 422

    # Missing idempotency key rejected
    no_idem = client.post(
        f"/wallets/{wallet_id}/move-to-salary",
        headers=headers,
        json={"amount_kobo": 10_000_00},
    )
    assert no_idem.status_code == 422

    # 3. Execute valid internal move of NGN 75,000 via Idempotency-Key header (12.1, 12.3)
    move_res = client.post(
        f"/wallets/{wallet_id}/move-to-salary",
        headers={**headers, "Idempotency-Key": "move_key_75k_01"},
        json={"amount_kobo": 75_000_00, "note": "Need cash back in salary account"},
    )
    assert move_res.status_code == 200
    mjson = move_res.json()
    assert mjson["idempotent_replay"] is False
    assert mjson["is_internal_movement"] is True
    assert mjson["status"] == "successful"
    assert mjson["amount_kobo"] == 75_000_00
    assert mjson["fee_kobo"] == 0
    assert mjson["source_wallet"]["available_balance_kobo"] == 75_000_00
    assert mjson["source_wallet"]["total_moved_to_salary_kobo"] == 75_000_00
    # Salary started at 150k remaining + 75k returned = 225k
    assert mjson["salary_account_balance_kobo"] == 225_000_00

    # Verify recorded as internal transaction & dashboard salary income unaffected
    tx_detail = client.get(f"/transactions/{mjson['transaction_id']}", headers=headers)
    assert tx_detail.status_code == 200
    txd = tx_detail.json()
    assert txd["transaction_type"] == "wallet_to_salary"
    assert txd["is_internal_transfer"] is True
    assert txd["is_inflow_to_customer"] is False

    dash = client.get("/dashboard/summary?period=this_month", headers=headers).json()
    assert dash["salary_received_kobo"] == 300_000_00
    assert dash["remaining_salary_kobo"] == 225_000_00
    assert dash["total_wallet_balance_kobo"] == 75_000_00

    # 4. Duplicate request with same idempotency key is safely ignored (12.5)
    dup_res = client.post(
        f"/wallets/{wallet_id}/move-to-salary",
        headers=headers,
        json={"amount_kobo": 75_000_00, "idempotency_key": "move_key_75k_01"},
    )
    assert dup_res.status_code == 200
    djson = dup_res.json()
    assert djson["idempotent_replay"] is True
    assert djson["transaction_id"] == mjson["transaction_id"]
    assert djson["reference"] == mjson["reference"]
    assert djson["source_wallet"]["available_balance_kobo"] == 75_000_00
    assert djson["salary_account_balance_kobo"] == 225_000_00

    # 5. Reusing same key with a DIFFERENT amount fails with 409 Conflict
    conflict_res = client.post(
        f"/wallets/{wallet_id}/move-to-salary",
        headers=headers,
        json={"amount_kobo": 10_000_00, "idempotency_key": "move_key_75k_01"},
    )
    assert conflict_res.status_code == 409

    # Ledger integrity across whole session remains perfectly balanced
    report = verify_ledger_integrity(db_session)
    assert report.balanced is True


def test_wallet_to_salary_pending_guard_and_kyc_check(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    headers, wallet_id, _ = _setup_funded_wallet_user(
        client,
        fake_email_sender,
        email="pending-guard@example.com",
        feature_enabled=True,
    )

    wallet_row = db_session.get(Wallet, uuid.UUID(wallet_id))
    assert wallet_row is not None
    salary_row = db_session.scalar(
        select(SalaryAccount).where(SalaryAccount.user_id == wallet_row.user_id)
    )
    assert salary_row is not None

    # Create a pending transaction touching the wallet
    post_transaction(
        db_session,
        [
            LedgerEntryInput(
                account_id=salary_row.ledger_account_id,
                direction="debit",
                amount_kobo=10_000_00,
            ),
            LedgerEntryInput(
                account_id=wallet_row.ledger_account_id,
                direction="credit",
                amount_kobo=10_000_00,
            ),
        ],
        transaction_type="wallet_allocation",
        idempotency_key="pend_wallet_guard_01",
        status="pending",
        user_id=wallet_row.user_id,
        auto_commit=False,
    )
    db_session.flush()

    detail = client.get(f"/wallets/{wallet_id}", headers=headers).json()
    assert detail["move_to_salary_supported"] is True
    assert detail["move_to_salary_eligible"] is False
    assert "pending" in (detail["move_to_salary_blocked_reason"] or "").lower()

    res = client.post(
        f"/wallets/{wallet_id}/move-to-salary",
        headers=headers,
        json={"amount_kobo": 10_000_00, "idempotency_key": "pend_block_key_1"},
    )
    assert res.status_code == 409

    # Un-KYC'd verified user has feature enabled on provider, but blocked by KYC guard
    reg2 = client.post(
        "/auth/register",
        json={
            "first_name": "Sadiq",
            "last_name": "Bello",
            "email": "nokyc-p12@example.com",
            "password": "StrongPass!123",
            "confirm_password": "StrongPass!123",
        },
    )
    assert reg2.status_code == 202
    ver2 = client.post(
        "/auth/verify-email",
        json={"email": "nokyc-p12@example.com", "code": fake_email_sender.sent[-1].code},
    )
    assert ver2.status_code == 200
    no_kyc_headers = {"Authorization": f"Bearer {ver2.json()['access_token']}"}
    no_kyc_wallet_id = client.post(
        "/wallets",
        headers=no_kyc_headers,
        json={"name": "Pre-KYC Vault", "category": "Savings"},
    ).json()["wallet"]["id"]

    no_kyc_detail = client.get(f"/wallets/{no_kyc_wallet_id}", headers=no_kyc_headers).json()
    assert no_kyc_detail["move_to_salary_supported"] is True
    assert no_kyc_detail["move_to_salary_eligible"] is False
    assert "kyc" in (no_kyc_detail["move_to_salary_blocked_reason"] or "").lower()

    no_kyc_exec = client.post(
        f"/wallets/{no_kyc_wallet_id}/move-to-salary",
        headers=no_kyc_headers,
        json={"amount_kobo": 1_000_00, "idempotency_key": "nokyc_block_1"},
    )
    assert no_kyc_exec.status_code == 403
