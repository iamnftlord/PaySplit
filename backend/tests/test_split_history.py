"""Phase 10 tests: Split history, itemized breakdown, transaction links, filters, and immutable snapshots (FR-20)."""

from __future__ import annotations

import uuid
from dataclasses import replace

from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import app
from app.providers import MockProvider, get_active_payment_provider
from tests.conftest import FakeEmailSender


def _setup_kyc_user(
    client: TestClient, fake_email_sender: FakeEmailSender, *, email: str
) -> tuple[dict[str, str], str]:
    reg = client.post(
        "/auth/register",
        json={
            "first_name": "Sade",
            "last_name": "Oluwole",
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
            json={"selfie_token": "tok_hist", "simulated_outcome": "approved"},
        ).status_code
        == 202
    )
    assert client.post("/kyc/liveness/sync", headers=headers).json()["status"] == "approved"
    prov = client.post("/salary-account/provision", headers=headers)
    assert prov.status_code == 200
    return headers, prov.json()["account"]["account_number"]


def test_split_history_filters_breakdown_tx_links_and_snapshot_survival(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
) -> None:
    secret_settings = replace(
        get_settings(),
        kyc_provider="mock",
        dojah_mode="mock",
        mock_webhook_secret="wh_hist_secret",
    )
    provider = MockProvider(webhook_secret="wh_hist_secret")
    app.dependency_overrides[get_settings] = lambda: secret_settings
    app.dependency_overrides[get_active_payment_provider] = lambda: provider

    headers, acct_num = _setup_kyc_user(
        client, fake_email_sender, email="history-owner@example.com"
    )
    stranger_headers, _ = _setup_kyc_user(
        client, fake_email_sender, email="history-stranger@example.com"
    )

    wallet_id = client.post(
        "/wallets", headers=headers, json={"name": "Original Car Goal", "category": "Savings"}
    ).json()["wallet"]["id"]
    ben_id = client.post(
        "/beneficiaries",
        headers=headers,
        json={
            "name": "Original Landlord",
            "category": "Rent",
            "bank_code": "058",
            "account_number": "1234567890",
            "narration": "Flat 2 Rent",
        },
    ).json()["beneficiary"]["id"]
    extra_wallet_id = client.post(
        "/wallets", headers=headers, json={"name": "Manual Bonus Vault", "category": "Investment"}
    ).json()["wallet"]["id"]

    # Create & activate wallet (P1: 40%) and beneficiary (P2: ₦100,000) rules
    r1_id = client.post(
        "/split-rules",
        headers=headers,
        json={
            "name": "Original Car Rule",
            "destination_type": "wallet",
            "destination_id": wallet_id,
            "method": "percentage",
            "value": 40,
            "priority": 1,
        },
    ).json()["rule"]["id"]
    assert client.post(f"/split-rules/{r1_id}/activate", headers=headers).status_code == 200

    r2_id = client.post(
        "/split-rules",
        headers=headers,
        json={
            "name": "Original Rent Rule",
            "destination_type": "beneficiary",
            "destination_id": ben_id,
            "method": "fixed",
            "value": 100_000_00,
            "priority": 2,
        },
    ).json()["rule"]["id"]
    assert client.post(f"/split-rules/{r2_id}/activate", headers=headers).status_code == 200

    # Trigger automatic split with ₦500,000 salary confirmation (40% = 200k + 100k = 300k; 200k remaining)
    webhook_res = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_hist_secret"},
        json={
            "provider_ref": "sal_hist_01",
            "account_number": acct_num,
            "amount_kobo": 500_000_00,
            "sender_name": "Paystack Payroll",
            "sender_bank": "GTBank",
            "status": "confirmed",
        },
    )
    assert webhook_res.status_code == 200

    # Activate new rule for ₦250,000 (greater than ₦200k remaining -> skipped on manual Run Now -> status 'failed')
    r3_id = client.post(
        "/split-rules",
        headers=headers,
        json={
            "name": "Too Large Bonus Rule",
            "destination_type": "wallet",
            "destination_id": extra_wallet_id,
            "method": "fixed",
            "value": 250_000_00,
            "priority": 3,
        },
    ).json()["rule"]["id"]
    assert client.post(f"/split-rules/{r3_id}/activate", headers=headers).status_code == 200
    assert (
        client.post(
            "/split-executions/run-now/confirm",
            headers=headers,
            json={"idempotency_key": "hist-manual-skip-1"},
        ).status_code
        == 200
    )

    # Check filters and isolation
    all_hist = client.get("/split-executions", headers=headers)
    assert all_hist.status_code == 200
    assert all_hist.json()["execution_count"] == 2

    auto_only = client.get("/split-executions?trigger_type=automatic&status=successful", headers=headers)
    assert auto_only.status_code == 200
    assert auto_only.json()["execution_count"] == 1
    auto_exec = auto_only.json()["executions"][0]
    auto_exec_id = auto_exec["id"]
    assert auto_exec["source_payment"]["provider_ref"] == "sal_hist_01"
    assert auto_exec["source_payment"]["sender_name"] == "Paystack Payroll"

    manual_only = client.get("/split-executions?trigger_type=manual&status=failed", headers=headers)
    assert manual_only.status_code == 200
    assert manual_only.json()["execution_count"] == 1

    assert client.get("/split-executions?status=bogus", headers=headers).status_code == 422
    assert client.get("/split-executions?trigger_type=bogus", headers=headers).status_code == 422
    assert client.get("/split-executions", headers=stranger_headers).json()["execution_count"] == 0
    assert client.get(f"/split-executions/{auto_exec_id}", headers=stranger_headers).status_code == 403
    assert client.get(f"/split-executions/{uuid.uuid4()}", headers=headers).status_code == 404

    # Verify detail includes transaction links & receipts before edits/deletes
    detail_before = client.get(f"/split-executions/{auto_exec_id}", headers=headers)
    assert detail_before.status_code == 200
    items_before = detail_before.json()["items"]
    assert len(items_before) == 2
    assert items_before[0]["transaction_reference"].startswith("PS-TX-")
    assert items_before[0]["transaction_status"] == "successful"
    assert items_before[0]["receipt_available"] is True
    assert items_before[1]["transaction_reference"].startswith("PS-TX-")
    assert items_before[1]["receipt_available"] is True

    # Verify SplitRule detail execution_history also links cleanly
    r1_detail = client.get(f"/split-rules/{r1_id}", headers=headers).json()
    assert len(r1_detail["execution_history"]) == 1
    assert r1_detail["execution_history"][0]["execution_id"] == auto_exec_id

    # NOW MUTATE & DELETE RULES AND DESTINATIONS AFTER EXECUTION (10.3):
    assert client.put(
        f"/wallets/{wallet_id}",
        headers=headers,
        json={"name": "Renamed Vacation Wallet", "category": "Travel"},
    ).status_code == 200
    assert client.put(
        f"/split-rules/{r1_id}",
        headers=headers,
        json={"name": "Renamed Car Rule", "value": 10, "priority": 9},
    ).status_code == 200
    assert client.delete(f"/split-rules/{r1_id}", headers=headers).status_code == 200
    assert client.delete(f"/split-rules/{r2_id}", headers=headers).status_code == 200
    assert client.delete(f"/beneficiaries/{ben_id}", headers=headers).status_code == 200

    # History & breakdown MUST STILL retain original snapshot rule & destination names!
    detail_after = client.get(f"/split-executions/{auto_exec_id}", headers=headers)
    assert detail_after.status_code == 200
    after_body = detail_after.json()
    assert after_body["salary_amount_kobo"] == 500_000_00
    assert after_body["total_wallet_allocated_kobo"] == 200_000_00
    assert after_body["total_beneficiary_allocated_kobo"] == 100_000_00

    after_items = after_body["items"]
    assert after_items[0]["rule_name"] == "Original Car Rule"
    assert after_items[0]["destination_name"] == "Original Car Goal"
    assert after_items[0]["destination_detail"] == "Savings"
    assert after_items[0]["priority"] == 1
    assert after_items[0]["formatted_rule_value"] == "40%"
    assert after_items[0]["requested_amount_kobo"] == 200_000_00
    assert after_items[0]["actual_amount_kobo"] == 200_000_00
    assert after_items[0]["transaction_reference"].startswith("PS-TX-")

    assert after_items[1]["rule_name"] == "Original Rent Rule"
    assert after_items[1]["destination_name"] == "Original Landlord"
    assert after_items[1]["destination_detail"] == "GTBank • ******7890"
    assert after_items[1]["priority"] == 2
    assert after_items[1]["actual_amount_kobo"] == 100_000_00
    assert after_items[1]["receipt_available"] is True
