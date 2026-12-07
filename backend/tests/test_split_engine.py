"""Phase 9 end-to-end integration tests: auto trigger, double webhook, Run Now, timeout/reconcile/retry, partial split."""

from __future__ import annotations

from dataclasses import replace

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.main import app
from app.providers import (
    MockProvider,
    ProviderNotFoundError,
    ProviderUnavailableError,
    TransferRequest,
    TransferResult,
    TransferStatus,
    get_active_payment_provider,
)
from app.services.ledger import verify_ledger_integrity
from tests.conftest import FakeEmailSender


def _setup_kyc_user_and_salary_account(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    *,
    email: str,
) -> tuple[dict[str, str], str]:
    reg = client.post(
        "/auth/register",
        json={
            "first_name": "Kemi",
            "last_name": "Adebayo",
            "email": email,
            "password": "StrongPass!123",
            "confirm_password": "StrongPass!123",
        },
    )
    assert reg.status_code == 202
    code = fake_email_sender.sent[-1].code

    verify_res = client.post("/auth/verify-email", json={"email": email, "code": code})
    assert verify_res.status_code == 200
    headers = {"Authorization": f"Bearer {verify_res.json()['access_token']}"}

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
            json={"selfie_token": "tok_engine", "simulated_outcome": "approved"},
        ).status_code
        == 202
    )
    assert client.post("/kyc/liveness/sync", headers=headers).json()["status"] == "approved"

    prov = client.post("/salary-account/provision", headers=headers)
    assert prov.status_code == 200
    return headers, prov.json()["account"]["account_number"]


def _create_and_activate_rule(
    client: TestClient,
    headers: dict[str, str],
    *,
    name: str,
    destination_type: str,
    destination_id: str,
    method: str,
    value: int | float,
    priority: int,
    activate: bool = True,
) -> str:
    created = client.post(
        "/split-rules",
        headers=headers,
        json={
            "name": name,
            "destination_type": destination_type,
            "destination_id": destination_id,
            "method": method,
            "value": value,
            "priority": priority,
        },
    )
    assert created.status_code == 201
    rule_id = created.json()["rule"]["id"]
    if activate:
        act = client.post(f"/split-rules/{rule_id}/activate", headers=headers)
        assert act.status_code == 200
    return rule_id


def test_automatic_split_double_webhook_and_manual_run_now_cycle(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    secret_settings = replace(
        get_settings(),
        kyc_provider="mock",
        dojah_mode="mock",
        mock_webhook_secret="wh_engine_secret",
    )
    provider = MockProvider(webhook_secret="wh_engine_secret")
    app.dependency_overrides[get_settings] = lambda: secret_settings
    app.dependency_overrides[get_active_payment_provider] = lambda: provider

    headers, salary_acct_num = _setup_kyc_user_and_salary_account(
        client, fake_email_sender, email="auto-engine@example.com"
    )

    w_emerg = client.post(
        "/wallets", headers=headers, json={"name": "Emergency Vault", "category": "Emergency"}
    ).json()["wallet"]["id"]
    w_rent = client.post(
        "/wallets", headers=headers, json={"name": "Rent Reserve", "category": "Rent"}
    ).json()["wallet"]["id"]
    w_draft = client.post(
        "/wallets", headers=headers, json={"name": "Travel Draft", "category": "Travel"}
    ).json()["wallet"]["id"]
    b_mum = client.post(
        "/beneficiaries",
        headers=headers,
        json={
            "name": "Mum Allowance",
            "category": "Family",
            "bank_code": "058",
            "account_number": "0123456789",
        },
    ).json()["beneficiary"]["id"]

    # Active: P1 Emergency 30%, P2 Mum ₦100,000. Keep Travel as draft (must NOT execute) and Rent paused.
    _create_and_activate_rule(
        client,
        headers,
        name="Emergency 30%",
        destination_type="wallet",
        destination_id=w_emerg,
        method="percentage",
        value=30,
        priority=1,
    )
    _create_and_activate_rule(
        client,
        headers,
        name="Mum 100k",
        destination_type="beneficiary",
        destination_id=b_mum,
        method="fixed",
        value=100_000_00,
        priority=2,
    )
    _create_and_activate_rule(
        client,
        headers,
        name="Travel Unactivated",
        destination_type="wallet",
        destination_id=w_draft,
        method="fixed",
        value=50_000_00,
        priority=3,
        activate=False,
    )
    paused_rent_rule_id = _create_and_activate_rule(
        client,
        headers,
        name="Rent 80k",
        destination_type="wallet",
        destination_id=w_rent,
        method="fixed",
        value=80_000_00,
        priority=4,
    )
    assert client.post(f"/split-rules/{paused_rent_rule_id}/pause", headers=headers).status_code == 200

    # 1. Received webhook does NOT split yet
    recv = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_engine_secret"},
        json={
            "provider_ref": "sal_dec_01",
            "account_number": salary_acct_num,
            "amount_kobo": 500_000_00,
            "status": "received",
        },
    )
    assert recv.status_code == 200
    assert client.get("/split-executions", headers=headers).json()["execution_count"] == 0

    # 2. Confirmed webhook triggers automatic split once: 30% of 500k = 150k + Mum 100k = 250k allocated, 250k remaining
    conf = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_engine_secret"},
        json={
            "provider_ref": "sal_dec_01",
            "account_number": salary_acct_num,
            "amount_kobo": 500_000_00,
            "status": "confirmed",
        },
    )
    assert conf.status_code == 200
    assert conf.json()["salary_account_balance_kobo"] == 250_000_00

    # 3. Duplicate webhook does NOT double-credit or double-split
    dup = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_engine_secret"},
        json={
            "provider_ref": "sal_dec_01",
            "account_number": salary_acct_num,
            "amount_kobo": 500_000_00,
            "status": "confirmed",
        },
    )
    assert dup.status_code == 200
    assert dup.json()["duplicate"] is True

    executions = client.get("/split-executions", headers=headers).json()["executions"]
    assert len(executions) == 1
    auto_exec = executions[0]
    assert auto_exec["trigger_type"] == "automatic"
    assert auto_exec["status"] == "successful"
    assert auto_exec["total_wallet_allocated_kobo"] == 150_000_00
    assert auto_exec["total_beneficiary_allocated_kobo"] == 100_000_00
    assert auto_exec["remaining_salary_kobo"] == 250_000_00
    assert len(auto_exec["items"]) == 2

    # Wallet and Beneficiary detail views reflect authoritative balances & transfer history
    assert client.get(f"/wallets/{w_emerg}", headers=headers).json()["wallet"]["available_balance_kobo"] == 150_000_00
    assert client.get(f"/beneficiaries/{b_mum}", headers=headers).json()["transfer_count"] == 1

    # 4. Run Now right after automatic run MUST NOT re-split already-executed rules
    preview_blocked = client.get("/split-executions/run-now/preview", headers=headers).json()
    assert preview_blocked["eligible"] is False
    confirm_blocked = client.post(
        "/split-executions/run-now/confirm",
        headers=headers,
        json={"idempotency_key": "run-now-too-soon"},
    )
    assert confirm_blocked.status_code == 409

    # 5. Resume Rent 80k rule -> Manual Run Now allocates ONLY Rent 80k against remaining 250k!
    assert client.post(f"/split-rules/{paused_rent_rule_id}/resume", headers=headers).status_code == 200
    preview_ok = client.get("/split-executions/run-now/preview", headers=headers).json()
    assert preview_ok["eligible"] is True
    assert preview_ok["available_funds_kobo"] == 250_000_00
    assert preview_ok["planned_total_kobo"] == 80_000_00
    assert [i["rule_name"] for i in preview_ok["items"]] == ["Rent 80k"]

    confirm_ok = client.post(
        "/split-executions/run-now/confirm",
        headers=headers,
        json={"idempotency_key": "manual-rent-dec"},
    )
    assert confirm_ok.status_code == 200
    manual_data = confirm_ok.json()
    assert manual_data["idempotent_replay"] is False
    assert manual_data["execution"]["trigger_type"] == "manual"
    assert manual_data["execution"]["total_wallet_allocated_kobo"] == 80_000_00
    assert manual_data["execution"]["remaining_salary_kobo"] == 170_000_00

    # Replaying Confirm Run Now with same key is idempotent (no second transfer!)
    replay_ok = client.post(
        "/split-executions/run-now/confirm",
        headers=headers,
        json={"idempotency_key": "manual-rent-dec"},
    )
    assert replay_ok.status_code == 200
    assert replay_ok.json()["idempotent_replay"] is True
    assert replay_ok.json()["execution"]["id"] == manual_data["execution"]["id"]
    assert client.get(f"/wallets/{w_rent}", headers=headers).json()["wallet"]["available_balance_kobo"] == 80_000_00
    assert verify_ledger_integrity(db_session).balanced is True


def test_timeout_pending_hold_reconcile_before_retry_and_eventual_success(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    class TimeoutThenFailThenSucceedProvider(MockProvider):
        def __init__(self) -> None:
            super().__init__(webhook_secret="wh_reconcile")
            self.stage = "timeout"

        def initiate_transfer(self, request: TransferRequest) -> TransferResult:
            if self.stage == "timeout":
                raise ProviderUnavailableError("Bank gateway timed out")
            return super().initiate_transfer(request)

        def get_transfer_status(self, idempotency_key: str) -> TransferResult:
            if self.stage == "timeout":
                return TransferResult(
                    provider_ref="mock_tr_pending",
                    idempotency_key=idempotency_key,
                    status=TransferStatus.PENDING,
                    amount_kobo=100_000_00,
                )
            if self.stage == "confirmed_failed":
                raise ProviderNotFoundError("Timed-out transfer never settled at bank")
            return super().get_transfer_status(idempotency_key)

    provider = TimeoutThenFailThenSucceedProvider()
    secret_settings = replace(
        get_settings(),
        kyc_provider="mock",
        dojah_mode="mock",
        mock_webhook_secret="wh_reconcile",
    )
    app.dependency_overrides[get_settings] = lambda: secret_settings
    app.dependency_overrides[get_active_payment_provider] = lambda: provider

    headers, acct_num = _setup_kyc_user_and_salary_account(
        client, fake_email_sender, email="timeout-engine@example.com"
    )
    w_id = client.post(
        "/wallets", headers=headers, json={"name": "Savings", "category": "Savings"}
    ).json()["wallet"]["id"]
    b_id = client.post(
        "/beneficiaries",
        headers=headers,
        json={
            "name": "Landlord",
            "category": "Rent",
            "bank_code": "044",
            "account_number": "9988776655",
        },
    ).json()["beneficiary"]["id"]

    _create_and_activate_rule(
        client,
        headers,
        name="Savings 50k",
        destination_type="wallet",
        destination_id=w_id,
        method="fixed",
        value=50_000_00,
        priority=1,
    )
    _create_and_activate_rule(
        client,
        headers,
        name="Landlord 100k",
        destination_type="beneficiary",
        destination_id=b_id,
        method="fixed",
        value=100_000_00,
        priority=2,
    )

    # Confirm ₦200k salary -> Wallet 50k succeeds, Landlord 100k times out -> stays PENDING with 100k hold locked!
    conf = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_reconcile"},
        json={
            "provider_ref": "sal_timeout_01",
            "account_number": acct_num,
            "amount_kobo": 200_000_00,
            "status": "confirmed",
        },
    )
    assert conf.status_code == 200

    sal_bal = client.get("/salary-account", headers=headers).json()["balance"]
    assert sal_bal["settled_balance_kobo"] == 150_000_00
    assert sal_bal["pending_outflow_kobo"] == 100_000_00
    assert sal_bal["available_balance_kobo"] == 50_000_00  # 100k hold stays reserved!

    exec_rec = client.get("/split-executions", headers=headers).json()["executions"][0]
    assert exec_rec["status"] == "pending"
    assert exec_rec["total_pending_kobo"] == 100_000_00
    ben_item = next(i for i in exec_rec["items"] if i["destination_type"] == "beneficiary")
    assert ben_item["status"] == "pending"

    # Retrying while still pending reconciles first (still pending) -> blocked (409), hold NOT freed!
    retry_blocked = client.post(
        f"/split-executions/items/{ben_item['id']}/retry", headers=headers
    )
    assert retry_blocked.status_code == 409
    assert (
        client.get("/salary-account", headers=headers).json()["balance"]["available_balance_kobo"]
        == 50_000_00
    )

    # Provider confirms timed-out request failed -> reconcile marks item failed & releases 100k hold
    provider.stage = "confirmed_failed"
    reconciled = client.post(
        f"/split-executions/{exec_rec['id']}/reconcile", headers=headers
    )
    assert reconciled.status_code == 200
    rec_body = reconciled.json()
    assert rec_body["status"] == "partially_completed"
    assert rec_body["total_pending_kobo"] == 0
    assert (
        client.get("/salary-account", headers=headers).json()["balance"]["available_balance_kobo"]
        == 150_000_00
    )

    # Now retry succeeds cleanly and updates retry_count + attempt_history
    provider.stage = "healthy"
    retried = client.post(
        f"/split-executions/items/{ben_item['id']}/retry", headers=headers
    )
    assert retried.status_code == 200
    final_exec = retried.json()
    assert final_exec["status"] == "successful"
    assert final_exec["total_beneficiary_allocated_kobo"] == 100_000_00
    assert final_exec["remaining_salary_kobo"] == 50_000_00
    final_ben_item = next(i for i in final_exec["items"] if i["id"] == ben_item["id"])
    assert final_ben_item["retry_count"] == 1
    assert len(final_ben_item["attempt_history"]) >= 4  # initial pending + 2 reconciles + retry success
    assert verify_ledger_integrity(db_session).balanced is True


def test_partial_completion_skips_insufficient_rules_and_continues_smaller_rules(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    secret_settings = replace(
        get_settings(),
        kyc_provider="mock",
        dojah_mode="mock",
        mock_webhook_secret="wh_partial",
    )
    provider = MockProvider(webhook_secret="wh_partial")
    app.dependency_overrides[get_settings] = lambda: secret_settings
    app.dependency_overrides[get_active_payment_provider] = lambda: provider

    headers, acct_num = _setup_kyc_user_and_salary_account(
        client, fake_email_sender, email="partial-engine@example.com"
    )
    w1 = client.post("/wallets", headers=headers, json={"name": "Big Goal", "category": "Investment"}).json()["wallet"]["id"]
    w2 = client.post("/wallets", headers=headers, json={"name": "Bills", "category": "Bills"}).json()["wallet"]["id"]
    w3 = client.post("/wallets", headers=headers, json={"name": "Mid Goal", "category": "Savings"}).json()["wallet"]["id"]

    _create_and_activate_rule(
        client, headers, name="Too Huge 150k", destination_type="wallet", destination_id=w1, method="fixed", value=150_000_00, priority=1
    )
    _create_and_activate_rule(
        client, headers, name="Fits 60k", destination_type="wallet", destination_id=w2, method="fixed", value=60_000_00, priority=2
    )
    _create_and_activate_rule(
        client, headers, name="Too Much Leftover 50k", destination_type="wallet", destination_id=w3, method="fixed", value=50_000_00, priority=3
    )

    conf = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_partial"},
        json={
            "provider_ref": "sal_partial_01",
            "account_number": acct_num,
            "amount_kobo": 100_000_00,
            "status": "confirmed",
        },
    )
    assert conf.status_code == 200
    assert conf.json()["salary_account_balance_kobo"] == 40_000_00

    ex = client.get("/split-executions", headers=headers).json()["executions"][0]
    assert ex["status"] == "partially_completed"
    assert [(i["rule_name"], i["status"], i["actual_amount_kobo"]) for i in ex["items"]] == [
        ("Too Huge 150k", "skipped", 0),
        ("Fits 60k", "successful", 60_000_00),
        ("Too Much Leftover 50k", "skipped", 0),
    ]
    assert "insufficient funds" in (ex["items"][0]["reason"] or "").lower()
    assert verify_ledger_integrity(db_session).balanced is True
