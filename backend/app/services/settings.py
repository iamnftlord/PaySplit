"""Customer account settings, sensitive change re-authentication, and closure service (FR-25)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.countries import PhoneValidationError, validate_and_normalize_phone
from app.core.security import hash_password, validate_password_strength, verify_password
from app.models.ledger import LedgerTransaction
from app.models.salary import SalaryAccount
from app.models.split_execution import SplitExecution
from app.models.split_rule import SplitRule
from app.models.user import User
from app.models.wallet import Wallet
from app.schemas.salary import ExpectedSalaryScheduleResponse, SalaryAccountRead
from app.schemas.settings import AccountSettingsOverviewResponse, SettingsUserProfileRead
from app.services.email import EmailSender
from app.services.kyc import build_kyc_status_response, get_or_none_kyc_record
from app.services.ledger import format_kobo_as_ngn, get_account_balance
from app.services.notifications import mask_account_number, notify_security_event
from app.services.profile import build_onboarding_status
from app.services.salary import describe_expected_salary_schedule, get_salary_account_by_user
from app.services.wallets import list_wallets

CLOSURE_POLICY_NOTES: list[str] = [
    "All Wallet balances and your Salary Account balance must be ₦0.00 before closing your account.",
    "Any pending or in-progress transfers and split executions must reach a final settled state first.",
    "Closing your account disables login and pauses all active split rules immediately.",
    "Historical double-entry ledger records, KYC audit history, and transaction statements are retained for regulatory compliance.",
]


class SettingsError(Exception):
    """Base error for account settings operations."""


class SettingsValidationError(SettingsError):
    """Raised when profile input or password validation fails."""


class ReauthenticationRequiredError(SettingsError):
    """Raised when a sensitive operation lacks valid current-password verification."""


class AccountClosureBlockedError(SettingsError):
    """Raised when open balances or pending financial activity block account closure."""


def _evaluate_closure_eligibility(
    db: Session,
    *,
    user: User,
) -> tuple[bool, str | None]:
    """Return `(can_close, blocked_reason)` enforcing financial & compliance guards."""
    if not user.is_active:
        return False, "Account is already closed."

    pending_tx_count = (
        db.query(LedgerTransaction)
        .filter(
            LedgerTransaction.user_id == user.id,
            LedgerTransaction.status == "pending",
        )
        .count()
    )
    if pending_tx_count > 0:
        return (
            False,
            "Account cannot be closed while transactions are still pending confirmation.",
        )

    pending_exec_count = (
        db.query(SplitExecution)
        .filter(
            SplitExecution.user_id == user.id,
            SplitExecution.status.in_(("processing", "pending")),
        )
        .count()
    )
    if pending_exec_count > 0:
        return (
            False,
            "Account cannot be closed while a split execution run is still processing.",
        )

    salary_account: SalaryAccount | None = get_salary_account_by_user(db, user.id)
    if salary_account is not None and salary_account.ledger_account_id is not None:
        bal = get_account_balance(db, salary_account.ledger_account_id)
        if bal.settled_balance_kobo != 0 or bal.pending_inflow_kobo != 0 or bal.pending_outflow_kobo != 0:
            return (
                False,
                f"Salary Account balance must be ₦0.00 before closing (current: {format_kobo_as_ngn(bal.settled_balance_kobo)}).",
            )

    wallets = list(db.scalars(select(Wallet).where(Wallet.user_id == user.id)).all())
    for wallet in wallets:
        wbal = get_account_balance(db, wallet.ledger_account_id)
        if wbal.settled_balance_kobo != 0 or wbal.pending_inflow_kobo != 0 or wbal.pending_outflow_kobo != 0:
            return (
                False,
                f"Wallet '{wallet.name}' must have a ₦0.00 balance before account closure.",
            )

    return True, None


def get_account_settings_overview(
    db: Session,
    *,
    user: User,
    settings: Settings,
) -> AccountSettingsOverviewResponse:
    """Return full Settings snapshot: profile, KYC, salary account, schedule, closure eligibility."""
    kyc_record = get_or_none_kyc_record(db, user)
    kyc_res = build_kyc_status_response(
        user, kyc_record, active_provider=settings.kyc_provider
    )
    onboarding = build_onboarding_status(
        user,
        kyc_status=kyc_record.status if kyc_record is not None else "not_started",
    )
    salary_account = get_salary_account_by_user(db, user.id)
    expected_salary = ExpectedSalaryScheduleResponse(
        **describe_expected_salary_schedule(db, user)
    )
    wallets_resp = list_wallets(db, user=user)
    can_close, close_blocked = _evaluate_closure_eligibility(db, user=user)

    return AccountSettingsOverviewResponse(
        user=SettingsUserProfileRead(
            id=user.id,
            first_name=user.first_name,
            last_name=user.last_name,
            email=user.email,
            email_verified=user.email_verified,
            country=user.country,
            phone_number=user.phone_number,
            profile_completed=user.profile_completed,
            expected_salary_day=user.expected_salary_day,
            employer_name=user.employer_name,
            monthly_salary_baseline_kobo=user.monthly_salary_baseline_kobo,
            salary_currency=user.salary_currency or "NGN",
            profile_photo_data_url=user.profile_photo_data_url,
            password_updated_at=user.password_updated_at,
            is_active=user.is_active,
            created_at=user.created_at,
        ),
        onboarding=onboarding,
        kyc=kyc_res,
        salary_account=SalaryAccountRead.model_validate(salary_account)
        if salary_account
        else None,
        masked_salary_account_number=mask_account_number(
            salary_account.account_number
        )
        if salary_account
        else None,
        expected_salary=expected_salary,
        wallets=wallets_resp.wallets,
        can_close_account=can_close,
        close_account_blocked_reason=close_blocked,
        closure_policy_notes=list(CLOSURE_POLICY_NOTES),
    )


def update_account_profile(
    db: Session,
    *,
    user: User,
    first_name: str | None,
    last_name: str | None,
    country: str | None,
    phone_number: str | None,
    expected_salary_day: int | None,
    expected_salary_day_provided: bool,
    employer_name: str | None = None,
    employer_name_provided: bool = False,
    monthly_salary_baseline_kobo: int | None = None,
    monthly_salary_baseline_provided: bool = False,
    salary_currency: str | None = None,
    salary_currency_provided: bool = False,
    profile_photo_data_url: str | None = None,
    profile_photo_provided: bool = False,
    current_password: str | None,
    settings: Settings,
    email_sender: EmailSender | None = None,
) -> AccountSettingsOverviewResponse:
    """Update profile fields; require password re-auth when changing sensitive contact details."""
    normalized_country = user.country
    normalized_phone = user.phone_number

    contact_changed = False
    if country is not None or phone_number is not None:
        resolved_country_code = country or user.country
        resolved_phone_raw = phone_number or user.phone_number
        if not resolved_country_code or not resolved_phone_raw:
            raise SettingsValidationError(
                "Both country and phone number must be provided together."
            )
        try:
            normalized_country, normalized_phone = validate_and_normalize_phone(
                resolved_country_code, resolved_phone_raw
            )
        except PhoneValidationError as exc:
            raise SettingsValidationError(str(exc)) from exc

        if user.profile_completed and (
            normalized_country != user.country or normalized_phone != user.phone_number
        ):
            contact_changed = True

    if contact_changed:
        if not current_password or not verify_password(
            current_password, user.password_hash
        ):
            raise ReauthenticationRequiredError(
                "Current password is required to change your verified country or phone number."
            )

    if first_name is not None:
        cleaned_first = first_name.strip()[:100]
        if not cleaned_first:
            raise SettingsValidationError("First name cannot be empty.")
        user.first_name = cleaned_first
    if last_name is not None:
        cleaned_last = last_name.strip()[:100]
        if not cleaned_last:
            raise SettingsValidationError("Last name cannot be empty.")
        user.last_name = cleaned_last
    if country is not None or phone_number is not None:
        user.country = normalized_country
        user.phone_number = normalized_phone
        if user.profile_completed_at is None:
            user.profile_completed_at = datetime.now(UTC)

    if expected_salary_day_provided:
        if expected_salary_day is not None and not (1 <= expected_salary_day <= 31):
            raise SettingsValidationError("Expected salary day must be between 1 and 31.")
        user.expected_salary_day = expected_salary_day

    if employer_name_provided:
        user.employer_name = employer_name.strip()[:120] if employer_name and employer_name.strip() else None

    if monthly_salary_baseline_provided:
        if monthly_salary_baseline_kobo is not None and monthly_salary_baseline_kobo < 0:
            raise SettingsValidationError("Monthly salary amount cannot be negative.")
        user.monthly_salary_baseline_kobo = monthly_salary_baseline_kobo

    if salary_currency_provided and salary_currency:
        user.salary_currency = salary_currency.strip().upper()

    if profile_photo_provided:
        user.profile_photo_data_url = profile_photo_data_url

    db.add(user)

    if contact_changed:
        notify_security_event(
            db,
            user=user,
            dedupe_key=f"sec_contact:{user.id}:{uuid.uuid4()}",
            title="Contact Information Updated",
            summary="Your registered country or mobile number on PaySplit was updated after password verification.",
            email_sender=email_sender,
        )

    db.commit()
    db.refresh(user)
    return get_account_settings_overview(db, user=user, settings=settings)


def change_user_password(
    db: Session,
    *,
    user: User,
    current_password: str,
    new_password: str,
    confirm_password: str,
    email_sender: EmailSender | None = None,
) -> str:
    """Verify current password, enforce complexity policy, rotate hash, and send security alert."""
    if not verify_password(current_password, user.password_hash):
        raise ReauthenticationRequiredError("Current password is incorrect.")

    if new_password != confirm_password:
        raise SettingsValidationError("New password and confirm password must match.")

    if new_password == current_password:
        raise SettingsValidationError(
            "New password must be different from your current password."
        )

    policy_errors = validate_password_strength(new_password)
    if policy_errors:
        raise SettingsValidationError(" ".join(policy_errors))

    user.password_hash = hash_password(new_password)
    user.password_updated_at = datetime.now(UTC)
    db.add(user)

    notify_security_event(
        db,
        user=user,
        dedupe_key=f"sec_pwd:{user.id}:{uuid.uuid4()}",
        title="Password Changed",
        summary="Your PaySplit account password was successfully changed.",
        email_sender=email_sender,
    )

    db.commit()
    return "Password updated successfully."


def close_user_account(
    db: Session,
    *,
    user: User,
    current_password: str,
    confirmation_text: str,
    email_sender: EmailSender | None = None,
) -> str:
    """Close customer account after password re-auth, balance checks, and ledger preservation."""
    if not verify_password(current_password, user.password_hash):
        raise ReauthenticationRequiredError(
            "Incorrect password. Re-authentication failed."
        )

    if confirmation_text.strip().upper() != "CLOSE ACCOUNT":
        raise SettingsValidationError(
            'Type "CLOSE ACCOUNT" exactly to confirm account closure.'
        )

    can_close, blocked_reason = _evaluate_closure_eligibility(db, user=user)
    if not can_close:
        raise AccountClosureBlockedError(
            blocked_reason or "Account closure is blocked by open balances or pending transfers."
        )

    # Pause active split rules automatically while preserving ledger & audit history
    active_rules = list(
        db.scalars(
            select(SplitRule).where(
                SplitRule.user_id == user.id,
                SplitRule.is_deleted.is_(False),
                SplitRule.status == "active",
            )
        ).all()
    )
    for rule in active_rules:
        rule.status = "paused"
        db.add(rule)

    user.is_active = False
    user.closed_at = datetime.now(UTC)
    db.add(user)

    notify_security_event(
        db,
        user=user,
        dedupe_key=f"sec_close:{user.id}",
        title="Account Closed",
        summary=(
            "Your PaySplit account has been closed upon your request. "
            "Historical financial statements remain preserved for regulatory record-keeping."
        ),
        email_sender=email_sender,
    )

    db.commit()
    return "Your PaySplit account has been closed and financial records preserved."
