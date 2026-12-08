"""Purpose Wallet business logic backed by the double-entry ledger (FR-09, FR-10)."""

from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import UTC, datetime

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.models.ledger import LedgerAccount, LedgerEntry, LedgerTransaction
from app.models.salary import SalaryAccount
from app.models.split_rule import SplitRule
from app.models.user import User
from app.models.wallet import (
    VALID_WALLET_ACCENT_COLORS,
    VALID_WALLET_CATEGORIES,
    WALLET_ACCENT_COLOR_LOOKUP,
    WALLET_CATEGORY_LOOKUP,
    Wallet,
)
from app.schemas.split_rule import format_percentage_from_bps
from app.schemas.wallet import (
    WalletActivityItem,
    WalletDetailResponse,
    WalletLinkedRuleSummary,
    WalletListResponse,
    WalletMoveToSalaryPreviewResponse,
    WalletMoveToSalaryResponse,
    WalletRead,
)
from app.services.kyc import get_or_none_kyc_record, is_kyc_fully_approved
from app.services.ledger import (
    AccountBalance,
    InsufficientFundsError,
    LedgerEntryInput,
    create_ledger_account,
    format_kobo_as_ngn,
    get_account_balance,
    post_transaction,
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


class WalletMoveUnsupportedError(WalletError):
    """Raised when Wallet-to-Salary movement is disabled by feature flag or provider."""


class WalletMoveForbiddenError(WalletError):
    """Raised when user eligibility (e.g. KYC approval) blocks Wallet-to-Salary movement."""


class WalletMoveConflictError(WalletError):
    """Raised on pending holds, missing salary account, or conflicting idempotency reuse."""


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
        accent_color=wallet.accent_color,  # type: ignore[arg-type]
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
    accent_color: str | None = None,
    target_amount_kobo: int | None = None,
    description: str | None = None,
    currency: str = "NGN",
    move_to_salary_supported: bool = False,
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

    normalized_accent: str | None = None
    if accent_color is not None and accent_color.strip():
        normalized_accent = WALLET_ACCENT_COLOR_LOOKUP.get(accent_color.strip().lower())
        if normalized_accent is None:
            raise WalletValidationError(
                f"Unsupported accent color. Choose one of: {', '.join(VALID_WALLET_ACCENT_COLORS)}."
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
        accent_color=normalized_accent,
        target_amount_kobo=target_amount_kobo,
        description=cleaned_description,
        currency=ledger_account.currency,
    )
    db.add(wallet)
    db.commit()
    db.refresh(wallet)

    return get_wallet_detail(
        db,
        user=user,
        wallet_id=wallet.id,
        move_to_salary_supported=move_to_salary_supported,
    )


def _evaluate_move_to_salary_eligibility(
    db: Session,
    *,
    user: User,
    wallet: Wallet,
    balance: AccountBalance,
    move_to_salary_supported: bool,
) -> tuple[bool, bool, str | None, SalaryAccount | None]:
    """Return `(supported, eligible, blocked_reason, salary_account)` for FR-11."""
    if not move_to_salary_supported:
        return (
            False,
            False,
            "Wallet-to-salary movement is currently disabled or unsupported by the active payment provider.",
            None,
        )

    salary_account = db.scalar(
        select(SalaryAccount).where(SalaryAccount.user_id == user.id)
    )

    kyc_record = get_or_none_kyc_record(db, user)
    if not is_kyc_fully_approved(user, kyc_record):
        return (
            True,
            False,
            "Identity verification (KYC) must be approved before moving wallet funds.",
            salary_account,
        )

    if (
        salary_account is None
        or salary_account.status != "active"
        or salary_account.ledger_account_id is None
    ):
        return (
            True,
            False,
            "An active provisioned Salary Account is required before moving wallet funds.",
            salary_account,
        )

    if balance.pending_inflow_kobo > 0 or balance.pending_outflow_kobo > 0:
        return (
            True,
            False,
            "Funds cannot be moved while this wallet has pending transactions.",
            salary_account,
        )

    if balance.available_balance_kobo <= 0:
        return (
            True,
            False,
            "This wallet has no available balance to move.",
            salary_account,
        )

    if salary_account.currency != wallet.currency:
        return (
            True,
            False,
            "Currency mismatch between Wallet and Salary Account.",
            salary_account,
        )

    return True, True, None, salary_account


def list_wallets(
    db: Session,
    *,
    user: User,
    category: str | None = None,
    move_to_salary_supported: bool = False,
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
        move_to_salary_supported=move_to_salary_supported,
    )


def get_wallet_detail(
    db: Session,
    *,
    user: User,
    wallet_id: uuid.UUID,
    activity_limit: int = 20,
    move_to_salary_supported: bool = False,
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

    supported, eligible, blocked_reason, _ = _evaluate_move_to_salary_eligibility(
        db,
        user=user,
        wallet=wallet,
        balance=balance,
        move_to_salary_supported=move_to_salary_supported,
    )

    return WalletDetailResponse(
        wallet=serialized,
        linked_rule=linked_rule,
        recent_activity=recent_activity,
        activity_count=total_activity_count,
        move_to_salary_supported=supported,
        move_to_salary_eligible=eligible,
        move_to_salary_blocked_reason=blocked_reason if supported else None,
    )


def update_wallet(
    db: Session,
    *,
    user: User,
    wallet_id: uuid.UUID,
    fields_set: set[str],
    name: str | None = None,
    category: str | None = None,
    accent_color: str | None = None,
    target_amount_kobo: int | None = None,
    description: str | None = None,
    move_to_salary_supported: bool = False,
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

    if "accent_color" in fields_set:
        if accent_color is None or not accent_color.strip():
            wallet.accent_color = None
        else:
            normalized_accent = WALLET_ACCENT_COLOR_LOOKUP.get(
                accent_color.strip().lower()
            )
            if normalized_accent is None:
                raise WalletValidationError(
                    f"Unsupported accent color. Choose one of: {', '.join(VALID_WALLET_ACCENT_COLORS)}."
                )
            wallet.accent_color = normalized_accent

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

    return get_wallet_detail(
        db,
        user=user,
        wallet_id=wallet.id,
        move_to_salary_supported=move_to_salary_supported,
    )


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


def preview_wallet_move_to_salary(
    db: Session,
    *,
    user: User,
    wallet_id: uuid.UUID,
    amount_kobo: int | None = None,
    move_to_salary_supported: bool = False,
) -> WalletMoveToSalaryPreviewResponse:
    """Validate eligibility and return confirmation screen data for Wallet -> Salary transfer."""
    if not move_to_salary_supported:
        raise WalletMoveUnsupportedError(
            "Wallet-to-salary movement is currently disabled or unsupported by the active payment provider."
        )

    wallet = _get_owned_wallet(db, user=user, wallet_id=wallet_id)
    balance = get_account_balance(db, wallet.ledger_account_id)
    _, eligible, blocked_reason, salary_account = _evaluate_move_to_salary_eligibility(
        db,
        user=user,
        wallet=wallet,
        balance=balance,
        move_to_salary_supported=move_to_salary_supported,
    )

    fee_kobo = 0
    net_credit_kobo: int | None = None
    projected_wallet_balance_kobo: int | None = None

    if amount_kobo is not None:
        validate_kobo_amount(amount_kobo, field_name="amount_kobo")
        if eligible and amount_kobo > balance.available_balance_kobo:
            eligible = False
            blocked_reason = (
                f"Requested amount exceeds available wallet balance "
                f"({format_kobo_as_ngn(balance.available_balance_kobo)})."
            )
        else:
            net_credit_kobo = max(0, amount_kobo - fee_kobo)
            projected_wallet_balance_kobo = max(
                0, balance.available_balance_kobo - amount_kobo
            )

    return WalletMoveToSalaryPreviewResponse(
        feature_enabled=True,
        eligible=eligible,
        blocked_reason=blocked_reason,
        source_wallet_id=wallet.id,
        source_wallet_name=wallet.name,
        source_wallet_category=wallet.category,  # type: ignore[arg-type]
        source_available_balance_kobo=balance.available_balance_kobo,
        formatted_source_available_balance=format_kobo_as_ngn(
            balance.available_balance_kobo
        ),
        destination_salary_account_id=salary_account.id if salary_account else None,
        destination_account_name=salary_account.account_name if salary_account else None,
        destination_account_number=salary_account.account_number if salary_account else None,
        destination_bank_name=salary_account.bank_name if salary_account else None,
        requested_amount_kobo=amount_kobo,
        formatted_requested_amount=(
            format_kobo_as_ngn(amount_kobo) if amount_kobo is not None else None
        ),
        fee_kobo=fee_kobo,
        formatted_fee=format_kobo_as_ngn(fee_kobo),
        net_credit_kobo=net_credit_kobo,
        formatted_net_credit=(
            format_kobo_as_ngn(net_credit_kobo) if net_credit_kobo is not None else None
        ),
        projected_wallet_balance_kobo=projected_wallet_balance_kobo,
        formatted_projected_wallet_balance=(
            format_kobo_as_ngn(projected_wallet_balance_kobo)
            if projected_wallet_balance_kobo is not None
            else None
        ),
        currency=wallet.currency,
        is_internal_movement=True,
    )


def move_wallet_to_salary(
    db: Session,
    *,
    user: User,
    wallet_id: uuid.UUID,
    amount_kobo: int,
    idempotency_key: str,
    note: str | None = None,
    move_to_salary_supported: bool = False,
) -> WalletMoveToSalaryResponse:
    """Atomically move funds internally from a Wallet back to the user's Salary Account."""
    if not move_to_salary_supported:
        raise WalletMoveUnsupportedError(
            "Wallet-to-salary movement is currently disabled or unsupported by the active payment provider."
        )

    cleaned_idem = idempotency_key.strip()
    if len(cleaned_idem) < 4:
        raise WalletValidationError("A valid idempotency key (at least 4 characters) is required.")

    validate_kobo_amount(amount_kobo, field_name="amount_kobo")

    kyc_record = get_or_none_kyc_record(db, user)
    if not is_kyc_fully_approved(user, kyc_record):
        raise WalletMoveForbiddenError(
            "Identity verification (KYC) must be approved before moving wallet funds."
        )

    wallet = _get_owned_wallet(db, user=user, wallet_id=wallet_id, for_update=True)
    salary_account = db.scalar(
        select(SalaryAccount)
        .where(SalaryAccount.user_id == user.id)
        .with_for_update()
    )
    if (
        salary_account is None
        or salary_account.status != "active"
        or salary_account.ledger_account_id is None
    ):
        raise WalletMoveConflictError(
            "An active provisioned Salary Account is required before moving wallet funds."
        )

    scoped_idem_key = f"w2s:{user.id}:{wallet.id}:{cleaned_idem}"[:128]
    existing_tx = db.scalar(
        select(LedgerTransaction).where(
            LedgerTransaction.idempotency_key == scoped_idem_key
        )
    )
    if existing_tx is not None:
        existing_meta = (
            existing_tx.metadata_json
            if isinstance(existing_tx.metadata_json, dict)
            else {}
        )
        if (
            existing_tx.user_id != user.id
            or existing_tx.transaction_type != "wallet_to_salary"
            or existing_meta.get("wallet_id") != str(wallet.id)
            or existing_tx.amount_kobo != amount_kobo
        ):
            raise WalletMoveConflictError(
                "Idempotency key has already been used for a different Wallet transfer request."
            )

        wallet_detail = get_wallet_detail(
            db,
            user=user,
            wallet_id=wallet.id,
            move_to_salary_supported=move_to_salary_supported,
        )
        salary_bal = get_account_balance(db, salary_account.ledger_account_id)
        return WalletMoveToSalaryResponse(
            idempotent_replay=True,
            is_internal_movement=True,
            transaction_id=existing_tx.id,
            reference=existing_tx.reference,
            status=existing_tx.status,
            amount_kobo=existing_tx.amount_kobo,
            formatted_amount=format_kobo_as_ngn(existing_tx.amount_kobo),
            fee_kobo=0,
            formatted_fee=format_kobo_as_ngn(0),
            source_wallet=wallet_detail.wallet,
            destination_salary_account_id=salary_account.id,
            destination_account_name=salary_account.account_name,
            destination_account_number=salary_account.account_number,
            destination_bank_name=salary_account.bank_name,
            salary_account_balance_kobo=salary_bal.available_balance_kobo,
            formatted_salary_account_balance=format_kobo_as_ngn(
                salary_bal.available_balance_kobo
            ),
            occurred_at=existing_tx.settled_at or existing_tx.created_at,
            message="Duplicate request ignored; returning the original movement record.",
        )

    balance = get_account_balance(db, wallet.ledger_account_id)
    if balance.pending_inflow_kobo > 0 or balance.pending_outflow_kobo > 0:
        raise WalletMoveConflictError(
            "Funds cannot be moved while this wallet has pending transactions."
        )
    if salary_account.currency != wallet.currency:
        raise WalletValidationError("Currency mismatch between Wallet and Salary Account.")
    if amount_kobo > balance.available_balance_kobo:
        raise WalletValidationError(
            f"Requested amount exceeds available wallet balance ({format_kobo_as_ngn(balance.available_balance_kobo)})."
        )

    cleaned_note = note.strip() if note else None
    description = (
        cleaned_note
        or f"Internal move from {wallet.name} wallet to Salary Account"
    )

    try:
        tx = post_transaction(
            db,
            [
                LedgerEntryInput(
                    account_id=wallet.ledger_account_id,
                    direction="debit",
                    amount_kobo=amount_kobo,
                    currency=wallet.currency,
                ),
                LedgerEntryInput(
                    account_id=salary_account.ledger_account_id,
                    direction="credit",
                    amount_kobo=amount_kobo,
                    currency=wallet.currency,
                ),
            ],
            transaction_type="wallet_to_salary",
            idempotency_key=scoped_idem_key,
            status="successful",
            user_id=user.id,
            description=description,
            metadata_json={
                "wallet_id": str(wallet.id),
                "wallet_name": wallet.name,
                "salary_account_id": str(salary_account.id),
                "movement_type": "internal_wallet_to_salary",
                "fee_kobo": 0,
            },
            auto_commit=False,
        )
    except InsufficientFundsError as exc:
        raise WalletValidationError(str(exc)) from exc

    db.commit()
    db.refresh(tx)

    wallet_detail = get_wallet_detail(
        db,
        user=user,
        wallet_id=wallet.id,
        move_to_salary_supported=move_to_salary_supported,
    )
    salary_bal = get_account_balance(db, salary_account.ledger_account_id)

    return WalletMoveToSalaryResponse(
        idempotent_replay=False,
        is_internal_movement=True,
        transaction_id=tx.id,
        reference=tx.reference,
        status=tx.status,
        amount_kobo=tx.amount_kobo,
        formatted_amount=format_kobo_as_ngn(tx.amount_kobo),
        fee_kobo=0,
        formatted_fee=format_kobo_as_ngn(0),
        source_wallet=wallet_detail.wallet,
        destination_salary_account_id=salary_account.id,
        destination_account_name=salary_account.account_name,
        destination_account_number=salary_account.account_number,
        destination_bank_name=salary_account.bank_name,
        salary_account_balance_kobo=salary_bal.available_balance_kobo,
        formatted_salary_account_balance=format_kobo_as_ngn(
            salary_bal.available_balance_kobo
        ),
        occurred_at=tx.settled_at or tx.created_at or datetime.now(UTC),
        message=(
            f"Moved {format_kobo_as_ngn(tx.amount_kobo)} from {wallet.name} "
            f"to your Salary Account."
        ),
    )
