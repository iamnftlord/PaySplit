"""Phase 8 tests: Split rules configuration, one-per-destination constraint, KYC activation gate, lifecycle, and validation."""

from __future__ import annotations

import uuid

from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.ledger import LedgerTransaction
from app.models.split_rule import SplitRule
from tests.conftest import FakeEmailSender


def _register_setup_user(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    *,
    email: str,
    verify: bool = True,
    complete_kyc: bool = False,
) -> dict[str, str]:
    reg = client.post(
        "/auth/register",
        json={
            "first_name": "Chidi",
            "last_name": "Nwachukwu",
            "email": email,
            "password": "StrongPass!123",
            "confirm_password": "StrongPass!123",
        },
    )
    assert reg.status_code == 202
    code = fake_email_sender.sent[-1].code

    if not verify:
        login = client.post(
            "/auth/login",
            json={"email": email, "password": "StrongPass!123"},
        )
        assert login.status_code == 200
        return {"Authorization": f"Bearer {login.json()['access_token']}"}

    verify_res = client.post("/auth/verify-email", json={"email": email, "code": code})
    assert verify_res.status_code == 200
    headers = {"Authorization": f"Bearer {verify_res.json()['access_token']}"}

    if complete_kyc:
        prof = client.put(
            "/profile/setup",
            headers=headers,
            json={"country": "NG", "phone_number": "08031234567"},
        )
        assert prof.status_code == 200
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
                json={"selfie_token": "tok_rule", "simulated_outcome": "approved"},
            ).status_code
            == 202
        )
        sync_res = client.post("/kyc/liveness/sync", headers=headers)
        assert sync_res.status_code == 200
        assert sync_res.json()["status"] == "approved"

    return headers


def _create_wallet(
    client: TestClient,
    headers: dict[str, str],
    *,
    name: str,
    category: str = "Savings",
) -> str:
    res = client.post(
        "/wallets",
        headers=headers,
        json={"name": name, "category": category},
    )
    assert res.status_code == 201
    return res.json()["wallet"]["id"]


def _create_beneficiary(
    client: TestClient,
    headers: dict[str, str],
    *,
    name: str,
    account_number: str = "0123456789",
) -> str:
    res = client.post(
        "/beneficiaries",
        headers=headers,
        json={
            "name": name,
            "category": "Family",
            "bank_code": "058",
            "account_number": account_number,
        },
    )
    assert res.status_code == 201
    return res.json()["beneficiary"]["id"]


def test_draft_creation_allowed_pre_kyc_but_activation_blocked_until_kyc(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    db_session: Session,
) -> None:
    unverified_headers = _register_setup_user(
        client, fake_email_sender, email="unverified-rule@example.com", verify=False
    )
    assert (
        client.get("/split-rules", headers=unverified_headers).status_code == 403
    )

    prekyc_headers = _register_setup_user(
        client,
        fake_email_sender,
        email="prekyc-rule@example.com",
        verify=True,
        complete_kyc=False,
    )
    wallet_id = _create_wallet(client, prekyc_headers, name="Emergency Fund", category="Emergency")

    # Pre-KYC draft creation succeeds and saves in `draft` status without executing anything
    created = client.post(
        "/split-rules",
        headers=prekyc_headers,
        json={
            "name": "Emergency Allocation",
            "destination_type": "wallet",
            "destination_id": wallet_id,
            "method": "fixed",
            "value": 50_000_00,
            "priority": 1,
        },
    )
    assert created.status_code == 201
    body = created.json()
    rule = body["rule"]
    assert rule["status"] == "draft"
    assert rule["value"] == 50_000_00
    assert rule["value_kobo"] == 50_000_00
    assert rule["percentage_bps"] is None
    assert rule["formatted_allocation"] == "₦50,000.00"
    assert rule["operational_ready"] is False
    assert body["can_activate"] is False
    assert body["activation_blocked_reason"] is not None

    # Explicit activation blocked without KYC Approved (403)
    act_blocked = client.post(
        f"/split-rules/{rule['id']}/activate", headers=prekyc_headers
    )
    assert act_blocked.status_code == 403
    assert "kyc" in act_blocked.json()["detail"].lower() or "profile setup" in act_blocked.json()["detail"].lower()

    # Zero ledger transactions occur during configuration
    assert db_session.scalar(select(func.count(LedgerTransaction.id))) == 0


def test_split_rule_validation_and_duplicate_destination_blocked(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    headers = _register_setup_user(
        client, fake_email_sender, email="validate-rules@example.com", complete_kyc=True
    )
    wallet_id = _create_wallet(client, headers, name="Rent Vault", category="Rent")
    ben_id = _create_beneficiary(client, headers, name="Mum", account_number="1122334455")

    invalid_payloads = [
        # Empty name
        {
            "name": "   ",
            "destination_type": "wallet",
            "destination_id": wallet_id,
            "method": "fixed",
            "value": 1000,
            "priority": 1,
        },
        # Fixed <= 0 or float/bool
        {
            "name": "Bad Fixed Zero",
            "destination_type": "wallet",
            "destination_id": wallet_id,
            "method": "fixed",
            "value": 0,
            "priority": 1,
        },
        {
            "name": "Bad Fixed Neg",
            "destination_type": "wallet",
            "destination_id": wallet_id,
            "method": "fixed",
            "value": -500,
            "priority": 1,
        },
        {
            "name": "Bad Fixed Float",
            "destination_type": "wallet",
            "destination_id": wallet_id,
            "method": "fixed",
            "value": 500.5,
            "priority": 1,
        },
        # Percentage outside (0, 100] or >2 decimals
        {
            "name": "Bad Pct Zero",
            "destination_type": "wallet",
            "destination_id": wallet_id,
            "method": "percentage",
            "value": 0,
            "priority": 1,
        },
        {
            "name": "Bad Pct Over 100",
            "destination_type": "wallet",
            "destination_id": wallet_id,
            "method": "percentage",
            "value": 100.5,
            "priority": 1,
        },
        {
            "name": "Bad Pct Precision",
            "destination_type": "wallet",
            "destination_id": wallet_id,
            "method": "percentage",
            "value": 12.345,
            "priority": 1,
        },
        # Priority out of 1..10
        {
            "name": "Bad Priority Low",
            "destination_type": "wallet",
            "destination_id": wallet_id,
            "method": "percentage",
            "value": 10,
            "priority": 0,
        },
        {
            "name": "Bad Priority High",
            "destination_type": "wallet",
            "destination_id": wallet_id,
            "method": "percentage",
            "value": 10,
            "priority": 11,
        },
    ]
    for payload in invalid_payloads:
        res = client.post("/split-rules", headers=headers, json=payload)
        assert res.status_code == 422, f"Expected 422 for {payload}, got {res.status_code}"

    # Create valid fractional percentage rule on Wallet (12.5%)
    wallet_rule = client.post(
        "/split-rules",
        headers=headers,
        json={
            "name": "Rent 12.5%",
            "destination_type": "wallet",
            "destination_id": wallet_id,
            "method": "percentage",
            "value": 12.5,
            "priority": 2,
        },
    )
    assert wallet_rule.status_code == 201
    w_rule = wallet_rule.json()["rule"]
    assert w_rule["value"] == 12.5
    assert w_rule["percentage_bps"] == 1250
    assert w_rule["formatted_allocation"] == "12.5%"

    # Duplicate rule for the same wallet is blocked (409 + X-Existing-Rule-Id)
    dup_wallet = client.post(
        "/split-rules",
        headers=headers,
        json={
            "name": "Duplicate Rent Rule",
            "destination_type": "wallet",
            "destination_id": wallet_id,
            "method": "fixed",
            "value": 20_000_00,
            "priority": 1,
        },
    )
    assert dup_wallet.status_code == 409
    assert dup_wallet.headers.get("X-Existing-Rule-Id") == w_rule["id"]

    # Check by-destination endpoint reports existing rule for edit redirection
    lookup = client.get(
        f"/split-rules/by-destination?destination_type=wallet&destination_id={wallet_id}",
        headers=headers,
    )
    assert lookup.status_code == 200
    assert lookup.json()["exists"] is True
    assert lookup.json()["rule"]["id"] == w_rule["id"]

    # Create rule on beneficiary + test duplicate block on PUT switch
    ben_rule = client.post(
        "/split-rules",
        headers=headers,
        json={
            "name": "Mum Support",
            "destination_type": "beneficiary",
            "destination_id": ben_id,
            "method": "fixed",
            "value": 40_000_00,
            "priority": 1,
        },
    )
    assert ben_rule.status_code == 201
    b_rule_id = ben_rule.json()["rule"]["id"]

    dup_switch = client.put(
        f"/split-rules/{b_rule_id}",
        headers=headers,
        json={"destination_type": "wallet", "destination_id": wallet_id},
    )
    assert dup_switch.status_code == 409

    # Linked rules show up automatically on Wallet and Beneficiary detail endpoints
    assert client.get(f"/wallets/{wallet_id}", headers=headers).json()["linked_rule"]["id"] == w_rule["id"]
    assert client.get(f"/beneficiaries/{ben_id}", headers=headers).json()["linked_rule"]["id"] == b_rule_id


def test_rule_lifecycle_priority_sorting_ownership_and_soft_delete(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    db_session: Session,
) -> None:
    owner_headers = _register_setup_user(
        client, fake_email_sender, email="owner-rules@example.com", complete_kyc=True
    )
    stranger_headers = _register_setup_user(
        client, fake_email_sender, email="stranger-rules@example.com", complete_kyc=True
    )

    w1 = _create_wallet(client, owner_headers, name="Low Priority Wallet")
    w2 = _create_wallet(client, owner_headers, name="High Priority Wallet")
    b1 = _create_beneficiary(client, owner_headers, name="Middle Beneficiary")

    # Create rules out of priority order: p5, p1, p3
    r_p5 = client.post(
        "/split-rules",
        headers=owner_headers,
        json={
            "name": "Low Priority Rule",
            "destination_type": "wallet",
            "destination_id": w1,
            "method": "percentage",
            "value": 20,
            "priority": 5,
        },
    ).json()["rule"]
    r_p1 = client.post(
        "/split-rules",
        headers=owner_headers,
        json={
            "name": "Top Priority Rule",
            "destination_type": "wallet",
            "destination_id": w2,
            "method": "fixed",
            "value": 100_000_00,
            "priority": 1,
        },
    ).json()["rule"]
    r_p3 = client.post(
        "/split-rules",
        headers=owner_headers,
        json={
            "name": "Mid Priority Rule",
            "destination_type": "beneficiary",
            "destination_id": b1,
            "method": "fixed",
            "value": 30_000_00,
            "priority": 3,
        },
    ).json()["rule"]

    # Ownership enforcement across all endpoints
    assert client.get(f"/split-rules/{r_p1['id']}", headers=stranger_headers).status_code == 403
    assert client.put(f"/split-rules/{r_p1['id']}", headers=stranger_headers, json={"priority": 9}).status_code == 403
    assert client.post(f"/split-rules/{r_p1['id']}/activate", headers=stranger_headers).status_code == 403
    assert client.delete(f"/split-rules/{r_p1['id']}", headers=stranger_headers).status_code == 403
    assert (
        client.post(
            "/split-rules",
            headers=stranger_headers,
            json={
                "name": "Cross User Attach",
                "destination_type": "wallet",
                "destination_id": w1,
                "method": "fixed",
                "value": 1000,
                "priority": 1,
            },
        ).status_code
        == 403
    )

    # Cannot pause or resume a draft rule
    assert client.post(f"/split-rules/{r_p1['id']}/pause", headers=owner_headers).status_code == 409
    assert client.post(f"/split-rules/{r_p1['id']}/resume", headers=owner_headers).status_code == 409

    # Activate p1 & p3, then pause p3 (leaving p5 as draft)
    act1 = client.post(f"/split-rules/{r_p1['id']}/activate", headers=owner_headers)
    assert act1.status_code == 200
    assert act1.json()["rule"]["status"] == "active"
    assert act1.json()["rule"]["operational_ready"] is True

    assert client.post(f"/split-rules/{r_p3['id']}/activate", headers=owner_headers).status_code == 200
    paused3 = client.post(f"/split-rules/{r_p3['id']}/pause", headers=owner_headers)
    assert paused3.status_code == 200
    assert paused3.json()["rule"]["status"] == "paused"

    # List verifies priority sort (p1, p3, p5) + counts + status filters
    listed = client.get("/split-rules", headers=owner_headers).json()
    assert [r["priority"] for r in listed["rules"]] == [1, 3, 5]
    assert listed["counts"] == {"all": 3, "active": 1, "paused": 1, "draft": 1}

    assert len(client.get("/split-rules?status=active", headers=owner_headers).json()["rules"]) == 1
    assert len(client.get("/split-rules?status=paused", headers=owner_headers).json()["rules"]) == 1
    assert len(client.get("/split-rules?status=draft", headers=owner_headers).json()["rules"]) == 1
    assert client.get("/split-rules?status=bogus", headers=owner_headers).status_code == 422

    # Resume p3 back to active
    resumed3 = client.post(f"/split-rules/{r_p3['id']}/resume", headers=owner_headers)
    assert resumed3.status_code == 200
    assert resumed3.json()["rule"]["status"] == "active"

    # Soft delete r_p1 preserves DB record & frees w2 for a fresh rule
    del_res = client.delete(f"/split-rules/{r_p1['id']}", headers=owner_headers)
    assert del_res.status_code == 200
    assert client.get(f"/split-rules/{r_p1['id']}", headers=owner_headers).status_code == 404

    stored = db_session.get(SplitRule, uuid.UUID(r_p1["id"]))
    assert stored is not None
    assert stored.is_deleted is True
    assert stored.deleted_at is not None

    recreated = client.post(
        "/split-rules",
        headers=owner_headers,
        json={
            "name": "Fresh W2 Rule",
            "destination_type": "wallet",
            "destination_id": w2,
            "method": "percentage",
            "value": 100,
            "priority": 1,
        },
    )
    assert recreated.status_code == 201
    assert recreated.json()["rule"]["value"] == 100
    assert db_session.scalar(select(func.count(LedgerTransaction.id))) == 0
