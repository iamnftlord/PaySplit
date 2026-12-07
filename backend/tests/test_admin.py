"""Phase 14 tests: Admin auth/isolation, password reset, inspection, pay-in test tool, audit logs & settings."""

from __future__ import annotations

from dataclasses import replace

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import hash_password
from app.main import app
from app.models.admin import AdminUser
from app.providers import MockProvider, get_active_payment_provider
from tests.conftest import FakeEmailSender


def _create_admin_in_db(
    db_session: Session,
    *,
    email: str = "admin@paysplit.local",
    password: str = "AdminStrong!123",
    role: str = "super_admin",
) -> AdminUser:
    admin = AdminUser(
        first_name="Chidi",
        last_name="Nwosu",
        email=email,
        password_hash=hash_password(password),
        role=role,
        is_active=True,
    )
    db_session.add(admin)
    db_session.flush()
    return admin


def _register_verified_customer(
    client: TestClient,
    fake_email_sender: FakeEmailSender,
    *,
    email: str,
    full_kyc: bool = True,
) -> tuple[dict[str, str], str, str | None]:
    reg = client.post(
        "/auth/register",
        json={
            "first_name": "Ngozi",
            "last_name": "Eze",
            "email": email,
            "password": "StrongPass!123",
            "confirm_password": "StrongPass!123",
        },
    )
    assert reg.status_code == 202
    code = fake_email_sender.sent[-1].code
    ver = client.post("/auth/verify-email", json={"email": email, "code": code})
    assert ver.status_code == 200
    user_id = ver.json()["user"]["id"]
    headers = {"Authorization": f"Bearer {ver.json()['access_token']}"}

    if not full_kyc:
        return headers, user_id, None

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
            json={"selfie_token": "tok_adm", "simulated_outcome": "approved"},
        ).status_code
        == 202
    )
    assert client.post("/kyc/liveness/sync", headers=headers).json()["status"] == "approved"
    prov = client.post("/salary-account/provision", headers=headers)
    assert prov.status_code == 200
    return headers, user_id, prov.json()["account"]["account_number"]


def test_admin_auth_isolation_password_reset_and_audit_logs(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    admin = _create_admin_in_db(db_session, email="ops-admin@paysplit.local")
    cust_headers, _, _ = _register_verified_customer(
        client, fake_email_sender, email="customer-blocked@example.com", full_kyc=False
    )

    # Customer token MUST NOT access any admin endpoints
    assert client.get("/admin/overview", headers=cust_headers).status_code == 401
    assert client.get("/admin/users", headers=cust_headers).status_code == 401
    assert client.get("/admin/audit-logs", headers=cust_headers).status_code == 401
    assert client.get("/admin/settings/profile", headers=cust_headers).status_code == 401

    # Admin wrong password fails with 401 and records failed attempt
    bad_login = client.post(
        "/admin/auth/login",
        json={"email": admin.email, "password": "WrongPassword!1"},
    )
    assert bad_login.status_code == 401

    # Valid admin login succeeds and issues admin_access JWT
    ok_login = client.post(
        "/admin/auth/login",
        json={"email": admin.email, "password": "AdminStrong!123"},
    )
    assert ok_login.status_code == 200
    admin_token = ok_login.json()["access_token"]
    admin_headers = {"Authorization": f"Bearer {admin_token}"}

    # Admin token MUST NOT access customer endpoints
    assert client.get("/wallets", headers=admin_headers).status_code == 401
    assert client.get("/dashboard/summary", headers=admin_headers).status_code == 401

    # Forgot + Reset admin password flow
    forgot = client.post(
        "/admin/auth/forgot-password",
        json={"email": admin.email},
    )
    assert forgot.status_code == 200
    assert fake_email_sender.sent[-1].template_key == "admin_password_reset"
    reset_body = fake_email_sender.sent[-1].text_body
    # Extract 6-digit code
    code = next(tok for tok in reset_body.split() if tok.isdigit() and len(tok) == 6)

    reset = client.post(
        "/admin/auth/reset-password",
        json={
            "email": admin.email,
            "code": code,
            "new_password": "AdminRotated!789",
            "confirm_password": "AdminRotated!789",
        },
    )
    assert reset.status_code == 200

    # Login with rotated password
    relogin = client.post(
        "/admin/auth/login",
        json={"email": admin.email, "password": "AdminRotated!789"},
    )
    assert relogin.status_code == 200
    admin_headers = {"Authorization": f"Bearer {relogin.json()['access_token']}"}

    # Admin profile settings & re-auth phone protection (FR-33)
    up1 = client.put(
        "/admin/settings/profile",
        headers=admin_headers,
        json={
            "first_name": "Chidi-Ops",
            "last_name": "Nwosu",
            "phone_number": "+2348012345678",
        },
    )
    assert up1.status_code == 200
    assert up1.json()["first_name"] == "Chidi-Ops"

    # Modifying existing phone WITHOUT current_password fails (403)
    up_blocked = client.put(
        "/admin/settings/profile",
        headers=admin_headers,
        json={
            "first_name": "Chidi-Ops",
            "last_name": "Nwosu",
            "phone_number": "+2348098765432",
        },
    )
    assert up_blocked.status_code == 403

    up_ok = client.put(
        "/admin/settings/profile",
        headers=admin_headers,
        json={
            "first_name": "Chidi-Ops",
            "last_name": "Nwosu",
            "phone_number": "+2348098765432",
            "current_password": "AdminRotated!789",
        },
    )
    assert up_ok.status_code == 200

    # Change admin password
    ch_pw = client.post(
        "/admin/settings/change-password",
        headers=admin_headers,
        json={
            "current_password": "AdminRotated!789",
            "new_password": "AdminFinal!999",
            "confirm_password": "AdminFinal!999",
        },
    )
    assert ch_pw.status_code == 200

    # Audit logs recorded every sensitive event
    logs_res = client.get("/admin/audit-logs", headers=admin_headers)
    assert logs_res.status_code == 200
    actions = {row["action"] for row in logs_res.json()["logs"]}
    assert {
        "admin_login_failed",
        "admin_login",
        "admin_forgot_password",
        "admin_reset_password",
        "admin_profile_update",
        "admin_password_change",
    }.issubset(actions)


def test_admin_overview_inspection_payin_tool_and_test_isolation(
    client: TestClient,
    db_session: Session,
    fake_email_sender: FakeEmailSender,
) -> None:
    secret_settings = replace(
        get_settings(),
        kyc_provider="mock",
        dojah_mode="mock",
        mock_webhook_secret="wh_adm_secret",
    )
    provider = MockProvider(webhook_secret="wh_adm_secret")
    app.dependency_overrides[get_settings] = lambda: secret_settings
    app.dependency_overrides[get_active_payment_provider] = lambda: provider

    _create_admin_in_db(db_session, email="payin-admin@paysplit.local")
    adm_login = client.post(
        "/admin/auth/login",
        json={"email": "payin-admin@paysplit.local", "password": "AdminStrong!123"},
    )
    assert adm_login.status_code == 200
    adm_headers = {"Authorization": f"Bearer {adm_login.json()['access_token']}"}

    # Capture baseline overview counts before creating test customers/payments
    ov_before = client.get("/admin/overview", headers=adm_headers).json()

    # Customer 1: verified + provisioned + wallet + masked beneficiary + 2 active rules
    c1_headers, c1_id, c1_sal_acct = _register_verified_customer(
        client, fake_email_sender, email="verified-admtest@example.com", full_kyc=True
    )
    w_id = client.post(
        "/wallets", headers=c1_headers, json={"name": "Tax Reserve", "category": "Savings"}
    ).json()["wallet"]["id"]
    b_id = client.post(
        "/beneficiaries",
        headers=c1_headers,
        json={
            "name": "Dad Stipend",
            "category": "Family",
            "bank_code": "058",
            "account_number": "0123456789",
        },
    ).json()["beneficiary"]["id"]

    r1 = client.post(
        "/split-rules",
        headers=c1_headers,
        json={
            "name": "Tax 20%",
            "destination_type": "wallet",
            "destination_id": w_id,
            "method": "percentage",
            "value": 20,
            "priority": 1,
        },
    ).json()["rule"]["id"]
    assert client.post(f"/split-rules/{r1}/activate", headers=c1_headers).status_code == 200

    r2 = client.post(
        "/split-rules",
        headers=c1_headers,
        json={
            "name": "Dad 50k",
            "destination_type": "beneficiary",
            "destination_id": b_id,
            "method": "fixed",
            "value": 50_000_00,
            "priority": 2,
        },
    ).json()["rule"]["id"]
    assert client.post(f"/split-rules/{r2}/activate", headers=c1_headers).status_code == 200

    # Customer 2: unverified / incomplete
    _, c2_id, _ = _register_verified_customer(
        client, fake_email_sender, email="unverified-admtest@example.com", full_kyc=False
    )

    # Real customer salary deposit of NGN 250,000
    live_wh = client.post(
        "/webhooks/payments/incoming",
        headers={"X-Webhook-Signature": "wh_adm_secret"},
        json={
            "provider_ref": "live_sal_01",
            "account_number": c1_sal_acct,
            "amount_kobo": 250_000_00,
            "status": "confirmed",
        },
    )
    assert live_wh.status_code == 200

    # Overview counts & live total delta
    ov = client.get("/admin/overview", headers=adm_headers).json()
    assert ov["total_users"] == ov_before["total_users"] + 2
    assert ov["verified_users"] == ov_before["verified_users"] + 1
    assert ov["unverified_users"] == ov_before["unverified_users"] + 1
    assert ov["payin_eligible_users"] == ov_before["payin_eligible_users"] + 1
    assert (
        ov["total_confirmed_salary_paid_kobo"]
        == ov_before["total_confirmed_salary_paid_kobo"] + 250_000_00
    )
    assert ov["admin_test_payin_total_kobo"] == ov_before["admin_test_payin_total_kobo"]

    # User list & ineligible rejection checks
    users_res = client.get("/admin/users?search=admtest", headers=adm_headers).json()
    assert users_res["filtered_count"] == 2
    u2_row = next(u for u in users_res["users"] if u["id"] == c2_id)
    assert u2_row["payin_eligible"] is False
    assert u2_row["payin_ineligible_reason"]

    # Inspect verified customer detail: verify masking & linked rules
    detail = client.get(f"/admin/users/{c1_id}", headers=adm_headers).json()
    assert detail["kyc_masked_id_number"] != "22233344455"
    assert detail["beneficiaries"][0]["account_number_masked"] == "****6789"
    assert len(detail["split_rules"]) == 2
    assert len(detail["split_executions"]) == 1

    # Unverified user blocked from pay-in preview & execute (409)
    assert (
        client.get(
            f"/admin/pay-in/eligible-users/{c2_id}/preview", headers=adm_headers
        ).status_code
        == 409
    )
    assert (
        client.post(
            "/admin/pay-in/execute",
            headers=adm_headers,
            json={"user_id": c2_id, "amount_kobo": 100_000_00},
        ).status_code
        == 409
    )

    # Preview eligible user
    prev = client.get(
        f"/admin/pay-in/eligible-users/{c1_id}/preview", headers=adm_headers
    )
    assert prev.status_code == 200
    assert len(prev.json()["active_rules"]) == 2

    # 1. Execute unconfirmed ("received") pay-in: MUST NOT show success or trigger split!
    pend_run = client.post(
        "/admin/pay-in/execute",
        headers=adm_headers,
        json={
            "user_id": c1_id,
            "amount_kobo": 100_000_00,
            "simulated_status": "received",
        },
    )
    assert pend_run.status_code == 200
    pr = pend_run.json()
    assert pr["is_confirmed"] is False
    assert pr["confirmed_amount_kobo"] == 0
    assert pr["overall_result"] == "pending_confirmation"
    assert pr["rule_breakdown"] == []

    # 2. Execute confirmed pay-in of NGN 200,000 -> exercises provider & split pipeline!
    conf_run = client.post(
        "/admin/pay-in/execute",
        headers=adm_headers,
        json={
            "user_id": c1_id,
            "amount_kobo": 200_000_00,
            "simulated_status": "confirmed",
        },
    )
    assert conf_run.status_code == 200
    cr = conf_run.json()
    assert cr["is_confirmed"] is True
    assert cr["submitted_amount_kobo"] == 200_000_00
    assert cr["confirmed_amount_kobo"] == 200_000_00
    assert cr["overall_result"] == "confirmed_successful"
    assert len(cr["rule_breakdown"]) == 2
    assert cr["rule_breakdown"][0]["allocated_amount_kobo"] == 40_000_00  # 20% of 200k
    assert cr["rule_breakdown"][1]["allocated_amount_kobo"] == 50_000_00  # fixed 50k

    # FR-32 isolation: Admin test pay-in MUST NOT inflate live customer salary metric!
    ov_after = client.get("/admin/overview", headers=adm_headers).json()
    assert (
        ov_after["total_confirmed_salary_paid_kobo"]
        == ov_before["total_confirmed_salary_paid_kobo"] + 250_000_00
    )
    assert (
        ov_after["admin_test_payin_total_kobo"]
        == ov_before["admin_test_payin_total_kobo"] + 200_000_00
    )
    assert ov_after["total_payin_runs"] == ov_before["total_payin_runs"] + 2

    # Platform transaction list filters cleanly between all vs live-only for this customer
    all_tx = client.get(
        f"/admin/transactions?user_id={c1_id}", headers=adm_headers
    ).json()
    live_only_tx = client.get(
        f"/admin/transactions?user_id={c1_id}&include_admin_tests=false",
        headers=adm_headers,
    ).json()
    assert all_tx["filtered_count"] == 3
    assert live_only_tx["filtered_count"] == 1
    assert live_only_tx["transactions"][0]["provider_ref"] == "live_sal_01"

    # Transaction detail includes linked split execution items
    confirmed_tx = next(
        row for row in all_tx["transactions"] if row["provider_ref"] == cr["provider_ref"]
    )
    tx_detail = client.get(
        f"/admin/transactions/{confirmed_tx['id']}", headers=adm_headers
    )
    assert tx_detail.status_code == 200
    assert tx_detail.json()["linked_execution"] is not None

    # Pay-in runs list & detail
    runs = client.get(f"/admin/pay-in/runs?user_id={c1_id}", headers=adm_headers).json()
    assert len(runs["runs"]) == 2
    run_detail = client.get(f"/admin/pay-in/runs/{cr['id']}", headers=adm_headers)
    assert run_detail.status_code == 200
    assert run_detail.json()["provider_ref"] == cr["provider_ref"]
