"""Phase 6 tests: Purpose Wallets creation, ledger balances, target progress, ownership, and delete guards."""

from __future__ import annotations

import uuid

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.ledger import LedgerAccount, LedgerTransaction
from app.models.wallet import VALID_WALLET_CATEGORIES
from app.services.ledger import (
    LedgerEntryInput,
    create_ledger_account,
    get_or_create_system_account,
    post_transaction,
    verify_ledger_integrity,
)
from tests.conftest import FakeEmailSender


def _register_and_verify_user(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    *,
    email: str,
    verify: bool = True,
) -> dict[str, str]:
    reg = client.post(
        "/auth/register",
        json={
            "first_name": "Ada",
            "last_name": "Obi",
            "email": email,
            "password": "StrongPass!123",
            "confirm_password": "StrongPass!123",
        },
    )
    assert reg.status_code == 202
    code = fake_email_sender.sent[-1].code

    if not verify:
        login_res = client.post(
            "/auth/login",
            json={"email": email, "password": "StrongPass!123"},
        )
        assert login_res.status_code == 200
        return {"Authorization": f"Bearer {login_res.json()['access_token']}"}

    verify_res = client.post(
        "/auth/verify-email",
        json={"email": email, "code": code},
    )
    assert verify_res.status_code == 200
    return {"Authorization": f"Bearer {verify_res.json()['access_token']}"}


def test_wallets_require_verified_email_and_allow_pre_kyc_configuration(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    db_session: Session,
) -> None:
    unverified_headers = _register_and_verify_user(
        client, fake_email_sender, email="unverified-wallet@example.com", verify=False
    )
    assert (
        client.post(
            "/wallets",
            headers=unverified_headers,
            json={"name": "Emergency Buffer", "category": "Emergency"},
        ).status_code
        == 403
    )

    verified_headers = _register_and_verify_user(
        client, fake_email_sender, email="prekyc-wallet@example.com", verify=True
    )
    create_res = client.post(
        "/wallets",
        headers=verified_headers,
        json={
            "name": "  Rainy Day Vault  ",
            "category": "emergency",
            "target_amount_kobo": 50_000_00,
            "description": "6 months core expenses",
        },
    )
    assert create_res.status_code == 201
    body = create_res.json()
    wallet = body["wallet"]
    assert wallet["name"] == "Rainy Day Vault"
    assert wallet["category"] == "Emergency"
    assert wallet["target_amount_kobo"] == 50_000_00
    assert wallet["available_balance_kobo"] == 0
    assert wallet["formatted_available_balance"] == "₦0.00"
    assert wallet["target_progress_pct"] == 0.0
    assert wallet["can_delete"] is True
    assert body["linked_rule"] is None
    assert body["recent_activity"] == []

    ledger_account = db_session.get(LedgerAccount, uuid.UUID(wallet["ledger_account_id"]))
    assert ledger_account is not None
    assert ledger_account.account_type == "wallet"
    assert ledger_account.allow_negative is False


def test_wallet_validation_and_categories(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    headers = _register_and_verify_user(
        client, fake_email_sender, email="validate-wallet@example.com"
    )

    invalid_payloads = [
        {"name": "   ", "category": "Savings"},
        {"name": "My Goal", "category": "Crypto"},
        {"name": "My Goal", "category": "Savings", "target_amount_kobo": 0},
        {"name": "My Goal", "category": "Savings", "target_amount_kobo": -1000},
        {"name": "My Goal", "category": "Savings", "target_amount_kobo": True},
        {"name": "My Goal", "category": "Savings", "target_amount_kobo": 1500.5},
    ]
    for payload in invalid_payloads:
        res = client.post("/wallets", headers=headers, json=payload)
        assert res.status_code == 422, f"Expected 422 for {payload}, got {res.status_code}"

    # Verify all 8 PRD categories work cleanly
    for cat in VALID_WALLET_CATEGORIES:
        ok = client.post(
            "/wallets",
            headers=headers,
            json={"name": f"{cat} Goal", "category": cat},
        )
        assert ok.status_code == 201
        assert ok.json()["wallet"]["target_progress_pct"] is None

    listed = client.get("/wallets?category=Travel", headers=headers)
    assert listed.status_code == 200
    assert listed.json()["wallet_count"] == 1
    assert listed.json()["wallets"][0]["category"] == "Travel"


def test_wallet_progress_totals_and_informational_target_behavior(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    db_session: Session,
) -> None:
    headers = _register_and_verify_user(
        client, fake_email_sender, email="progress-wallet@example.com"
    )

    create_res = client.post(
        "/wallets",
        headers=headers,
        json={
            "name": "December Rent",
            "category": "Rent",
            "target_amount_kobo": 100_000_00,
        },
    )
    assert create_res.status_code == 201
    wallet_id = create_res.json()["wallet"]["id"]
    wallet_acct_id = uuid.UUID(create_res.json()["wallet"]["ledger_account_id"])
    user_id = uuid.UUID(create_res.json()["wallet"]["user_id"])

    salary_acct = create_ledger_account(
        db_session,
        account_type="salary_account",
        name="User Salary Account",
        user_id=user_id,
    )
    external = get_or_create_system_account(
        db_session, name="Inbound Salary Clearing", account_type="external"
    )
    # Seed ₦200,000 salary receipt
    post_transaction(
        db_session,
        [
            LedgerEntryInput(account_id=external.id, direction="debit", amount_kobo=200_000_00),
            LedgerEntryInput(account_id=salary_acct.id, direction="credit", amount_kobo=200_000_00),
        ],
        transaction_type="salary_receipt",
        idempotency_key="wallet-test-salary-1",
        user_id=user_id,
    )
    # Allocate ₦50,000 -> 50% progress
    post_transaction(
        db_session,
        [
            LedgerEntryInput(account_id=salary_acct.id, direction="debit", amount_kobo=50_000_00),
            LedgerEntryInput(account_id=wallet_acct_id, direction="credit", amount_kobo=50_000_00),
        ],
        transaction_type="wallet_allocation",
        idempotency_key="wallet-test-alloc-1",
        user_id=user_id,
        description="First split to Rent wallet",
    )

    half_res = client.get(f"/wallets/{wallet_id}", headers=headers)
    assert half_res.status_code == 200
    w = half_res.json()["wallet"]
    assert w["available_balance_kobo"] == 50_000_00
    assert w["total_allocated_kobo"] == 50_000_00
    assert w["total_moved_to_salary_kobo"] == 0
    assert w["target_progress_pct"] == 50.0
    assert w["remaining_to_target_kobo"] == 50_000_00
    assert w["target_reached"] is False
    assert w["can_delete"] is False

    # Allocate another ₦75,000 (total ₦125,000 > ₦100,000 target — targets never lock/cap allocations)
    post_transaction(
        db_session,
        [
            LedgerEntryInput(account_id=salary_acct.id, direction="debit", amount_kobo=75_000_00),
            LedgerEntryInput(account_id=wallet_acct_id, direction="credit", amount_kobo=75_000_00),
        ],
        transaction_type="wallet_allocation",
        idempotency_key="wallet-test-alloc-2",
        user_id=user_id,
        description="Second split exceeding informational target",
    )
    # Move ₦15,000 back to salary account (net ₦110,000)
    post_transaction(
        db_session,
        [
            LedgerEntryInput(account_id=wallet_acct_id, direction="debit", amount_kobo=15_000_00),
            LedgerEntryInput(account_id=salary_acct.id, direction="credit", amount_kobo=15_000_00),
        ],
        transaction_type="wallet_to_salary",
        idempotency_key="wallet-test-moveback-1",
        user_id=user_id,
        description="Returned portion to salary account",
    )

    full_res = client.get(f"/wallets/{wallet_id}", headers=headers)
    assert full_res.status_code == 200
    detail = full_res.json()
    w2 = detail["wallet"]
    assert w2["available_balance_kobo"] == 110_000_00
    assert w2["total_allocated_kobo"] == 125_000_00
    assert w2["total_moved_to_salary_kobo"] == 15_000_00
    assert w2["target_progress_pct"] == 100.0
    assert w2["remaining_to_target_kobo"] == 0
    assert w2["target_reached"] is True
    assert detail["activity_count"] == 3
    assert len(detail["recent_activity"]) == 3

    # Edit and remove target via PUT
    edited = client.put(
        f"/wallets/{wallet_id}",
        headers=headers,
        json={"name": "Renovated Rent", "target_amount_kobo": 220_000_00},
    )
    assert edited.status_code == 200
    assert edited.json()["wallet"]["name"] == "Renovated Rent"
    assert edited.json()["wallet"]["target_progress_pct"] == 50.0

    removed_target = client.put(
        f"/wallets/{wallet_id}",
        headers=headers,
        json={"target_amount_kobo": None},
    )
    assert removed_target.status_code == 200
    assert removed_target.json()["wallet"]["target_amount_kobo"] is None
    assert removed_target.json()["wallet"]["target_progress_pct"] is None


def test_wallet_ownership_and_delete_blocking_preserve_ledger_history(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    db_session: Session,
) -> None:
    owner_headers = _register_and_verify_user(
        client, fake_email_sender, email="owner-wallet@example.com"
    )
    stranger_headers = _register_and_verify_user(
        client, fake_email_sender, email="stranger-wallet@example.com"
    )

    created = client.post(
        "/wallets",
        headers=owner_headers,
        json={"name": "Owner Tuition", "category": "Education", "target_amount_kobo": 30_000_00},
    )
    assert created.status_code == 201
    wallet_id = created.json()["wallet"]["id"]
    wallet_acct_id = uuid.UUID(created.json()["wallet"]["ledger_account_id"])
    owner_id = uuid.UUID(created.json()["wallet"]["user_id"])

    # Ownership checks across GET, PUT, DELETE + isolation in list
    assert client.get(f"/wallets/{wallet_id}", headers=stranger_headers).status_code == 403
    assert (
        client.put(
            f"/wallets/{wallet_id}",
            headers=stranger_headers,
            json={"name": "Hijacked"},
        ).status_code
        == 403
    )
    assert client.delete(f"/wallets/{wallet_id}", headers=stranger_headers).status_code == 403
    assert client.get("/wallets", headers=stranger_headers).json()["wallets"] == []
    assert client.get(f"/wallets/{uuid.uuid4()}", headers=owner_headers).status_code == 404

    # Seed pending inflow -> deletion blocked (409)
    external = get_or_create_system_account(
        db_session, name="Pending Split Clearing", account_type="external"
    )
    pending_tx = post_transaction(
        db_session,
        [
            LedgerEntryInput(account_id=external.id, direction="debit", amount_kobo=10_000_00),
            LedgerEntryInput(account_id=wallet_acct_id, direction="credit", amount_kobo=10_000_00),
        ],
        transaction_type="wallet_allocation",
        idempotency_key="wallet-pending-block",
        status="pending",
        user_id=owner_id,
    )
    blocked_pending = client.delete(f"/wallets/{wallet_id}", headers=owner_headers)
    assert blocked_pending.status_code == 409
    assert "pending" in blocked_pending.json()["detail"].lower()

    # Settle pending tx -> non-zero settled balance -> still blocked (409)
    from app.services.ledger import settle_pending_transaction

    settle_pending_transaction(db_session, pending_tx.id, outcome="successful")
    blocked_balance = client.delete(f"/wallets/{wallet_id}", headers=owner_headers)
    assert blocked_balance.status_code == 409
    assert "zero" in blocked_balance.json()["detail"].lower()

    # Move full balance back so balance becomes 0 -> deletion succeeds, while ledger audit trail stays intact
    salary_acct = create_ledger_account(
        db_session,
        account_type="salary_account",
        name="Owner Salary",
        user_id=owner_id,
    )
    post_transaction(
        db_session,
        [
            LedgerEntryInput(account_id=wallet_acct_id, direction="debit", amount_kobo=10_000_00),
            LedgerEntryInput(account_id=salary_acct.id, direction="credit", amount_kobo=10_000_00),
        ],
        transaction_type="wallet_to_salary",
        idempotency_key="wallet-empty-before-delete",
        user_id=owner_id,
    )

    deleted_res = client.delete(f"/wallets/{wallet_id}", headers=owner_headers)
    assert deleted_res.status_code == 200
    assert deleted_res.json()["deleted"] is True
    assert client.get(f"/wallets/{wallet_id}", headers=owner_headers).status_code == 404

    # Financial history stays intact in the ledger
    preserved_tx_count = len(
        db_session.scalars(
            select(LedgerTransaction).where(LedgerTransaction.user_id == owner_id)
        ).all()
    )
    assert preserved_tx_count == 2
    assert verify_ledger_integrity(db_session).balanced is True


def test_wallet_accent_color_create_update_and_validation(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    headers = _register_and_verify_user(
        client, fake_email_sender, email="accent-wallet@example.com", verify=True
    )

    bad = client.post(
        "/wallets",
        headers=headers,
        json={"name": "Bad Accent", "category": "Emergency", "accent_color": "neon"},
    )
    assert bad.status_code == 422

    created = client.post(
        "/wallets",
        headers=headers,
        json={
            "name": "Children school fees",
            "category": "Emergency",
            "accent_color": "Green",
            "target_amount_kobo": 1_500_000_00,
        },
    )
    assert created.status_code == 201
    wallet = created.json()["wallet"]
    assert wallet["accent_color"] == "green"
    assert wallet["target_amount_kobo"] == 1_500_000_00

    updated = client.put(
        f"/wallets/{wallet['id']}",
        headers=headers,
        json={"accent_color": "violet"},
    )
    assert updated.status_code == 200
    assert updated.json()["wallet"]["accent_color"] == "violet"
