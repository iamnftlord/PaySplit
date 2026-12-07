"""Salary account provisioning, incoming payment webhooks, and expected salary schedule (FR-07, FR-08)."""

from __future__ import annotations

import calendar
import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta, timezone, tzinfo
from typing import TYPE_CHECKING, Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

if TYPE_CHECKING:
    from app.services.email import EmailSender

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.core.config import Settings
from app.models.ledger import LedgerAccount
from app.models.salary import IncomingPayment, SalaryAccount
from app.models.user import User
from app.providers.exceptions import ProviderError
from app.providers.payment import (
    IncomingPaymentStatus,
    PaymentProvider,
    VirtualAccountRequest,
    VirtualAccountStatus,
)
from app.services.kyc import get_or_none_kyc_record, is_kyc_fully_approved
from app.services.ledger import (
    AccountBalance,
    LedgerEntryInput,
    create_ledger_account,
    format_kobo_as_ngn,
    get_account_balance,
    get_or_create_system_account,
    post_transaction,
    settle_pending_transaction,
)

logger = logging.getLogger(__name__)

def _resolve_lagos_tz() -> tzinfo:
    try:
        return ZoneInfo("Africa/Lagos")
    except ZoneInfoNotFoundError:
        # Nigeria (WAT) is permanently UTC+1 without daylight saving transitions.
        return timezone(timedelta(hours=1), name="WAT")


LAGOS_TZ = _resolve_lagos_tz()


class SalaryServiceError(Exception):
    """Base error for salary account and incoming payment domain logic."""


class SalaryProvisioningPreconditionError(SalaryServiceError):
    """Raised when attempting salary account provisioning without KYC approval."""


class SalaryAccountNotFoundError(SalaryServiceError):
    """Raised when an incoming payment targets an unknown or inactive salary account."""


class IncomingPaymentValidationError(SalaryServiceError):
    """Raised when an incoming payment conflicts with account configuration."""


@dataclass(frozen=True)
class IncomingPaymentWebhookResult:
    """Result returned by `process_incoming_payment_webhook`."""

    payment: IncomingPayment
    duplicate: bool
    status_changed: bool
    message: str
    balance: AccountBalance


def clamp_day_to_month(year: int, month: int, day: int) -> date:
    """Clamp day (1–31) to the last calendar day of `(year, month)` for short months."""
    last_day = calendar.monthrange(year, month)[1]
    return date(year, month, min(day, last_day))


def compute_next_expected_salary_date(
    expected_day: int,
    *,
    today: date | None = None,
) -> date:
    """Compute the next expected salary date, clamping 29–31 on shorter months."""
    if isinstance(expected_day, bool) or type(expected_day) is not int or not (1 <= expected_day <= 31):
        raise ValueError("expected_salary_day must be an integer between 1 and 31.")

    ref_date = today or datetime.now(LAGOS_TZ).date()
    this_month_date = clamp_day_to_month(ref_date.year, ref_date.month, expected_day)
    if this_month_date >= ref_date:
        return this_month_date

    if ref_date.month == 12:
        next_year, next_month = ref_date.year + 1, 1
    else:
        next_year, next_month = ref_date.year, ref_date.month + 1
    return clamp_day_to_month(next_year, next_month, expected_day)


def update_expected_salary_day(
    db: Session,
    *,
    user: User,
    expected_salary_day: int | None,
) -> User:
    """Save or clear user's expected monthly salary day without posting or splitting funds."""
    if expected_salary_day is not None and not (1 <= expected_salary_day <= 31):
        raise ValueError("expected_salary_day must be between 1 and 31.")

    user.expected_salary_day = expected_salary_day
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def has_confirmed_salary_in_month(
    db: Session,
    *,
    user_id: uuid.UUID,
    year: int,
    month: int,
) -> bool:
    """Return True if the user has at least one confirmed salary deposit in `(year, month)`."""
    last_day = calendar.monthrange(year, month)[1]
    start_dt = datetime(year, month, 1, 0, 0, 0, tzinfo=UTC)
    end_dt = datetime(year, month, last_day, 23, 59, 59, 999999, tzinfo=UTC)
    count = db.scalar(
        select(func.count(IncomingPayment.id)).where(
            IncomingPayment.user_id == user_id,
            IncomingPayment.status == "confirmed",
            IncomingPayment.occurred_at >= start_dt,
            IncomingPayment.occurred_at <= end_dt,
        )
    )
    return bool(count and count > 0)


def describe_expected_salary_schedule(
    db: Session,
    user: User,
    *,
    today: date | None = None,
) -> dict[str, Any]:
    """Build non-authoritative expected salary schedule metadata (FR-08)."""
    ref_date = today or datetime.now(LAGOS_TZ).date()
    expected_day = user.expected_salary_day
    confirmed_this_month = has_confirmed_salary_in_month(
        db, user_id=user.id, year=ref_date.year, month=ref_date.month
    )

    if expected_day is None:
        return {
            "expected_salary_day": None,
            "next_expected_date": None,
            "is_estimate": True,
            "triggers_split": False,
            "has_confirmed_salary_this_cycle": confirmed_this_month,
            "salary_awaited": not confirmed_this_month,
            "status_label": "Not configured",
            "awaited_notice": (
                "Set your expected monthly pay day (1–31) to track when salary is expected. "
                "Expected dates are estimates only and never trigger splits."
            ),
        }

    next_date = compute_next_expected_salary_date(expected_day, today=ref_date)
    this_month_target = clamp_day_to_month(ref_date.year, ref_date.month, expected_day)

    if confirmed_this_month:
        status_label = "Expected (Estimate)"
        awaited_notice = (
            "Confirmed salary has arrived for this month. Your next expected date is shown as an estimate only."
        )
    elif ref_date >= this_month_target:
        status_label = "Expected • Salary Awaited"
        awaited_notice = (
            "Your expected salary date has arrived, and salary is still awaited. "
            "No automatic split runs until a confirmed salary deposit settles."
        )
    else:
        status_label = "Expected • Awaited"
        awaited_notice = (
            "This expected date is an estimate only. PaySplit never triggers splits on an expected date—only after a confirmed deposit arrives."
        )

    return {
        "expected_salary_day": expected_day,
        "next_expected_date": next_date,
        "is_estimate": True,
        "triggers_split": False,
        "has_confirmed_salary_this_cycle": confirmed_this_month,
        "salary_awaited": not confirmed_this_month,
        "status_label": status_label,
        "awaited_notice": awaited_notice,
    }


def get_salary_account_by_user(db: Session, user_id: uuid.UUID) -> SalaryAccount | None:
    """Return the user's SalaryAccount if created."""
    return db.scalar(
        select(SalaryAccount).where(SalaryAccount.user_id == user_id)
    )


def list_recent_incoming_payments(
    db: Session, *, user_id: uuid.UUID, limit: int = 20
) -> list[IncomingPayment]:
    """Return recent incoming salary payments for the user ordered newest first."""
    return list(
        db.scalars(
            select(IncomingPayment)
            .where(IncomingPayment.user_id == user_id)
            .order_by(IncomingPayment.occurred_at.desc(), IncomingPayment.created_at.desc())
            .limit(limit)
        ).all()
    )


def provision_or_get_salary_account(
    db: Session,
    *,
    user: User,
    settings: Settings,
    payment_provider: PaymentProvider,
    force_retry: bool = False,
) -> SalaryAccount:
    """Provision a virtual salary collection account + ledger account after KYC approval."""
    kyc_record = get_or_none_kyc_record(db, user)
    if not is_kyc_fully_approved(user, kyc_record):
        raise SalaryProvisioningPreconditionError(
            "KYC approval is required before provisioning a virtual salary account."
        )

    account = db.scalar(
        select(SalaryAccount)
        .where(SalaryAccount.user_id == user.id)
        .with_for_update()
    )

    if account is not None and account.status == "active":
        return account
    if account is not None and account.status == "pending" and not force_retry:
        return account

    if account is None:
        ledger_acct: LedgerAccount = create_ledger_account(
            db,
            account_type="salary_account",
            name=f"{user.first_name} {user.last_name} Salary Account",
            user_id=user.id,
            currency="NGN",
            allow_negative=False,
            auto_commit=False,
        )
        account = SalaryAccount(
            user_id=user.id,
            ledger_account_id=ledger_acct.id,
            currency="NGN",
            status="pending",
            provider=settings.payment_provider,
        )
        db.add(account)
        db.flush()

    full_name = f"{user.first_name} {user.last_name}".strip()
    identity_ref = kyc_record.provider_reference if kyc_record else None

    try:
        result = payment_provider.create_virtual_account(
            VirtualAccountRequest(
                user_id=str(user.id),
                account_name=full_name,
                email=user.email,
                currency=account.currency,
                identity_reference=identity_ref,
            )
        )
    except ProviderError as exc:
        logger.warning(
            "Salary account provisioning error user_id=%s provider=%s: %s",
            user.id,
            settings.payment_provider,
            exc,
        )
        account.status = "failed"
        account.provider = settings.payment_provider
        account.failure_reason = str(exc)
        db.add(account)
        db.commit()
        db.refresh(account)
        return account

    account.provider = settings.payment_provider
    account.provider_ref = result.provider_ref
    account.currency = result.currency

    if result.status == VirtualAccountStatus.ACTIVE:
        account.status = "active"
        account.account_name = result.account_name
        account.account_number = result.account_number
        account.bank_name = result.bank_name
        account.bank_code = result.bank_code
        account.failure_reason = None
        account.provisioned_at = datetime.now(UTC)
    elif result.status == VirtualAccountStatus.PENDING:
        account.status = "pending"
        account.account_name = result.account_name or None
        account.account_number = result.account_number or None
        account.bank_name = result.bank_name or None
        account.bank_code = result.bank_code or None
        account.failure_reason = None
    else:
        account.status = "failed"
        account.failure_reason = (
            "Virtual account provisioning was declined or unavailable. Please retry."
        )

    db.add(account)
    db.commit()
    db.refresh(account)
    return account


def build_salary_account_next_step(account: SalaryAccount | None) -> str | None:
    """Return user-friendly status guidance for pending/failed/unprovisioned accounts."""
    if account is None:
        return "Provision your dedicated virtual salary account to receive salary deposits."
    if account.status == "pending":
        return "Your salary account provisioning is still in progress. Check again or retry shortly."
    if account.status == "failed":
        reason = account.failure_reason or "Provisioning did not complete."
        return f"Salary account provisioning failed: {reason} Retry provisioning."
    return None


def process_incoming_payment_webhook(
    db: Session,
    *,
    payload: dict[str, Any],
    signature: str | None,
    payment_provider: PaymentProvider,
    settings: Settings,
    email_sender: "EmailSender | None" = None,
    is_admin_test: bool = False,
    provider_env: str | None = None,
) -> IncomingPaymentWebhookResult:
    """Verify and process an incoming payment webhook idempotently via the double-entry ledger."""
    # Let ProviderAuthError / ProviderValidationError bubble to route handler for 401/400.
    event = payment_provider.parse_incoming_payment_event(payload, signature=signature)

    salary_account = db.scalar(
        select(SalaryAccount)
        .where(
            SalaryAccount.account_number == event.account_number,
            SalaryAccount.status == "active",
        )
        .with_for_update()
    )
    if salary_account is None:
        raise SalaryAccountNotFoundError(
            f"No active salary collection account found for account_number={event.account_number!r}."
        )

    if event.currency != salary_account.currency:
        raise IncomingPaymentValidationError(
            f"Payment currency ({event.currency}) does not match account currency ({salary_account.currency})."
        )

    existing = db.scalar(
        select(IncomingPayment)
        .options(selectinload(IncomingPayment.ledger_transaction))
        .where(IncomingPayment.provider_ref == event.provider_ref)
        .with_for_update()
    )

    if existing is not None:
        current_balance = get_account_balance(db, salary_account.ledger_account_id)
        if existing.status == event.status.value:
            return IncomingPaymentWebhookResult(
                payment=existing,
                duplicate=True,
                status_changed=False,
                message="Duplicate incoming payment webhook ignored.",
                balance=current_balance,
            )

        # Terminal states never regress (FR-07 / NFR out-of-order protection).
        if existing.status in {"confirmed", "failed"}:
            return IncomingPaymentWebhookResult(
                payment=existing,
                duplicate=True,
                status_changed=False,
                message=f"Incoming payment already finalized as '{existing.status}'; event ignored.",
                balance=current_balance,
            )

        # Existing status is 'received'; transition to 'confirmed' or 'failed'.
        if existing.ledger_transaction_id is None:
            raise IncomingPaymentValidationError(
                "Existing incoming payment is missing its ledger transaction reference."
            )

        if event.status == IncomingPaymentStatus.CONFIRMED:
            settle_pending_transaction(
                db,
                existing.ledger_transaction_id,
                outcome="successful",
                provider_reference=event.provider_ref,
                auto_commit=False,
            )
            existing.status = "confirmed"
            existing.confirmed_at = datetime.now(UTC)
            existing.raw_payload = event.raw_payload
            msg = "Incoming salary payment confirmed; funds are now available."
        else:
            settle_pending_transaction(
                db,
                existing.ledger_transaction_id,
                outcome="failed",
                provider_reference=event.provider_ref,
                auto_commit=False,
            )
            existing.status = "failed"
            existing.raw_payload = event.raw_payload
            msg = "Incoming salary payment marked as failed."

        db.add(existing)
        db.commit()
        db.refresh(existing)

        if event.status == IncomingPaymentStatus.CONFIRMED:
            try:
                from app.services.notifications import notify_salary_received

                sal_user = db.get(User, salary_account.user_id)
                if sal_user is not None:
                    notify_salary_received(
                        db,
                        user=sal_user,
                        payment=existing,
                        salary_account=salary_account,
                        email_sender=email_sender,
                    )
                    db.commit()
            except Exception:
                logger.exception("Non-fatal error dispatching salary received notification.")

            from app.services.split_engine import trigger_automatic_split_for_payment

            trigger_automatic_split_for_payment(
                db,
                incoming_payment=existing,
                payment_provider=payment_provider,
                email_sender=email_sender,
            )

        updated_balance = get_account_balance(db, salary_account.ledger_account_id)
        return IncomingPaymentWebhookResult(
            payment=existing,
            duplicate=False,
            status_changed=True,
            message=msg,
            balance=updated_balance,
        )

    # First time seeing this provider_ref: create ledger transaction + IncomingPayment atomically.
    inflow_clearing = get_or_create_system_account(
        db,
        name="External Salary Clearing",
        account_type="external",
        currency=event.currency,
        auto_commit=False,
    )

    tx_status_map = {
        IncomingPaymentStatus.RECEIVED: "pending",
        IncomingPaymentStatus.CONFIRMED: "successful",
        IncomingPaymentStatus.FAILED: "failed",
    }
    tx_status = tx_status_map[event.status]

    tx = post_transaction(
        db,
        entries=[
            LedgerEntryInput(inflow_clearing.id, "debit", event.amount_kobo, event.currency),
            LedgerEntryInput(
                salary_account.ledger_account_id, "credit", event.amount_kobo, event.currency
            ),
        ],
        transaction_type="salary_receipt",
        idempotency_key=f"incoming_payment:{event.provider_ref}",
        status=tx_status,  # type: ignore[arg-type]
        user_id=salary_account.user_id,
        description=event.narration or "Salary payment received",
        provider_reference=event.provider_ref,
        metadata_json={
            "sender_name": event.sender_name,
            "sender_bank": event.sender_bank,
            "account_number": event.account_number,
            "is_admin_test": is_admin_test,
            "provider_env": provider_env or settings.payment_provider,
        },
        auto_commit=False,
    )

    now = datetime.now(UTC)
    payment = IncomingPayment(
        user_id=salary_account.user_id,
        salary_account_id=salary_account.id,
        provider=settings.payment_provider,
        provider_ref=event.provider_ref,
        ledger_transaction_id=tx.id,
        amount_kobo=event.amount_kobo,
        currency=event.currency,
        status=event.status.value,
        narration=event.narration,
        sender_name=event.sender_name,
        sender_bank=event.sender_bank,
        is_admin_test=is_admin_test,
        provider_env=provider_env or settings.payment_provider,
        occurred_at=event.occurred_at,
        confirmed_at=now if event.status == IncomingPaymentStatus.CONFIRMED else None,
        raw_payload=event.raw_payload,
    )

    try:
        with db.begin_nested():
            db.add(payment)
            db.flush()
    except IntegrityError:
        concurrent_existing = db.scalar(
            select(IncomingPayment).where(IncomingPayment.provider_ref == event.provider_ref)
        )
        if concurrent_existing is not None:
            current_balance = get_account_balance(db, salary_account.ledger_account_id)
            return IncomingPaymentWebhookResult(
                payment=concurrent_existing,
                duplicate=True,
                status_changed=False,
                message="Duplicate incoming payment webhook ignored.",
                balance=current_balance,
            )
        raise

    db.commit()
    db.refresh(payment)

    if event.status == IncomingPaymentStatus.CONFIRMED:
        try:
            from app.services.notifications import notify_salary_received

            sal_user = db.get(User, salary_account.user_id)
            if sal_user is not None:
                notify_salary_received(
                    db,
                    user=sal_user,
                    payment=payment,
                    salary_account=salary_account,
                    email_sender=email_sender,
                )
                db.commit()
        except Exception:
            logger.exception("Non-fatal error dispatching salary received notification.")

        from app.services.split_engine import trigger_automatic_split_for_payment

        trigger_automatic_split_for_payment(
            db,
            incoming_payment=payment,
            payment_provider=payment_provider,
            email_sender=email_sender,
        )

    balance = get_account_balance(db, salary_account.ledger_account_id)

    if event.status == IncomingPaymentStatus.RECEIVED:
        message = (
            "Incoming salary payment recorded as pending confirmation. "
            "Funds will become available once confirmed."
        )
    elif event.status == IncomingPaymentStatus.CONFIRMED:
        message = "Incoming salary payment confirmed and credited to salary account."
    else:
        message = "Incoming salary payment recorded as failed."

    return IncomingPaymentWebhookResult(
        payment=payment,
        duplicate=False,
        status_changed=True,
        message=message,
        balance=balance,
    )


def format_payment_read(payment: IncomingPayment) -> dict[str, Any]:
    """Convert an `IncomingPayment` ORM row into a dict suitable for `IncomingPaymentRead`."""
    return {
        "id": payment.id,
        "provider": payment.provider,
        "provider_ref": payment.provider_ref,
        "ledger_transaction_id": payment.ledger_transaction_id,
        "amount_kobo": payment.amount_kobo,
        "formatted_amount": format_kobo_as_ngn(payment.amount_kobo),
        "currency": payment.currency,
        "status": payment.status,
        "narration": payment.narration,
        "sender_name": payment.sender_name,
        "sender_bank": payment.sender_bank,
        "occurred_at": payment.occurred_at,
        "confirmed_at": payment.confirmed_at,
        "created_at": payment.created_at,
    }


def format_balance_summary(balance: AccountBalance) -> dict[str, Any]:
    """Convert `AccountBalance` into a dict matching `SalaryAccountBalanceSummary`."""
    return {
        "account_id": balance.account_id,
        "currency": balance.currency,
        "available_balance_kobo": balance.available_balance_kobo,
        "settled_balance_kobo": balance.settled_balance_kobo,
        "pending_inflow_kobo": balance.pending_inflow_kobo,
        "pending_outflow_kobo": balance.pending_outflow_kobo,
        "formatted_available_balance": format_kobo_as_ngn(balance.available_balance_kobo),
        "formatted_pending_inflow": format_kobo_as_ngn(balance.pending_inflow_kobo),
    }
