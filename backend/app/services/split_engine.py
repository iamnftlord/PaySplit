"""Split Execution Engine: automatic triggers, manual Run Now, ledger moves, reconciliation & retries."""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from app.services.email import EmailSender

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.models.beneficiary import Beneficiary
from app.models.ledger import LedgerTransaction
from app.models.salary import IncomingPayment, SalaryAccount
from app.models.split_execution import (
    VALID_SPLIT_EXECUTION_STATUSES,
    VALID_SPLIT_TRIGGERS,
    SplitExecution,
    SplitExecutionItem,
    SplitTriggerType,
)
from app.models.split_rule import SplitRule
from app.models.user import User
from app.models.wallet import Wallet
from app.providers import (
    PaymentProvider,
    ProviderError,
    ProviderNotFoundError,
    ProviderUnavailableError,
    ProviderValidationError,
    TransferRequest,
    TransferStatus,
)
from app.schemas.split_execution import (
    RunNowConfirmResponse,
    RunNowPreviewItem,
    RunNowPreviewResponse,
    SplitExecutionItemRead,
    SplitExecutionListResponse,
    SplitExecutionRead,
    SplitExecutionSourcePaymentSummary,
)
from app.schemas.split_rule import format_percentage_from_bps
from app.services.beneficiaries import mask_account_number
from app.services.kyc import get_or_none_kyc_record, is_kyc_fully_approved
from app.services.ledger import (
    InsufficientFundsError,
    LedgerEntryInput,
    format_kobo_as_ngn,
    get_account_balance,
    get_or_create_system_account,
    post_transaction,
    reverse_transaction,
    settle_pending_transaction,
)
from app.providers.paystack import normalize_paystack_reference
from app.services.split_planner import (
    PlannableRule,
    SplitPlan,
    compute_execution_status,
    plan_split,
)

logger = logging.getLogger(__name__)


class SplitExecutionError(Exception):
    """Base domain exception for split execution operations."""


class SplitExecutionNotFoundError(SplitExecutionError):
    """Raised when an execution or item does not exist."""


class SplitExecutionOwnershipError(SplitExecutionError):
    """Raised when accessing another user's split execution."""


class SplitExecutionConflictError(SplitExecutionError):
    """Raised on illegal state transitions, insufficient funds, or duplicate-run guards."""


class SplitExecutionPreconditionError(SplitExecutionError):
    """Raised when KYC or active salary account preconditions are unmet."""


class SplitExecutionValidationError(SplitExecutionError):
    """Raised on invalid split execution query parameters."""


def _generate_execution_ref() -> str:
    return f"PS-SPLIT-{uuid.uuid4().hex[:14].upper()}"


def _to_plannable_rule(rule: SplitRule) -> PlannableRule | None:
    dest_id = rule.wallet_id if rule.destination_type == "wallet" else rule.beneficiary_id
    if dest_id is None:
        return None
    return PlannableRule(
        rule_id=rule.id,
        name=rule.name,
        destination_type=rule.destination_type,  # type: ignore[arg-type]
        destination_id=dest_id,
        method=rule.method,  # type: ignore[arg-type]
        value=rule.value,
        priority=rule.priority,
        created_at=rule.created_at,
    )


def _snapshot_destination(
    db: Session, rule: PlannableRule
) -> tuple[str, str | None, bool, str | None]:
    """Return `(dest_name, dest_detail, available, unavailable_reason)` for snapshot & checks."""
    if rule.destination_type == "wallet":
        wallet = db.get(Wallet, rule.destination_id)
        if wallet is None:
            return ("Deleted Wallet", None, False, "Destination wallet no longer exists.")
        return (wallet.name, wallet.category, True, None)

    ben = db.get(Beneficiary, rule.destination_id)
    if ben is None or ben.is_deleted:
        name = ben.name if ben else "Removed Beneficiary"
        return (name, None, False, "Destination beneficiary was removed.")
    masked, _ = mask_account_number(ben.account_number)
    return (ben.name, f"{ben.bank_name} • {masked}", True, None)


def _serialize_item(item: SplitExecutionItem) -> SplitExecutionItemRead:
    linked_tx = item.ledger_transaction
    if item.method == "fixed":
        formatted_rule_val = format_kobo_as_ngn(item.value)
    else:
        formatted_rule_val = f"{format_percentage_from_bps(item.value)}%"

    return SplitExecutionItemRead(
        id=item.id,
        split_rule_id=item.split_rule_id,
        rule_name=item.rule_name_snapshot,
        destination_type=item.destination_type,  # type: ignore[arg-type]
        wallet_id=item.wallet_id,
        beneficiary_id=item.beneficiary_id,
        destination_name=item.destination_name_snapshot,
        destination_detail=item.destination_detail_snapshot,
        method=item.method,  # type: ignore[arg-type]
        formatted_rule_value=formatted_rule_val,
        priority=item.priority,
        requested_amount_kobo=item.requested_amount_kobo,
        formatted_requested_amount=format_kobo_as_ngn(item.requested_amount_kobo),
        actual_amount_kobo=item.actual_amount_kobo,
        formatted_actual_amount=format_kobo_as_ngn(item.actual_amount_kobo),
        available_at_evaluation_kobo=item.available_at_evaluation_kobo,
        status=item.status,  # type: ignore[arg-type]
        reason=item.reason,
        ledger_transaction_id=item.ledger_transaction_id,
        transaction_reference=linked_tx.reference if linked_tx is not None else None,
        transaction_status=linked_tx.status if linked_tx is not None else None,
        receipt_available=bool(
            item.status == "successful" and item.ledger_transaction_id is not None
        ),
        provider_ref=item.provider_ref,
        retry_count=item.retry_count,
        last_attempt_at=item.last_attempt_at,
        attempt_history=list(item.attempt_history or []),
        created_at=item.created_at,
    )


def _serialize_execution(execution: SplitExecution) -> SplitExecutionRead:
    ordered_items = sorted(
        execution.items,
        key=lambda i: (i.priority, i.created_at, str(i.id)),
    )
    src = execution.source_payment
    source_summary = (
        SplitExecutionSourcePaymentSummary(
            id=src.id,
            provider_ref=src.provider_ref,
            amount_kobo=src.amount_kobo,
            formatted_amount=format_kobo_as_ngn(src.amount_kobo),
            sender_name=src.sender_name,
            sender_bank=src.sender_bank,
            occurred_at=src.occurred_at,
        )
        if src is not None
        else None
    )
    return SplitExecutionRead(
        id=execution.id,
        execution_ref=execution.execution_ref,
        source_payment_id=execution.source_payment_id,
        source_payment=source_summary,
        trigger_type=execution.trigger_type,  # type: ignore[arg-type]
        status=execution.status,  # type: ignore[arg-type]
        currency=execution.currency,
        salary_amount_kobo=execution.salary_amount_kobo,
        formatted_salary_amount=format_kobo_as_ngn(execution.salary_amount_kobo),
        available_before_kobo=execution.available_before_kobo,
        formatted_available_before=format_kobo_as_ngn(execution.available_before_kobo),
        total_wallet_allocated_kobo=execution.total_wallet_allocated_kobo,
        formatted_total_wallet_allocated=format_kobo_as_ngn(
            execution.total_wallet_allocated_kobo
        ),
        total_beneficiary_allocated_kobo=execution.total_beneficiary_allocated_kobo,
        formatted_total_beneficiary_allocated=format_kobo_as_ngn(
            execution.total_beneficiary_allocated_kobo
        ),
        total_pending_kobo=execution.total_pending_kobo,
        formatted_total_pending=format_kobo_as_ngn(execution.total_pending_kobo),
        remaining_salary_kobo=execution.remaining_salary_kobo,
        formatted_remaining_salary=format_kobo_as_ngn(execution.remaining_salary_kobo),
        started_at=execution.started_at,
        completed_at=execution.completed_at,
        created_at=execution.created_at,
        items=[_serialize_item(item) for item in ordered_items],
    )


def _append_attempt(
    item: SplitExecutionItem,
    *,
    attempt: int,
    action: str,
    attempt_idempotency_key: str,
    outcome: str,
    provider_ref: str | None = None,
    reason: str | None = None,
) -> None:
    history = list(item.attempt_history or [])
    history.append(
        {
            "attempt": attempt,
            "action": action,
            "attempt_idempotency_key": attempt_idempotency_key,
            "outcome": outcome,
            "provider_ref": provider_ref,
            "reason": reason,
            "timestamp": datetime.now(UTC).isoformat(),
        }
    )
    item.attempt_history = history
    item.last_attempt_at = datetime.now(UTC)


def _execute_wallet_item(
    db: Session,
    *,
    execution: SplitExecution,
    item: SplitExecutionItem,
    salary_account: SalaryAccount,
) -> None:
    amount = item.requested_amount_kobo
    wallet = db.get(Wallet, item.wallet_id) if item.wallet_id else None
    if wallet is None:
        item.status = "failed"
        item.actual_amount_kobo = 0
        item.reason = "Destination wallet no longer exists."
        _append_attempt(
            item,
            attempt=item.retry_count + 1,
            action="wallet_allocation",
            attempt_idempotency_key=f"split_item:{item.id}:attempt:{item.retry_count + 1}",
            outcome="failed",
            reason=item.reason,
        )
        return

    attempt_key = f"split_item:{item.id}:tx"
    try:
        tx = post_transaction(
            db,
            entries=[
                LedgerEntryInput(
                    account_id=salary_account.ledger_account_id,
                    direction="debit",
                    amount_kobo=amount,
                    currency=execution.currency,
                ),
                LedgerEntryInput(
                    account_id=wallet.ledger_account_id,
                    direction="credit",
                    amount_kobo=amount,
                    currency=execution.currency,
                ),
            ],
            transaction_type="wallet_allocation",
            idempotency_key=attempt_key,
            status="successful",
            user_id=execution.user_id,
            description=f"Split allocation to {item.destination_name_snapshot}",
            metadata_json={
                "split_execution_id": str(execution.id),
                "split_rule_id": str(item.split_rule_id) if item.split_rule_id else None,
                "wallet_id": str(wallet.id),
            },
            auto_commit=False,
        )
        item.ledger_transaction_id = tx.id
        item.status = "successful"
        item.actual_amount_kobo = amount
        item.reason = None
        _append_attempt(
            item,
            attempt=1,
            action="wallet_allocation",
            attempt_idempotency_key=attempt_key,
            outcome="successful",
        )
    except InsufficientFundsError as exc:
        item.status = "skipped"
        item.actual_amount_kobo = 0
        item.reason = f"Skipped — Insufficient Funds ({exc})"
        _append_attempt(
            item,
            attempt=1,
            action="wallet_allocation",
            attempt_idempotency_key=attempt_key,
            outcome="skipped",
            reason=item.reason,
        )


def _execute_beneficiary_item(
    db: Session,
    *,
    execution: SplitExecution,
    item: SplitExecutionItem,
    salary_account: SalaryAccount,
    payment_provider: PaymentProvider,
    tx_idempotency_key: str,
    attempt_idempotency_key: str,
) -> None:
    amount = item.requested_amount_kobo
    ben = db.get(Beneficiary, item.beneficiary_id) if item.beneficiary_id else None
    if ben is None or ben.is_deleted:
        item.status = "failed"
        item.actual_amount_kobo = 0
        item.reason = "Destination beneficiary was removed before payout."
        _append_attempt(
            item,
            attempt=item.retry_count + 1,
            action="beneficiary_transfer",
            attempt_idempotency_key=attempt_idempotency_key,
            outcome="failed",
            reason=item.reason,
        )
        return

    external_clearing = get_or_create_system_account(
        db,
        name="External Beneficiary Clearing",
        account_type="external",
        currency=execution.currency,
        auto_commit=False,
    )

    try:
        tx = post_transaction(
            db,
            entries=[
                LedgerEntryInput(
                    account_id=salary_account.ledger_account_id,
                    direction="debit",
                    amount_kobo=amount,
                    currency=execution.currency,
                ),
                LedgerEntryInput(
                    account_id=external_clearing.id,
                    direction="credit",
                    amount_kobo=amount,
                    currency=execution.currency,
                ),
            ],
            transaction_type="beneficiary_transfer",
            idempotency_key=tx_idempotency_key,
            status="pending",
            user_id=execution.user_id,
            description=ben.narration or f"Split transfer to {ben.name}",
            metadata_json={
                "split_execution_id": str(execution.id),
                "split_rule_id": str(item.split_rule_id) if item.split_rule_id else None,
                "beneficiary_id": str(ben.id),
            },
            auto_commit=False,
        )
    except InsufficientFundsError as exc:
        item.status = "skipped"
        item.actual_amount_kobo = 0
        item.reason = f"Skipped — Insufficient Funds ({exc})"
        _append_attempt(
            item,
            attempt=item.retry_count + 1,
            action="beneficiary_transfer",
            attempt_idempotency_key=attempt_idempotency_key,
            outcome="skipped",
            reason=item.reason,
        )
        return

    item.ledger_transaction_id = tx.id
    attempt_no = item.retry_count + 1

    try:
        transfer_res = payment_provider.initiate_transfer(
            TransferRequest(
                idempotency_key=attempt_idempotency_key,
                source_account_ref=salary_account.account_number or str(salary_account.id),
                destination_bank_code=ben.bank_code,
                destination_account_number=ben.account_number,
                destination_account_name=ben.account_name,
                amount_kobo=amount,
                currency=execution.currency,
                narration=ben.narration or item.rule_name_snapshot,
            )
        )
    except (ProviderValidationError, ProviderNotFoundError) as exc:
        settle_pending_transaction(db, tx.id, outcome="failed", auto_commit=False)
        item.status = "failed"
        item.actual_amount_kobo = 0
        item.reason = str(exc)
        _append_attempt(
            item,
            attempt=attempt_no,
            action="beneficiary_transfer",
            attempt_idempotency_key=attempt_idempotency_key,
            outcome="failed",
            reason=item.reason,
        )
        return
    except (ProviderUnavailableError, ProviderError) as exc:
        # Provider timeout or uncertain outcome: KEEP pending ledger hold locked; do NOT free funds!
        item.status = "pending"
        item.actual_amount_kobo = 0
        item.reason = (
            f"Provider status uncertain ({exc}). Funds remain held pending reconciliation."
        )
        _append_attempt(
            item,
            attempt=attempt_no,
            action="beneficiary_transfer",
            attempt_idempotency_key=attempt_idempotency_key,
            outcome="pending",
            reason=item.reason,
        )
        return

    item.provider_ref = transfer_res.provider_ref
    if transfer_res.status == TransferStatus.SUCCESSFUL:
        settle_pending_transaction(
            db,
            tx.id,
            outcome="successful",
            provider_reference=transfer_res.provider_ref,
            auto_commit=False,
        )
        item.status = "successful"
        item.actual_amount_kobo = amount
        item.reason = None
        _append_attempt(
            item,
            attempt=attempt_no,
            action="beneficiary_transfer",
            attempt_idempotency_key=attempt_idempotency_key,
            outcome="successful",
            provider_ref=transfer_res.provider_ref,
        )
    elif transfer_res.status == TransferStatus.FAILED:
        settle_pending_transaction(
            db,
            tx.id,
            outcome="failed",
            provider_reference=transfer_res.provider_ref,
            auto_commit=False,
        )
        item.status = "failed"
        item.actual_amount_kobo = 0
        item.reason = transfer_res.failure_reason or "External transfer failed."
        _append_attempt(
            item,
            attempt=attempt_no,
            action="beneficiary_transfer",
            attempt_idempotency_key=attempt_idempotency_key,
            outcome="failed",
            provider_ref=transfer_res.provider_ref,
            reason=item.reason,
        )
    else:
        # TransferStatus.PENDING: hold remains locked on ledger until reconciled.
        item.status = "pending"
        item.actual_amount_kobo = 0
        item.reason = "Transfer is awaiting provider confirmation; funds remain held."
        _append_attempt(
            item,
            attempt=attempt_no,
            action="beneficiary_transfer",
            attempt_idempotency_key=attempt_idempotency_key,
            outcome="pending",
            provider_ref=transfer_res.provider_ref,
            reason=item.reason,
        )


def _refresh_execution_aggregates(
    db: Session,
    *,
    execution: SplitExecution,
    salary_account: SalaryAccount,
) -> None:
    wallet_total = sum(
        i.actual_amount_kobo
        for i in execution.items
        if i.destination_type == "wallet" and i.status == "successful"
    )
    beneficiary_total = sum(
        i.actual_amount_kobo
        for i in execution.items
        if i.destination_type == "beneficiary" and i.status == "successful"
    )
    pending_total = sum(
        i.requested_amount_kobo for i in execution.items if i.status == "pending"
    )
    balance = get_account_balance(db, salary_account.ledger_account_id)
    overall_status = compute_execution_status([i.status for i in execution.items])

    execution.total_wallet_allocated_kobo = wallet_total
    execution.total_beneficiary_allocated_kobo = beneficiary_total
    execution.total_pending_kobo = pending_total
    execution.remaining_salary_kobo = balance.available_balance_kobo
    execution.status = overall_status
    execution.completed_at = (
        None if overall_status == "pending" else (execution.completed_at or datetime.now(UTC))
    )


def _dispatch_execution_item_notifications(
    db: Session,
    *,
    execution: SplitExecution,
    email_sender: "EmailSender | None",
) -> None:
    """Emit deduplicated receipt and failed-transfer alerts after ledger state commits."""
    try:
        from app.services.notifications import (
            notify_disbursement_receipt,
            notify_failed_transfer_alert,
        )

        owner = db.get(User, execution.user_id)
        if owner is None:
            return

        for item in execution.items:
            if item.status == "successful":
                tx_ref = (
                    item.ledger_transaction.reference
                    if item.ledger_transaction is not None
                    else None
                )
                notify_disbursement_receipt(
                    db,
                    user=owner,
                    item=item,
                    destination_label=item.destination_name_snapshot,
                    reference=tx_ref,
                    email_sender=email_sender,
                )
            elif item.status == "failed":
                notify_failed_transfer_alert(
                    db,
                    user=owner,
                    item=item,
                    destination_label=item.destination_name_snapshot,
                    reason=item.reason,
                    email_sender=email_sender,
                )
        db.commit()
    except Exception:
        logger.exception(
            "Non-fatal error dispatching split execution notifications for execution_id=%s",
            execution.id,
        )


def _persist_and_run_plan(
    db: Session,
    *,
    user_id: uuid.UUID,
    salary_account: SalaryAccount,
    plan: SplitPlan,
    trigger_type: SplitTriggerType,
    idempotency_key: str,
    source_payment_id: uuid.UUID | None,
    payment_provider: PaymentProvider,
    email_sender: "EmailSender | None" = None,
) -> SplitExecution:
    execution = SplitExecution(
        user_id=user_id,
        execution_ref=_generate_execution_ref(),
        source_payment_id=source_payment_id,
        trigger_type=trigger_type,
        status="processing",
        currency=salary_account.currency,
        salary_amount_kobo=plan.salary_amount_kobo,
        available_before_kobo=plan.available_before_kobo,
        idempotency_key=idempotency_key,
    )
    db.add(execution)
    db.flush()

    created_items: list[tuple[SplitExecutionItem, bool, str | None]] = []
    for planned in plan.items:
        dest_name, dest_detail, dest_available, dest_unavail_reason = _snapshot_destination(
            db, planned.rule
        )
        initial_status = (
            "skipped"
            if planned.action == "skipped"
            else ("failed" if not dest_available else "skipped")
        )
        item = SplitExecutionItem(
            execution_id=execution.id,
            split_rule_id=planned.rule.rule_id,
            destination_type=planned.rule.destination_type,
            wallet_id=(
                planned.rule.destination_id
                if planned.rule.destination_type == "wallet"
                else None
            ),
            beneficiary_id=(
                planned.rule.destination_id
                if planned.rule.destination_type == "beneficiary"
                else None
            ),
            rule_name_snapshot=planned.rule.name,
            destination_name_snapshot=dest_name,
            destination_detail_snapshot=dest_detail,
            method=planned.rule.method,
            value=planned.rule.value,
            priority=planned.rule.priority,
            requested_amount_kobo=planned.requested_amount_kobo,
            actual_amount_kobo=0,
            available_at_evaluation_kobo=planned.available_at_evaluation_kobo,
            status=(
                "skipped"
                if planned.action == "skipped"
                else ("failed" if not dest_available else "pending")
            ),
            reason=(
                planned.skip_reason
                if planned.action == "skipped"
                else (dest_unavail_reason if not dest_available else None)
            ),
            idempotency_key=f"exec:{execution.id}:rule:{planned.rule.rule_id}",
            attempt_history=[],
        )
        if planned.action == "skipped":
            _append_attempt(
                item,
                attempt=1,
                action="evaluate",
                attempt_idempotency_key=item.idempotency_key,
                outcome="skipped",
                reason=item.reason,
            )
        elif not dest_available:
            item.status = "failed"
            _append_attempt(
                item,
                attempt=1,
                action="evaluate",
                attempt_idempotency_key=item.idempotency_key,
                outcome="failed",
                reason=item.reason,
            )
        else:
            item.status = initial_status

        db.add(item)
        created_items.append(
            (item, planned.action == "execute" and dest_available, dest_unavail_reason)
        )

    db.flush()

    for item, should_execute, _unavail in created_items:
        if not should_execute:
            continue
        if item.destination_type == "wallet":
            _execute_wallet_item(
                db,
                execution=execution,
                item=item,
                salary_account=salary_account,
            )
        else:
            _execute_beneficiary_item(
                db,
                execution=execution,
                item=item,
                salary_account=salary_account,
                payment_provider=payment_provider,
                tx_idempotency_key=f"split_item:{item.id}:tx",
                attempt_idempotency_key=f"split_item:{item.id}:attempt:1",
            )
        db.add(item)

    db.flush()
    db.refresh(execution)
    _refresh_execution_aggregates(
        db, execution=execution, salary_account=salary_account
    )
    db.add(execution)
    db.commit()
    db.refresh(execution)
    loaded = db.scalar(
        select(SplitExecution)
        .options(*_execution_load_options())
        .where(SplitExecution.id == execution.id)
    ) or execution
    _dispatch_execution_item_notifications(
        db, execution=loaded, email_sender=email_sender
    )
    return loaded


def _get_active_rules_for_user(db: Session, user_id: uuid.UUID) -> list[SplitRule]:
    return list(
        db.scalars(
            select(SplitRule)
            .where(
                SplitRule.user_id == user_id,
                SplitRule.status == "active",
                SplitRule.is_deleted.is_(False),
            )
            .order_by(SplitRule.priority.asc(), SplitRule.created_at.asc())
        ).all()
    )


def trigger_automatic_split_for_payment(
    db: Session,
    *,
    incoming_payment: IncomingPayment,
    payment_provider: PaymentProvider,
    email_sender: "EmailSender | None" = None,
) -> SplitExecution | None:
    """Trigger idempotent automatic split once an IncomingPayment confirms (9.4)."""
    if incoming_payment.status != "confirmed":
        return None

    existing = db.scalar(
        select(SplitExecution)
        .options(*_execution_load_options())
        .where(SplitExecution.source_payment_id == incoming_payment.id)
    )
    if existing is not None:
        return existing

    user = db.get(User, incoming_payment.user_id)
    if user is None:
        return None

    kyc_record = get_or_none_kyc_record(db, user)
    if not user.profile_completed or not is_kyc_fully_approved(user, kyc_record):
        logger.info(
            "Skipping automatic split for payment %s: user %s lacks KYC approval.",
            incoming_payment.id,
            user.id,
        )
        return None

    active_rules = _get_active_rules_for_user(db, user.id)
    if not active_rules:
        return None

    salary_account = db.scalar(
        select(SalaryAccount)
        .where(
            SalaryAccount.id == incoming_payment.salary_account_id,
            SalaryAccount.status == "active",
        )
        .with_for_update()
    )
    if salary_account is None:
        return None

    # Re-check under SalaryAccount row lock to protect against concurrent duplicate triggers
    existing_locked = db.scalar(
        select(SplitExecution)
        .options(*_execution_load_options())
        .where(SplitExecution.source_payment_id == incoming_payment.id)
    )
    if existing_locked is not None:
        return existing_locked

    balance = get_account_balance(db, salary_account.ledger_account_id)
    plannable = [p for r in active_rules if (p := _to_plannable_rule(r)) is not None]
    if not plannable:
        return None

    plan = plan_split(
        salary_amount_kobo=incoming_payment.amount_kobo,
        available_kobo=balance.available_balance_kobo,
        rules=plannable,
    )

    try:
        return _persist_and_run_plan(
            db,
            user_id=user.id,
            salary_account=salary_account,
            plan=plan,
            trigger_type="automatic",
            idempotency_key=f"auto_split:{incoming_payment.id}",
            source_payment_id=incoming_payment.id,
            payment_provider=payment_provider,
            email_sender=email_sender,
        )
    except IntegrityError:
        db.rollback()
        return db.scalar(
            select(SplitExecution)
            .options(*_execution_load_options())
            .where(SplitExecution.source_payment_id == incoming_payment.id)
        )


def _compute_manual_run_plan(
    db: Session, *, user: User, lock_account: bool = False
) -> tuple[
    bool,
    str | None,
    bool,
    SalaryAccount | None,
    int,
    int,
    SplitPlan | None,
]:
    """Evaluate manual Run Now eligibility and dry-run plan without side effects."""
    kyc_record = get_or_none_kyc_record(db, user)
    kyc_ok = bool(user.profile_completed and is_kyc_fully_approved(user, kyc_record))

    acct_stmt = select(SalaryAccount).where(SalaryAccount.user_id == user.id)
    if lock_account:
        acct_stmt = acct_stmt.with_for_update()
    salary_account = db.scalar(acct_stmt)

    if not kyc_ok:
        return (
            False,
            "KYC approval is required before executing split rules.",
            False,
            salary_account,
            0,
            0,
            None,
        )

    if salary_account is None or salary_account.status != "active":
        return (
            False,
            "Activate your dedicated virtual salary account before running a split.",
            True,
            salary_account,
            0,
            0,
            None,
        )

    balance = get_account_balance(db, salary_account.ledger_account_id)
    available_kobo = balance.available_balance_kobo
    pending_hold_kobo = balance.pending_outflow_kobo

    if available_kobo <= 0:
        reason = (
            "Your remaining salary funds are currently held in pending transfers awaiting reconciliation."
            if pending_hold_kobo > 0
            else "No unallocated available funds in your salary account."
        )
        return (
            False,
            reason,
            True,
            salary_account,
            available_kobo,
            pending_hold_kobo,
            None,
        )

    active_rules = _get_active_rules_for_user(db, user.id)
    if not active_rules:
        return (
            False,
            "No active split rules configured. Activate at least one rule first.",
            True,
            salary_account,
            available_kobo,
            pending_hold_kobo,
            None,
        )

    # Guard against re-splitting the same salary payment to rules that already executed on it.
    latest_confirmed_payment = db.scalar(
        select(IncomingPayment)
        .where(
            IncomingPayment.user_id == user.id,
            IncomingPayment.status == "confirmed",
        )
        .order_by(IncomingPayment.confirmed_at.desc(), IncomingPayment.created_at.desc())
    )

    candidate_rules = active_rules
    salary_base_kobo = available_kobo

    if latest_confirmed_payment is not None:
        cycle_start = (
            latest_confirmed_payment.confirmed_at
            or latest_confirmed_payment.created_at
        )
        salary_base_kobo = (
            latest_confirmed_payment.amount_kobo
            if available_kobo <= latest_confirmed_payment.amount_kobo
            else available_kobo
        )

        # If funds were moved back from a wallet after the cycle started, those returned funds are cleanly re-eligible.
        moved_back_tx = db.scalar(
            select(LedgerTransaction.id).where(
                LedgerTransaction.user_id == user.id,
                LedgerTransaction.transaction_type == "wallet_to_salary",
                LedgerTransaction.status == "successful",
                LedgerTransaction.created_at >= cycle_start,
            )
        )

        if moved_back_tx is None:
            cycle_execs = db.scalars(
                select(SplitExecution)
                .options(*_execution_load_options())
                .where(
                    SplitExecution.user_id == user.id,
                    (
                        (SplitExecution.source_payment_id == latest_confirmed_payment.id)
                        | (
                            (SplitExecution.trigger_type == "manual")
                            & (SplitExecution.created_at >= cycle_start)
                        )
                    ),
                )
            ).all()

            already_satisfied_rule_ids: set[uuid.UUID] = set()
            for ex in cycle_execs:
                for it in ex.items:
                    if it.split_rule_id and it.status in {"successful", "pending"}:
                        already_satisfied_rule_ids.add(it.split_rule_id)

            candidate_rules = [
                r for r in active_rules if r.id not in already_satisfied_rule_ids
            ]
            if not candidate_rules:
                return (
                    False,
                    "Active rules have already executed for your latest confirmed salary. Activate a new rule or wait for your next salary deposit.",
                    True,
                    salary_account,
                    available_kobo,
                    pending_hold_kobo,
                    None,
                )

    plannable = [p for r in candidate_rules if (p := _to_plannable_rule(r)) is not None]
    plan = plan_split(
        salary_amount_kobo=salary_base_kobo,
        available_kobo=available_kobo,
        rules=plannable,
    )
    return (
        True,
        None,
        True,
        salary_account,
        available_kobo,
        pending_hold_kobo,
        plan,
    )


def preview_manual_split(
    db: Session, *, user: User
) -> RunNowPreviewResponse:
    """Return dry-run preview of eligible manual Run Now rules and amounts (9.8)."""
    (
        eligible,
        reason,
        kyc_ok,
        salary_account,
        available_kobo,
        pending_hold_kobo,
        plan,
    ) = _compute_manual_run_plan(db, user=user, lock_account=False)

    currency = salary_account.currency if salary_account else "NGN"
    if not eligible or plan is None:
        return RunNowPreviewResponse(
            eligible=False,
            reason=reason,
            kyc_approved=kyc_ok,
            currency=currency,
            available_funds_kobo=available_kobo,
            formatted_available_funds=format_kobo_as_ngn(available_kobo),
            pending_hold_kobo=pending_hold_kobo,
            formatted_pending_hold=format_kobo_as_ngn(pending_hold_kobo),
            salary_base_kobo=0,
            formatted_salary_base="₦0.00",
            planned_total_kobo=0,
            formatted_planned_total="₦0.00",
            remaining_after_kobo=available_kobo,
            formatted_remaining_after=format_kobo_as_ngn(available_kobo),
            items=[],
        )

    preview_items: list[RunNowPreviewItem] = []
    for planned in plan.items:
        dest_name, dest_detail, _, _ = _snapshot_destination(db, planned.rule)
        preview_items.append(
            RunNowPreviewItem(
                split_rule_id=planned.rule.rule_id,
                rule_name=planned.rule.name,
                destination_type=planned.rule.destination_type,
                destination_id=planned.rule.destination_id,
                destination_name=dest_name,
                destination_detail=dest_detail,
                method=planned.rule.method,
                priority=planned.rule.priority,
                action=planned.action,
                requested_amount_kobo=planned.requested_amount_kobo,
                formatted_requested_amount=format_kobo_as_ngn(
                    planned.requested_amount_kobo
                ),
                expected_actual_amount_kobo=planned.actual_amount_kobo,
                formatted_expected_actual_amount=format_kobo_as_ngn(
                    planned.actual_amount_kobo
                ),
                skip_reason=planned.skip_reason,
            )
        )

    return RunNowPreviewResponse(
        eligible=True,
        reason=None,
        kyc_approved=kyc_ok,
        currency=currency,
        available_funds_kobo=available_kobo,
        formatted_available_funds=format_kobo_as_ngn(available_kobo),
        pending_hold_kobo=pending_hold_kobo,
        formatted_pending_hold=format_kobo_as_ngn(pending_hold_kobo),
        salary_base_kobo=plan.salary_amount_kobo,
        formatted_salary_base=format_kobo_as_ngn(plan.salary_amount_kobo),
        planned_total_kobo=plan.planned_total_kobo,
        formatted_planned_total=format_kobo_as_ngn(plan.planned_total_kobo),
        remaining_after_kobo=plan.remaining_after_plan_kobo,
        formatted_remaining_after=format_kobo_as_ngn(plan.remaining_after_plan_kobo),
        items=preview_items,
    )


def confirm_manual_split(
    db: Session,
    *,
    user: User,
    idempotency_key: str,
    payment_provider: PaymentProvider,
    email_sender: "EmailSender | None" = None,
) -> RunNowConfirmResponse:
    """Confirm and execute manual Run Now idempotently against eligible unallocated funds."""
    scoped_key = f"manual:{user.id}:{idempotency_key.strip()}"
    existing = db.scalar(
        select(SplitExecution)
        .options(*_execution_load_options())
        .where(SplitExecution.idempotency_key == scoped_key)
    )
    if existing is not None:
        return RunNowConfirmResponse(
            idempotent_replay=True,
            execution=_serialize_execution(existing),
        )

    (
        eligible,
        reason,
        kyc_ok,
        salary_account,
        _available,
        _pending_hold,
        plan,
    ) = _compute_manual_run_plan(db, user=user, lock_account=True)

    if not kyc_ok:
        raise SplitExecutionPreconditionError(
            reason or "KYC approval is required before executing split rules."
        )
    if not eligible or salary_account is None or plan is None:
        raise SplitExecutionConflictError(
            reason or "No eligible funds or active rules available for Run Now."
        )

    execution = _persist_and_run_plan(
        db,
        user_id=user.id,
        salary_account=salary_account,
        plan=plan,
        trigger_type="manual",
        idempotency_key=scoped_key,
        source_payment_id=None,
        payment_provider=payment_provider,
        email_sender=email_sender,
    )
    return RunNowConfirmResponse(
        idempotent_replay=False,
        execution=_serialize_execution(execution),
    )


def _execution_load_options():
    return (
        selectinload(SplitExecution.source_payment),
        selectinload(SplitExecution.items).selectinload(
            SplitExecutionItem.ledger_transaction
        ),
    )


def _get_owned_execution(
    db: Session,
    *,
    user: User,
    execution_id: uuid.UUID,
    for_update: bool = False,
) -> SplitExecution:
    stmt = (
        select(SplitExecution)
        .options(*_execution_load_options())
        .where(SplitExecution.id == execution_id)
    )
    if for_update:
        stmt = stmt.with_for_update()

    execution = db.scalar(stmt)
    if execution is None:
        raise SplitExecutionNotFoundError("Split execution not found.")
    if execution.user_id != user.id:
        raise SplitExecutionOwnershipError(
            "You do not have permission to access this split execution."
        )
    return execution


def list_split_executions(
    db: Session,
    *,
    user: User,
    limit: int = 25,
    status_filter: str | None = None,
    trigger_filter: str | None = None,
) -> SplitExecutionListResponse:
    """List recent SplitExecutions for the authenticated user with optional filters."""
    stmt = (
        select(SplitExecution)
        .options(*_execution_load_options())
        .where(SplitExecution.user_id == user.id)
    )

    if status_filter is not None and status_filter.strip():
        candidate_status = status_filter.strip().lower()
        if candidate_status != "all":
            if candidate_status not in VALID_SPLIT_EXECUTION_STATUSES:
                raise SplitExecutionValidationError(
                    "Invalid status filter. Use: all, successful, partially_completed, pending, or failed."
                )
            stmt = stmt.where(SplitExecution.status == candidate_status)

    if trigger_filter is not None and trigger_filter.strip():
        candidate_trigger = trigger_filter.strip().lower()
        if candidate_trigger != "all":
            if candidate_trigger not in VALID_SPLIT_TRIGGERS:
                raise SplitExecutionValidationError(
                    "Invalid trigger_type filter. Use: all, automatic, or manual."
                )
            stmt = stmt.where(SplitExecution.trigger_type == candidate_trigger)

    rows = list(
        db.scalars(stmt.order_by(SplitExecution.created_at.desc()).limit(limit)).all()
    )
    return SplitExecutionListResponse(
        executions=[_serialize_execution(ex) for ex in rows],
        execution_count=len(rows),
    )


def get_split_execution_detail(
    db: Session, *, user: User, execution_id: uuid.UUID
) -> SplitExecutionRead:
    """Return itemized execution breakdown."""
    execution = _get_owned_execution(db, user=user, execution_id=execution_id)
    return _serialize_execution(execution)


def _reconcile_pending_item(
    db: Session,
    *,
    item: SplitExecutionItem,
    payment_provider: PaymentProvider,
) -> None:
    if item.status != "pending":
        return

    latest_key: str | None = None
    if item.attempt_history:
        for entry in reversed(item.attempt_history):
            key = entry.get("attempt_idempotency_key")
            if isinstance(key, str) and key:
                latest_key = key
                break
    if not latest_key:
        latest_key = f"split_item:{item.id}:attempt:{item.retry_count + 1}"

    attempt_no = item.retry_count + 1
    try:
        status_res = payment_provider.get_transfer_status(latest_key)
    except ProviderNotFoundError as exc:
        # Provider never recorded this transfer -> safe to release pending ledger hold!
        if item.ledger_transaction_id is not None:
            settle_pending_transaction(
                db, item.ledger_transaction_id, outcome="failed", auto_commit=False
            )
        item.status = "failed"
        item.actual_amount_kobo = 0
        item.reason = f"Reconciled as not created by provider ({exc}); hold released."
        _append_attempt(
            item,
            attempt=attempt_no,
            action="reconcile",
            attempt_idempotency_key=latest_key,
            outcome="failed",
            reason=item.reason,
        )
        return
    except (ProviderUnavailableError, ProviderError) as exc:
        _append_attempt(
            item,
            attempt=attempt_no,
            action="reconcile",
            attempt_idempotency_key=latest_key,
            outcome="pending",
            reason=f"Reconciliation inconclusive ({exc}); hold preserved.",
        )
        return

    if status_res.provider_ref:
        item.provider_ref = status_res.provider_ref

    if status_res.status == TransferStatus.SUCCESSFUL:
        if item.ledger_transaction_id is not None:
            settle_pending_transaction(
                db,
                item.ledger_transaction_id,
                outcome="successful",
                provider_reference=status_res.provider_ref,
                auto_commit=False,
            )
        item.status = "successful"
        item.actual_amount_kobo = item.requested_amount_kobo
        item.reason = None
        _append_attempt(
            item,
            attempt=attempt_no,
            action="reconcile",
            attempt_idempotency_key=latest_key,
            outcome="successful",
            provider_ref=status_res.provider_ref,
        )
    elif status_res.status == TransferStatus.FAILED:
        if item.ledger_transaction_id is not None:
            settle_pending_transaction(
                db,
                item.ledger_transaction_id,
                outcome="failed",
                provider_reference=status_res.provider_ref,
                auto_commit=False,
            )
        item.status = "failed"
        item.actual_amount_kobo = 0
        item.reason = status_res.failure_reason or "Reconciled as failed; hold released."
        _append_attempt(
            item,
            attempt=attempt_no,
            action="reconcile",
            attempt_idempotency_key=latest_key,
            outcome="failed",
            provider_ref=status_res.provider_ref,
            reason=item.reason,
        )
    else:
        _append_attempt(
            item,
            attempt=attempt_no,
            action="reconcile",
            attempt_idempotency_key=latest_key,
            outcome="pending",
            provider_ref=status_res.provider_ref,
            reason="Provider still reporting pending; hold preserved.",
        )


def reconcile_split_execution(
    db: Session,
    *,
    user: User,
    execution_id: uuid.UUID,
    payment_provider: PaymentProvider,
    email_sender: "EmailSender | None" = None,
) -> SplitExecutionRead:
    """Reconcile any pending beneficiary transfers before releasing holds or retrying."""
    execution = _get_owned_execution(
        db, user=user, execution_id=execution_id, for_update=True
    )
    salary_account = db.scalar(
        select(SalaryAccount)
        .where(SalaryAccount.user_id == user.id)
        .with_for_update()
    )
    if salary_account is None:
        raise SplitExecutionPreconditionError("Salary account not found.")

    for item in execution.items:
        if item.status == "pending":
            _reconcile_pending_item(
                db, item=item, payment_provider=payment_provider
            )
            db.add(item)

    db.flush()
    _refresh_execution_aggregates(
        db, execution=execution, salary_account=salary_account
    )
    db.add(execution)
    db.commit()
    db.refresh(execution)
    _dispatch_execution_item_notifications(
        db, execution=execution, email_sender=email_sender
    )
    return _serialize_execution(execution)


def apply_outbound_transfer_webhook(
    db: Session,
    *,
    provider_ref: str | None,
    reference: str | None,
    outcome: str,
    failure_reason: str | None = None,
    email_sender: "EmailSender | None" = None,
) -> tuple[bool, bool, str]:
    """Settle or reverse an outbound beneficiary SplitExecutionItem from an async transfer webhook.

    Returns `(matched, changed, message)`.
    """
    norm_outcome = outcome.strip().lower()
    clean_provider_ref = provider_ref.strip() if provider_ref else None
    clean_ref = reference.strip().lower() if reference else None

    item: SplitExecutionItem | None = None
    if clean_provider_ref:
        item = db.scalar(
            select(SplitExecutionItem)
            .where(SplitExecutionItem.provider_ref == clean_provider_ref)
            .with_for_update()
        )

    if item is None and clean_ref:
        pending_items = list(
            db.scalars(
                select(SplitExecutionItem)
                .where(SplitExecutionItem.status == "pending")
                .with_for_update()
            ).all()
        )
        for cand in pending_items:
            keys_to_check = [cand.idempotency_key]
            for entry in cand.attempt_history or []:
                akey = entry.get("attempt_idempotency_key")
                if isinstance(akey, str) and akey:
                    keys_to_check.append(akey)
            if any(
                normalize_paystack_reference(k) == clean_ref for k in keys_to_check
            ):
                item = cand
                break

    if item is None:
        return False, False, "No matching split execution transfer found for webhook."

    execution = db.scalar(
        select(SplitExecution)
        .options(*_execution_load_options())
        .where(SplitExecution.id == item.execution_id)
        .with_for_update()
    )
    if execution is None:
        return False, False, "Parent split execution not found."

    salary_account = db.scalar(
        select(SalaryAccount)
        .where(SalaryAccount.user_id == execution.user_id)
        .with_for_update()
    )
    if salary_account is None:
        return False, False, "Salary account not found for transfer item."

    if clean_provider_ref and not item.provider_ref:
        item.provider_ref = clean_provider_ref

    if norm_outcome == "successful":
        if item.status == "successful":
            return True, False, "Duplicate transfer.success webhook ignored."
        if item.status != "pending":
            return (
                True,
                False,
                f"Transfer item already finalized as '{item.status}'; success ignored.",
            )
        if item.ledger_transaction_id is not None:
            settle_pending_transaction(
                db,
                item.ledger_transaction_id,
                outcome="successful",
                provider_reference=item.provider_ref or clean_ref,
                auto_commit=False,
            )
        item.status = "successful"
        item.actual_amount_kobo = item.requested_amount_kobo
        item.reason = None
        _append_attempt(
            item,
            attempt=item.retry_count + 1,
            action="webhook",
            attempt_idempotency_key=clean_ref or item.idempotency_key,
            outcome="successful",
            provider_ref=item.provider_ref,
        )
        msg = "Outbound transfer settled via Paystack webhook."

    elif norm_outcome in {"failed", "reversed"}:
        if item.status == "failed":
            return True, False, f"Duplicate transfer.{norm_outcome} webhook ignored."

        if item.status == "pending" and item.ledger_transaction_id is not None:
            settle_pending_transaction(
                db,
                item.ledger_transaction_id,
                outcome="failed",
                provider_reference=item.provider_ref or clean_ref,
                auto_commit=False,
            )
        elif (
            norm_outcome == "reversed"
            and item.status == "successful"
            and item.ledger_transaction_id is not None
        ):
            reverse_transaction(
                db,
                item.ledger_transaction_id,
                idempotency_key=f"paystack_rev:{clean_ref or item.provider_ref or item.id}",
                reason=failure_reason or "Paystack transfer reversed.",
                auto_commit=False,
            )
        elif item.status != "pending":
            return (
                True,
                False,
                f"Transfer item already finalized as '{item.status}'; event ignored.",
            )

        item.status = "failed"
        item.actual_amount_kobo = 0
        item.reason = (
            failure_reason
            or f"Transfer {norm_outcome} on Paystack; funds restored."
        )
        _append_attempt(
            item,
            attempt=item.retry_count + 1,
            action="webhook",
            attempt_idempotency_key=clean_ref or item.idempotency_key,
            outcome="failed",
            provider_ref=item.provider_ref,
            reason=item.reason,
        )
        msg = f"Outbound transfer marked {norm_outcome} via Paystack webhook."
    else:
        return True, False, f"Ignored transfer webhook status '{norm_outcome}'."

    db.add(item)
    db.flush()
    _refresh_execution_aggregates(
        db, execution=execution, salary_account=salary_account
    )
    db.add(execution)
    db.commit()
    db.refresh(execution)
    _dispatch_execution_item_notifications(
        db, execution=execution, email_sender=email_sender
    )
    return True, True, msg


def retry_split_execution_item(
    db: Session,
    *,
    user: User,
    item_id: uuid.UUID,
    payment_provider: PaymentProvider,
    email_sender: "EmailSender | None" = None,
) -> SplitExecutionRead:
    """Retry a failed beneficiary transfer (blocks if still pending reconciliation)."""
    item = db.scalar(
        select(SplitExecutionItem).where(SplitExecutionItem.id == item_id).with_for_update()
    )
    if item is None:
        raise SplitExecutionNotFoundError("Split execution item not found.")

    execution = _get_owned_execution(
        db, user=user, execution_id=item.execution_id, for_update=True
    )
    salary_account = db.scalar(
        select(SalaryAccount)
        .where(SalaryAccount.user_id == user.id)
        .with_for_update()
    )
    if salary_account is None or salary_account.status != "active":
        raise SplitExecutionPreconditionError("Active salary account is required.")

    # Reconcile first if pending — never retry an uncertain/pending transfer without checking provider!
    if item.status == "pending":
        _reconcile_pending_item(db, item=item, payment_provider=payment_provider)
        db.add(item)
        db.flush()
        _refresh_execution_aggregates(
            db, execution=execution, salary_account=salary_account
        )
        db.add(execution)
        db.commit()
        db.refresh(execution)

        if item.status == "pending":
            raise SplitExecutionConflictError(
                "Transfer is still pending provider reconciliation; funds remain reserved and cannot be retried yet."
            )
        if item.status == "successful":
            _dispatch_execution_item_notifications(
                db, execution=execution, email_sender=email_sender
            )
            return _serialize_execution(execution)

    if item.status == "successful":
        raise SplitExecutionConflictError(
            "This split item has already succeeded and cannot be retried."
        )
    if item.status == "skipped":
        raise SplitExecutionConflictError(
            "Skipped rules were never attempted; use Manual Run Now to execute eligible unallocated rules."
        )
    if item.destination_type != "beneficiary":
        raise SplitExecutionConflictError(
            "Only failed beneficiary transfers can be retried here."
        )

    balance = get_account_balance(db, salary_account.ledger_account_id)
    if balance.available_balance_kobo < item.requested_amount_kobo:
        raise SplitExecutionConflictError(
            f"Insufficient available salary funds to retry ({format_kobo_as_ngn(balance.available_balance_kobo)} available, {format_kobo_as_ngn(item.requested_amount_kobo)} required)."
        )

    item.retry_count += 1
    next_attempt_num = item.retry_count + 1
    tx_key = f"split_item:{item.id}:tx:retry:{item.retry_count}"
    attempt_key = f"split_item:{item.id}:attempt:{next_attempt_num}"

    _execute_beneficiary_item(
        db,
        execution=execution,
        item=item,
        salary_account=salary_account,
        payment_provider=payment_provider,
        tx_idempotency_key=tx_key,
        attempt_idempotency_key=attempt_key,
    )
    db.add(item)
    db.flush()

    _refresh_execution_aggregates(
        db, execution=execution, salary_account=salary_account
    )
    db.add(execution)
    db.commit()
    db.refresh(execution)
    _dispatch_execution_item_notifications(
        db, execution=execution, email_sender=email_sender
    )
    return _serialize_execution(execution)


def apply_outbound_transfer_webhook(
    db: Session,
    *,
    provider_ref: str | None,
    reference: str | None,
    outcome: str,
    failure_reason: str | None = None,
    email_sender: "EmailSender | None" = None,
) -> tuple[bool, bool, str]:
    """Settle or reverse an outbound beneficiary SplitExecutionItem from an async transfer webhook.

    Returns `(matched, changed, message)`.
    """
    norm_outcome = outcome.strip().lower()
    clean_provider_ref = provider_ref.strip() if provider_ref else None
    clean_ref = reference.strip().lower() if reference else None

    item: SplitExecutionItem | None = None
    if clean_provider_ref:
        item = db.scalar(
            select(SplitExecutionItem)
            .where(SplitExecutionItem.provider_ref == clean_provider_ref)
            .with_for_update()
        )

    if item is None and clean_ref:
        pending_items = list(
            db.scalars(
                select(SplitExecutionItem)
                .where(SplitExecutionItem.status == "pending")
                .with_for_update()
            ).all()
        )
        for cand in pending_items:
            keys_to_check = [cand.idempotency_key]
            for entry in cand.attempt_history or []:
                akey = entry.get("attempt_idempotency_key")
                if isinstance(akey, str) and akey:
                    keys_to_check.append(akey)
            if any(
                normalize_paystack_reference(k) == clean_ref for k in keys_to_check
            ):
                item = cand
                break

    if item is None:
        return False, False, "No matching split execution transfer found for webhook."

    execution = db.scalar(
        select(SplitExecution)
        .options(*_execution_load_options())
        .where(SplitExecution.id == item.execution_id)
        .with_for_update()
    )
    if execution is None:
        return False, False, "Parent split execution not found."

    salary_account = db.scalar(
        select(SalaryAccount)
        .where(SalaryAccount.user_id == execution.user_id)
        .with_for_update()
    )
    if salary_account is None:
        return False, False, "Salary account not found for transfer item."

    if clean_provider_ref and not item.provider_ref:
        item.provider_ref = clean_provider_ref

    if norm_outcome == "successful":
        if item.status == "successful":
            return True, False, "Duplicate transfer.success webhook ignored."
        if item.status != "pending":
            return (
                True,
                False,
                f"Transfer item already finalized as '{item.status}'; success ignored.",
            )
        if item.ledger_transaction_id is not None:
            settle_pending_transaction(
                db,
                item.ledger_transaction_id,
                outcome="successful",
                provider_reference=item.provider_ref or clean_ref,
                auto_commit=False,
            )
        item.status = "successful"
        item.actual_amount_kobo = item.requested_amount_kobo
        item.reason = None
        _append_attempt(
            item,
            attempt=item.retry_count + 1,
            action="webhook",
            attempt_idempotency_key=clean_ref or item.idempotency_key,
            outcome="successful",
            provider_ref=item.provider_ref,
        )
        msg = "Outbound transfer settled via Paystack webhook."

    elif norm_outcome in {"failed", "reversed"}:
        if item.status == "failed":
            return True, False, f"Duplicate transfer.{norm_outcome} webhook ignored."

        if item.status == "pending" and item.ledger_transaction_id is not None:
            settle_pending_transaction(
                db,
                item.ledger_transaction_id,
                outcome="failed",
                provider_reference=item.provider_ref or clean_ref,
                auto_commit=False,
            )
        elif (
            norm_outcome == "reversed"
            and item.status == "successful"
            and item.ledger_transaction_id is not None
        ):
            reverse_transaction(
                db,
                item.ledger_transaction_id,
                idempotency_key=f"paystack_rev:{clean_ref or item.provider_ref or item.id}",
                reason=failure_reason or "Paystack transfer reversed.",
                auto_commit=False,
            )
        elif item.status != "pending":
            return (
                True,
                False,
                f"Transfer item already finalized as '{item.status}'; event ignored.",
            )

        item.status = "failed"
        item.actual_amount_kobo = 0
        item.reason = (
            failure_reason
            or f"Transfer {norm_outcome} on Paystack; funds restored."
        )
        _append_attempt(
            item,
            attempt=item.retry_count + 1,
            action="webhook",
            attempt_idempotency_key=clean_ref or item.idempotency_key,
            outcome="failed",
            provider_ref=item.provider_ref,
            reason=item.reason,
        )
        msg = f"Outbound transfer marked {norm_outcome} via Paystack webhook."
    else:
        return True, False, f"Ignored transfer webhook status '{norm_outcome}'."

    db.add(item)
    db.flush()
    _refresh_execution_aggregates(
        db, execution=execution, salary_account=salary_account
    )
    db.add(execution)
    db.commit()
    db.refresh(execution)
    _dispatch_execution_item_notifications(
        db, execution=execution, email_sender=email_sender
    )
    return True, True, msg
