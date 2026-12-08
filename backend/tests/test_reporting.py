"""Phase 11 tests: Dashboard summary, transactions list/detail, PDF receipts, and reconciled statements."""

from __future__ import annotations

import csv
import io
import uuid
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.main import app
from app.models.ledger import LedgerTransaction
from app.models.salary import SalaryAccount
from app.models.wallet import Wallet
from app.providers import (
    MockProvider,
    TransferRequest,
    TransferResult,
    TransferStatus,
    get_active_payment_provider,
)
from app.services.ledger import LedgerEntryInput, post_transaction
from tests.conftest import FakeEmailSender


def _setup_user_with_destinations(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    *,
    email: str,
) -> tuple[dict[str, str], str, str, str]:
    reg = client.post(
        "/auth/register",
        json={
            "first_name": "Tunde",
            "last_name": "Balogun",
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
            json={"selfie_token": "tok_rep", "simulated_outcome": "approved"},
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
        json={"name": "Emergency Vault", "category": "Emergency"},
    ).json()["wallet"]["id"]
    beneficiary_id = client.post(
        "/beneficiaries",
        headers=headers,
        json={
            "name": "Mum Allowance",
            "category": "Family",
            "bank_code": "058",
            "account_number": "0123456789",
        },
    ).json()["beneficiary"]["id"]

    # Create + activate 2 split rules: 30% wallet + 100k NGN beneficiary
    r1 = client.post(
        "/split-rules",
        headers=headers,
        json={
            "name": "Emergency 30%",
            "destination_type": "wallet",
            "destination_id": wallet_id,
            "method": "percentage",
            "value": 30,
            "priority": 1,
        },
    )
    assert r1.status_code == 201
    assert client.post(f"/split-rules/{r1.json()['rule']['id']}/activate", headers=headers).status_code == 200

    r2 = client.post(
        "/split-rules",
        headers=headers,
        json={
            "name": "Mum 100k",
            "destination_type": "beneficiary",
            "destination_id": beneficiary_id,
            "method": "fixed",
            "value": 100_000_00,
            "priority": 2,
        },
    )
    assert r2.status_code == 201
    assert client.post(f"/split-rules/{r2.json()['rule']['id']}/activate", headers=headers).status_code == 200

    return headers, salary_acct_num, wallet_id, beneficiary_id


def test_dashboard_summary_accounting_invariants_and_pending_exclusion(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    secret_settings = replace(
        get_settings(),
        kyc_provider="mock",
        dojah_mode="mock",
        mock_webhook_secret="wh_rep_secret",
    )
    provider = MockProvider(webhook_secret="wh_rep_secret")
    app.dependency_overrides[get_settings] = lambda: secret_settings
    app.dependency_overrides[get_active_payment_provider] = lambda: provider

    headers, salary_acct_num, wallet_id, beneficiary_id = _setup_user_with_destinations(
        client,
        fake_email_sender,
        email="dashboard-invariants@example.com",
    )

    # Set expected salary day so expected_salary metadata is populated cleanly
    assert (
        client.put(
            "/salary-account/expected-date",
            headers=headers,
            json={"expected_salary_day": 25},
        ).status_code
        == 200
    )

    # 1. Confirmed salary of NGN 500,000 triggers auto split:
    #    - Emergency Vault gets 150,000 (internal move)
    #    - Mum receives 100,000 (external payout)
    #    - Remaining salary balance = 250,000
    conf = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_rep_secret"},
        json={
            "provider_ref": "sal_rep_confirmed",
            "account_number": salary_acct_num,
            "amount_kobo": 500_000_00,
            "status": "confirmed",
        },
    )
    assert conf.status_code == 200

    # 2. Internal wallet-to-salary move of NGN 50,000 MUST NOT count as new salary income
    wallet_row = db_session.get(Wallet, uuid.UUID(wallet_id))
    assert wallet_row is not None
    salary_acct_row = db_session.scalar(
        select(SalaryAccount).where(SalaryAccount.user_id == wallet_row.user_id)
    )
    assert salary_acct_row is not None
    post_transaction(
        db_session,
        [
            LedgerEntryInput(
                account_id=wallet_row.ledger_account_id,
                direction="debit",
                amount_kobo=50_000_00,
            ),
            LedgerEntryInput(
                account_id=salary_acct_row.ledger_account_id,
                direction="credit",
                amount_kobo=50_000_00,
            ),
        ],
        transaction_type="wallet_to_salary",
        idempotency_key="rep_test_w2s_01",
        status="successful",
        user_id=wallet_row.user_id,
        description="Top up salary buffer",
        metadata_json={"wallet_id": str(wallet_row.id)},
        auto_commit=False,
    )
    db_session.flush()

    # 3. Pending salary credit ("received") of NGN 200,000 MUST NOT increase settled salary_received or balances
    pend = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_rep_secret"},
        json={
            "provider_ref": "sal_rep_pending",
            "account_number": salary_acct_num,
            "amount_kobo": 200_000_00,
            "status": "received",
        },
    )
    assert pend.status_code == 200

    dash = client.get("/dashboard/summary?period=this_month", headers=headers)
    assert dash.status_code == 200
    body = dash.json()

    # Invariant checks (11.2): only confirmed external salary = 500k; internal moves & pending excluded
    assert body["salary_received_kobo"] == 500_000_00
    assert body["wallets_allocated_kobo"] == 150_000_00
    assert body["beneficiaries_allocated_kobo"] == 100_000_00
    assert body["total_allocated_kobo"] == 250_000_00
    assert body["total_wallet_balance_kobo"] == 100_000_00
    assert body["remaining_salary_kobo"] == 300_000_00
    assert body["active_rules_count"] == 2
    assert body["expected_salary"]["is_estimate"] is True
    assert len(body["wallets"]) == 1
    assert len(body["recent_splits"]) == 1
    assert len(body["recent_transactions"]) >= 4
    assert len(body["monthly_cashflow"]) == 9
    latest_bucket = body["monthly_cashflow"][-1]
    assert latest_bucket["salary_received_kobo"] == 500_000_00
    assert latest_bucket["wallets_allocated_kobo"] == 150_000_00
    assert latest_bucket["beneficiaries_transferred_kobo"] == 100_000_00

    # Invalid period returns 422
    assert client.get("/dashboard/summary?period=quarter", headers=headers).status_code == 422

    # Ensure beneficiary lookup works cleanly too
    txs = client.get(
        f"/transactions?beneficiary_id={beneficiary_id}&status=successful",
        headers=headers,
    )
    assert txs.status_code == 200
    assert txs.json()["filtered_count"] == 1
    assert txs.json()["transactions"][0]["category_label"] == "Family"

    # Destination group filters (All | Wallet | Beneficiary)
    wallet_group = client.get("/transactions?destination_group=wallet", headers=headers)
    assert wallet_group.status_code == 200
    assert wallet_group.json()["filtered_count"] == 2
    assert {row["transaction_type"] for row in wallet_group.json()["transactions"]} == {
        "wallet_allocation",
        "wallet_to_salary",
    }

    ben_group = client.get("/transactions?destination_group=beneficiary", headers=headers)
    assert ben_group.status_code == 200
    assert ben_group.json()["filtered_count"] == 1
    assert ben_group.json()["transactions"][0]["category_label"] == "Family"

    # Flow filters (All | Money in | Money out) for Destinations activity tables
    money_in = client.get("/transactions?flow=money_in", headers=headers)
    assert money_in.status_code == 200
    assert {row["transaction_type"] for row in money_in.json()["transactions"]} == {
        "salary_receipt",
        "wallet_to_salary",
    }

    wallet_money_out = client.get(
        "/transactions?destination_group=wallet&flow=money_out", headers=headers
    )
    assert wallet_money_out.status_code == 200
    assert wallet_money_out.json()["filtered_count"] == 1
    assert wallet_money_out.json()["transactions"][0]["transaction_type"] == "wallet_allocation"

    wallet_money_in = client.get(
        "/transactions?destination_group=wallet&flow=money_in", headers=headers
    )
    assert wallet_money_in.status_code == 200
    assert wallet_money_in.json()["filtered_count"] == 1
    assert wallet_money_in.json()["transactions"][0]["transaction_type"] == "wallet_to_salary"

    # Split rules monthly summary, per-rule monthly allocation, and search filter
    rules_res = client.get("/split-rules", headers=headers)
    assert rules_res.status_code == 200
    rbody = rules_res.json()
    assert rbody["summary"]["monthly_salary_baseline_kobo"] == 500_000_00
    assert rbody["summary"]["total_allocated_kobo"] == 250_000_00
    assert rbody["summary"]["spend_remainder_kobo"] == 250_000_00
    assert rbody["summary"]["allocation_pct"] == 50.0
    assert [s["allocated_kobo"] for s in rbody["summary"]["segments"]] == [
        150_000_00,
        100_000_00,
    ]
    assert [r["allocated_this_month_kobo"] for r in rbody["rules"]] == [
        150_000_00,
        100_000_00,
    ]

    rules_search = client.get("/split-rules?search=Mum", headers=headers)
    assert rules_search.status_code == 200
    assert len(rules_search.json()["rules"]) == 1
    assert rules_search.json()["rules"][0]["name"] == "Mum 100k"
    assert rules_search.json()["summary"]["total_allocated_kobo"] == 250_000_00


class _PendingTransferProvider(MockProvider):
    """Provider override that keeps outbound transfers pending so receipt blocking & notices are tested."""

    def initiate_transfer(self, request: TransferRequest) -> TransferResult:
        return TransferResult(
            provider_ref=f"mock_pend_{request.idempotency_key[:12]}",
            idempotency_key=request.idempotency_key,
            status=TransferStatus.PENDING,
            amount_kobo=request.amount_kobo,
            fee_kobo=0,
        )


def test_transactions_filters_detail_pdf_receipt_and_pending_guard(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    secret_settings = replace(
        get_settings(),
        kyc_provider="mock",
        dojah_mode="mock",
        mock_webhook_secret="wh_tx_secret",
    )
    ok_provider = MockProvider(webhook_secret="wh_tx_secret")
    app.dependency_overrides[get_settings] = lambda: secret_settings
    app.dependency_overrides[get_active_payment_provider] = lambda: ok_provider

    headers, salary_acct_num, wallet_id, beneficiary_id = _setup_user_with_destinations(
        client,
        fake_email_sender,
        email="tx-receipt@example.com",
    )

    # First confirmed salary -> successful split
    assert (
        client.post(
            "/webhooks/payments/incoming",
            headers={"X-Webhook-Signature": "wh_tx_secret"},
            json={
                "provider_ref": "sal_tx_01",
                "account_number": salary_acct_num,
                "amount_kobo": 400_000_00,
                "status": "confirmed",
            },
        ).status_code
        == 200
    )

    # Switch to pending provider for second salary deposit so Mum payout becomes PENDING
    pend_provider = _PendingTransferProvider(webhook_secret="wh_tx_secret")
    app.dependency_overrides[get_active_payment_provider] = lambda: pend_provider
    assert (
        client.post(
            "/webhooks/payments/incoming",
            headers={"X-Webhook-Signature": "wh_tx_secret"},
            json={
                "provider_ref": "sal_tx_02",
                "account_number": salary_acct_num,
                "amount_kobo": 300_000_00,
                "status": "confirmed",
            },
        ).status_code
        == 200
    )

    # Filter by wallet_id
    wallet_txs = client.get(f"/transactions?wallet_id={wallet_id}", headers=headers)
    assert wallet_txs.status_code == 200
    assert wallet_txs.json()["filtered_count"] == 2
    assert all(row["transaction_type"] == "wallet_allocation" for row in wallet_txs.json()["transactions"])

    # Search by provider_reference & destination label
    search_ref = client.get("/transactions?search=sal_tx_01", headers=headers)
    assert search_ref.status_code == 200
    assert search_ref.json()["filtered_count"] == 1
    assert search_ref.json()["transactions"][0]["provider_reference"] == "sal_tx_01"

    search_dest = client.get("/transactions?search=Mum", headers=headers)
    assert search_dest.status_code == 200
    assert search_dest.json()["filtered_count"] == 2

    # Invalid date range returns 422
    bad_range = client.get("/transactions?start_date=2026-12-31&end_date=2026-12-01", headers=headers)
    assert bad_range.status_code == 422

    # Successful transaction detail + PDF receipt
    succ_rows = client.get(
        f"/transactions?beneficiary_id={beneficiary_id}&status=successful",
        headers=headers,
    ).json()["transactions"]
    assert len(succ_rows) == 1
    succ_tx_id = succ_rows[0]["id"]
    succ_ref = succ_rows[0]["reference"]

    detail = client.get(f"/transactions/{succ_tx_id}", headers=headers)
    assert detail.status_code == 200
    djson = detail.json()
    assert djson["receipt_available"] is True
    assert djson["linked_execution"]["trigger_type"] == "automatic"
    assert djson["linked_rule"]["name"] == "Mum 100k"
    assert len(djson["entries"]) == 2
    assert {e["direction"] for e in djson["entries"]} == {"debit", "credit"}

    pdf_res = client.get(f"/transactions/{succ_tx_id}/receipt.pdf", headers=headers)
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"].startswith("application/pdf")
    assert pdf_res.content.startswith(b"%PDF-1.4")
    assert pdf_res.content.rstrip().endswith(b"%%EOF")
    assert succ_ref.encode("ascii") in pdf_res.content

    # Pending transaction detail has uncertainty notice and blocks PDF receipt with 409
    pend_rows = client.get(
        f"/transactions?beneficiary_id={beneficiary_id}&status=pending",
        headers=headers,
    ).json()["transactions"]
    assert len(pend_rows) == 1
    pend_tx_id = pend_rows[0]["id"]

    pend_detail = client.get(f"/transactions/{pend_tx_id}", headers=headers)
    assert pend_detail.status_code == 200
    assert pend_detail.json()["receipt_available"] is False
    assert pend_detail.json()["status_notice"]

    blocked_pdf = client.get(f"/transactions/{pend_tx_id}/receipt.pdf", headers=headers)
    assert blocked_pdf.status_code == 409

    # Cross-user access blocked
    other_headers, _, _, _ = _setup_user_with_destinations(
        client,
        fake_email_sender,
        email="other-user@example.com",
    )
    assert client.get(f"/transactions/{succ_tx_id}", headers=other_headers).status_code == 403
    assert client.get(f"/transactions/{uuid.uuid4()}", headers=headers).status_code == 404


def test_statements_reconciliation_and_csv_pdf_export(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    secret_settings = replace(
        get_settings(),
        kyc_provider="mock",
        dojah_mode="mock",
        mock_webhook_secret="wh_stmt_secret",
    )
    provider = MockProvider(webhook_secret="wh_stmt_secret")
    app.dependency_overrides[get_settings] = lambda: secret_settings
    app.dependency_overrides[get_active_payment_provider] = lambda: provider

    headers, salary_acct_num, _, _ = _setup_user_with_destinations(
        client,
        fake_email_sender,
        email="statement-reconcile@example.com",
    )

    # First salary deposited 10 days ago (forms opening balance before our statement window)
    assert (
        client.post(
            "/webhooks/payments/incoming",
            headers={"X-Webhook-Signature": "wh_stmt_secret"},
            json={
                "provider_ref": "sal_opening",
                "account_number": salary_acct_num,
                "amount_kobo": 300_000_00,
                "status": "confirmed",
            },
        ).status_code
        == 200
    )

    opening_cut = datetime.now(UTC) - timedelta(days=10)
    opening_txs = db_session.scalars(select(LedgerTransaction)).all()
    for tx in opening_txs:
        tx.settled_at = opening_cut
        tx.created_at = opening_cut
    db_session.flush()

    # Period salary deposit today: +500k in, 30% (150k) internal to wallet, 100k external to Mum
    assert (
        client.post(
            "/webhooks/payments/incoming",
            headers={"X-Webhook-Signature": "wh_stmt_secret"},
            json={
                "provider_ref": "sal_period_today",
                "account_number": salary_acct_num,
                "amount_kobo": 500_000_00,
                "status": "confirmed",
            },
        ).status_code
        == 200
    )

    start_d = (date.today() - timedelta(days=3)).isoformat()
    end_d = date.today().isoformat()

    summary_res = client.get(
        f"/statements/summary?start_date={start_d}&end_date={end_d}",
        headers=headers,
    )
    assert summary_res.status_code == 200
    s = summary_res.json()

    # Opening balance = 300k salary - 100k Mum payout (90k wallet stays consolidated under user!) = 200,000 NGN
    assert s["opening_balance_kobo"] == 200_000_00
    assert s["salary_received_kobo"] == 500_000_00
    assert s["internal_wallet_allocations_kobo"] == 150_000_00
    assert s["beneficiary_payouts_kobo"] == 100_000_00
    assert s["net_external_change_kobo"] == 400_000_00
    assert s["closing_balance_kobo"] == 600_000_00
    assert s["reconciled_to_ledger"] is True

    # CSV export reconciles row-by-row with summary
    csv_res = client.get(
        f"/statements/export?start_date={start_d}&end_date={end_d}&format=csv",
        headers=headers,
    )
    assert csv_res.status_code == 200
    assert csv_res.headers["content-type"].startswith("text/csv")

    decoded = csv_res.content.decode("utf-8-sig")
    rows = list(csv.DictReader(io.StringIO(decoded)))
    assert len(rows) == s["transaction_count"]
    summed_customer_impact = sum(int(row["Customer Net Impact (kobo)"]) for row in rows)
    assert s["opening_balance_kobo"] + summed_customer_impact == s["closing_balance_kobo"]

    # Internal wallet allocation row must report 0 customer net impact
    internal_rows = [r for r in rows if r["Type"] == "Wallet Allocation"]
    assert len(internal_rows) == 1
    assert internal_rows[0]["Customer Net Impact (kobo)"] == "0"

    # PDF statement export
    pdf_stmt = client.get(
        f"/statements/export?start_date={start_d}&end_date={end_d}&format=pdf",
        headers=headers,
    )
    assert pdf_stmt.status_code == 200
    assert pdf_stmt.headers["content-type"].startswith("application/pdf")
    assert pdf_stmt.content.startswith(b"%PDF-1.4")
    assert pdf_stmt.content.rstrip().endswith(b"%%EOF")
    assert b"600,000.00" in pdf_stmt.content
