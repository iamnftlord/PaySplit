"""Phase 7 tests: Banks lookup, Beneficiary masking, revalidation on edit, ownership, and soft-delete history preservation."""

from __future__ import annotations

import uuid

from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.main import app
from app.models.beneficiary import VALID_BENEFICIARY_CATEGORIES, Beneficiary
from app.models.ledger import LedgerTransaction
from app.providers import MockProvider, ProviderUnavailableError, get_active_payment_provider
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
            "first_name": "Tunde",
            "last_name": "Bello",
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


def test_banks_and_lookup_validation_and_masking(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    db_session: Session,
) -> None:
    banks_res = client.get("/banks")
    assert banks_res.status_code == 200
    banks = banks_res.json()["banks"]
    assert len(banks) >= 5
    assert any(b["bank_code"] == "058" and "GTBank" in b["bank_name"] for b in banks)

    unverified_headers = _register_and_verify_user(
        client, fake_email_sender, email="unverified-ben@example.com", verify=False
    )
    assert (
        client.post(
            "/beneficiaries/lookup",
            headers=unverified_headers,
            json={"bank_code": "058", "account_number": "0123456789"},
        ).status_code
        == 403
    )

    headers = _register_and_verify_user(
        client, fake_email_sender, email="ben-lookup@example.com"
    )

    # Invalid account numbers & unsupported banks are rejected cleanly
    for bad_payload in (
        {"bank_code": "058", "account_number": "12345"},
        {"bank_code": "058", "account_number": "01234abc89"},
        {"bank_code": "000", "account_number": "0123456789"},
    ):
        bad_res = client.post(
            "/beneficiaries/lookup", headers=headers, json=bad_payload
        )
        assert bad_res.status_code == 422

    # Valid lookup returns resolved holder name + masked number
    lookup_res = client.post(
        "/beneficiaries/lookup",
        headers=headers,
        json={"bank_code": "058", "account_number": "0123456789"},
    )
    assert lookup_res.status_code == 200
    lookup_body = lookup_res.json()
    assert lookup_body["bank_name"] == "GTBank"
    assert lookup_body["account_name"] == "MOCK ACCOUNT 6789"
    assert lookup_body["account_number_masked"] == "******6789"
    assert "account_number" not in lookup_body
    assert lookup_body["verified"] is True

    # Reject mismatched confirmed_account_name
    mismatch = client.post(
        "/beneficiaries",
        headers=headers,
        json={
            "name": "Mum Allowance",
            "category": "Family",
            "bank_code": "058",
            "account_number": "0123456789",
            "confirmed_account_name": "WRONG NAME",
        },
    )
    assert mismatch.status_code == 422

    # Save valid beneficiary with confirmed lookup name — NO transfer created
    created = client.post(
        "/beneficiaries",
        headers=headers,
        json={
            "name": "  Mum Allowance  ",
            "category": "family",
            "bank_code": "058",
            "account_number": "0123456789",
            "confirmed_account_name": lookup_body["account_name"],
            "narration": "Monthly upkeep",
        },
    )
    assert created.status_code == 201
    detail = created.json()
    ben = detail["beneficiary"]
    assert ben["name"] == "Mum Allowance"
    assert ben["category"] == "Family"
    assert ben["bank_name"] == "GTBank"
    assert ben["account_number_masked"] == "******6789"
    assert ben["account_last4"] == "6789"
    assert "account_number" not in ben
    assert "0123456789" not in str(detail)
    assert "available_balance_kobo" not in ben
    assert detail["linked_rule"] is None
    assert detail["recent_transfers"] == []

    # Verify creating a beneficiary initiates zero ledger transfers
    tx_count = db_session.scalar(select(func.count(LedgerTransaction.id)))
    assert tx_count == 0


def test_beneficiary_categories_and_revalidation_on_edit(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    headers = _register_and_verify_user(
        client, fake_email_sender, email="ben-edit@example.com"
    )

    for idx, cat in enumerate(VALID_BENEFICIARY_CATEGORIES):
        res = client.post(
            "/beneficiaries",
            headers=headers,
            json={
                "name": f"{cat} Recipient",
                "category": cat,
                "bank_code": "044",
                "account_number": f"012345670{idx}",
            },
        )
        assert res.status_code == 201

    filtered = client.get("/beneficiaries?category=Utilities", headers=headers)
    assert filtered.status_code == 200
    assert filtered.json()["beneficiary_count"] == 1
    target_id = filtered.json()["beneficiaries"][0]["id"]

    emergency_filtered = client.get("/beneficiaries?category=Emergency", headers=headers)
    assert emergency_filtered.status_code == 200
    assert emergency_filtered.json()["beneficiary_count"] == 1

    # Editing metadata alone does not require re-entering bank/account
    meta_edit = client.put(
        f"/beneficiaries/{target_id}",
        headers=headers,
        json={"name": "EKEDC Prepaid", "narration": "Meter 441122"},
    )
    assert meta_edit.status_code == 200
    assert meta_edit.json()["beneficiary"]["name"] == "EKEDC Prepaid"
    assert meta_edit.json()["beneficiary"]["narration"] == "Meter 441122"

    # Invalid account change on PUT is blocked by revalidation
    bad_edit = client.put(
        f"/beneficiaries/{target_id}",
        headers=headers,
        json={"bank_code": "999", "account_number": "12345"},
    )
    assert bad_edit.status_code == 422

    # Valid bank + account change revalidates and refreshes bank_name & account_name
    revalidated = client.put(
        f"/beneficiaries/{target_id}",
        headers=headers,
        json={"bank_code": "033", "account_number": "9988776655"},
    )
    assert revalidated.status_code == 200
    updated_ben = revalidated.json()["beneficiary"]
    assert updated_ben["bank_code"] == "033"
    assert updated_ben["bank_name"] == "UBA"
    assert updated_ben["account_number_masked"] == "******6655"
    assert updated_ben["account_name"] == "MOCK ACCOUNT 6655"


def test_beneficiary_ownership_and_soft_delete_keeps_history(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    db_session: Session,
) -> None:
    owner_headers = _register_and_verify_user(
        client, fake_email_sender, email="ben-owner@example.com"
    )
    stranger_headers = _register_and_verify_user(
        client, fake_email_sender, email="ben-stranger@example.com"
    )

    created = client.post(
        "/beneficiaries",
        headers=owner_headers,
        json={
            "name": "Landlord",
            "category": "Rent",
            "bank_code": "057",
            "account_number": "1122334455",
            "narration": "Annual Flat Rent",
        },
    )
    assert created.status_code == 201
    ben_id = created.json()["beneficiary"]["id"]
    owner_id = uuid.UUID(created.json()["beneficiary"]["user_id"])

    # Ownership isolation
    assert client.get(f"/beneficiaries/{ben_id}", headers=stranger_headers).status_code == 403
    assert (
        client.put(
            f"/beneficiaries/{ben_id}",
            headers=stranger_headers,
            json={"name": "Hijacked"},
        ).status_code
        == 403
    )
    assert client.delete(f"/beneficiaries/{ben_id}", headers=stranger_headers).status_code == 403
    assert client.get("/beneficiaries", headers=stranger_headers).json()["beneficiaries"] == []
    assert client.get(f"/beneficiaries/{uuid.uuid4()}", headers=owner_headers).status_code == 404

    # Record a ledger transfer tied to this beneficiary
    salary_acct = create_ledger_account(
        db_session, account_type="salary_account", name="Salary", user_id=owner_id
    )
    external = get_or_create_system_account(
        db_session, name="External Clearing", account_type="external"
    )
    post_transaction(
        db_session,
        [
            LedgerEntryInput(account_id=external.id, direction="debit", amount_kobo=150_000_00),
            LedgerEntryInput(account_id=salary_acct.id, direction="credit", amount_kobo=150_000_00),
        ],
        transaction_type="salary_receipt",
        idempotency_key="ben-seed-salary-1",
        user_id=owner_id,
    )
    transfer_tx = post_transaction(
        db_session,
        [
            LedgerEntryInput(account_id=salary_acct.id, direction="debit", amount_kobo=80_000_00),
            LedgerEntryInput(account_id=external.id, direction="credit", amount_kobo=80_000_00),
        ],
        transaction_type="beneficiary_transfer",
        idempotency_key="ben-transfer-1",
        user_id=owner_id,
        description="Annual Flat Rent",
        provider_reference="mock_tr_rent01",
        metadata_json={"beneficiary_id": ben_id},
    )

    detail_with_tx = client.get(f"/beneficiaries/{ben_id}", headers=owner_headers)
    assert detail_with_tx.status_code == 200
    assert detail_with_tx.json()["transfer_count"] == 1
    assert detail_with_tx.json()["recent_transfers"][0]["transaction_id"] == str(transfer_tx.id)

    # Soft delete removes from active list/get while preserving DB record and ledger history
    del_res = client.delete(f"/beneficiaries/{ben_id}", headers=owner_headers)
    assert del_res.status_code == 200
    assert del_res.json()["deleted"] is True

    assert client.get("/beneficiaries", headers=owner_headers).json()["beneficiary_count"] == 0
    assert client.get(f"/beneficiaries/{ben_id}", headers=owner_headers).status_code == 404
    assert (
        client.put(
            f"/beneficiaries/{ben_id}",
            headers=owner_headers,
            json={"name": "Resurrect Attempt"},
        ).status_code
        == 404
    )
    assert client.delete(f"/beneficiaries/{ben_id}", headers=owner_headers).status_code == 404

    stored = db_session.get(Beneficiary, uuid.UUID(ben_id))
    assert stored is not None
    assert stored.is_deleted is True
    assert stored.deleted_at is not None

    preserved_tx = db_session.get(LedgerTransaction, transfer_tx.id)
    assert preserved_tx is not None
    assert verify_ledger_integrity(db_session).balanced is True


def test_beneficiary_edge_cases_bank_only_change_invalid_filter_and_provider_outage(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    headers = _register_and_verify_user(
        client, fake_email_sender, email="ben-edges@example.com"
    )

    assert client.get("/beneficiaries?category=InvalidCat", headers=headers).status_code == 422

    # Create initial beneficiary
    res = client.post(
        "/beneficiaries",
        headers=headers,
        json={
            "name": "Sibling Support",
            "category": "Family",
            "bank_code": "044",
            "account_number": "2233445566",
        },
    )
    assert res.status_code == 201
    ben_id = res.json()["beneficiary"]["id"]

    # Partial PUT changing ONLY bank_code revalidates with existing account number
    bank_swap = client.put(
        f"/beneficiaries/{ben_id}",
        headers=headers,
        json={"bank_code": "058"},
    )
    assert bank_swap.status_code == 200
    assert bank_swap.json()["beneficiary"]["bank_name"] == "GTBank"
    assert bank_swap.json()["beneficiary"]["account_number_masked"] == "******5566"

    # Provider outage maps cleanly to 502 Bad Gateway
    class OutageProvider(MockProvider):
        def lookup_account(self, request):  # type: ignore[override]
            raise ProviderUnavailableError("Upstream bank directory down")

    app.dependency_overrides[get_active_payment_provider] = lambda: OutageProvider()
    try:
        outage_res = client.post(
            "/beneficiaries/lookup",
            headers=headers,
            json={"bank_code": "058", "account_number": "2233445566"},
        )
        assert outage_res.status_code == 502
    finally:
        app.dependency_overrides.pop(get_active_payment_provider, None)
