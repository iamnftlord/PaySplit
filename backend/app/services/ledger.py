"""Double-entry ledger service enforcing kobo precision, balance checks, idempotency, and reversals."""

from __future__ import annotations

import logging
import uuid
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal

from sqlalchemy import case, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.models.ledger import (
    VALID_ENTRY_DIRECTIONS,
    VALID_LEDGER_ACCOUNT_TYPES,
    VALID_TRANSACTION_STATUSES,
    VALID_TRANSACTION_TYPES,
    EntryDirection,
    LedgerAccount,
    LedgerAccountType,
    LedgerEntry,
    LedgerTransaction,
    TransactionStatus,
    TransactionType,
)

logger = logging.getLogger(__name__)


class LedgerError(Exception):
    """Base exception for double-entry ledger invariant violations."""


class InvalidLedgerAmountError(LedgerError):
    """Raised when an amount is not a strictly positive integer in kobo."""


class UnbalancedTransactionError(LedgerError):
    """Raised when debit and credit totals do not match or entries are malformed."""


class LedgerAccountNotFoundError(LedgerError):
    """Raised when a referenced ledger account does not exist."""


class TransactionNotFoundError(LedgerError):
    """Raised when a referenced ledger transaction does not exist."""


class InsufficientFundsError(LedgerError):
    """Raised when a debit exceeds an account's available balance."""


class InvalidTransactionStateError(LedgerError):
    """Raised on illegal lifecycle transitions or duplicate reversals."""


class DuplicateReferenceError(LedgerError):
    """Raised when a caller-supplied transaction reference already exists."""


@dataclass(frozen=True)
class LedgerEntryInput:
    """Immutable single-leg instruction passed to `post_transaction`."""

    account_id: uuid.UUID
    direction: EntryDirection
    amount_kobo: int
    currency: str = "NGN"


@dataclass(frozen=True)
class AccountBalance:
    """Point-in-time balance derived strictly from ledger entries."""

    account_id: uuid.UUID
    currency: str
    available_balance_kobo: int
    settled_balance_kobo: int
    pending_inflow_kobo: int
    pending_outflow_kobo: int
    pending_balance_kobo: int
    total_credits_kobo: int
    total_debits_kobo: int


@dataclass(frozen=True)
class LedgerIntegrityReport:
    """Reconciliation summary confirming all ledger transactions balance."""

    balanced: bool
    total_debits_kobo: int
    total_credits_kobo: int
    unbalanced_transaction_ids: tuple[uuid.UUID, ...]


def validate_kobo_amount(amount_kobo: Any, *, field_name: str = "amount_kobo") -> int:
    """Ensure monetary amounts are strictly positive plain integers in kobo (never float/bool)."""
    if isinstance(amount_kobo, bool) or type(amount_kobo) is not int:
        raise InvalidLedgerAmountError(
            f"{field_name} must be an integer amount in kobo, got {type(amount_kobo).__name__}."
        )
    if amount_kobo <= 0:
        raise InvalidLedgerAmountError(
            f"{field_name} must be greater than zero kobo, got {amount_kobo}."
        )
    return amount_kobo


def format_kobo_as_ngn(amount_kobo: int) -> str:
    """Format an integer kobo amount as Naira without floating-point rounding."""
    if isinstance(amount_kobo, bool) or type(amount_kobo) is not int:
        raise InvalidLedgerAmountError("amount_kobo must be an integer.")
    sign = "-" if amount_kobo < 0 else ""
    abs_kobo = abs(amount_kobo)
    naira, remainder = divmod(abs_kobo, 100)
    return f"{sign}₦{naira:,}.{remainder:02d}"


def _normalize_currency(currency: str) -> str:
    cleaned = currency.strip().upper()
    if len(cleaned) != 3 or not cleaned.isalpha():
        raise UnbalancedTransactionError(
            f"Currency must be a 3-letter ISO code, got {currency!r}."
        )
    return cleaned


def _generate_reference(prefix: str = "PS-TX") -> str:
    return f"{prefix}-{uuid.uuid4().hex[:16].upper()}"


def create_ledger_account(
    db: Session,
    *,
    account_type: LedgerAccountType,
    name: str,
    user_id: uuid.UUID | None = None,
    currency: str = "NGN",
    allow_negative: bool | None = None,
    auto_commit: bool = True,
) -> LedgerAccount:
    """Create a chart-of-accounts record (`salary_account`, `wallet`, `external`, `system`)."""
    if account_type not in VALID_LEDGER_ACCOUNT_TYPES:
        raise LedgerError(f"Unsupported ledger account type: {account_type!r}.")

    cleaned_name = name.strip()
    if not cleaned_name:
        raise LedgerError("Ledger account name is required.")

    normalized_currency = _normalize_currency(currency)
    resolved_allow_negative = (
        account_type in {"external", "system"}
        if allow_negative is None
        else allow_negative
    )
    if resolved_allow_negative and account_type in {"salary_account", "wallet"}:
        raise LedgerError(
            f"Customer account type {account_type!r} cannot allow negative balances."
        )

    account = LedgerAccount(
        user_id=user_id,
        account_type=account_type,
        name=cleaned_name[:120],
        currency=normalized_currency,
        allow_negative=resolved_allow_negative,
    )
    db.add(account)
    if auto_commit:
        db.commit()
        db.refresh(account)
    else:
        db.flush()
    return account


def get_or_create_system_account(
    db: Session,
    *,
    name: str,
    account_type: Literal["system", "external"] = "system",
    currency: str = "NGN",
    auto_commit: bool = True,
) -> LedgerAccount:
    """Return an existing global clearing/system ledger account or create it."""
    if account_type not in {"system", "external"}:
        raise LedgerError("System accounts must have type 'system' or 'external'.")
    normalized_currency = _normalize_currency(currency)
    cleaned_name = name.strip()[:120]

    existing = db.scalar(
        select(LedgerAccount).where(
            LedgerAccount.user_id.is_(None),
            LedgerAccount.account_type == account_type,
            LedgerAccount.name == cleaned_name,
            LedgerAccount.currency == normalized_currency,
        )
    )
    if existing is not None:
        return existing

    return create_ledger_account(
        db,
        account_type=account_type,
        name=cleaned_name,
        user_id=None,
        currency=normalized_currency,
        allow_negative=True,
        auto_commit=auto_commit,
    )


def _compute_balance_for_account(
    db: Session, account_id: uuid.UUID, currency: str
) -> AccountBalance:
    """Aggregate debit/credit sums strictly from `ledger_entries` joined to `transactions`."""
    settled_credit_expr = func.coalesce(
        func.sum(
            case(
                (
                    (LedgerEntry.direction == "credit")
                    & (LedgerTransaction.status.in_(("successful", "reversed"))),
                    LedgerEntry.amount_kobo,
                ),
                else_=0,
            )
        ),
        0,
    )
    settled_debit_expr = func.coalesce(
        func.sum(
            case(
                (
                    (LedgerEntry.direction == "debit")
                    & (LedgerTransaction.status.in_(("successful", "reversed"))),
                    LedgerEntry.amount_kobo,
                ),
                else_=0,
            )
        ),
        0,
    )
    pending_credit_expr = func.coalesce(
        func.sum(
            case(
                (
                    (LedgerEntry.direction == "credit")
                    & (LedgerTransaction.status == "pending"),
                    LedgerEntry.amount_kobo,
                ),
                else_=0,
            )
        ),
        0,
    )
    pending_debit_expr = func.coalesce(
        func.sum(
            case(
                (
                    (LedgerEntry.direction == "debit")
                    & (LedgerTransaction.status == "pending"),
                    LedgerEntry.amount_kobo,
                ),
                else_=0,
            )
        ),
        0,
    )

    row = db.execute(
        select(
            settled_credit_expr.label("settled_credits"),
            settled_debit_expr.label("settled_debits"),
            pending_credit_expr.label("pending_credits"),
            pending_debit_expr.label("pending_debits"),
        )
        .select_from(LedgerEntry)
        .join(LedgerTransaction, LedgerEntry.transaction_id == LedgerTransaction.id)
        .where(LedgerEntry.account_id == account_id)
    ).one()

    settled_credits = int(row.settled_credits)
    settled_debits = int(row.settled_debits)
    pending_credits = int(row.pending_credits)
    pending_debits = int(row.pending_debits)

    settled_balance = settled_credits - settled_debits
    # Pending debits (holds) immediately reduce available funds; pending credits do not add availability until settled.
    available_balance = settled_balance - pending_debits
    pending_balance = pending_credits - pending_debits

    return AccountBalance(
        account_id=account_id,
        currency=currency,
        available_balance_kobo=available_balance,
        settled_balance_kobo=settled_balance,
        pending_inflow_kobo=pending_credits,
        pending_outflow_kobo=pending_debits,
        pending_balance_kobo=pending_balance,
        total_credits_kobo=settled_credits,
        total_debits_kobo=settled_debits,
    )


def get_account_balance(db: Session, account_id: uuid.UUID) -> AccountBalance:
    """Compute and return available, settled, and pending balances from ledger entries."""
    account = db.get(LedgerAccount, account_id)
    if account is None:
        raise LedgerAccountNotFoundError(f"Ledger account {account_id} not found.")
    return _compute_balance_for_account(db, account.id, account.currency)


def _validate_entries(
    entries: Sequence[LedgerEntryInput],
) -> tuple[str, int, dict[uuid.UUID, int]]:
    """Validate double-entry rules: non-empty, integer kobo, single currency, debits == credits."""
    if len(entries) < 2:
        raise UnbalancedTransactionError(
            "A double-entry transaction requires at least two entries (debit and credit)."
        )

    tx_currency = _normalize_currency(entries[0].currency)
    total_debits = 0
    total_credits = 0
    debit_by_account: dict[uuid.UUID, int] = defaultdict(int)

    for idx, entry in enumerate(entries):
        if entry.direction not in VALID_ENTRY_DIRECTIONS:
            raise UnbalancedTransactionError(
                f"Entry #{idx + 1} has invalid direction {entry.direction!r}."
            )
        amount = validate_kobo_amount(
            entry.amount_kobo, field_name=f"entries[{idx}].amount_kobo"
        )
        entry_currency = _normalize_currency(entry.currency)
        if entry_currency != tx_currency:
            raise UnbalancedTransactionError(
                f"Mixed currencies in transaction are not allowed ({tx_currency} vs {entry_currency})."
            )

        if entry.direction == "debit":
            total_debits += amount
            debit_by_account[entry.account_id] += amount
        else:
            total_credits += amount

    if total_debits == 0 or total_credits == 0:
        raise UnbalancedTransactionError(
            "Transaction must include at least one debit and one credit entry."
        )

    if total_debits != total_credits:
        raise UnbalancedTransactionError(
            f"Unbalanced ledger entries: debits ({total_debits} kobo) != credits ({total_credits} kobo)."
        )

    return tx_currency, total_debits, dict(debit_by_account)


def post_transaction(
    db: Session,
    entries: Sequence[LedgerEntryInput],
    *,
    transaction_type: TransactionType,
    idempotency_key: str,
    status: TransactionStatus = "successful",
    user_id: uuid.UUID | None = None,
    reference: str | None = None,
    description: str | None = None,
    provider_reference: str | None = None,
    metadata_json: dict[str, Any] | None = None,
    reversed_transaction_id: uuid.UUID | None = None,
    auto_commit: bool = True,
) -> LedgerTransaction:
    """Validate and atomically post balanced double-entry ledger entries.

    Idempotent on `idempotency_key`: repeated calls return the existing transaction
    without double-posting. Rejects unbalanced entries, float/non-positive amounts,
    and overdrafts on non-negative customer accounts.
    """
    if transaction_type not in VALID_TRANSACTION_TYPES:
        raise LedgerError(f"Unsupported transaction_type: {transaction_type!r}.")
    if status not in VALID_TRANSACTION_STATUSES or status == "reversed":
        raise InvalidTransactionStateError(
            f"Cannot post a new transaction with status={status!r}."
        )

    cleaned_key = idempotency_key.strip()
    if not cleaned_key:
        raise LedgerError("idempotency_key is required.")
    if len(cleaned_key) > 128:
        raise LedgerError("idempotency_key must be 128 characters or fewer.")

    tx_currency, total_amount_kobo, debit_by_account = _validate_entries(entries)

    existing_tx = db.scalar(
        select(LedgerTransaction)
        .options(selectinload(LedgerTransaction.entries))
        .where(LedgerTransaction.idempotency_key == cleaned_key)
    )
    if existing_tx is not None:
        return existing_tx

    tx_reference = reference.strip() if reference else _generate_reference()
    if not tx_reference or len(tx_reference) > 64:
        raise LedgerError("Transaction reference must be between 1 and 64 characters.")

    # Lock involved accounts in deterministic UUID order to prevent concurrent overdrafts & deadlocks.
    involved_ids = sorted({entry.account_id for entry in entries})
    locked_accounts = db.scalars(
        select(LedgerAccount)
        .where(LedgerAccount.id.in_(involved_ids))
        .order_by(LedgerAccount.id)
        .with_for_update()
    ).all()
    accounts_by_id = {acct.id: acct for acct in locked_accounts}

    missing_ids = [str(aid) for aid in involved_ids if aid not in accounts_by_id]
    if missing_ids:
        raise LedgerAccountNotFoundError(
            f"Referenced ledger account(s) do not exist: {', '.join(missing_ids)}"
        )

    for acct in locked_accounts:
        if acct.currency != tx_currency:
            raise UnbalancedTransactionError(
                f"Account {acct.id} currency ({acct.currency}) does not match entry currency ({tx_currency})."
            )

    if status in {"pending", "successful"}:
        for account_id, debit_amount_kobo in debit_by_account.items():
            acct = accounts_by_id[account_id]
            if not acct.allow_negative:
                balance = _compute_balance_for_account(db, acct.id, acct.currency)
                if balance.available_balance_kobo < debit_amount_kobo:
                    raise InsufficientFundsError(
                        f"Insufficient available balance on account '{acct.name}': "
                        f"available {balance.available_balance_kobo} kobo, "
                        f"required {debit_amount_kobo} kobo."
                    )

    now = datetime.now(UTC)
    tx = LedgerTransaction(
        user_id=user_id,
        reference=tx_reference,
        transaction_type=transaction_type,
        status=status,
        idempotency_key=cleaned_key,
        amount_kobo=total_amount_kobo,
        currency=tx_currency,
        description=description,
        provider_reference=provider_reference,
        reversed_transaction_id=reversed_transaction_id,
        metadata_json=metadata_json,
        settled_at=now if status == "successful" else None,
    )
    tx.entries = [
        LedgerEntry(
            account_id=entry.account_id,
            direction=entry.direction,
            amount_kobo=entry.amount_kobo,
            currency=tx_currency,
        )
        for entry in entries
    ]

    try:
        with db.begin_nested():
            db.add(tx)
            db.flush()
    except IntegrityError as exc:
        concurrent_existing = db.scalar(
            select(LedgerTransaction)
            .options(selectinload(LedgerTransaction.entries))
            .where(LedgerTransaction.idempotency_key == cleaned_key)
        )
        if concurrent_existing is not None:
            return concurrent_existing

        ref_collision = db.scalar(
            select(LedgerTransaction.id).where(LedgerTransaction.reference == tx_reference)
        )
        if ref_collision is not None:
            raise DuplicateReferenceError(
                f"Transaction reference '{tx_reference}' already exists."
            ) from exc
        raise

    if auto_commit:
        db.commit()
        db.refresh(tx)
    else:
        db.flush()

    return tx


def settle_pending_transaction(
    db: Session,
    transaction_id: uuid.UUID,
    *,
    outcome: Literal["successful", "failed"],
    provider_reference: str | None = None,
    auto_commit: bool = True,
) -> LedgerTransaction:
    """Finalize a pending transaction to `successful` or `failed` without regressing terminal state."""
    if outcome not in {"successful", "failed"}:
        raise InvalidTransactionStateError(
            f"Pending transaction outcome must be 'successful' or 'failed', got {outcome!r}."
        )

    tx = db.scalar(
        select(LedgerTransaction)
        .options(selectinload(LedgerTransaction.entries))
        .where(LedgerTransaction.id == transaction_id)
        .with_for_update()
    )
    if tx is None:
        raise TransactionNotFoundError(f"Transaction {transaction_id} not found.")

    if tx.status == outcome:
        return tx

    if tx.status != "pending":
        raise InvalidTransactionStateError(
            f"Cannot transition transaction {tx.reference} from {tx.status!r} to {outcome!r}."
        )

    tx.status = outcome
    if provider_reference and not tx.provider_reference:
        tx.provider_reference = provider_reference
    if outcome == "successful":
        tx.settled_at = datetime.now(UTC)

    db.add(tx)
    if auto_commit:
        db.commit()
        db.refresh(tx)
    else:
        db.flush()
    return tx


def reverse_transaction(
    db: Session,
    transaction_id: uuid.UUID,
    *,
    idempotency_key: str,
    reason: str | None = None,
    reference: str | None = None,
    auto_commit: bool = True,
) -> LedgerTransaction:
    """Reverse a transaction by creating new opposite entries while keeping original entries intact."""
    cleaned_key = idempotency_key.strip()
    if not cleaned_key:
        raise LedgerError("idempotency_key is required for reversal.")

    existing_reversal = db.scalar(
        select(LedgerTransaction)
        .options(selectinload(LedgerTransaction.entries))
        .where(LedgerTransaction.idempotency_key == cleaned_key)
    )
    if existing_reversal is not None:
        if existing_reversal.reversed_transaction_id != transaction_id:
            raise InvalidTransactionStateError(
                "idempotency_key is already bound to a different transaction."
            )
        return existing_reversal

    original = db.scalar(
        select(LedgerTransaction)
        .options(selectinload(LedgerTransaction.entries))
        .where(LedgerTransaction.id == transaction_id)
        .with_for_update()
    )
    if original is None:
        raise TransactionNotFoundError(f"Transaction {transaction_id} not found.")

    if original.transaction_type == "reversal":
        raise InvalidTransactionStateError("Cannot reverse a reversal transaction.")
    if original.status == "reversed":
        raise InvalidTransactionStateError(
            f"Transaction {original.reference} has already been reversed."
        )
    if original.status == "failed":
        raise InvalidTransactionStateError(
            f"Cannot reverse failed transaction {original.reference}."
        )
    if not original.entries:
        raise UnbalancedTransactionError(
            f"Transaction {original.reference} has no ledger entries to reverse."
        )

    opposite_entries = [
        LedgerEntryInput(
            account_id=entry.account_id,
            direction="credit" if entry.direction == "debit" else "debit",
            amount_kobo=entry.amount_kobo,
            currency=entry.currency,
        )
        for entry in original.entries
    ]

    # Mark original transaction reversed and post offsetting entries atomically.
    try:
        with db.begin_nested():
            original.status = "reversed"
            db.add(original)
            db.flush()

            reversal_tx = post_transaction(
                db,
                opposite_entries,
                transaction_type="reversal",
                idempotency_key=cleaned_key,
                status="successful",
                user_id=original.user_id,
                reference=reference,
                description=reason or f"Reversal of {original.reference}",
                reversed_transaction_id=original.id,
                metadata_json={"reversed_reference": original.reference},
                auto_commit=False,
            )
    except Exception:
        db.expire(original)
        raise

    if auto_commit:
        db.commit()
        db.refresh(reversal_tx)
    else:
        db.flush()

    return reversal_tx


def verify_ledger_integrity(
    db: Session, *, currency: str = "NGN"
) -> LedgerIntegrityReport:
    """Verify globally and per-transaction that debits equal credits across all entries."""
    normalized_currency = _normalize_currency(currency)

    debit_expr = func.coalesce(
        func.sum(
            case(
                (LedgerEntry.direction == "debit", LedgerEntry.amount_kobo),
                else_=0,
            )
        ),
        0,
    )
    credit_expr = func.coalesce(
        func.sum(
            case(
                (LedgerEntry.direction == "credit", LedgerEntry.amount_kobo),
                else_=0,
            )
        ),
        0,
    )

    totals = db.execute(
        select(
            debit_expr.label("total_debits"),
            credit_expr.label("total_credits"),
        ).where(LedgerEntry.currency == normalized_currency)
    ).one()

    per_tx_mismatch = db.scalars(
        select(LedgerEntry.transaction_id)
        .where(LedgerEntry.currency == normalized_currency)
        .group_by(LedgerEntry.transaction_id)
        .having(debit_expr != credit_expr)
    ).all()

    total_debits = int(totals.total_debits)
    total_credits = int(totals.total_credits)
    unbalanced_ids = tuple(per_tx_mismatch)

    return LedgerIntegrityReport(
        balanced=(total_debits == total_credits and len(unbalanced_ids) == 0),
        total_debits_kobo=total_debits,
        total_credits_kobo=total_credits,
        unbalanced_transaction_ids=unbalanced_ids,
    )
