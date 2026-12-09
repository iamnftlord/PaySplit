"""Unit and integration tests for Paystack payment gateway integration."""

from __future__ import annotations

import hashlib
import hmac
import json
from dataclasses import replace

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.main import app
from app.models.split_execution import SplitExecutionItem
from app.providers import (
    AccountLookupRequest,
    PaystackProvider,
    ProviderAuthError,
    ProviderNotFoundError,
    ProviderUnavailableError,
    ProviderValidationError,
    TransferRequest,
    TransferStatus,
    VirtualAccountRequest,
    VirtualAccountStatus,
    get_active_payment_provider,
    normalize_paystack_reference,
    verify_paystack_webhook_signature,
)
from app.services.ledger import verify_ledger_integrity
from tests.conftest import FakeEmailSender


def _sign_paystack_body(raw_body: bytes, secret: str) -> str:
    return hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha512).hexdigest()


def _register_kyc_user(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    *,
    email: str,
) -> dict[str, str]:
    reg_res = client.post(
        "/auth/register",
        json={
            "first_name": "Ada",
            "last_name": "Lovelace",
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

    id_res = client.post(
        "/kyc/identity",
        headers=headers,
        json={"id_type": "bvn", "id_number": "22233344455"},
    )
    assert id_res.status_code == 200
    live_res = client.post(
        "/kyc/liveness",
        headers=headers,
        json={"selfie_token": "tok_ps", "simulated_outcome": "approved"},
    )
    assert live_res.status_code == 202
    sync_res = client.post("/kyc/liveness/sync", headers=headers)
    assert sync_res.status_code == 200
    return headers


def test_verify_paystack_webhook_signature_hmac_sha512() -> None:
    secret = "sk_test_webhook_secret_key"
    raw = b'{"event":"charge.success","data":{"reference":"ps_ref_01"}}'
    valid_sig = _sign_paystack_body(raw, secret)

    assert verify_paystack_webhook_signature(
        raw_body=raw, signature=valid_sig.upper(), secret_key=secret
    )
    assert not verify_paystack_webhook_signature(
        raw_body=raw, signature="bad_signature", secret_key=secret
    )
    assert not verify_paystack_webhook_signature(
        raw_body=raw, signature=None, secret_key=secret
    )
    assert not verify_paystack_webhook_signature(
        raw_body=raw, signature=valid_sig, secret_key=None
    )


def test_normalize_paystack_reference_deterministic() -> None:
    assert normalize_paystack_reference("ps_custom_ref_123456") == "ps_custom_ref_123456"
    short_norm = normalize_paystack_reference("split item:abc")
    assert short_norm.startswith("ps_")
    assert short_norm == normalize_paystack_reference("split item:abc")


def test_paystack_provider_list_banks_caches_and_resolves_account() -> None:
    calls: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, request.url.path))
        if request.url.path == "/bank":
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": [
                        {"name": "Guaranty Trust Bank", "code": "058", "active": True},
                        {"name": "Inactive Old Bank", "code": "000", "active": False},
                    ],
                },
            )
        if request.url.path == "/bank":
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": [{"name": "Guaranty Trust Bank", "code": "058", "active": True}],
                },
            )
        if request.url.path == "/bank/resolve":
            acct = request.url.params.get("account_number")
            if acct == "0123456789":
                return httpx.Response(
                    200,
                    json={
                        "status": True,
                        "data": {"account_number": "0123456789", "account_name": "ADA LOVELACE"},
                    },
                )
            return httpx.Response(
                422,
                json={"status": False, "message": "Could not resolve account name."},
            )
        raise AssertionError(f"Unexpected path: {request.url.path}")

    provider = PaystackProvider(
        secret_key="sk_test_123",
        transport=httpx.MockTransport(handler),
    )

    banks_1 = provider.list_banks()
    banks_2 = provider.list_banks()
    assert len(banks_1) == 1
    assert banks_1[0].bank_code == "058"
    assert banks_1 == banks_2
    assert calls.count(("GET", "/bank")) == 1  # cached for 1h TTL

    resolved = provider.lookup_account(
        AccountLookupRequest(bank_code="058", account_number="0123456789")
    )
    assert resolved.account_name == "ADA LOVELACE"
    assert resolved.bank_code == "058"

    with pytest.raises(ProviderValidationError, match="Could not resolve account name"):
        provider.lookup_account(
            AccountLookupRequest(bank_code="058", account_number="9999999999")
        )


def test_paystack_provider_virtual_account_transfer_and_checkout_flows() -> None:
    seen_paths: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_paths.append(request.url.path)
        body = json.loads(request.content.decode("utf-8")) if request.content else {}

        if request.url.path == "/customer":
            return httpx.Response(
                200,
                json={"status": True, "data": {"customer_code": "CUS_ps_001"}},
            )
        if request.url.path == "/dedicated_account":
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": {
                        "id": 9001,
                        "account_number": "9012345678",
                        "account_name": "PAYSPLIT / ADA LOVELACE",
                        "bank": {"name": "Wema Bank", "slug": "wema-bank"},
                        "currency": "NGN",
                    },
                },
            )
        if request.url.path == "/transferrecipient":
            return httpx.Response(
                201,
                json={"status": True, "data": {"recipient_code": "RCP_ps_058_0123"}},
            )
        if request.url.path == "/transfer":
            assert body["recipient"] == "RCP_ps_058_0123"
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": {
                        "reference": body["reference"],
                        "transfer_code": "TRF_ps_001",
                        "status": "pending",
                        "currency": "NGN",
                    },
                },
            )
        if request.url.path.startswith("/transfer/verify/"):
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": {"status": "success", "transfer_code": "TRF_ps_001"},
                },
            )
        if request.url.path == "/transaction/initialize":
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": {
                        "authorization_url": "https://checkout.paystack.com/ps_access_123",
                        "access_code": "ps_access_123",
                        "reference": body["reference"],
                    },
                },
            )
        if request.url.path.startswith("/transaction/verify/"):
            ref = request.url.path.rsplit("/", 1)[-1]
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": {
                        "reference": ref,
                        "status": "success",
                        "amount": 25_000_000,
                        "currency": "NGN",
                        "paid_at": "2026-12-08T10:00:00Z",
                        "channel": "card",
                        "customer": {"email": "ada@example.com"},
                    },
                },
            )
        raise AssertionError(f"Unexpected path: {request.url.path}")

    provider = PaystackProvider(
        secret_key="sk_test_123",
        preferred_bank="wema-bank",
        transport=httpx.MockTransport(handler),
    )

    va = provider.create_virtual_account(
        VirtualAccountRequest(
            user_id="usr_1", account_name="Ada Lovelace", email="ada@example.com"
        )
    )
    assert va.status == VirtualAccountStatus.ACTIVE
    assert va.account_number == "9012345678"
    assert va.bank_name == "Wema Bank"

    tx_req = TransferRequest(
        idempotency_key="split_payout_item_001",
        source_account_ref="9012345678",
        amount_kobo=5_000_000,
        destination_bank_code="058",
        destination_account_number="0123456789",
        destination_account_name="Mother Funke",
        narration="Monthly allowance",
    )
    tr_1 = provider.initiate_transfer(tx_req)
    tr_2 = provider.initiate_transfer(tx_req)
    assert tr_1.status == TransferStatus.PENDING
    assert tr_1.provider_ref == "TRF_ps_001"
    assert tr_1.idempotency_key == "split_payout_item_001"
    assert tr_2.provider_ref == tr_1.provider_ref
    assert seen_paths.count("/transferrecipient") == 1  # recipient cached in memory

    verified_tr = provider.get_transfer_status(tr_1.provider_ref)
    assert verified_tr.status == TransferStatus.SUCCESSFUL

    checkout = provider.initialize_checkout(
        email="ada@example.com",
        amount_kobo=25_000_000,
        reference="ps_fund_checkout_001",
        callback_url="http://localhost:5173/salary-account",
    )
    assert checkout.authorization_url == "https://checkout.paystack.com/ps_access_123"
    assert checkout.access_code == "ps_access_123"

    verified_tx = provider.verify_checkout("ps_fund_checkout_001")
    assert verified_tx.status == "success"
    assert verified_tx.amount_kobo == 25_000_000
    assert verified_tx.currency == "NGN"


def test_paystack_provider_maps_auth_and_timeout_errors() -> None:
    def auth_fail(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"status": False, "message": "Invalid key"})

    p_auth = PaystackProvider(secret_key="sk_bad", transport=httpx.MockTransport(auth_fail))
    with pytest.raises(ProviderAuthError, match="Invalid key"):
        p_auth.list_banks()

    def timeout_fail(req: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out", request=req)

    p_timeout = PaystackProvider(
        secret_key="sk_test_1", transport=httpx.MockTransport(timeout_fail)
    )
    with pytest.raises(ProviderUnavailableError, match="timed out"):
        p_timeout.list_banks()


def test_paystack_webhook_charge_success_and_transfer_settlement_e2e(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    secret = "sk_test_webhook_e2e_secret"
    test_settings = replace(
        get_settings(),
        kyc_provider="mock",
        dojah_mode="mock",
        payment_provider="paystack",
        paystack_secret_key=secret,
        paystack_preferred_bank="test-bank",
    )

    def paystack_http_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8")) if request.content else {}
        if request.url.path == "/customer":
            return httpx.Response(
                200, json={"status": True, "data": {"customer_code": "CUS_e2e_1"}}
            )
        if request.url.path == "/dedicated_account":
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": {
                        "id": 7788,
                        "account_number": "9876543210",
                        "account_name": "PAYSPLIT / ADA LOVELACE",
                        "bank": {"name": "Test Bank", "slug": "test-bank"},
                        "currency": "NGN",
                    },
                },
            )
        if request.url.path == "/bank":
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": [{"name": "Guaranty Trust Bank", "code": "058", "active": True}],
                },
            )
        if request.url.path == "/bank/resolve":
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": {"account_number": "0123456789", "account_name": "Mother Funke"},
                },
            )
        if request.url.path == "/transferrecipient":
            return httpx.Response(
                201,
                json={"status": True, "data": {"recipient_code": "RCP_e2e_01"}},
            )
        if request.url.path == "/transfer":
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": {
                        "reference": body["reference"],
                        "transfer_code": "TRF_e2e_01",
                        "status": "pending",
                    },
                },
            )
        if request.url.path == "/transaction/initialize":
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": {
                        "authorization_url": "https://checkout.paystack.com/e2e_chk",
                        "access_code": "e2e_chk",
                        "reference": body["reference"],
                    },
                },
            )
        if request.url.path.startswith("/transaction/verify/"):
            ref = request.url.path.rsplit("/", 1)[-1]
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": {
                        "reference": ref,
                        "status": "success",
                        "amount": 10_000_000,  # ₦100,000
                        "currency": "NGN",
                        "paid_at": "2026-12-08T11:30:00Z",
                        "channel": "card",
                        "customer": {"email": "paystack-e2e@example.com"},
                    },
                },
            )
        raise AssertionError(f"Unhandled Paystack HTTP route: {request.url.path}")

    paystack_provider = PaystackProvider(
        secret_key=secret,
        preferred_bank="test-bank",
        transport=httpx.MockTransport(paystack_http_handler),
    )

    app.dependency_overrides[get_settings] = lambda: test_settings
    app.dependency_overrides[get_active_payment_provider] = lambda: paystack_provider

    try:
        headers = _register_kyc_user(
            client, fake_email_sender, email="paystack-e2e@example.com"
        )

        # Provision Paystack Dedicated Salary Account
        acct_res = client.post("/salary-account/provision", headers=headers)
        assert acct_res.status_code == 200
        assert acct_res.json()["account"]["account_number"] == "9876543210"
        assert acct_res.json()["account"]["provider"] == "paystack"

        # Create wallet + 20% wallet split rule + external beneficiary + 30% beneficiary rule
        wal_res = client.post(
            "/wallets",
            headers=headers,
            json={"name": "Emergency Savings", "category": "emergency"},
        )
        assert wal_res.status_code == 201
        wallet_id = wal_res.json()["wallet"]["id"]

        ben_res = client.post(
            "/beneficiaries",
            headers=headers,
            json={
                "name": "Mother Funke",
                "category": "Family",
                "bank_code": "058",
                "account_number": "0123456789",
            },
        )
        assert ben_res.status_code == 201
        beneficiary_id = ben_res.json()["beneficiary"]["id"]

        r1 = client.post(
            "/split-rules",
            headers=headers,
            json={
                "name": "Emergency Reserve",
                "destination_type": "wallet",
                "destination_id": wallet_id,
                "method": "percentage",
                "value": 20,
                "priority": 1,
            },
        )
        assert r1.status_code == 201
        assert client.post(f"/split-rules/{r1.json()['rule']['id']}/activate", headers=headers).status_code == 200

        r2 = client.post(
            "/split-rules",
            headers=headers,
            json={
                "name": "Mother Allowance",
                "destination_type": "beneficiary",
                "destination_id": beneficiary_id,
                "method": "percentage",
                "value": 30,
                "priority": 2,
            },
        )
        assert r2.status_code == 201
        assert client.post(f"/split-rules/{r2.json()['rule']['id']}/activate", headers=headers).status_code == 200

        # 1. Invalid signature must be rejected with 401
        bad_wh = client.post(
            "/webhooks/payments/paystack",
            content=b'{"event":"charge.success","data":{"reference":"bad_sig"}}',
            headers={"Content-Type": "application/json", "X-Paystack-Signature": "wrong"},
        )
        assert bad_wh.status_code == 401

        # 2. Signed charge.success targeting dedicated virtual account triggers credit + auto-split
        charge_payload = json.dumps(
            {
                "event": "charge.success",
                "data": {
                    "reference": "ps_dva_salary_001",
                    "amount": 50_000_000,  # ₦500,000
                    "currency": "NGN",
                    "channel": "dedicated_nuban",
                    "paid_at": "2026-12-08T12:00:00Z",
                    "customer": {
                        "email": "paystack-e2e@example.com",
                        "first_name": "Acme",
                        "last_name": "Payroll",
                    },
                    "metadata": {"receiver_account_number": "9876543210"},
                    "authorization": {
                        "receiver_bank_account_number": "9876543210",
                        "sender_name": "ACME CORP PAYROLL",
                        "narration": "December Salary",
                    },
                },
            }
        ).encode("utf-8")

        wh_res = client.post(
            "/webhooks/payments/paystack",
            content=charge_payload,
            headers={
                "Content-Type": "application/json",
                "X-Paystack-Signature": _sign_paystack_body(charge_payload, secret),
            },
        )
        assert wh_res.status_code == 200
        assert wh_res.json()["handled"] is True
        assert wh_res.json()["duplicate"] is False

        # Replaying same webhook must be idempotent (duplicate=True)
        wh_dup = client.post(
            "/webhooks/payments/paystack",
            content=charge_payload,
            headers={
                "Content-Type": "application/json",
                "X-Paystack-Signature": _sign_paystack_body(charge_payload, secret),
            },
        )
        assert wh_dup.status_code == 200
        assert wh_dup.json()["duplicate"] is True

        # Wallet received 20% = ₦100,000 (10_000_000 kobo)
        wal_get = client.get(f"/wallets/{wallet_id}", headers=headers)
        assert wal_get.status_code == 200
        assert wal_get.json()["wallet"]["available_balance_kobo"] == 10_000_000

        # Beneficiary transfer (30% = ₦150,000) is pending async transfer settlement via webhook
        exec_item = db_session.scalar(
            select(SplitExecutionItem)
            .where(SplitExecutionItem.beneficiary_id == beneficiary_id)
            .order_by(SplitExecutionItem.created_at.desc())
        )
        assert exec_item is not None
        assert exec_item.status == "pending"
        assert exec_item.provider_ref is not None

        # 3. Signed transfer.success webhook settles pending outbound payout!
        transfer_ok_payload = json.dumps(
            {
                "event": "transfer.success",
                "data": {
                    "reference": exec_item.provider_ref,
                    "transfer_code": "TRF_e2e_01",
                    "status": "success",
                },
            }
        ).encode("utf-8")
        tr_wh = client.post(
            "/webhooks/payments/paystack",
            content=transfer_ok_payload,
            headers={
                "Content-Type": "application/json",
                "X-Paystack-Signature": _sign_paystack_body(transfer_ok_payload, secret),
            },
        )
        assert tr_wh.status_code == 200
        assert tr_wh.json()["handled"] is True

        db_session.refresh(exec_item)
        assert exec_item.status == "successful"

        # 4. Authenticated Checkout Funding initialize + idempotent verify
        init_res = client.post(
            "/salary-account/fund/initialize",
            headers=headers,
            json={"amount_kobo": 10_000_000, "callback_url": "http://localhost:5173/salary-account"},
        )
        assert init_res.status_code == 200
        init_body = init_res.json()
        assert init_body["provider"] == "paystack"
        assert init_body["authorization_url"] == "https://checkout.paystack.com/e2e_chk"

        ver_1 = client.post(
            "/salary-account/fund/verify",
            headers=headers,
            json={"reference": init_body["reference"]},
        )
        assert ver_1.status_code == 200
        assert ver_1.json()["received"] is True
        assert ver_1.json()["duplicate"] is False

        ver_2 = client.post(
            "/salary-account/fund/verify",
            headers=headers,
            json={"reference": init_body["reference"]},
        )
        assert ver_2.status_code == 200
        assert ver_2.json()["duplicate"] is True

        # Ledger entries remain strictly double-entry balanced and salary balance increased
        verify_ledger_integrity(db_session)
        acct_after = client.get("/salary-account", headers=headers).json()
        assert acct_after["balance"]["available_balance_kobo"] > 0
    finally:
        app.dependency_overrides.pop(get_settings, None)
        app.dependency_overrides.pop(get_active_payment_provider, None)


def test_paystack_transfer_failed_webhook_reverses_pending_payout(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    secret = "sk_test_webhook_reverse_secret"
    test_settings = replace(
        get_settings(),
        kyc_provider="mock",
        dojah_mode="mock",
        payment_provider="paystack",
        paystack_secret_key=secret,
        paystack_preferred_bank="test-bank",
    )

    def http_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8")) if request.content else {}
        if request.url.path == "/customer":
            return httpx.Response(200, json={"status": True, "data": {"customer_code": "CUS_rev_1"}})
        if request.url.path == "/dedicated_account":
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": {
                        "id": 7799,
                        "account_number": "9876543211",
                        "account_name": "PAYSPLIT / ADA LOVELACE",
                        "bank": {"name": "Test Bank", "slug": "test-bank"},
                        "currency": "NGN",
                    },
                },
            )
        if request.url.path == "/bank":
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": [{"name": "Guaranty Trust Bank", "code": "058", "active": True}],
                },
            )
        if request.url.path == "/bank/resolve":
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": {"account_number": "0123456789", "account_name": "Vendor Co"},
                },
            )
        if request.url.path == "/transferrecipient":
            return httpx.Response(201, json={"status": True, "data": {"recipient_code": "RCP_rev_01"}})
        if request.url.path == "/transfer":
            return httpx.Response(
                200,
                json={
                    "status": True,
                    "data": {"reference": body["reference"], "transfer_code": "TRF_rev_01", "status": "pending"},
                },
            )
        raise AssertionError(f"Unhandled path: {request.url.path}")

    provider = PaystackProvider(
        secret_key=secret,
        preferred_bank="test-bank",
        transport=httpx.MockTransport(http_handler),
    )

    app.dependency_overrides[get_settings] = lambda: test_settings
    app.dependency_overrides[get_active_payment_provider] = lambda: provider

    try:
        headers = _register_kyc_user(client, fake_email_sender, email="paystack-rev@example.com")
        client.post("/salary-account/provision", headers=headers)

        ben_res = client.post(
            "/beneficiaries",
            headers=headers,
            json={
                "name": "Vendor Co",
                "category": "Other",
                "bank_code": "058",
                "account_number": "0123456789",
            },
        )
        assert ben_res.status_code == 201
        beneficiary_id = ben_res.json()["beneficiary"]["id"]

        r_vendor = client.post(
            "/split-rules",
            headers=headers,
            json={
                "name": "Vendor Payout",
                "destination_type": "beneficiary",
                "destination_id": beneficiary_id,
                "method": "percentage",
                "value": 50,
                "priority": 1,
            },
        )
        assert r_vendor.status_code == 201
        assert client.post(f"/split-rules/{r_vendor.json()['rule']['id']}/activate", headers=headers).status_code == 200

        charge_payload = json.dumps(
            {
                "event": "charge.success",
                "data": {
                    "reference": "ps_dva_rev_001",
                    "amount": 20_000_000,  # ₦200,000
                    "currency": "NGN",
                    "paid_at": "2026-12-08T12:00:00Z",
                    "customer": {"email": "paystack-rev@example.com"},
                    "authorization": {"receiver_bank_account_number": "9876543211"},
                },
            }
        ).encode("utf-8")
        wh_charge = client.post(
            "/webhooks/payments/paystack",
            content=charge_payload,
            headers={
                "Content-Type": "application/json",
                "X-Paystack-Signature": _sign_paystack_body(charge_payload, secret),
            },
        )
        assert wh_charge.status_code == 200

        # Salary balance right after 50% pending payout = ₦100,000 available
        acct_before = client.get("/salary-account", headers=headers).json()
        assert acct_before["balance"]["available_balance_kobo"] == 10_000_000

        exec_item = db_session.scalar(
            select(SplitExecutionItem)
            .where(SplitExecutionItem.beneficiary_id == beneficiary_id)
            .order_by(SplitExecutionItem.created_at.desc())
        )
        assert exec_item is not None and exec_item.status == "pending"

        fail_payload = json.dumps(
            {
                "event": "transfer.failed",
                "data": {
                    "reference": exec_item.provider_ref,
                    "transfer_code": "TRF_rev_01",
                    "status": "failed",
                    "reason": "Recipient bank offline",
                },
            }
        ).encode("utf-8")
        wh_fail = client.post(
            "/webhooks/payments/paystack",
            content=fail_payload,
            headers={
                "Content-Type": "application/json",
                "X-Paystack-Signature": _sign_paystack_body(fail_payload, secret),
            },
        )
        assert wh_fail.status_code == 200
        assert wh_fail.json()["handled"] is True

        db_session.refresh(exec_item)
        assert exec_item.status == "failed"
        assert "Recipient bank offline" in (exec_item.reason or "")

        # Failed transfer funds were restored to salary available balance = ₦200,000
        acct_after = client.get("/salary-account", headers=headers).json()
        assert acct_after["balance"]["available_balance_kobo"] == 20_000_000
        verify_ledger_integrity(db_session)
    finally:
        app.dependency_overrides.pop(get_settings, None)
        app.dependency_overrides.pop(get_active_payment_provider, None)
