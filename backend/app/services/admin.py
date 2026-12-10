"""Administrator authentication, audit logging, inspection, and salary pay-in testing services (FR-29 -> FR-33)."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.core.config import Settings
from app.core.security import (
    create_admin_access_token,
    generate_verification_code,
    hash_password,
    hash_verification_code,
    validate_password_strength,
    verify_code_hash,
    verify_dummy_password,
    verify_password,
)
from app.models.admin import (
    AdminAuditLog,
    AdminPasswordReset,
    AdminPayinRun,
    AdminUser,
)
from app.models.beneficiary import Beneficiary
from app.models.ledger import LedgerEntry, LedgerTransaction
from app.models.salary import IncomingPayment, SalaryAccount
from app.models.split_execution import SplitExecution, SplitExecutionItem
from app.models.split_rule import SplitRule
from app.models.user import User
from app.models.wallet import Wallet
from app.providers.payment import PaymentProvider
from app.schemas.admin import (
    AdminAuditLogListResponse,
    AdminAuditLogRead,
    AdminBeneficiarySummary,
    AdminCustomerDetailResponse,
    AdminCustomerListResponse,
    AdminCustomerSummary,
    AdminOverviewResponse,
    AdminPayinPreviewResponse,
    AdminPayinPreviewRule,
    AdminPayinRuleBreakdownItem,
    AdminPayinRunListResponse,
    AdminPayinRunRead,
    AdminPublic,
    AdminSalaryTransactionDetailResponse,
    AdminSalaryTransactionListResponse,
    AdminSalaryTransactionSummary,
    AdminSplitRuleSummary,
    AdminWalletActivityItem,
    AdminWalletSummary,
)
from app.schemas.salary import SalaryAccountBalanceSummary, SalaryAccountRead
from app.schemas.split_rule import format_percentage_from_bps
from app.services.email import EmailSender
from app.services.kyc import build_kyc_status_response, is_kyc_fully_approved
from app.services.ledger import format_kobo_as_ngn, get_account_balance
from app.services.notifications import mask_account_number
from app.services.salary import LAGOS_TZ, format_balance_summary, process_incoming_payment_webhook
from app.services.split_engine import _execution_load_options, _serialize_execution

MAX_ADMIN_RESET_ATTEMPTS = 5
ADMIN_RESET_EXPIRE_MINUTES = 15
NEUTRAL_ADMIN_RESET_MSG = (
    "If an administrator account matches that email, a 6-digit password reset code has been sent."
)


class AdminError(Exception):
    """Base exception for admin operations."""


class AdminAuthError(AdminError):
    """Raised on invalid admin login, disabled account, or invalid reset code."""


class AdminReauthError(AdminError):
    """Raised when sensitive admin updates fail current-password verification."""


class AdminNotFoundError(AdminError):
    """Raised when an inspected user, transaction, or pay-in run does not exist."""


class AdminValidationError(AdminError):
    """Raised on invalid admin filters or inputs."""


class AdminConflictError(AdminError):
    """Raised when pay-in preconditions (verification or active salary account) are unmet."""


class AdminEnvironmentBlockedError(AdminError):
    """Raised when simulated admin pay-in is attempted in live production mode."""


def serialize_admin(admin: AdminUser) -> AdminPublic:
    return AdminPublic(
        id=admin.id,
        first_name=admin.first_name,
        last_name=admin.last_name,
        email=admin.email,
        phone_number=admin.phone_number,
        role=admin.role,
        is_active=admin.is_active,
        last_login_at=admin.last_login_at,
        created_at=admin.created_at,
    )


def _serialize_audit_log(log: AdminAuditLog) -> AdminAuditLogRead:
    return AdminAuditLogRead(
        id=log.id,
        admin_id=log.admin_id,
        admin_email=log.admin_email,
        action=log.action,
        target_type=log.target_type,
        target_id=log.target_id,
        summary=log.summary,
        metadata_json=log.metadata_json,
        ip_address=log.ip_address,
        created_at=log.created_at,
    )


def record_admin_audit_log(
    db: Session,
    *,
    admin: AdminUser | None,
    admin_email: str | None = None,
    action: str,
    summary: str,
    target_type: str | None = None,
    target_id: str | None = None,
    metadata_json: dict[str, Any] | None = None,
    ip_address: str | None = None,
    auto_commit: bool = False,
) -> AdminAuditLog:
    """Append an immutable entry to `admin_audit_logs` (14.2)."""
    entry = AdminAuditLog(
        admin_id=admin.id if admin is not None else None,
        admin_email=(admin.email if admin is not None else admin_email),
        action=action[:64],
        target_type=target_type[:48] if target_type else None,
        target_id=target_id[:128] if target_id else None,
        summary=summary,
        metadata_json=metadata_json,
        ip_address=ip_address[:64] if ip_address else None,
    )
    db.add(entry)
    if auto_commit:
        db.commit()
        db.refresh(entry)
    else:
        db.flush()
    return entry


def authenticate_admin(
    db: Session,
    *,
    email: str,
    password: str,
    settings: Settings,
    ip_address: str | None = None,
) -> tuple[AdminUser, str, int]:
    """Authenticate an administrator and record login in the audit log."""
    admin = db.scalar(select(AdminUser).where(AdminUser.email == email))
    if admin is None:
        verify_dummy_password(password)
        record_admin_audit_log(
            db,
            admin=None,
            admin_email=email,
            action="admin_login_failed",
            summary=f"Failed admin login attempt for unknown email {email}.",
            ip_address=ip_address,
            auto_commit=True,
        )
        raise AdminAuthError("Invalid administrator email or password.")

    if not verify_password(password, admin.password_hash):
        record_admin_audit_log(
            db,
            admin=admin,
            action="admin_login_failed",
            summary="Failed admin login attempt due to incorrect password.",
            ip_address=ip_address,
            auto_commit=True,
        )
        raise AdminAuthError("Invalid administrator email or password.")

    if not admin.is_active:
        raise AdminAuthError("This administrator account is disabled.")

    admin.last_login_at = datetime.now(UTC)
    db.add(admin)
    record_admin_audit_log(
        db,
        admin=admin,
        action="admin_login",
        target_type="admin_user",
        target_id=str(admin.id),
        summary=f"Administrator {admin.email} signed in.",
        ip_address=ip_address,
    )
    db.commit()
    db.refresh(admin)

    token, expires_in = create_admin_access_token(admin.id, admin.role, settings)
    return admin, token, expires_in


def request_admin_password_reset(
    db: Session,
    *,
    email: str,
    settings: Settings,
    email_sender: EmailSender,
    ip_address: str | None = None,
) -> str:
    """Issue a 6-digit password reset code for an active administrator."""
    admin = db.scalar(select(AdminUser).where(AdminUser.email == email))
    if admin is None or not admin.is_active:
        return NEUTRAL_ADMIN_RESET_MSG

    now = datetime.now(UTC)
    prior_tokens = list(
        db.scalars(
            select(AdminPasswordReset).where(
                AdminPasswordReset.admin_id == admin.id,
                AdminPasswordReset.used_at.is_(None),
            )
        ).all()
    )
    for row in prior_tokens:
        row.used_at = now
        db.add(row)

    code = generate_verification_code()
    reset_row = AdminPasswordReset(
        admin_id=admin.id,
        code_hash=hash_verification_code(admin.id, code, settings.jwt_secret_key),
        expires_at=now + timedelta(minutes=ADMIN_RESET_EXPIRE_MINUTES),
    )
    db.add(reset_row)
    record_admin_audit_log(
        db,
        admin=admin,
        action="admin_forgot_password",
        target_type="admin_user",
        target_id=str(admin.id),
        summary="Administrator requested a password reset code.",
        ip_address=ip_address,
    )
    db.commit()

    email_sender.send_transactional_email(
        template_key="admin_password_reset",
        to_email=admin.email,
        subject="PaySplit Admin Password Reset Code",
        text_body=(
            f"Hi {admin.first_name},\n\n"
            f"Your PaySplit Admin password reset code is: {code}\n"
            f"This code expires in {ADMIN_RESET_EXPIRE_MINUTES} minutes.\n"
        ),
        html_body=(
            f"<p>Hi {admin.first_name},</p>"
            f"<p>Your PaySplit Admin password reset code is: <strong>{code}</strong></p>"
            f"<p>Expires in {ADMIN_RESET_EXPIRE_MINUTES} minutes.</p>"
        ),
    )
    return NEUTRAL_ADMIN_RESET_MSG


def reset_admin_password(
    db: Session,
    *,
    email: str,
    code: str,
    new_password: str,
    settings: Settings,
    ip_address: str | None = None,
) -> str:
    """Validate 6-digit reset code, enforce password policy, and rotate admin password."""
    admin = db.scalar(select(AdminUser).where(AdminUser.email == email))
    if admin is None or not admin.is_active:
        raise AdminAuthError("Invalid or expired password reset code.")

    now = datetime.now(UTC)
    reset_row = db.scalar(
        select(AdminPasswordReset)
        .where(
            AdminPasswordReset.admin_id == admin.id,
            AdminPasswordReset.used_at.is_(None),
        )
        .order_by(AdminPasswordReset.created_at.desc())
        .limit(1)
    )
    if reset_row is None:
        raise AdminAuthError("Invalid or expired password reset code.")

    exp = (
        reset_row.expires_at.replace(tzinfo=UTC)
        if reset_row.expires_at.tzinfo is None
        else reset_row.expires_at.astimezone(UTC)
    )
    if exp <= now or reset_row.attempts >= MAX_ADMIN_RESET_ATTEMPTS:
        reset_row.used_at = now
        db.commit()
        raise AdminAuthError("Invalid or expired password reset code.")

    if not verify_code_hash(admin.id, code, reset_row.code_hash, settings.jwt_secret_key):
        reset_row.attempts += 1
        db.add(reset_row)
        db.commit()
        raise AdminAuthError("Invalid or expired password reset code.")

    policy_errors = validate_password_strength(new_password)
    if policy_errors:
        raise AdminValidationError(" ".join(policy_errors))

    reset_row.used_at = now
    admin.password_hash = hash_password(new_password)
    db.add(reset_row)
    db.add(admin)
    record_admin_audit_log(
        db,
        admin=admin,
        action="admin_reset_password",
        target_type="admin_user",
        target_id=str(admin.id),
        summary="Administrator completed password reset.",
        ip_address=ip_address,
    )
    db.commit()
    return "Administrator password reset successfully. You can now sign in."


def update_admin_profile(
    db: Session,
    *,
    admin: AdminUser,
    first_name: str,
    last_name: str,
    phone_number: str | None,
    current_password: str | None,
    ip_address: str | None = None,
) -> AdminPublic:
    """Update admin profile (FR-33); require password re-auth when altering phone number."""
    phone_changed = (phone_number or None) != (admin.phone_number or None)
    if phone_changed and admin.phone_number:
        if not current_password or not verify_password(
            current_password, admin.password_hash
        ):
            raise AdminReauthError(
                "Current password is required to change your registered phone number."
            )

    admin.first_name = first_name.strip()[:100]
    admin.last_name = last_name.strip()[:100]
    admin.phone_number = phone_number.strip()[:32] if phone_number else None
    db.add(admin)
    record_admin_audit_log(
        db,
        admin=admin,
        action="admin_profile_update",
        target_type="admin_user",
        target_id=str(admin.id),
        summary=f"Administrator {admin.email} updated profile settings.",
        metadata_json={"phone_changed": phone_changed},
        ip_address=ip_address,
    )
    db.commit()
    db.refresh(admin)
    return serialize_admin(admin)


def change_admin_password(
    db: Session,
    *,
    admin: AdminUser,
    current_password: str,
    new_password: str,
    confirm_password: str,
    ip_address: str | None = None,
) -> str:
    """Verify current admin password, validate complexity, rotate hash, and log event."""
    if not verify_password(current_password, admin.password_hash):
        raise AdminReauthError("Current password is incorrect.")
    if new_password != confirm_password:
        raise AdminValidationError("New password and confirm password must match.")
    if new_password == current_password:
        raise AdminValidationError(
            "New password must differ from your current password."
        )

    errors = validate_password_strength(new_password)
    if errors:
        raise AdminValidationError(" ".join(errors))

    admin.password_hash = hash_password(new_password)
    db.add(admin)
    record_admin_audit_log(
        db,
        admin=admin,
        action="admin_password_change",
        target_type="admin_user",
        target_id=str(admin.id),
        summary=f"Administrator {admin.email} changed their password.",
        ip_address=ip_address,
    )
    db.commit()
    return "Administrator password updated successfully."


def _evaluate_customer_eligibility(user: User) -> tuple[bool, bool, str | None]:
    """Return `(is_verified, payin_eligible, payin_ineligible_reason)` strictly enforcing FR-30/32."""
    kyc_ok = is_kyc_fully_approved(user, user.kyc_record)
    is_verified = bool(user.email_verified and kyc_ok)
    salary_acct = user.salary_account
    has_active_account = bool(salary_acct is not None and salary_acct.status == "active")

    if not user.is_active:
        return is_verified, False, "Customer account is closed."
    if not user.email_verified:
        return is_verified, False, "Email address is not verified yet."
    if not user.profile_completed:
        return is_verified, False, "Customer has not completed profile setup."
    if not kyc_ok:
        kyc_status = user.kyc_record.status if user.kyc_record is not None else "not_started"
        return (
            is_verified,
            False,
            f"KYC verification is not approved (current status: {kyc_status}).",
        )
    if not has_active_account:
        acct_status = salary_acct.status if salary_acct is not None else "not_provisioned"
        return (
            is_verified,
            False,
            f"Salary collection account is not provisioned/active (status: {acct_status}).",
        )
    return is_verified, True, None


def _mask_account_last4(acct_num: str | None) -> str | None:
    if not acct_num:
        return None
    cleaned = acct_num.strip()
    if len(cleaned) <= 4:
        return cleaned
    return f"{'*' * (len(cleaned) - 4)}{cleaned[-4:]}"


def _summarize_customer(
    user: User,
    *,
    confirmed_total_kobo: int,
    paid_this_month: bool = False,
) -> AdminCustomerSummary:
    is_verified, payin_eligible, ineligible_reason = _evaluate_customer_eligibility(user)
    kyc_status = user.kyc_record.status if user.kyc_record is not None else "not_started"
    kyc_id_type = user.kyc_record.id_type if user.kyc_record is not None else None
    salary_acct = user.salary_account
    has_active_acct = bool(salary_acct is not None and salary_acct.status == "active")
    baseline = user.monthly_salary_baseline_kobo
    return AdminCustomerSummary(
        id=user.id,
        first_name=user.first_name,
        last_name=user.last_name,
        email=user.email,
        country=user.country,
        email_verified=user.email_verified,
        profile_completed=user.profile_completed,
        kyc_status=kyc_status,
        kyc_id_type=kyc_id_type,
        is_verified=is_verified,
        is_active=user.is_active,
        has_active_salary_account=has_active_acct,
        salary_account_bank_name=salary_acct.bank_name if salary_acct else None,
        salary_account_number_masked=(
            _mask_account_last4(salary_acct.account_number) if salary_acct else None
        ),
        salary_account_currency=(salary_acct.currency if salary_acct else user.salary_currency) or "NGN",
        expected_salary_day=user.expected_salary_day,
        monthly_salary_baseline_kobo=baseline,
        formatted_monthly_salary_baseline=(
            format_kobo_as_ngn(baseline) if baseline is not None else None
        ),
        paid_this_month=paid_this_month,
        payin_eligible=payin_eligible,
        payin_ineligible_reason=ineligible_reason,
        confirmed_salary_total_kobo=confirmed_total_kobo,
        formatted_confirmed_salary_total=format_kobo_as_ngn(confirmed_total_kobo),
        created_at=user.created_at,
    )


def get_admin_overview(db: Session, *, settings: Settings) -> AdminOverviewResponse:
    """Return platform overview counts and live vs test confirmed salary totals (14.3)."""
    users = list(
        db.scalars(
            select(User).options(
                selectinload(User.kyc_record),
                selectinload(User.salary_account),
            )
        ).all()
    )
    total_users = len(users)
    verified_users = 0
    payin_eligible_users = 0
    for u in users:
        is_verified, payin_ok, _ = _evaluate_customer_eligibility(u)
        if is_verified:
            verified_users += 1
        if payin_ok:
            payin_eligible_users += 1

    # FR-32 isolation: `total_confirmed_salary_paid_kobo` reflects LIVE customer deposits only!
    live_total_kobo = int(
        db.scalar(
            select(func.coalesce(func.sum(IncomingPayment.amount_kobo), 0)).where(
                IncomingPayment.status == "confirmed",
                IncomingPayment.is_admin_test.is_(False),
            )
        )
        or 0
    )
    admin_test_total_kobo = int(
        db.scalar(
            select(func.coalesce(func.sum(IncomingPayment.amount_kobo), 0)).where(
                IncomingPayment.status == "confirmed",
                IncomingPayment.is_admin_test.is_(True),
            )
        )
        or 0
    )
    total_payin_runs = int(
        db.scalar(select(func.count(AdminPayinRun.id))) or 0
    )
    recent_logs = list(
        db.scalars(
            select(AdminAuditLog)
            .order_by(AdminAuditLog.created_at.desc())
            .limit(10)
        ).all()
    )

    return AdminOverviewResponse(
        total_users=total_users,
        verified_users=verified_users,
        unverified_users=total_users - verified_users,
        payin_eligible_users=payin_eligible_users,
        total_confirmed_salary_paid_kobo=live_total_kobo,
        formatted_total_confirmed_salary_paid=format_kobo_as_ngn(live_total_kobo),
        admin_test_payin_total_kobo=admin_test_total_kobo,
        formatted_admin_test_payin_total=format_kobo_as_ngn(admin_test_total_kobo),
        total_payin_runs=total_payin_runs,
        provider_env=settings.payment_provider,
        recent_audit_logs=[_serialize_audit_log(row) for row in recent_logs],
    )


def list_admin_users(
    db: Session,
    *,
    search: str | None = None,
    verification_status: str | None = None,
    eligible_only: bool = False,
) -> AdminCustomerListResponse:
    """List and filter customer accounts cleanly with pay-in eligibility status."""
    users = list(
        db.scalars(
            select(User)
            .options(
                selectinload(User.kyc_record),
                selectinload(User.salary_account),
            )
            .order_by(User.created_at.desc())
        ).all()
    )

    confirmed_totals_rows = db.execute(
        select(
            IncomingPayment.user_id,
            func.coalesce(func.sum(IncomingPayment.amount_kobo), 0),
        )
        .where(
            IncomingPayment.status == "confirmed",
            IncomingPayment.is_admin_test.is_(False),
        )
        .group_by(IncomingPayment.user_id)
    ).all()
    confirmed_map = {uid: int(total) for uid, total in confirmed_totals_rows}

    now = datetime.now(UTC)
    month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    paid_this_month_ids = set(
        db.scalars(
            select(IncomingPayment.user_id).where(
                IncomingPayment.status == "confirmed",
                IncomingPayment.occurred_at >= month_start,
            )
        ).all()
    )

    summaries = [
        _summarize_customer(
            u,
            confirmed_total_kobo=confirmed_map.get(u.id, 0),
            paid_this_month=u.id in paid_this_month_ids,
        )
        for u in users
    ]
    total_count = len(summaries)

    q = (search or "").strip().lower()
    ver_filter = (verification_status or "").strip().lower()
    if ver_filter and ver_filter not in {"all", "verified", "unverified"}:
        raise AdminValidationError(
            "Invalid verification_status filter. Use: all, verified, or unverified."
        )

    filtered: list[AdminCustomerSummary] = []
    for row in summaries:
        if ver_filter == "verified" and not row.is_verified:
            continue
        if ver_filter == "unverified" and row.is_verified:
            continue
        if eligible_only and not row.payin_eligible:
            continue
        if q:
            full = f"{row.first_name} {row.last_name}".lower()
            if q not in full and q not in row.email.lower() and q not in str(row.id):
                continue
        filtered.append(row)

    return AdminCustomerListResponse(
        users=filtered,
        total_count=total_count,
        filtered_count=len(filtered),
    )


def _format_rule_allocation(rule: SplitRule) -> str:
    if rule.method == "fixed":
        return format_kobo_as_ngn(rule.value)
    return f"{format_percentage_from_bps(rule.value)}%"


def _build_platform_tx_summaries(
    db: Session,
    payments: list[IncomingPayment],
) -> list[AdminSalaryTransactionSummary]:
    if not payments:
        return []

    payment_ids = [p.id for p in payments]
    execs = list(
        db.scalars(
            select(SplitExecution).where(SplitExecution.source_payment_id.in_(payment_ids))
        ).all()
    )
    exec_by_payment = {
        ex.source_payment_id: ex for ex in execs if ex.source_payment_id is not None
    }

    rows: list[AdminSalaryTransactionSummary] = []
    for p in payments:
        u = p.user
        sa = p.salary_account
        linked_exec = exec_by_payment.get(p.id)
        rows.append(
            AdminSalaryTransactionSummary(
                id=p.id,
                user_id=p.user_id,
                user_email=u.email if u else "—",
                user_full_name=f"{u.first_name} {u.last_name}".strip() if u else "—",
                salary_account_number_masked=mask_account_number(sa.account_number)
                if sa
                else None,
                provider=p.provider,
                provider_env=p.provider_env,
                provider_ref=p.provider_ref,
                amount_kobo=p.amount_kobo,
                formatted_amount=format_kobo_as_ngn(p.amount_kobo),
                currency=p.currency,
                status=p.status,
                is_admin_test=p.is_admin_test,
                sender_name=p.sender_name,
                sender_bank=p.sender_bank,
                narration=p.narration,
                ledger_transaction_id=p.ledger_transaction_id,
                split_execution_id=linked_exec.id if linked_exec else None,
                split_execution_status=linked_exec.status if linked_exec else None,
                occurred_at=p.occurred_at,
                confirmed_at=p.confirmed_at,
                created_at=p.created_at,
            )
        )
    return rows


def get_admin_user_detail(
    db: Session,
    *,
    user_id: uuid.UUID,
    settings: Settings,
) -> AdminCustomerDetailResponse:
    """Return full customer inspection data (wallets, masked beneficiaries, rules, runs, pay-ins)."""
    user = db.scalar(
        select(User)
        .options(
            selectinload(User.kyc_record),
            selectinload(User.salary_account),
        )
        .where(User.id == user_id)
    )
    if user is None:
        raise AdminNotFoundError("Customer account not found.")

    confirmed_live = int(
        db.scalar(
            select(func.coalesce(func.sum(IncomingPayment.amount_kobo), 0)).where(
                IncomingPayment.user_id == user.id,
                IncomingPayment.status == "confirmed",
                IncomingPayment.is_admin_test.is_(False),
            )
        )
        or 0
    )
    user_summary = _summarize_customer(user, confirmed_total_kobo=confirmed_live)

    kyc_res = build_kyc_status_response(
        user, user.kyc_record, active_provider=settings.kyc_provider
    )
    salary_account = user.salary_account
    salary_balance = None
    if salary_account is not None and salary_account.ledger_account_id is not None:
        bal = get_account_balance(db, salary_account.ledger_account_id)
        salary_balance = SalaryAccountBalanceSummary(**format_balance_summary(bal))

    wallets = list(
        db.scalars(
            select(Wallet)
            .where(Wallet.user_id == user.id)
            .order_by(Wallet.created_at.desc())
        ).all()
    )
    beneficiaries = list(
        db.scalars(
            select(Beneficiary)
            .where(Beneficiary.user_id == user.id, Beneficiary.is_deleted.is_(False))
            .order_by(Beneficiary.created_at.desc())
        ).all()
    )
    split_rules = list(
        db.scalars(
            select(SplitRule)
            .where(SplitRule.user_id == user.id)
            .order_by(SplitRule.is_deleted.asc(), SplitRule.priority.asc(), SplitRule.created_at.asc())
        ).all()
    )

    wallet_map = {w.id: w for w in wallets}
    ben_map = {b.id: b for b in beneficiaries}
    rule_by_wallet = {r.wallet_id: r for r in split_rules if r.wallet_id and not r.is_deleted}
    rule_by_ben = {
        r.beneficiary_id: r for r in split_rules if r.beneficiary_id and not r.is_deleted
    }

    wallet_summaries: list[AdminWalletSummary] = []
    wallet_by_ledger_id: dict[uuid.UUID, Wallet] = {}
    for w in wallets:
        bal_w = get_account_balance(db, w.ledger_account_id)
        wallet_by_ledger_id[w.ledger_account_id] = w
        target_kobo = w.target_amount_kobo
        progress_pct: float | None = None
        if target_kobo is not None and target_kobo > 0:
            raw_pct = (max(0, bal_w.available_balance_kobo) * 100) / target_kobo
            progress_pct = round(min(100.0, raw_pct), 2)
        wallet_summaries.append(
            AdminWalletSummary(
                id=w.id,
                name=w.name,
                category=w.category,
                accent_color=w.accent_color,
                currency=w.currency,
                target_amount_kobo=target_kobo,
                formatted_target_amount=(
                    format_kobo_as_ngn(target_kobo) if target_kobo is not None else None
                ),
                target_progress_pct=progress_pct,
                available_balance_kobo=bal_w.available_balance_kobo,
                formatted_available_balance=format_kobo_as_ngn(bal_w.available_balance_kobo),
                linked_rule_name=rule_by_wallet[w.id].name if w.id in rule_by_wallet else None,
                linked_rule_status=rule_by_wallet[w.id].status if w.id in rule_by_wallet else None,
                created_at=w.created_at,
            )
        )

    wallet_activity_items: list[AdminWalletActivityItem] = []
    if wallet_by_ledger_id:
        entry_rows = db.execute(
            select(LedgerEntry, LedgerTransaction)
            .join(LedgerTransaction, LedgerEntry.transaction_id == LedgerTransaction.id)
            .where(LedgerEntry.account_id.in_(list(wallet_by_ledger_id.keys())))
            .order_by(LedgerTransaction.created_at.desc(), LedgerEntry.created_at.desc())
            .limit(100)
        ).all()
        for entry, ltx in entry_rows:
            w_obj = wallet_by_ledger_id.get(entry.account_id)
            if w_obj is None:
                continue
            direction_val = entry.direction if entry.direction in {"credit", "debit"} else "credit"
            wallet_activity_items.append(
                AdminWalletActivityItem(
                    transaction_id=ltx.id,
                    reference=ltx.reference,
                    wallet_id=w_obj.id,
                    wallet_name=w_obj.name,
                    category=w_obj.category,
                    transaction_type=ltx.transaction_type,
                    direction=direction_val,  # type: ignore[arg-type]
                    status=ltx.status,
                    amount_kobo=entry.amount_kobo,
                    formatted_amount=format_kobo_as_ngn(entry.amount_kobo),
                    occurred_at=ltx.settled_at or ltx.created_at,
                )
            )

    beneficiary_summaries = [
        AdminBeneficiarySummary(
            id=b.id,
            name=b.name,
            category=b.category,
            bank_name=b.bank_name,
            account_number_masked=mask_account_number(b.account_number),
            account_name=b.account_name,
            linked_rule_name=rule_by_ben[b.id].name if b.id in rule_by_ben else None,
            linked_rule_status=rule_by_ben[b.id].status if b.id in rule_by_ben else None,
            created_at=b.created_at,
        )
        for b in beneficiaries
    ]

    rule_summaries: list[AdminSplitRuleSummary] = []
    for r in split_rules:
        if r.destination_type == "wallet":
            dest_obj = wallet_map.get(r.wallet_id) if r.wallet_id else None
            dest_name = dest_obj.name if dest_obj else "Removed Wallet"
        else:
            dest_obj_b = ben_map.get(r.beneficiary_id) if r.beneficiary_id else None
            dest_name = dest_obj_b.name if dest_obj_b else "Removed Beneficiary"

        rule_summaries.append(
            AdminSplitRuleSummary(
                id=r.id,
                name=r.name,
                destination_type=r.destination_type,
                destination_name=dest_name,
                method=r.method,
                formatted_allocation=_format_rule_allocation(r),
                priority=r.priority,
                status=r.status,
                is_deleted=r.is_deleted,
                created_at=r.created_at,
            )
        )

    payments = list(
        db.scalars(
            select(IncomingPayment)
            .options(selectinload(IncomingPayment.user), selectinload(IncomingPayment.salary_account))
            .where(IncomingPayment.user_id == user.id)
            .order_by(IncomingPayment.occurred_at.desc())
        ).all()
    )
    executions = list(
        db.scalars(
            select(SplitExecution)
            .options(*_execution_load_options())
            .where(SplitExecution.user_id == user.id)
            .order_by(SplitExecution.created_at.desc())
        ).all()
    )

    return AdminCustomerDetailResponse(
        user=user_summary,
        country=user.country,
        phone_number=user.phone_number,
        profile_photo_data_url=user.profile_photo_data_url,
        kyc_id_type=kyc_res.id_type,
        kyc_masked_id_number=kyc_res.masked_identifier,
        kyc_provider=kyc_res.provider,
        kyc_identity_status=kyc_res.identity_status,
        kyc_liveness_status=kyc_res.liveness_status,
        kyc_identity_verified_at=kyc_res.identity_verified_at,
        kyc_liveness_submitted_at=kyc_res.liveness_submitted_at,
        kyc_failure_reason=kyc_res.failure_reason,
        kyc_approved_at=kyc_res.approved_at,
        salary_account=SalaryAccountRead.model_validate(salary_account)
        if salary_account
        else None,
        salary_balance=salary_balance,
        wallets=wallet_summaries,
        wallet_activity=wallet_activity_items,
        beneficiaries=beneficiary_summaries,
        split_rules=rule_summaries,
        salary_transactions=_build_platform_tx_summaries(db, payments),
        split_executions=[_serialize_execution(ex) for ex in executions],
    )


def list_platform_salary_transactions(
    db: Session,
    *,
    user_id: uuid.UUID | None = None,
    status_filter: str | None = None,
    search: str | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
    include_admin_tests: bool = True,
    limit: int = 100,
) -> AdminSalaryTransactionListResponse:
    """List salary incoming transactions across the platform with search and filters (14.7)."""
    if start_date and end_date and start_date > end_date:
        raise AdminValidationError("start_date cannot be after end_date.")
    if status_filter and status_filter.strip():
        normalized_status = status_filter.strip().lower()
        if normalized_status not in {"all", "received", "confirmed", "failed"}:
            raise AdminValidationError(
                "Invalid status filter. Use: all, received, confirmed, or failed."
            )
    else:
        normalized_status = "all"

    stmt = (
        select(IncomingPayment)
        .options(
            selectinload(IncomingPayment.user),
            selectinload(IncomingPayment.salary_account),
        )
        .order_by(IncomingPayment.occurred_at.desc())
    )
    if user_id is not None:
        stmt = stmt.where(IncomingPayment.user_id == user_id)
    if not include_admin_tests:
        stmt = stmt.where(IncomingPayment.is_admin_test.is_(False))
    if normalized_status != "all":
        stmt = stmt.where(IncomingPayment.status == normalized_status)

    all_matching_scope = list(db.scalars(stmt).all())
    total_count = int(db.scalar(select(func.count(IncomingPayment.id))) or 0)

    start_utc = (
        datetime.combine(start_date, time.min, tzinfo=LAGOS_TZ).astimezone(UTC)
        if start_date
        else None
    )
    end_utc = (
        datetime.combine(end_date, time.max, tzinfo=LAGOS_TZ).astimezone(UTC)
        if end_date
        else None
    )
    q = (search or "").strip().lower()

    summaries = _build_platform_tx_summaries(db, all_matching_scope)
    filtered: list[AdminSalaryTransactionSummary] = []
    for row in summaries:
        occ = (
            row.occurred_at.replace(tzinfo=UTC)
            if row.occurred_at.tzinfo is None
            else row.occurred_at.astimezone(UTC)
        )
        if start_utc and occ < start_utc:
            continue
        if end_utc and occ > end_utc:
            continue
        if q:
            haystack = " ".join(
                filter(
                    None,
                    [
                        row.provider_ref,
                        row.user_email,
                        row.user_full_name,
                        row.sender_name,
                        row.narration,
                    ],
                )
            ).lower()
            if q not in haystack:
                continue
        filtered.append(row)

    return AdminSalaryTransactionListResponse(
        transactions=filtered[:limit],
        total_count=total_count,
        filtered_count=len(filtered),
    )


def get_platform_salary_transaction_detail(
    db: Session, *, payment_id: uuid.UUID
) -> AdminSalaryTransactionDetailResponse:
    """Inspect a platform salary payment together with its linked split execution results."""
    payment = db.scalar(
        select(IncomingPayment)
        .options(
            selectinload(IncomingPayment.user),
            selectinload(IncomingPayment.salary_account),
        )
        .where(IncomingPayment.id == payment_id)
    )
    if payment is None:
        raise AdminNotFoundError("Salary transaction not found.")

    summary = _build_platform_tx_summaries(db, [payment])[0]
    linked_exec = db.scalar(
        select(SplitExecution)
        .options(*_execution_load_options())
        .where(SplitExecution.source_payment_id == payment.id)
    )

    return AdminSalaryTransactionDetailResponse(
        transaction=summary,
        linked_execution=_serialize_execution(linked_exec) if linked_exec else None,
    )


def preview_admin_payin(
    db: Session, *, user_id: uuid.UUID, settings: Settings
) -> AdminPayinPreviewResponse:
    """Preview an eligible verified user's salary account and active rules before pay-in test (14.5)."""
    user = db.scalar(
        select(User)
        .options(
            selectinload(User.kyc_record),
            selectinload(User.salary_account),
        )
        .where(User.id == user_id)
    )
    if user is None:
        raise AdminNotFoundError("Customer account not found.")

    confirmed_live = int(
        db.scalar(
            select(func.coalesce(func.sum(IncomingPayment.amount_kobo), 0)).where(
                IncomingPayment.user_id == user.id,
                IncomingPayment.status == "confirmed",
                IncomingPayment.is_admin_test.is_(False),
            )
        )
        or 0
    )
    summary = _summarize_customer(user, confirmed_total_kobo=confirmed_live)
    if not summary.payin_eligible or user.salary_account is None:
        raise AdminConflictError(
            summary.payin_ineligible_reason
            or "User is not eligible for salary pay-in testing."
        )

    sa = user.salary_account
    bal = get_account_balance(db, sa.ledger_account_id)

    active_rules = list(
        db.scalars(
            select(SplitRule)
            .where(
                SplitRule.user_id == user.id,
                SplitRule.status == "active",
                SplitRule.is_deleted.is_(False),
            )
            .order_by(SplitRule.priority.asc(), SplitRule.created_at.asc())
        ).all()
    )
    wallets = {
        w.id: w
        for w in db.scalars(select(Wallet).where(Wallet.user_id == user.id)).all()
    }
    beneficiaries = {
        b.id: b
        for b in db.scalars(
            select(Beneficiary).where(Beneficiary.user_id == user.id)
        ).all()
    }

    preview_rules: list[AdminPayinPreviewRule] = []
    for r in active_rules:
        if r.destination_type == "wallet":
            dest_name = (
                wallets[r.wallet_id].name
                if r.wallet_id and r.wallet_id in wallets
                else "Wallet"
            )
        else:
            dest_name = (
                beneficiaries[r.beneficiary_id].name
                if r.beneficiary_id and r.beneficiary_id in beneficiaries
                else "Beneficiary"
            )
        preview_rules.append(
            AdminPayinPreviewRule(
                id=r.id,
                name=r.name,
                destination_type=r.destination_type,
                destination_name=dest_name,
                method=r.method,
                formatted_allocation=_format_rule_allocation(r),
                priority=r.priority,
                status=r.status,
            )
        )

    return AdminPayinPreviewResponse(
        user=summary,
        salary_account=SalaryAccountRead.model_validate(sa),
        current_balance_kobo=bal.available_balance_kobo,
        formatted_current_balance=format_kobo_as_ngn(bal.available_balance_kobo),
        provider_env=settings.payment_provider,
        active_rules=preview_rules,
    )


def _serialize_payin_run(
    run: AdminPayinRun,
) -> AdminPayinRunRead:
    snapshot = run.result_snapshot if isinstance(run.result_snapshot, dict) else {}
    remaining_kobo = int(snapshot.get("remaining_salary_kobo", 0))
    raw_items = snapshot.get("rule_breakdown", [])
    breakdown = [
        AdminPayinRuleBreakdownItem(
            split_rule_id=(
                uuid.UUID(it["split_rule_id"])
                if it.get("split_rule_id")
                else None
            ),
            rule_name=str(it.get("rule_name", "Rule")),
            destination_type=str(it.get("destination_type", "wallet")),
            destination_name=str(it.get("destination_name", "Destination")),
            method=str(it.get("method", "fixed")),
            priority=int(it.get("priority", 1)),
            requested_amount_kobo=int(it.get("requested_amount_kobo", 0)),
            formatted_requested_amount=format_kobo_as_ngn(
                int(it.get("requested_amount_kobo", 0))
            ),
            allocated_amount_kobo=int(it.get("allocated_amount_kobo", 0)),
            formatted_allocated_amount=format_kobo_as_ngn(
                int(it.get("allocated_amount_kobo", 0))
            ),
            status=str(it.get("status", "pending")),
            reason=it.get("reason"),
        )
        for it in raw_items
        if isinstance(it, dict)
    ]

    u = run.user
    return AdminPayinRunRead(
        id=run.id,
        admin_id=run.admin_id,
        admin_email=run.admin.email if run.admin else snapshot.get("admin_email"),
        user_id=run.user_id,
        user_email=u.email if u else str(snapshot.get("user_email", "—")),
        user_full_name=(
            f"{u.first_name} {u.last_name}".strip()
            if u
            else str(snapshot.get("user_full_name", "—"))
        ),
        incoming_payment_id=run.incoming_payment_id,
        split_execution_id=run.split_execution_id,
        provider_env=run.provider_env,
        provider_ref=run.provider_ref,
        submitted_status=run.submitted_status,
        submitted_amount_kobo=run.submitted_amount_kobo,
        formatted_submitted_amount=format_kobo_as_ngn(run.submitted_amount_kobo),
        confirmed_amount_kobo=run.confirmed_amount_kobo,
        formatted_confirmed_amount=format_kobo_as_ngn(run.confirmed_amount_kobo),
        remaining_salary_kobo=remaining_kobo,
        formatted_remaining_salary=format_kobo_as_ngn(remaining_kobo),
        overall_result=run.overall_result,
        is_confirmed=(run.submitted_status == "confirmed"),
        rule_breakdown=breakdown,
        created_at=run.created_at,
    )


def execute_admin_payin(
    db: Session,
    *,
    admin: AdminUser,
    user_id: uuid.UUID,
    amount_kobo: int,
    simulated_status: str,
    sender_name: str,
    narration: str | None,
    settings: Settings,
    payment_provider: PaymentProvider,
    email_sender: EmailSender,
    ip_address: str | None = None,
) -> AdminPayinRunRead:
    """Execute a salary pay-in test via the exact provider webhook + split pipeline (14.5, 14.6)."""
    if settings.is_production and settings.payment_provider != "mock":
        raise AdminEnvironmentBlockedError(
            "Admin simulated salary pay-in testing is disabled in live production environments."
        )

    preview = preview_admin_payin(db, user_id=user_id, settings=settings)
    sa = preview.salary_account
    if not sa.account_number:
        raise AdminConflictError("Salary collection account number is missing.")

    provider_ref = f"adm_payin_{uuid.uuid4().hex[:14]}"
    payload = {
        "provider_ref": provider_ref,
        "account_number": sa.account_number,
        "amount_kobo": amount_kobo,
        "currency": sa.currency,
        "status": simulated_status,
        "sender_name": sender_name.strip() or "Admin Test Payroll",
        "sender_bank": "PaySplit Admin Sandbox",
        "narration": narration or f"Admin test salary pay-in by {admin.email}",
    }

    webhook_res = process_incoming_payment_webhook(
        db,
        payload=payload,
        signature=settings.mock_webhook_secret,
        payment_provider=payment_provider,
        settings=settings,
        email_sender=email_sender,
        is_admin_test=True,
        provider_env=settings.payment_provider,
    )

    payment = webhook_res.payment
    linked_exec = db.scalar(
        select(SplitExecution)
        .options(*_execution_load_options())
        .where(SplitExecution.source_payment_id == payment.id)
    )

    confirmed_amount_kobo = (
        payment.amount_kobo if payment.status == "confirmed" else 0
    )
    remaining_salary_kobo = webhook_res.balance.available_balance_kobo
    rule_breakdown_dicts: list[dict[str, Any]] = []

    if payment.status == "received":
        overall_result = "pending_confirmation"
    elif payment.status == "failed":
        overall_result = "failed"
    elif linked_exec is None:
        overall_result = "confirmed_no_active_rules"
    else:
        overall_result = f"confirmed_{linked_exec.status}"
        remaining_salary_kobo = linked_exec.remaining_salary_kobo
        ordered_items = sorted(
            linked_exec.items,
            key=lambda i: (i.priority, i.created_at, str(i.id)),
        )
        for item in ordered_items:
            rule_breakdown_dicts.append(
                {
                    "split_rule_id": str(item.split_rule_id)
                    if item.split_rule_id
                    else None,
                    "rule_name": item.rule_name_snapshot,
                    "destination_type": item.destination_type,
                    "destination_name": item.destination_name_snapshot,
                    "method": item.method,
                    "priority": item.priority,
                    "requested_amount_kobo": item.requested_amount_kobo,
                    "allocated_amount_kobo": item.actual_amount_kobo,
                    "status": item.status,
                    "reason": item.reason,
                }
            )

    run = AdminPayinRun(
        admin_id=admin.id,
        user_id=user_id,
        incoming_payment_id=payment.id,
        split_execution_id=linked_exec.id if linked_exec else None,
        provider_env=settings.payment_provider,
        provider_ref=payment.provider_ref,
        submitted_status=payment.status,
        submitted_amount_kobo=amount_kobo,
        confirmed_amount_kobo=confirmed_amount_kobo,
        overall_result=overall_result,
        result_snapshot={
            "admin_email": admin.email,
            "user_email": preview.user.email,
            "user_full_name": f"{preview.user.first_name} {preview.user.last_name}".strip(),
            "remaining_salary_kobo": remaining_salary_kobo,
            "rule_breakdown": rule_breakdown_dicts,
        },
    )
    db.add(run)
    record_admin_audit_log(
        db,
        admin=admin,
        action="admin_payin_test",
        target_type="user",
        target_id=str(user_id),
        summary=(
            f"Admin initiated {simulated_status} pay-in test of {format_kobo_as_ngn(amount_kobo)} "
            f"for {preview.user.email} ({overall_result})."
        ),
        metadata_json={
            "provider_ref": payment.provider_ref,
            "provider_env": settings.payment_provider,
            "submitted_status": payment.status,
            "confirmed_amount_kobo": confirmed_amount_kobo,
            "overall_result": overall_result,
        },
        ip_address=ip_address,
    )
    db.commit()

    loaded_run = db.scalar(
        select(AdminPayinRun)
        .options(selectinload(AdminPayinRun.admin), selectinload(AdminPayinRun.user))
        .where(AdminPayinRun.id == run.id)
    )
    return _serialize_payin_run(loaded_run or run)


def list_admin_payin_runs(
    db: Session,
    *,
    user_id: uuid.UUID | None = None,
    limit: int = 50,
) -> AdminPayinRunListResponse:
    stmt = (
        select(AdminPayinRun)
        .options(selectinload(AdminPayinRun.admin), selectinload(AdminPayinRun.user))
        .order_by(AdminPayinRun.created_at.desc())
    )
    if user_id is not None:
        stmt = stmt.where(AdminPayinRun.user_id == user_id)
    rows = list(db.scalars(stmt.limit(limit)).all())
    total_count = int(db.scalar(select(func.count(AdminPayinRun.id))) or 0)
    return AdminPayinRunListResponse(
        runs=[_serialize_payin_run(r) for r in rows],
        total_count=total_count,
    )


def get_admin_payin_run_detail(
    db: Session, *, run_id: uuid.UUID
) -> AdminPayinRunRead:
    run = db.scalar(
        select(AdminPayinRun)
        .options(selectinload(AdminPayinRun.admin), selectinload(AdminPayinRun.user))
        .where(AdminPayinRun.id == run_id)
    )
    if run is None:
        raise AdminNotFoundError("Admin pay-in run not found.")
    return _serialize_payin_run(run)


def list_admin_audit_logs(
    db: Session,
    *,
    action: str | None = None,
    limit: int = 100,
) -> AdminAuditLogListResponse:
    stmt = select(AdminAuditLog).order_by(AdminAuditLog.created_at.desc())
    if action and action.strip() and action.strip().lower() != "all":
        stmt = stmt.where(AdminAuditLog.action == action.strip())
    rows = list(db.scalars(stmt.limit(limit)).all())
    total_count = int(db.scalar(select(func.count(AdminAuditLog.id))) or 0)
    return AdminAuditLogListResponse(
        logs=[_serialize_audit_log(r) for r in rows],
        total_count=total_count,
    )
