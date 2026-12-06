"""Purpose Wallet business logic backed by the double-entry ledger (FR-09, FR-10)."""

from __future__ import annotations

import uuid
from collections import defaultdict

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.models.ledger import LedgerAccount, LedgerEntry, LedgerTransaction
from app.models.split_rule import SplitRule
from app.models.user import User
from app.models.wallet import VALID_WALLET_CATEGORIES, WALLET_CATEGORY_LOOKUP, Wallet
from app.schemas.split_rule import format_percentage_from_bps
from app.schemas.wallet import (
    WalletActivityItem,
    WalletDetailResponse,
    WalletLinkedRuleSummary,
    WalletListResponse,
    WalletRead,
)
from app.services.ledger import (
    AccountBalance,
    create_ledger_account,
    format_kobo_as_ngn,
    get_account_balance,
    validate_kobo_amount,
)


class WalletError(Exception):
    """Base domain exception for Wallet operations."""


class WalletNotFoundError(WalletError):
    """Raised when a wallet does not exist."""


class WalletOwnershipError(WalletError):
    """Raised when a user tries to access or mutate another user's wallet."""


class WalletDeleteBlockedError(WalletError):
    """Raised when deletion violates balance or pending-transaction guards."""


class WalletValidationError(WalletError):
    """Raised on invalid wallet input."""


def _compute_wallet_progress(
    available_balance_kobo: int,
    target_amount_kobo: int | None,
) -> tuple[float | None, int | None, bool]:
    """Return informational goal progress % (capped at 100), remaining kobo, and reached flag."""
    if target_amount_kobo is None or target_amount_kobo <= 0:
        return None, None, False

    effective_balance = max(0, available_balance_kobo)
    raw_pct = (effective_balance * 100) / target_amount_kobo
    progress_pct = round(min(100.0, raw_pct), 2)
    remaining_kobo = max(0, target_amount_kobo - effective_balance)
    target_reached = effective_balance >= target_amount_kobo
    return progress_pct, remaining_kobo, target_reached


def _delete_guard_status(
    balance: AccountBalance,
) -> tuple[bool, str | None]:
    """Return `(can_delete, blocked_reason)` enforcing FR-09 delete blocking."""
    if balance.pending_inflow_kobo > 0 or balance.pending_outflow_kobo > 0:
        return (
            False,
            "Wallet cannot be deleted while transactions are pending.",
        )
    if balance.settled_balance_kobo != 0 or balance.available_balance_kobo != 0:
        return (
            False,
            "Wallet balance must be zero before deletion.",
        )
    return True, None


def _get_balances_and_flows_for_accounts(
    db: Session,
    account_ids: list[uuid.UUID],
    currencies_by_account: dict[uuid.UUID, str],
) -> tuple[dict[uuid.UUID, AccountBalance], dict[uuid.UUID, tuple[int, int]]]:
    """Fetch ledger balances and FR-10 allocation/return totals without N+1 queries."""
    if not account_ids:
        return {}, {}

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
    allocated_expr = func.coalesce(
        func.sum(
            case(
                (
                    (LedgerEntry.direction == "credit")
                    & (LedgerTransaction.transaction_type == "wallet_allocation")
                    & (LedgerTransaction.status == "successful"),
                    LedgerEntry.amount_kobo,
                ),
                else_=0,
            )
        ),
        0,
    )
    moved_to_salary_expr = func.coalesce(
        func.sum(
            case(
                (
                    (LedgerEntry.direction == "debit")
                    & (LedgerTransaction.transaction_type == "wallet_to_salary")
                    & (LedgerTransaction.status == "successful"),
                    LedgerEntry.amount_kobo,
                ),
                else_=0,
            )
        ),
        0,
    )

    rows = db.execute(
        select(
            LedgerEntry.account_id,
            settled_credit_expr.label("settled_credits"),
            settled_debit_expr.label("settled_debits"),
            pending_credit_expr.label("pending_credits"),
            pending_debit_expr.label("pending_debits"),
            allocated_expr.label("total_allocated"),
            moved_to_salary_expr.label("total_moved_to_salary"),
        )
        .select_from(LedgerEntry)
        .join(LedgerTransaction, LedgerEntry.transaction_id == LedgerTransaction.id)
        .where(LedgerEntry.account_id.in_(account_ids))
        .group_by(LedgerEntry.account_id)
    ).all()

    balances: dict[uuid.UUID, AccountBalance] = {}
    flows: dict[uuid.UUID, tuple[int, int]] = defaultdict(lambda: (0, 0))

    for row in rows:
        acct_id = row.account_id
        settled_credits = int(row.settled_credits)
        settled_debits = int(row.settled_debits)
        pending_credits = int(row.pending_credits)
        pending_debits = int(row.pending_debits)
        settled_balance = settled_credits - settled_debits
        available_balance = settled_balance - pending_debits

        balances[acct_id] = AccountBalance(
            account_id=acct_id,
            currency=currencies_by_account.get(acct_id, "NGN"),
            available_balance_kobo=available_balance,
            settled_balance_kobo=settled_balance,
            pending_inflow_kobo=pending_credits,
            pending_outflow_kobo=pending_debits,
            pending_balance_kobo=pending_credits - pending_debits,
            total_credits_kobo=settled_credits,
            total_debits_kobo=settled_debits,
        )
        flows[acct_id] = (
            int(row.total_allocated),
            int(row.total_moved_to_salary),
        )

    for acct_id in account_ids:
        if acct_id not in balances:
            balances[acct_id] = AccountBalance(
                account_id=acct_id,
                currency=currencies_by_account.get(acct_id, "NGN"),
                available_balance_kobo=0,
                settled_balance_kobo=0,
                pending_inflow_kobo=0,
                pending_outflow_kobo=0,
                pending_balance_kobo=0,
                total_credits_kobo=0,
                total_debits_kobo=0,
            )
            flows[acct_id] = (0, 0)

    return balances, flows


def _serialize_wallet(
    wallet: Wallet,
    balance: AccountBalance,
    total_allocated_kobo: int,
    total_moved_to_salary_kobo: int,
) -> WalletRead:
    progress_pct, remaining_kobo, target_reached = _compute_wallet_progress(
        balance.available_balance_kobo,
        wallet.target_amount_kobo,
    )
    can_delete, delete_blocked_reason = _delete_guard_status(balance)

    return WalletRead(
        id=wallet.id,
        user_id=wallet.user_id,
        ledger_account_id=wallet.ledger_account_id,
        name=wallet.name,
        category=wallet.category,  # type: ignore[arg-type]
        description=wallet.description,
        currency=wallet.currency,
        target_amount_kobo=wallet.target_amount_kobo,
        formatted_target_amount=(
            format_kobo_as_ngn(wallet.target_amount_kobo)
            if wallet.target_amount_kobo is not None
            else None
        ),
        available_balance_kobo=balance.available_balance_kobo,
        formatted_available_balance=format_kobo_as_ngn(balance.available_balance_kobo),
        settled_balance_kobo=balance.settled_balance_kobo,
        pending_inflow_kobo=balance.pending_inflow_kobo,
        formatted_pending_inflow=format_kobo_as_ngn(balance.pending_inflow_kobo),
        pending_outflow_kobo=balance.pending_outflow_kobo,
        formatted_pending_outflow=format_kobo_as_ngn(balance.pending_outflow_kobo),
        total_allocated_kobo=total_allocated_kobo,
        formatted_total_allocated=format_kobo_as_ngn(total_allocated_kobo),
        total_moved_to_salary_kobo=total_moved_to_salary_kobo,
        formatted_total_moved_to_salary=format_kobo_as_ngn(total_moved_to_salary_kobo),
        target_progress_pct=progress_pct,
        remaining_to_target_kobo=remaining_kobo,
        formatted_remaining_to_target=(
            format_kobo_as_ngn(remaining_kobo) if remaining_kobo is not None else None
        ),
        target_reached=target_reached,
        target_is_informational=True,
        can_delete=can_delete,
        delete_blocked_reason=delete_blocked_reason,
        created_at=wallet.created_at,
        updated_at=wallet.updated_at,
    )


def _get_owned_wallet(
    db: Session,
    *,
    user: User,
    wallet_id: uuid.UUID,
    for_update: bool = False,
) -> Wallet:
    stmt = select(Wallet).where(Wallet.id == wallet_id)
    if for_update:
        stmt = stmt.with_for_update()

    wallet = db.scalar(stmt)
    if wallet is None:
        raise WalletNotFoundError("Wallet not found.")
    if wallet.user_id != user.id:
        raise WalletOwnershipError("You do not have permission to access this wallet.")
    return wallet


def create_wallet(
    db: Session,
    *,
    user: User,
    name: str,
    category: str,
    target_amount_kobo: int | None = None,
    description: str | None = None,
    currency: str = "NGN",
) -> WalletDetailResponse:
    """Create a Purpose Wallet paired 1:1 with a non-negative ledger account (zero balance)."""
    cleaned_name = name.strip()
    if not cleaned_name:
        raise WalletValidationError("Wallet name is required.")

    normalized_category = WALLET_CATEGORY_LOOKUP.get(category.strip().lower())
    if normalized_category is None:
        raise WalletValidationError(
            f"Unsupported wallet category. Choose one of: {', '.join(VALID_WALLET_CATEGORIES)}."
        )

    if target_amount_kobo is not None:
        validate_kobo_amount(target_amount_kobo, field_name="target_amount_kobo")

    cleaned_description = description.strip() if description else None
    if cleaned_description == "":
        cleaned_description = None

    ledger_account = create_ledger_account(
        db,
        account_type="wallet",
        name=f"Wallet: {cleaned_name}"[:120],
        user_id=user.id,
        currency=currency,
        allow_negative=False,
        auto_commit=False,
    )

    wallet = Wallet(
        user_id=user.id,
        ledger_account_id=ledger_account.id,
        name=cleaned_name[:100],
        category=normalized_category,
        target_amount_kobo=target_amount_kobo,
        description=cleaned_description,
        currency=ledger_account.currency,
    )
    db.add(wallet)
    db.commit()
    db.refresh(wallet)

    return get_wallet_detail(db, user=user, wallet_id=wallet.id)


def list_wallets(
    db: Session,
    *,
    user: User,
    category: str | None = None,
) -> WalletListResponse:
    """Return all Wallets owned by `user`, ordered newest-first, with aggregate balance."""
    stmt = select(Wallet).where(Wallet.user_id == user.id)
    if category is not None and category.strip():
        normalized = WALLET_CATEGORY_LOOKUP.get(category.strip().lower())
        if normalized is None:
            raise WalletValidationError(
                f"Unsupported wallet category. Choose one of: {', '.join(VALID_WALLET_CATEGORIES)}."
            )
        stmt = stmt.where(Wallet.category == normalized)

    wallets = list(db.scalars(stmt.order_by(Wallet.created_at.desc())).all())
    account_ids = [w.ledger_account_id for w in wallets]
    currencies = {w.ledger_account_id: w.currency for w in wallets}

    balances, flows = _get_balances_and_flows_for_accounts(
        db, account_ids=account_ids, currencies_by_account=currencies
    )

    serialized = [
        _serialize_wallet(
            wallet,
            balances[wallet.ledger_account_id],
            *flows[wallet.ledger_account_id],
        )
        for wallet in wallets
    ]
    total_balance_kobo = sum(w.available_balance_kobo for w in serialized)
    target_wallet_count = sum(
        1 for w in serialized if w.target_amount_kobo is not None
    )

    return WalletListResponse(
        wallets=serialized,
        total_balance_kobo=total_balance_kobo,
        formatted_total_balance=format_kobo_as_ngn(total_balance_kobo),
        wallet_count=len(serialized),
        target_wallet_count=target_wallet_count,
        categories=list(VALID_WALLET_CATEGORIES),
    )


def get_wallet_detail(
    db: Session,
    *,
    user: User,
    wallet_id: uuid.UUID,
    activity_limit: int = 20,
) -> WalletDetailResponse:
    """Return full FR-10 Wallet detail view: ledger balances, progress, and activity."""
    wallet = _get_owned_wallet(db, user=user, wallet_id=wallet_id)
    balances, flows = _get_balances_and_flows_for_accounts(
        db,
        account_ids=[wallet.ledger_account_id],
        currencies_by_account={wallet.ledger_account_id: wallet.currency},
    )
    balance = balances[wallet.ledger_account_id]
    allocated, moved_to_salary = flows[wallet.ledger_account_id]
    serialized = _serialize_wallet(wallet, balance, allocated, moved_to_salary)

    total_activity_count = int(
        db.scalar(
            select(func.count(LedgerEntry.id)).where(
                LedgerEntry.account_id == wallet.ledger_account_id
            )
        )
        or 0
    )

    entry_rows = db.execute(
        select(LedgerEntry, LedgerTransaction)
        .join(LedgerTransaction, LedgerEntry.transaction_id == LedgerTransaction.id)
        .where(LedgerEntry.account_id == wallet.ledger_account_id)
        .order_by(LedgerTransaction.created_at.desc(), LedgerEntry.created_at.desc())
        .limit(activity_limit)
    ).all()

    recent_activity = [
        WalletActivityItem(
            transaction_id=tx.id,
            reference=tx.reference,
            transaction_type=tx.transaction_type,
            direction=entry.direction,  # type: ignore[arg-type]
            status=tx.status,
            amount_kobo=entry.amount_kobo,
            formatted_amount=format_kobo_as_ngn(entry.amount_kobo),
            currency=entry.currency,
            description=tx.description,
            provider_reference=tx.provider_reference,
            occurred_at=tx.settled_at or tx.created_at,
            created_at=tx.created_at,
        )
        for entry, tx in entry_rows
    ]

    linked_rule_row = db.scalar(
        select(SplitRule).where(
            SplitRule.wallet_id == wallet.id,
            SplitRule.is_deleted.is_(False),
        )
    )
    linked_rule = None
    if linked_rule_row is not None:
        method_val = linked_rule_row.method
        api_val = (
            linked_rule_row.value
            if method_val == "fixed"
            else format_percentage_from_bps(linked_rule_row.value)
        )
        formatted_alloc = (
            format_kobo_as_ngn(linked_rule_row.value)
            if method_val == "fixed"
            else f"{api_val}%"
        )
        linked_rule = WalletLinkedRuleSummary(
            id=linked_rule_row.id,
            name=linked_rule_row.name,
            method=method_val,  # type: ignore[arg-type]
            value=api_val,
            formatted_allocation=formatted_alloc,
            priority=linked_rule_row.priority,
            status=linked_rule_row.status,
        )

    return WalletDetailResponse(
        wallet=serialized,
        linked_rule=linked_rule,
        recent_activity=recent_activity,
        activity_count=total_activity_count,
    )


def update_wallet(
    db: Session,
    *,
    user: User,
    wallet_id: uuid.UUID,
    fields_set: set[str],
    name: str | None = None,
    category: str | None = None,
    target_amount_kobo: int | None = None,
    description: str | None = None,
) -> WalletDetailResponse:
    """Update Wallet metadata and/or edit or remove its optional target amount."""
    wallet = _get_owned_wallet(db, user=user, wallet_id=wallet_id, for_update=True)

    if "name" in fields_set and name is not None:
        cleaned_name = name.strip()
        if not cleaned_name:
            raise WalletValidationError("Wallet name is required.")
        wallet.name = cleaned_name[:100]
        ledger_account = db.get(LedgerAccount, wallet.ledger_account_id)
        if ledger_account is not None:
            ledger_account.name = f"Wallet: {wallet.name}"[:120]
            db.add(ledger_account)

    if "category" in fields_set and category is not None:
        normalized = WALLET_CATEGORY_LOOKUP.get(category.strip().lower())
        if normalized is None:
            raise WalletValidationError(
                f"Unsupported wallet category. Choose one of: {', '.join(VALID_WALLET_CATEGORIES)}."
            )
        wallet.category = normalized

    if "target_amount_kobo" in fields_set:
        if target_amount_kobo is not None:
            validate_kobo_amount(target_amount_kobo, field_name="target_amount_kobo")
        wallet.target_amount_kobo = target_amount_kobo

    if "description" in fields_set:
        cleaned_desc = description.strip() if description else None
        wallet.description = cleaned_desc if cleaned_desc else None

    db.add(wallet)
    db.commit()
    db.refresh(wallet)

    return get_wallet_detail(db, user=user, wallet_id=wallet.id)


def delete_wallet(
    db: Session,
    *,
    user: User,
    wallet_id: uuid.UUID,
) -> None:
    """Delete an empty Wallet configuration; blocks non-zero balance or pending activity."""
    wallet = _get_owned_wallet(db, user=user, wallet_id=wallet_id, for_update=True)
    balance = get_account_balance(db, wallet.ledger_account_id)
    can_delete, blocked_reason = _delete_guard_status(balance)
    if not can_delete:
        raise WalletDeleteBlockedError(
            blocked_reason or "Wallet cannot be deleted right now."
        )

    # Preserve LedgerAccount & historical LedgerEntry rows for audit integrity; remove only the Wallet configuration.
    db.delete(wallet)
    db.commit()
