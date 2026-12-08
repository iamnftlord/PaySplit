"""Dashboard summary, transaction query/detail, PDF receipt, and reconciled statement services (FR-21 -> FR-23)."""

from __future__ import annotations

import csv
import io
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models.beneficiary import Beneficiary
from app.models.ledger import (
    VALID_TRANSACTION_STATUSES,
    VALID_TRANSACTION_TYPES,
    LedgerAccount,
    LedgerEntry,
    LedgerTransaction,
)
from app.models.split_execution import SplitExecution, SplitExecutionItem
from app.models.split_rule import SplitRule
from app.models.user import User
from app.models.wallet import Wallet
from app.schemas.reporting import (
    DashboardSetupPrompt,
    DashboardSummaryResponse,
    LedgerEntryLegRead,
    LinkedExecutionRef,
    LinkedRuleRef,
    MonthlyCashFlowBucket,
    StatementSummaryResponse,
    TransactionDetailRead,
    TransactionListResponse,
    TransactionSummaryRead,
)
from app.schemas.salary import (
    ExpectedSalaryScheduleResponse,
    SalaryAccountBalanceSummary,
    SalaryAccountRead,
)
from app.services.beneficiaries import mask_account_number
from app.services.ledger import format_kobo_as_ngn, get_account_balance
from app.services.pdf_builder import build_receipt_pdf, build_statement_pdf
from app.services.profile import build_onboarding_status
from app.services.salary import (
    LAGOS_TZ,
    describe_expected_salary_schedule,
    format_balance_summary,
    get_salary_account_by_user,
)
from app.services.split_engine import list_split_executions, preview_manual_split
from app.services.wallets import list_wallets


class ReportingError(Exception):
    """Base domain exception for transactions, receipts, and statements."""


class TransactionAccessNotFoundError(ReportingError):
    """Raised when transaction does not exist."""


class TransactionOwnershipError(ReportingError):
    """Raised when accessing another user's transaction."""


class ReceiptUnavailableError(ReportingError):
    """Raised when requesting a PDF receipt for a non-successful transaction."""


class ReportingValidationError(ReportingError):
    """Raised on invalid filters, date ranges, or export formats."""


_TX_TYPE_LABELS: dict[str, str] = {
    "salary_receipt": "Salary Received",
    "wallet_allocation": "Wallet Allocation",
    "wallet_to_salary": "Wallet to Salary",
    "beneficiary_transfer": "Beneficiary Transfer",
    "fee": "Transfer Fee",
    "reversal": "Reversal",
    "adjustment": "Adjustment",
}


def _as_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _format_tx_timestamp(dt: datetime) -> str:
    utc_dt = _as_utc(dt) or datetime.now(UTC)
    return utc_dt.astimezone(LAGOS_TZ).strftime("%Y-%m-%d %H:%M:%S WAT")


def _lagos_day_bounds(
    start_date: date, end_date: date
) -> tuple[datetime, datetime]:
    start_dt = datetime.combine(start_date, time.min, tzinfo=LAGOS_TZ).astimezone(UTC)
    end_dt = datetime.combine(end_date, time.max, tzinfo=LAGOS_TZ).astimezone(UTC)
    return start_dt, end_dt


@dataclass
class _TransactionContext:
    """Preloaded maps to enrich user transactions cleanly without N+1 queries."""

    wallets_by_id: dict[uuid.UUID, Wallet]
    wallets_by_ledger_id: dict[uuid.UUID, Wallet]
    beneficiaries_by_id: dict[uuid.UUID, Beneficiary]
    exec_item_by_tx_id: dict[uuid.UUID, tuple[SplitExecutionItem, SplitExecution]]


def _load_tx_context(
    db: Session, user_id: uuid.UUID, tx_ids: list[uuid.UUID]
) -> _TransactionContext:
    wallets = list(db.scalars(select(Wallet).where(Wallet.user_id == user_id)).all())
    wallets_by_id = {w.id: w for w in wallets}
    wallets_by_ledger_id = {w.ledger_account_id: w for w in wallets}

    beneficiaries = list(
        db.scalars(select(Beneficiary).where(Beneficiary.user_id == user_id)).all()
    )
    beneficiaries_by_id = {b.id: b for b in beneficiaries}

    exec_item_by_tx_id: dict[uuid.UUID, tuple[SplitExecutionItem, SplitExecution]] = {}
    if tx_ids:
        rows = db.execute(
            select(SplitExecutionItem, SplitExecution)
            .join(SplitExecution, SplitExecutionItem.execution_id == SplitExecution.id)
            .where(SplitExecutionItem.ledger_transaction_id.in_(tx_ids))
        ).all()
        for item_row, exec_row in rows:
            if item_row.ledger_transaction_id is not None:
                exec_item_by_tx_id[item_row.ledger_transaction_id] = (
                    item_row,
                    exec_row,
                )

    return _TransactionContext(
        wallets_by_id=wallets_by_id,
        wallets_by_ledger_id=wallets_by_ledger_id,
        beneficiaries_by_id=beneficiaries_by_id,
        exec_item_by_tx_id=exec_item_by_tx_id,
    )


def _extract_uuid_from_meta(meta: dict | None, key: str) -> uuid.UUID | None:
    if not isinstance(meta, dict):
        return None
    raw = meta.get(key)
    if not isinstance(raw, str) or not raw:
        return None
    try:
        return uuid.UUID(raw)
    except ValueError:
        return None


def _enrich_transaction(
    tx: LedgerTransaction, ctx: _TransactionContext
) -> TransactionSummaryRead:
    meta = tx.metadata_json if isinstance(tx.metadata_json, dict) else {}
    linked_pair = ctx.exec_item_by_tx_id.get(tx.id)
    linked_item = linked_pair[0] if linked_pair else None
    linked_exec = linked_pair[1] if linked_pair else None

    wallet_id = (
        linked_item.wallet_id
        if linked_item and linked_item.wallet_id
        else _extract_uuid_from_meta(meta, "wallet_id")
    )
    beneficiary_id = (
        linked_item.beneficiary_id
        if linked_item and linked_item.beneficiary_id
        else _extract_uuid_from_meta(meta, "beneficiary_id")
    )
    split_rule_id = (
        linked_item.split_rule_id
        if linked_item and linked_item.split_rule_id
        else _extract_uuid_from_meta(meta, "split_rule_id")
    )
    split_execution_id = (
        linked_exec.id
        if linked_exec is not None
        else _extract_uuid_from_meta(meta, "split_execution_id")
    )

    if wallet_id is None and tx.entries:
        for entry in tx.entries:
            matched_wallet = ctx.wallets_by_ledger_id.get(entry.account_id)
            if matched_wallet is not None:
                wallet_id = matched_wallet.id
                break

    fee_kobo = 0
    if isinstance(meta.get("fee_kobo"), int) and not isinstance(meta.get("fee_kobo"), bool):
        fee_kobo = max(0, meta["fee_kobo"])

    tx_type = tx.transaction_type
    tx_label = _TX_TYPE_LABELS.get(tx_type, tx_type.replace("_", " ").title())
    is_internal = tx_type in {"wallet_allocation", "wallet_to_salary"}
    is_inflow = tx_type == "salary_receipt" and tx.status == "successful"

    source_label = "PaySplit Account"
    destination_label = "PaySplit Account"
    category_or_dest = tx_label
    category_label = tx_label

    if tx_type == "salary_receipt":
        sender = meta.get("sender_name")
        sender_bank = meta.get("sender_bank")
        if sender and sender_bank:
            source_label = f"{sender} ({sender_bank})"
        elif sender:
            source_label = str(sender)
        else:
            source_label = "External Salary Deposit"
        destination_label = "Dedicated Salary Account"
        category_or_dest = "Salary"
        category_label = "Salary"
    elif tx_type == "wallet_allocation":
        source_label = "Dedicated Salary Account"
        wallet_obj = ctx.wallets_by_id.get(wallet_id) if wallet_id else None
        if linked_item is not None:
            destination_label = linked_item.destination_name_snapshot
        elif wallet_obj is not None:
            destination_label = wallet_obj.name
        else:
            destination_label = "Purpose Wallet"
        category_or_dest = "Wallet"
        category_label = wallet_obj.category if wallet_obj and wallet_obj.category else "Savings"
    elif tx_type == "wallet_to_salary":
        wallet_obj = ctx.wallets_by_id.get(wallet_id) if wallet_id else None
        if wallet_obj is not None:
            source_label = wallet_obj.name
        else:
            source_label = "Purpose Wallet"
        destination_label = "Dedicated Salary Account"
        category_or_dest = "Wallet Return"
        category_label = wallet_obj.category if wallet_obj and wallet_obj.category else "Wallet"
    elif tx_type == "beneficiary_transfer":
        source_label = "Dedicated Salary Account"
        ben_obj = ctx.beneficiaries_by_id.get(beneficiary_id) if beneficiary_id else None
        if linked_item is not None:
            detail = linked_item.destination_detail_snapshot
            destination_label = (
                f"{linked_item.destination_name_snapshot} ({detail})"
                if detail
                else linked_item.destination_name_snapshot
            )
        elif ben_obj is not None:
            masked, _ = mask_account_number(ben_obj.account_number)
            destination_label = f"{ben_obj.name} ({ben_obj.bank_name} • {masked})"
        else:
            destination_label = "External Beneficiary"
        category_or_dest = "Beneficiary"
        category_label = ben_obj.category if ben_obj and ben_obj.category else "Beneficiary"
    elif tx_type == "reversal":
        source_label = "Clearing / Offset"
        destination_label = "Dedicated Salary Account"
        category_or_dest = "Reversal"
        category_label = "Reversal"
    else:
        credit_accts = [
            e.account.name for e in tx.entries if e.direction == "credit" and e.account
        ]
        debit_accts = [
            e.account.name for e in tx.entries if e.direction == "debit" and e.account
        ]
        if debit_accts:
            source_label = debit_accts[0]
        if credit_accts:
            destination_label = credit_accts[0]

    occurred = _as_utc(tx.settled_at or tx.created_at) or datetime.now(UTC)

    return TransactionSummaryRead(
        id=tx.id,
        reference=tx.reference,
        transaction_type=tx_type,
        transaction_type_label=tx_label,
        category_or_destination=category_or_dest,
        category_label=category_label,
        status=tx.status,
        amount_kobo=tx.amount_kobo,
        formatted_amount=format_kobo_as_ngn(tx.amount_kobo),
        fee_kobo=fee_kobo,
        formatted_fee=format_kobo_as_ngn(fee_kobo),
        currency=tx.currency,
        is_inflow_to_customer=is_inflow,
        is_internal_transfer=is_internal,
        source_label=source_label,
        destination_label=destination_label,
        description=tx.description,
        provider_reference=tx.provider_reference,
        wallet_id=wallet_id,
        beneficiary_id=beneficiary_id,
        split_execution_id=split_execution_id,
        split_rule_id=split_rule_id,
        receipt_available=(tx.status == "successful"),
        occurred_at=occurred,
        created_at=_as_utc(tx.created_at) or occurred,
    )


def _fetch_user_transactions(
    db: Session, user_id: uuid.UUID
) -> tuple[list[LedgerTransaction], _TransactionContext]:
    txs = list(
        db.scalars(
            select(LedgerTransaction)
            .options(
                selectinload(LedgerTransaction.entries).selectinload(
                    LedgerEntry.account
                )
            )
            .where(LedgerTransaction.user_id == user_id)
            .order_by(LedgerTransaction.created_at.desc())
        ).all()
    )
    ctx = _load_tx_context(db, user_id, [t.id for t in txs])
    return txs, ctx


def list_transactions(
    db: Session,
    *,
    user: User,
    transaction_type: str | None = None,
    destination_group: Literal["all", "wallet", "beneficiary"] | None = None,
    flow: Literal["all", "money_in", "money_out"] | None = None,
    status_filter: str | None = None,
    wallet_id: uuid.UUID | None = None,
    beneficiary_id: uuid.UUID | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
    search: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> TransactionListResponse:
    """List user ledger transactions with multi-criteria filtering & search (11.3)."""
    if start_date and end_date and start_date > end_date:
        raise ReportingValidationError("start_date cannot be after end_date.")

    norm_type: str | None = None
    if transaction_type and transaction_type.strip().lower() not in {"", "all"}:
        cand = transaction_type.strip().lower()
        if cand not in VALID_TRANSACTION_TYPES:
            raise ReportingValidationError(
                f"Unsupported transaction_type filter: {transaction_type!r}."
            )
        norm_type = cand

    norm_status: str | None = None
    if status_filter and status_filter.strip().lower() not in {"", "all"}:
        cand = status_filter.strip().lower()
        if cand not in VALID_TRANSACTION_STATUSES:
            raise ReportingValidationError(
                f"Unsupported status filter: {status_filter!r}."
            )
        norm_status = cand

    txs, ctx = _fetch_user_transactions(db, user.id)
    enriched = [_enrich_transaction(tx, ctx) for tx in txs]
    total_count = len(enriched)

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
    q = search.strip().lower() if search else ""

    filtered: list[TransactionSummaryRead] = []
    for item in enriched:
        if norm_type and item.transaction_type != norm_type:
            continue
        if destination_group == "wallet" and item.transaction_type not in {
            "wallet_allocation",
            "wallet_to_salary",
        }:
            continue
        if destination_group == "beneficiary" and item.transaction_type != "beneficiary_transfer":
            continue
        if flow == "money_in" and not (
            item.is_inflow_to_customer or item.transaction_type == "wallet_to_salary"
        ):
            continue
        if flow == "money_out" and (
            item.is_inflow_to_customer or item.transaction_type == "wallet_to_salary"
        ):
            continue
        if norm_status and item.status != norm_status:
            continue
        if wallet_id and item.wallet_id != wallet_id:
            continue
        if beneficiary_id and item.beneficiary_id != beneficiary_id:
            continue
        if start_utc and item.occurred_at < start_utc:
            continue
        if end_utc and item.occurred_at > end_utc:
            continue
        if q:
            haystack = " ".join(
                filter(
                    None,
                    [
                        item.reference,
                        item.description,
                        item.provider_reference,
                        item.source_label,
                        item.destination_label,
                        item.transaction_type_label,
                        item.category_label,
                    ],
                )
            ).lower()
            if q not in haystack:
                continue
        filtered.append(item)

    return TransactionListResponse(
        transactions=filtered[offset : offset + limit],
        total_count=total_count,
        filtered_count=len(filtered),
    )


def get_transaction_detail(
    db: Session, *, user: User, transaction_id: uuid.UUID
) -> TransactionDetailRead:
    """Return full FR-23 transaction detail including legs, links, and status notices."""
    tx = db.scalar(
        select(LedgerTransaction)
        .options(
            selectinload(LedgerTransaction.entries).selectinload(LedgerEntry.account)
        )
        .where(LedgerTransaction.id == transaction_id)
    )
    if tx is None:
        raise TransactionAccessNotFoundError("Transaction not found.")
    if tx.user_id != user.id:
        raise TransactionOwnershipError(
            "You do not have permission to access this transaction."
        )

    ctx = _load_tx_context(db, user.id, [tx.id])
    summary = _enrich_transaction(tx, ctx)

    linked_pair = ctx.exec_item_by_tx_id.get(tx.id)
    linked_execution: LinkedExecutionRef | None = None
    linked_rule: LinkedRuleRef | None = None
    failure_reason: str | None = None

    if linked_pair is not None:
        item_row, exec_row = linked_pair
        linked_execution = LinkedExecutionRef(
            id=exec_row.id,
            execution_ref=exec_row.execution_ref,
            trigger_type=exec_row.trigger_type,
            status=exec_row.status,
        )
        linked_rule = LinkedRuleRef(
            id=item_row.split_rule_id,
            name=item_row.rule_name_snapshot,
        )
        if tx.status in {"failed", "pending"}:
            failure_reason = item_row.reason

    meta = tx.metadata_json if isinstance(tx.metadata_json, dict) else {}
    if not failure_reason and isinstance(meta.get("failure_reason"), str):
        failure_reason = meta["failure_reason"]

    status_notice: str | None = None
    if tx.status == "pending":
        status_notice = (
            "This transaction is awaiting confirmation from the provider and should not be treated as failed or settled yet."
        )
    elif tx.status == "failed":
        status_notice = (
            failure_reason
            or "Transaction did not complete; any reserved hold has been released back to available balance."
        )
    elif tx.status == "reversed":
        status_notice = "This transaction has been reversed via an offsetting ledger entry."

    legs = [
        LedgerEntryLegRead(
            id=e.id,
            account_id=e.account_id,
            account_name=e.account.name if e.account else "Ledger Account",
            account_type=e.account.account_type if e.account else "unknown",
            direction=e.direction,  # type: ignore[arg-type]
            amount_kobo=e.amount_kobo,
            formatted_amount=format_kobo_as_ngn(e.amount_kobo),
            currency=e.currency,
        )
        for e in tx.entries
    ]

    return TransactionDetailRead(
        **summary.model_dump(),
        linked_execution=linked_execution,
        linked_rule=linked_rule,
        failure_reason=failure_reason,
        status_notice=status_notice,
        entries=legs,
    )


def generate_transaction_receipt_pdf(
    db: Session, *, user: User, transaction_id: uuid.UUID
) -> tuple[str, bytes]:
    """Build a downloadable PDF receipt strictly for successful transactions (11.5)."""
    detail = get_transaction_detail(db, user=user, transaction_id=transaction_id)
    if not detail.receipt_available or detail.status != "successful":
        raise ReceiptUnavailableError(
            f"Receipts are only generated for successful transactions (current status: {detail.status})."
        )

    pdf_bytes = build_receipt_pdf(
        reference=detail.reference,
        transaction_type_label=detail.transaction_type_label,
        status=detail.status,
        amount_text=detail.formatted_amount,
        fee_text=detail.formatted_fee,
        currency=detail.currency,
        occurred_at_text=_format_tx_timestamp(detail.occurred_at),
        source_label=detail.source_label,
        destination_label=detail.destination_label,
        description=detail.description,
        provider_reference=detail.provider_reference,
        linked_rule_name=detail.linked_rule.name if detail.linked_rule else None,
        linked_execution_ref=(
            detail.linked_execution.execution_ref if detail.linked_execution else None
        ),
    )
    return f"paysplit-receipt-{detail.reference}.pdf", pdf_bytes


@dataclass
class _StatementDataset:
    summary: StatementSummaryResponse
    rows: list[TransactionSummaryRead]
    net_impact_by_tx_id: dict[uuid.UUID, int]


def _compute_statement_dataset(
    db: Session, *, user: User, start_date: date, end_date: date
) -> _StatementDataset:
    if start_date > end_date:
        raise ReportingValidationError("start_date cannot be after end_date.")

    start_utc, end_utc = _lagos_day_bounds(start_date, end_date)
    period_label = f"{start_date.strftime('%b %d, %Y')} – {end_date.strftime('%b %d, %Y')}"

    customer_accounts = list(
        db.scalars(
            select(LedgerAccount).where(
                LedgerAccount.user_id == user.id,
                LedgerAccount.account_type.in_(("salary_account", "wallet")),
            )
        ).all()
    )
    customer_acct_ids = {acct.id for acct in customer_accounts}
    salary_acct_ids = {
        acct.id for acct in customer_accounts if acct.account_type == "salary_account"
    }

    txs, ctx = _fetch_user_transactions(db, user.id)
    # Sort chronologically ascending for natural bank statement ordering
    chronological_txs = sorted(
        txs,
        key=lambda t: (
            _as_utc(t.settled_at or t.created_at) or datetime.now(UTC),
            str(t.id),
        ),
    )

    opening_combined = 0
    salary_opening = 0
    net_external_period = 0
    salary_credits_period = 0
    salary_debits_period = 0
    salary_received_period = 0
    internal_wallet_alloc_period = 0
    beneficiary_payouts_period = 0
    total_fees_period = 0

    period_txs: list[TransactionSummaryRead] = []
    net_impact_by_tx_id: dict[uuid.UUID, int] = {}

    for tx in chronological_txs:
        tx_time = _as_utc(tx.settled_at or tx.created_at) or datetime.now(UTC)
        is_settled = tx.status in {"successful", "reversed"}

        cust_delta = 0
        sal_credit = 0
        sal_debit = 0
        if is_settled:
            for e in tx.entries:
                if e.account_id in customer_acct_ids:
                    cust_delta += e.amount_kobo if e.direction == "credit" else -e.amount_kobo
                if e.account_id in salary_acct_ids:
                    if e.direction == "credit":
                        sal_credit += e.amount_kobo
                    else:
                        sal_debit += e.amount_kobo

        if tx_time < start_utc:
            opening_combined += cust_delta
            salary_opening += sal_credit - sal_debit
            continue

        if tx_time > end_utc:
            continue

        enriched = _enrich_transaction(tx, ctx)
        period_txs.append(enriched)
        net_impact_by_tx_id[tx.id] = cust_delta

        if is_settled:
            net_external_period += cust_delta
            salary_credits_period += sal_credit
            salary_debits_period += sal_debit

            if tx.status == "successful":
                if tx.transaction_type == "salary_receipt":
                    salary_received_period += tx.amount_kobo
                elif tx.transaction_type == "wallet_allocation":
                    internal_wallet_alloc_period += tx.amount_kobo
                elif tx.transaction_type == "beneficiary_transfer":
                    beneficiary_payouts_period += tx.amount_kobo
                elif tx.transaction_type == "fee":
                    total_fees_period += tx.amount_kobo

    closing_combined = opening_combined + net_external_period
    salary_closing = salary_opening + salary_credits_period - salary_debits_period

    # Verify against raw aggregate of settled entries <= end_utc directly in DB/memory
    ledger_check_combined = 0
    ledger_check_salary = 0
    for tx in chronological_txs:
        tx_time = _as_utc(tx.settled_at or tx.created_at) or datetime.now(UTC)
        if tx_time <= end_utc and tx.status in {"successful", "reversed"}:
            for e in tx.entries:
                signed = e.amount_kobo if e.direction == "credit" else -e.amount_kobo
                if e.account_id in customer_acct_ids:
                    ledger_check_combined += signed
                if e.account_id in salary_acct_ids:
                    ledger_check_salary += signed

    reconciled = (closing_combined == ledger_check_combined) and (
        salary_closing == ledger_check_salary
    )

    summary = StatementSummaryResponse(
        start_date=start_date,
        end_date=end_date,
        period_label=period_label,
        currency="NGN",
        opening_balance_kobo=opening_combined,
        formatted_opening_balance=format_kobo_as_ngn(opening_combined),
        salary_received_kobo=salary_received_period,
        formatted_salary_received=format_kobo_as_ngn(salary_received_period),
        internal_wallet_allocations_kobo=internal_wallet_alloc_period,
        formatted_internal_wallet_allocations=format_kobo_as_ngn(
            internal_wallet_alloc_period
        ),
        beneficiary_payouts_kobo=beneficiary_payouts_period,
        formatted_beneficiary_payouts=format_kobo_as_ngn(beneficiary_payouts_period),
        total_fees_kobo=total_fees_period,
        formatted_total_fees=format_kobo_as_ngn(total_fees_period),
        net_external_change_kobo=net_external_period,
        closing_balance_kobo=closing_combined,
        formatted_closing_balance=format_kobo_as_ngn(closing_combined),
        salary_account_opening_kobo=salary_opening,
        salary_account_closing_kobo=salary_closing,
        reconciled_to_ledger=reconciled,
        transaction_count=len(period_txs),
    )
    return _StatementDataset(
        summary=summary,
        rows=period_txs,
        net_impact_by_tx_id=net_impact_by_tx_id,
    )


def get_statement_summary(
    db: Session, *, user: User, start_date: date, end_date: date
) -> StatementSummaryResponse:
    """Return reconciled statement totals for `[start_date, end_date]`."""
    return _compute_statement_dataset(
        db, user=user, start_date=start_date, end_date=end_date
    ).summary


def export_statement(
    db: Session,
    *,
    user: User,
    start_date: date,
    end_date: date,
    export_format: Literal["csv", "pdf"],
) -> tuple[str, str, bytes]:
    """Export reconciled CSV or PDF statement covering `[start_date, end_date]` (11.6)."""
    dataset = _compute_statement_dataset(
        db, user=user, start_date=start_date, end_date=end_date
    )
    summary = dataset.summary

    if export_format == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            [
                "Reference",
                "Timestamp",
                "Type",
                "Source",
                "Destination",
                "Amount (NGN)",
                "Amount (kobo)",
                "Fees (NGN)",
                "Fees (kobo)",
                "Customer Net Impact (kobo)",
                "Status",
                "Provider Reference",
                "Description",
            ]
        )
        for row in dataset.rows:
            writer.writerow(
                [
                    row.reference,
                    _format_tx_timestamp(row.occurred_at),
                    row.transaction_type_label,
                    row.source_label,
                    row.destination_label,
                    row.formatted_amount,
                    str(row.amount_kobo),
                    row.formatted_fee,
                    str(row.fee_kobo),
                    str(dataset.net_impact_by_tx_id.get(row.id, 0)),
                    row.status,
                    row.provider_reference or "",
                    row.description or "",
                ]
            )
        filename = f"paysplit-statement-{start_date.isoformat()}-to-{end_date.isoformat()}.csv"
        # Include UTF-8 BOM so Excel renders "₦" cleanly
        return filename, "text/csv; charset=utf-8", buf.getvalue().encode("utf-8-sig")

    pdf_rows = [
        {
            "date": _format_tx_timestamp(row.occurred_at),
            "reference": row.reference,
            "type": row.transaction_type_label,
            "source": row.source_label,
            "destination": row.destination_label,
            "status": row.status,
            "amount": row.formatted_amount,
        }
        for row in dataset.rows
    ]
    full_name = f"{user.first_name} {user.last_name}".strip()
    pdf_bytes = build_statement_pdf(
        account_holder=full_name or user.email,
        period_label=summary.period_label,
        generated_at_text=_format_tx_timestamp(datetime.now(UTC)),
        opening_balance_text=summary.formatted_opening_balance,
        salary_received_text=summary.formatted_salary_received,
        internal_wallet_alloc_text=summary.formatted_internal_wallet_allocations,
        beneficiary_payouts_text=summary.formatted_beneficiary_payouts,
        fees_text=summary.formatted_total_fees,
        closing_balance_text=summary.formatted_closing_balance,
        rows=pdf_rows,
    )
    filename = f"paysplit-statement-{start_date.isoformat()}-to-{end_date.isoformat()}.pdf"
    return filename, "application/pdf", pdf_bytes


def get_dashboard_summary(
    db: Session,
    *,
    user: User,
    period: Literal["this_month", "last_30_days", "all_time"] = "this_month",
) -> DashboardSummaryResponse:
    """Assemble authoritative Phase 11 Dashboard summary (FR-21, 11.1, 11.2)."""
    now_lagos = datetime.now(LAGOS_TZ)
    today_lagos = now_lagos.date()

    if period == "this_month":
        month_start = today_lagos.replace(day=1)
        start_utc = datetime.combine(month_start, time.min, tzinfo=LAGOS_TZ).astimezone(UTC)
        end_utc = now_lagos.astimezone(UTC)
        period_label = today_lagos.strftime("%B %Y")
    elif period == "last_30_days":
        start_day = today_lagos - timedelta(days=29)
        start_utc = datetime.combine(start_day, time.min, tzinfo=LAGOS_TZ).astimezone(UTC)
        end_utc = now_lagos.astimezone(UTC)
        period_label = "Last 30 Days"
    else:
        start_utc = None
        end_utc = None
        period_label = "All Time"

    onboarding = build_onboarding_status(user)
    salary_acct = get_salary_account_by_user(db, user.id)
    salary_balance_summary: SalaryAccountBalanceSummary | None = None
    remaining_salary_kobo = 0
    if salary_acct is not None:
        raw_bal = get_account_balance(db, salary_acct.ledger_account_id)
        salary_balance_summary = SalaryAccountBalanceSummary(
            **format_balance_summary(raw_bal)
        )
        remaining_salary_kobo = raw_bal.available_balance_kobo

    expected_schedule = ExpectedSalaryScheduleResponse(
        **describe_expected_salary_schedule(db, user, today=today_lagos)
    )
    wallets_resp = list_wallets(db, user=user)
    splits_resp = list_split_executions(db, user=user, limit=5)
    run_now = preview_manual_split(db, user=user)

    user_rules = list(
        db.scalars(
            select(SplitRule).where(
                SplitRule.user_id == user.id,
                SplitRule.is_deleted.is_(False),
            )
        ).all()
    )
    active_rules_count = sum(1 for r in user_rules if r.status == "active")

    txs, ctx = _fetch_user_transactions(db, user.id)
    enriched_txs = [_enrich_transaction(tx, ctx) for tx in txs]

    # 11.2 Strictly sum ONLY `successful` entries:
    # - Internal allocations (`wallet_allocation`, `wallet_to_salary`) NEVER count toward `salary_received_kobo`.
    # - Pending & failed items NEVER count as income or increases.
    salary_received_kobo = 0
    wallets_allocated_kobo = 0
    beneficiaries_allocated_kobo = 0

    for item in enriched_txs:
        if item.status != "successful":
            continue
        if start_utc and item.occurred_at < start_utc:
            continue
        if end_utc and item.occurred_at > end_utc:
            continue

        if item.transaction_type == "salary_receipt":
            salary_received_kobo += item.amount_kobo
        elif item.transaction_type == "wallet_allocation":
            wallets_allocated_kobo += item.amount_kobo
        elif item.transaction_type == "beneficiary_transfer":
            beneficiaries_allocated_kobo += item.amount_kobo

    total_allocated_kobo = wallets_allocated_kobo + beneficiaries_allocated_kobo
    allocation_pct = (
        round((total_allocated_kobo / salary_received_kobo) * 100, 1)
        if salary_received_kobo > 0
        else 0.0
    )

    # Build 9-month Lagos calendar buckets cleanly
    month_buckets: list[MonthlyCashFlowBucket] = []
    bucket_map: dict[str, list[int]] = {}
    for i in range(8, -1, -1):
        # Compute month offset safely via year*12 + month index
        total_months = now_lagos.year * 12 + (now_lagos.month - 1) - i
        y, m0 = divmod(total_months, 12)
        m = m0 + 1
        key = f"{y:04d}-{m:02d}"
        sample_date = date(y, m, min(25, 28))
        bucket_map[key] = [0, 0, 0]
        month_buckets.append(
            MonthlyCashFlowBucket(
                month_key=key,
                label=sample_date.strftime("%b %d"),
                full_date_label=sample_date.strftime("%B %d, %Y"),
                salary_received_kobo=0,
                wallets_allocated_kobo=0,
                beneficiaries_transferred_kobo=0,
            )
        )

    for item in enriched_txs:
        if item.status != "successful":
            continue
        lagos_dt = item.occurred_at.astimezone(LAGOS_TZ)
        key = f"{lagos_dt.year:04d}-{lagos_dt.month:02d}"
        if key not in bucket_map:
            continue
        if item.transaction_type == "salary_receipt":
            bucket_map[key][0] += item.amount_kobo
        elif item.transaction_type == "wallet_allocation":
            bucket_map[key][1] += item.amount_kobo
        elif item.transaction_type == "beneficiary_transfer":
            bucket_map[key][2] += item.amount_kobo

    populated_buckets = [
        MonthlyCashFlowBucket(
            month_key=b.month_key,
            label=b.label,
            full_date_label=b.full_date_label,
            salary_received_kobo=bucket_map[b.month_key][0],
            wallets_allocated_kobo=bucket_map[b.month_key][1],
            beneficiaries_transferred_kobo=bucket_map[b.month_key][2],
        )
        for b in month_buckets
    ]

    prompts: list[DashboardSetupPrompt] = []
    if not user.profile_completed:
        prompts.append(
            DashboardSetupPrompt(
                key="profile",
                title="Complete Profile Setup",
                description="Select your country and phone number to unlock KYC verification.",
                action_label="Complete Profile",
                action_route="/profile-setup",
            )
        )
    elif not onboarding.restricted_actions_unlocked:
        prompts.append(
            DashboardSetupPrompt(
                key="kyc",
                title="Verify Identity (KYC)",
                description="Finish BVN/NIN & liveness verification to activate salary collection and split payouts.",
                action_label="Continue to KYC",
                action_route="/kyc",
            )
        )
    elif salary_acct is None or salary_acct.status != "active":
        prompts.append(
            DashboardSetupPrompt(
                key="salary_account",
                title="Activate Salary Collection Account",
                description="Provision your dedicated PaySplit virtual bank account.",
                action_label="Open Salary Account",
                action_route="/salary-account",
            )
        )
    if wallets_resp.wallet_count == 0:
        prompts.append(
            DashboardSetupPrompt(
                key="wallet",
                title="Create Your First Purpose Wallet",
                description="Set up Savings, Emergency, or Rent goal vaults.",
                action_label="Create Wallet",
                action_route="/wallets/new",
            )
        )
    if active_rules_count == 0:
        prompts.append(
            DashboardSetupPrompt(
                key="split_rules",
                title="Configure Split Rules",
                description="Choose how confirmed salary allocates across your Wallets and Beneficiaries.",
                action_label="Manage Rules",
                action_route="/split-rules",
            )
        )

    return DashboardSummaryResponse(
        period_key=period,
        period_label=period_label,
        salary_account=SalaryAccountRead.model_validate(salary_acct) if salary_acct else None,
        salary_balance=salary_balance_summary,
        salary_received_kobo=salary_received_kobo,
        formatted_salary_received=format_kobo_as_ngn(salary_received_kobo),
        total_allocated_kobo=total_allocated_kobo,
        formatted_total_allocated=format_kobo_as_ngn(total_allocated_kobo),
        wallets_allocated_kobo=wallets_allocated_kobo,
        formatted_wallets_allocated=format_kobo_as_ngn(wallets_allocated_kobo),
        beneficiaries_allocated_kobo=beneficiaries_allocated_kobo,
        formatted_beneficiaries_allocated=format_kobo_as_ngn(beneficiaries_allocated_kobo),
        total_wallet_balance_kobo=wallets_resp.total_balance_kobo,
        formatted_total_wallet_balance=wallets_resp.formatted_total_balance,
        remaining_salary_kobo=remaining_salary_kobo,
        formatted_remaining_salary=format_kobo_as_ngn(remaining_salary_kobo),
        active_rules_count=active_rules_count,
        total_rules_count=len(user_rules),
        allocation_pct_of_salary=allocation_pct,
        expected_salary=expected_schedule,
        run_now_eligible=run_now.eligible,
        run_now_eligible_amount_kobo=run_now.planned_total_kobo if run_now.eligible else 0,
        wallets=wallets_resp.wallets,
        target_wallet_count=wallets_resp.target_wallet_count,
        recent_splits=splits_resp.executions,
        recent_transactions=enriched_txs[:8],
        monthly_cashflow=populated_buckets,
        onboarding=onboarding,
        setup_prompts=prompts,
    )
