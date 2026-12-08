"""Split rule configuration and lifecycle management service (FR-14 -> FR-17)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, time

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.beneficiary import Beneficiary
from app.models.ledger import LedgerTransaction
from app.models.split_execution import SplitExecution, SplitExecutionItem
from app.models.split_rule import (
    VALID_SPLIT_RULE_STATUSES,
    SplitAllocationMethod,
    SplitDestinationType,
    SplitRule,
)
from app.models.user import User
from app.models.wallet import Wallet
from app.schemas.split_rule import (
    SplitRuleAllocationSegment,
    SplitRuleByDestinationResponse,
    SplitRuleCounts,
    SplitRuleDestinationSummary,
    SplitRuleDetailResponse,
    SplitRuleExecutionHistoryPlaceholder,
    SplitRuleListResponse,
    SplitRuleOverviewSummary,
    SplitRuleRead,
    format_percentage_from_bps,
    parse_rule_value_for_method,
)
from app.services.beneficiaries import mask_account_number
from app.services.kyc import get_or_none_kyc_record, is_kyc_fully_approved
from app.services.ledger import format_kobo_as_ngn
from app.services.salary import LAGOS_TZ
from app.services.split_planner import PlannableRule, plan_split


class SplitRuleError(Exception):
    """Base domain exception for split rule configuration."""


class SplitRuleNotFoundError(SplitRuleError):
    """Raised when a split rule or target destination does not exist."""


class SplitRuleOwnershipError(SplitRuleError):
    """Raised when accessing or mutating another user's rule or destination."""


class SplitRuleDuplicateDestinationError(SplitRuleError):
    """Raised when attempting to assign more than one active/draft/paused rule per destination."""

    def __init__(self, message: str, existing_rule_id: uuid.UUID | None = None) -> None:
        super().__init__(message)
        self.existing_rule_id = existing_rule_id


class SplitRuleKycRequiredError(SplitRuleError):
    """Raised when activating/resuming a rule while user KYC is incomplete."""


class SplitRuleStateError(SplitRuleError):
    """Raised on invalid status transition (e.g., pausing a draft rule)."""


class SplitRuleValidationError(SplitRuleError):
    """Raised on malformed rule configuration values or deleted destination."""


def format_rule_allocation_label(method: SplitAllocationMethod, raw_stored_value: int) -> str:
    """Return user-readable allocation string (`₦50,000.00` or `25%`)."""
    if method == "fixed":
        return format_kobo_as_ngn(raw_stored_value)
    pct = format_percentage_from_bps(raw_stored_value)
    return f"{pct}%"


def resolve_rule_api_value(method: SplitAllocationMethod, raw_stored_value: int) -> int | float:
    """Convert canonical integer DB value back to public API value (kobo or 0–100%)."""
    if method == "fixed":
        return raw_stored_value
    return format_percentage_from_bps(raw_stored_value)


def _check_kyc_eligibility(db: Session, user: User) -> tuple[bool, str | None]:
    if not user.profile_completed:
        return (
            False,
            "Complete profile setup (country and phone number) and KYC verification before activating split rules.",
        )

    record = get_or_none_kyc_record(db, user)
    if is_kyc_fully_approved(user, record):
        return True, None

    kyc_status = record.status if record is not None else "not_started"
    next_action = (
        record.next_action
        if record is not None and record.next_action
        else "Complete BVN/NIN verification and biometric liveness check."
    )
    return (
        False,
        f"KYC approval is required before activating or executing split rules (status: {kyc_status}). {next_action}",
    )


def _validate_and_load_destination(
    db: Session,
    *,
    user: User,
    destination_type: SplitDestinationType,
    destination_id: uuid.UUID,
) -> tuple[Wallet | None, Beneficiary | None]:
    if destination_type == "wallet":
        wallet = db.get(Wallet, destination_id)
        if wallet is None:
            raise SplitRuleNotFoundError("Selected destination wallet was not found.")
        if wallet.user_id != user.id:
            raise SplitRuleOwnershipError(
                "You do not have permission to attach a rule to that wallet."
            )
        return wallet, None

    beneficiary = db.get(Beneficiary, destination_id)
    if beneficiary is None or beneficiary.is_deleted:
        raise SplitRuleNotFoundError(
            "Selected destination beneficiary was not found."
        )
    if beneficiary.user_id != user.id:
        raise SplitRuleOwnershipError(
            "You do not have permission to attach a rule to that beneficiary."
        )
    return None, beneficiary


def _find_existing_rule_for_destination(
    db: Session,
    *,
    destination_type: SplitDestinationType,
    destination_id: uuid.UUID,
    exclude_rule_id: uuid.UUID | None = None,
) -> SplitRule | None:
    stmt = select(SplitRule).where(SplitRule.is_deleted.is_(False))
    if destination_type == "wallet":
        stmt = stmt.where(SplitRule.wallet_id == destination_id)
    else:
        stmt = stmt.where(SplitRule.beneficiary_id == destination_id)

    if exclude_rule_id is not None:
        stmt = stmt.where(SplitRule.id != exclude_rule_id)

    return db.scalar(stmt)


def _build_destination_summary(
    rule: SplitRule,
    wallets_by_id: dict[uuid.UUID, Wallet],
    beneficiaries_by_id: dict[uuid.UUID, Beneficiary],
) -> SplitRuleDestinationSummary:
    if rule.destination_type == "wallet":
        dest_id = rule.wallet_id or uuid.UUID(int=0)
        wallet = wallets_by_id.get(dest_id) if rule.wallet_id else None
        if wallet is None:
            return SplitRuleDestinationSummary(
                destination_type="wallet",
                destination_id=dest_id,
                name="Deleted Wallet",
                available=False,
                unavailable_reason="Destination wallet was deleted.",
            )
        return SplitRuleDestinationSummary(
            destination_type="wallet",
            destination_id=wallet.id,
            name=wallet.name,
            category=wallet.category,
            available=True,
        )

    dest_id = rule.beneficiary_id or uuid.UUID(int=0)
    beneficiary = beneficiaries_by_id.get(dest_id) if rule.beneficiary_id else None
    if beneficiary is None or beneficiary.is_deleted:
        return SplitRuleDestinationSummary(
            destination_type="beneficiary",
            destination_id=dest_id,
            name=beneficiary.name if beneficiary else "Removed Beneficiary",
            category=beneficiary.category if beneficiary else None,
            bank_name=beneficiary.bank_name if beneficiary else None,
            available=False,
            unavailable_reason="Destination beneficiary was removed.",
        )

    masked, _ = mask_account_number(beneficiary.account_number)
    return SplitRuleDestinationSummary(
        destination_type="beneficiary",
        destination_id=beneficiary.id,
        name=beneficiary.name,
        category=beneficiary.category,
        bank_name=beneficiary.bank_name,
        account_number_masked=masked,
        account_name=beneficiary.account_name,
        available=True,
    )


def _load_destinations_for_rules(
    db: Session, rules: list[SplitRule]
) -> tuple[dict[uuid.UUID, Wallet], dict[uuid.UUID, Beneficiary]]:
    wallet_ids = [r.wallet_id for r in rules if r.wallet_id is not None]
    ben_ids = [r.beneficiary_id for r in rules if r.beneficiary_id is not None]

    wallets_by_id: dict[uuid.UUID, Wallet] = {}
    if wallet_ids:
        for w in db.scalars(select(Wallet).where(Wallet.id.in_(wallet_ids))).all():
            wallets_by_id[w.id] = w

    beneficiaries_by_id: dict[uuid.UUID, Beneficiary] = {}
    if ben_ids:
        for b in db.scalars(select(Beneficiary).where(Beneficiary.id.in_(ben_ids))).all():
            beneficiaries_by_id[b.id] = b

    return wallets_by_id, beneficiaries_by_id


def _serialize_rule(
    rule: SplitRule,
    *,
    wallets_by_id: dict[uuid.UUID, Wallet],
    beneficiaries_by_id: dict[uuid.UUID, Beneficiary],
    kyc_approved: bool,
    kyc_reason: str | None,
    allocated_this_month_kobo: int = 0,
) -> SplitRuleRead:
    dest_summary = _build_destination_summary(
        rule, wallets_by_id, beneficiaries_by_id
    )
    method: SplitAllocationMethod = rule.method  # type: ignore[assignment]
    dest_type: SplitDestinationType = rule.destination_type  # type: ignore[assignment]
    dest_id = rule.wallet_id if dest_type == "wallet" else rule.beneficiary_id
    resolved_dest_id = dest_id or uuid.UUID(int=0)

    operational_ready = (
        rule.status == "active" and kyc_approved and dest_summary.available
    )
    operational_notice: str | None = None
    if not dest_summary.available:
        operational_notice = dest_summary.unavailable_reason
    elif not kyc_approved:
        operational_notice = kyc_reason

    return SplitRuleRead(
        id=rule.id,
        user_id=rule.user_id,
        name=rule.name,
        destination_type=dest_type,
        destination_id=resolved_dest_id,
        method=method,
        value=resolve_rule_api_value(method, rule.value),
        value_kobo=rule.value if method == "fixed" else None,
        percentage_bps=rule.value if method == "percentage" else None,
        formatted_allocation=format_rule_allocation_label(method, rule.value),
        priority=rule.priority,
        status=rule.status,  # type: ignore[arg-type]
        operational_ready=operational_ready,
        operational_notice=operational_notice,
        destination=dest_summary,
        allocated_this_month_kobo=allocated_this_month_kobo,
        formatted_allocated_this_month=format_kobo_as_ngn(allocated_this_month_kobo),
        created_at=rule.created_at,
        updated_at=rule.updated_at,
    )


def _get_active_owned_rule(
    db: Session,
    *,
    user: User,
    rule_id: uuid.UUID,
    for_update: bool = False,
) -> SplitRule:
    stmt = select(SplitRule).where(SplitRule.id == rule_id)
    if for_update:
        stmt = stmt.with_for_update()

    rule = db.scalar(stmt)
    if rule is None:
        raise SplitRuleNotFoundError("Split rule not found.")
    if rule.user_id != user.id:
        raise SplitRuleOwnershipError(
            "You do not have permission to access this split rule."
        )
    if rule.is_deleted:
        raise SplitRuleNotFoundError("Split rule has been deleted.")
    return rule


def _build_detail_response(
    db: Session, *, user: User, rule: SplitRule
) -> SplitRuleDetailResponse:
    kyc_approved, kyc_reason = _check_kyc_eligibility(db, user)
    wallets_by_id, beneficiaries_by_id = _load_destinations_for_rules(db, [rule])
    serialized = _serialize_rule(
        rule,
        wallets_by_id=wallets_by_id,
        beneficiaries_by_id=beneficiaries_by_id,
        kyc_approved=kyc_approved,
        kyc_reason=kyc_reason,
    )

    can_activate = bool(kyc_approved and serialized.destination.available)
    activation_blocked_reason: str | None = None
    if not serialized.destination.available:
        activation_blocked_reason = serialized.destination.unavailable_reason
    elif not kyc_approved:
        activation_blocked_reason = kyc_reason

    history_rows = db.execute(
        select(SplitExecutionItem, SplitExecution)
        .join(SplitExecution, SplitExecutionItem.execution_id == SplitExecution.id)
        .where(SplitExecutionItem.split_rule_id == rule.id)
        .order_by(SplitExecution.created_at.desc())
        .limit(20)
    ).all()
    execution_history = [
        SplitRuleExecutionHistoryPlaceholder(
            execution_id=exec_row.id,
            execution_ref=exec_row.execution_ref,
            status=item_row.status,
            requested_amount_kobo=item_row.requested_amount_kobo,
            actual_amount_kobo=item_row.actual_amount_kobo,
            executed_at=item_row.last_attempt_at or exec_row.created_at,
        )
        for item_row, exec_row in history_rows
    ]

    return SplitRuleDetailResponse(
        rule=serialized,
        can_activate=can_activate,
        activation_blocked_reason=activation_blocked_reason,
        execution_history=execution_history,
    )


def create_split_rule(
    db: Session,
    *,
    user: User,
    name: str,
    destination_type: SplitDestinationType,
    destination_id: uuid.UUID,
    method: SplitAllocationMethod,
    value: int | float,
    priority: int,
) -> SplitRuleDetailResponse:
    """Save a new Split Rule in `draft` status (enforces one rule per destination; never executes)."""
    cleaned_name = name.strip()
    if not cleaned_name:
        raise SplitRuleValidationError("Rule name is required.")

    try:
        canonical_value = parse_rule_value_for_method(method=method, raw_value=value)
    except ValueError as exc:
        raise SplitRuleValidationError(str(exc)) from exc

    if priority < 1 or priority > 10:
        raise SplitRuleValidationError("Priority must be between 1 and 10.")

    _validate_and_load_destination(
        db,
        user=user,
        destination_type=destination_type,
        destination_id=destination_id,
    )

    existing = _find_existing_rule_for_destination(
        db,
        destination_type=destination_type,
        destination_id=destination_id,
    )
    if existing is not None:
        raise SplitRuleDuplicateDestinationError(
            "This destination already has a split rule. Reconfigure the existing rule instead.",
            existing_rule_id=existing.id,
        )

    rule = SplitRule(
        user_id=user.id,
        name=cleaned_name[:100],
        destination_type=destination_type,
        wallet_id=destination_id if destination_type == "wallet" else None,
        beneficiary_id=destination_id if destination_type == "beneficiary" else None,
        method=method,
        value=canonical_value,
        priority=priority,
        status="draft",
        is_deleted=False,
    )
    db.add(rule)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        race_existing = _find_existing_rule_for_destination(
            db,
            destination_type=destination_type,
            destination_id=destination_id,
        )
        if race_existing is not None:
            raise SplitRuleDuplicateDestinationError(
                "This destination already has a split rule. Reconfigure the existing rule instead.",
                existing_rule_id=race_existing.id,
            ) from exc
        raise
    db.refresh(rule)

    return _build_detail_response(db, user=user, rule=rule)


def _current_lagos_month_start_utc() -> datetime:
    now_lagos = datetime.now(LAGOS_TZ)
    month_start_lagos = datetime.combine(
        now_lagos.date().replace(day=1), time.min, tzinfo=LAGOS_TZ
    )
    return month_start_lagos.astimezone(UTC)


def _compute_rule_overview_summary(
    db: Session,
    *,
    user: User,
    all_rules: list[SplitRule],
    wallets_by_id: dict[uuid.UUID, Wallet],
    beneficiaries_by_id: dict[uuid.UUID, Beneficiary],
) -> tuple[SplitRuleOverviewSummary, dict[uuid.UUID, int]]:
    """Compute monthly salary baseline, sequential allocation segments, and monthly rule totals."""
    month_start_utc = _current_lagos_month_start_utc()

    # Authoritative per-rule actual allocations executed this Lagos month
    allocated_rows = db.execute(
        select(
            SplitExecutionItem.split_rule_id,
            func.coalesce(func.sum(SplitExecutionItem.actual_amount_kobo), 0),
        )
        .join(SplitExecution, SplitExecutionItem.execution_id == SplitExecution.id)
        .where(
            SplitExecution.user_id == user.id,
            SplitExecutionItem.status == "successful",
            SplitExecutionItem.split_rule_id.is_not(None),
            func.coalesce(
                SplitExecutionItem.last_attempt_at, SplitExecution.created_at
            )
            >= month_start_utc,
        )
        .group_by(SplitExecutionItem.split_rule_id)
    ).all()

    allocated_by_rule_id: dict[uuid.UUID, int] = {
        rule_id: int(amount)
        for rule_id, amount in allocated_rows
        if rule_id is not None
    }

    # Authoritative monthly salary baseline: sum of confirmed salary receipts this month,
    # falling back to the latest confirmed salary deposit if current month has no credit yet.
    salary_txs = list(
        db.scalars(
            select(LedgerTransaction)
            .where(
                LedgerTransaction.user_id == user.id,
                LedgerTransaction.transaction_type == "salary_receipt",
                LedgerTransaction.status == "successful",
            )
            .order_by(LedgerTransaction.created_at.desc())
        ).all()
    )

    monthly_salary_sum = 0
    latest_salary_kobo = 0
    for tx in salary_txs:
        tx_time = tx.settled_at or tx.created_at
        if tx_time.tzinfo is None:
            tx_time = tx_time.replace(tzinfo=UTC)
        if latest_salary_kobo == 0:
            latest_salary_kobo = tx.amount_kobo
        if tx_time >= month_start_utc:
            monthly_salary_sum += tx.amount_kobo

    baseline_kobo = (
        monthly_salary_sum
        if monthly_salary_sum > 0
        else (
            latest_salary_kobo
            if latest_salary_kobo > 0
            else (user.monthly_salary_baseline_kobo or 0)
        )
    )

    active_rules = [r for r in all_rules if r.status == "active"]
    plannable_rules: list[PlannableRule] = []
    rule_dest_names: dict[uuid.UUID, str] = {}
    for rule in active_rules:
        dest_id = (
            rule.wallet_id
            if rule.destination_type == "wallet"
            else rule.beneficiary_id
        )
        if dest_id is None:
            continue
        dest_summary = _build_destination_summary(
            rule, wallets_by_id, beneficiaries_by_id
        )
        rule_dest_names[rule.id] = dest_summary.name
        plannable_rules.append(
            PlannableRule(
                rule_id=rule.id,
                name=rule.name,
                destination_type=rule.destination_type,  # type: ignore[arg-type]
                destination_id=dest_id,
                method=rule.method,  # type: ignore[arg-type]
                value=rule.value,
                priority=rule.priority,
                created_at=rule.created_at,
            )
        )

    segments: list[SplitRuleAllocationSegment] = []
    if baseline_kobo > 0 and plannable_rules:
        plan = plan_split(
            salary_amount_kobo=baseline_kobo,
            available_kobo=baseline_kobo,
            rules=plannable_rules,
        )
        total_allocated_kobo = plan.planned_total_kobo
        spend_remainder_kobo = plan.remaining_after_plan_kobo
        allocation_pct = round((total_allocated_kobo / baseline_kobo) * 100, 1)
        for item in plan.items:
            if item.actual_amount_kobo <= 0:
                continue
            share_pct = round((item.actual_amount_kobo / baseline_kobo) * 100, 2)
            segments.append(
                SplitRuleAllocationSegment(
                    rule_id=item.rule.rule_id,
                    rule_name=item.rule.name,
                    destination_name=rule_dest_names.get(
                        item.rule.rule_id, item.rule.name
                    ),
                    destination_type=item.rule.destination_type,
                    allocated_kobo=item.actual_amount_kobo,
                    formatted_allocated=format_kobo_as_ngn(item.actual_amount_kobo),
                    share_pct=share_pct,
                )
            )
    else:
        total_allocated_kobo = 0
        spend_remainder_kobo = baseline_kobo
        pct_total = 0.0
        for pr in plannable_rules:
            if pr.method == "percentage" and pct_total < 100.0:
                raw_pct = float(format_percentage_from_bps(pr.value))
                usable_pct = round(min(raw_pct, max(0.0, 100.0 - pct_total)), 2)
                if usable_pct > 0:
                    pct_total += usable_pct
                    segments.append(
                        SplitRuleAllocationSegment(
                            rule_id=pr.rule_id,
                            rule_name=pr.name,
                            destination_name=rule_dest_names.get(pr.rule_id, pr.name),
                            destination_type=pr.destination_type,
                            allocated_kobo=0,
                            formatted_allocated=f"{usable_pct:g}%",
                            share_pct=usable_pct,
                        )
                    )
        allocation_pct = round(min(100.0, pct_total), 1)

    summary = SplitRuleOverviewSummary(
        monthly_salary_baseline_kobo=baseline_kobo,
        formatted_monthly_salary_baseline=format_kobo_as_ngn(baseline_kobo),
        total_allocated_kobo=total_allocated_kobo,
        formatted_total_allocated=format_kobo_as_ngn(total_allocated_kobo),
        spend_remainder_kobo=spend_remainder_kobo,
        formatted_spend_remainder=format_kobo_as_ngn(spend_remainder_kobo),
        allocation_pct=allocation_pct,
        segments=segments,
    )
    return summary, allocated_by_rule_id


def list_split_rules(
    db: Session,
    *,
    user: User,
    status_filter: str | None = None,
    search: str | None = None,
) -> SplitRuleListResponse:
    """List user's Split Rules sorted by priority ASC, created_at ASC (tie-breaker)."""
    normalized_filter: str | None = None
    if status_filter is not None and status_filter.strip():
        candidate = status_filter.strip().lower()
        if candidate != "all":
            if candidate not in VALID_SPLIT_RULE_STATUSES:
                raise SplitRuleValidationError(
                    "Invalid status filter. Use: all, active, paused, or draft."
                )
            normalized_filter = candidate

    all_active_rows = list(
        db.scalars(
            select(SplitRule)
            .where(
                SplitRule.user_id == user.id,
                SplitRule.is_deleted.is_(False),
            )
            .order_by(SplitRule.priority.asc(), SplitRule.created_at.asc())
        ).all()
    )

    counts = SplitRuleCounts(
        all=len(all_active_rows),
        active=sum(1 for r in all_active_rows if r.status == "active"),
        paused=sum(1 for r in all_active_rows if r.status == "paused"),
        draft=sum(1 for r in all_active_rows if r.status == "draft"),
    )

    filtered_rows = (
        [r for r in all_active_rows if r.status == normalized_filter]
        if normalized_filter
        else all_active_rows
    )

    kyc_approved, kyc_reason = _check_kyc_eligibility(db, user)
    wallets_by_id, beneficiaries_by_id = _load_destinations_for_rules(
        db, all_active_rows
    )
    summary, allocated_by_rule_id = _compute_rule_overview_summary(
        db,
        user=user,
        all_rules=all_active_rows,
        wallets_by_id=wallets_by_id,
        beneficiaries_by_id=beneficiaries_by_id,
    )

    serialized = [
        _serialize_rule(
            rule,
            wallets_by_id=wallets_by_id,
            beneficiaries_by_id=beneficiaries_by_id,
            kyc_approved=kyc_approved,
            kyc_reason=kyc_reason,
            allocated_this_month_kobo=allocated_by_rule_id.get(rule.id, 0),
        )
        for rule in filtered_rows
    ]

    q = search.strip().lower() if search else ""
    if q:
        serialized = [
            item
            for item in serialized
            if q
            in " ".join(
                filter(
                    None,
                    [
                        item.name,
                        item.destination.name,
                        item.destination.bank_name,
                        item.destination.category,
                        item.method,
                        item.formatted_allocation,
                    ],
                )
            ).lower()
        ]

    return SplitRuleListResponse(
        rules=serialized,
        counts=counts,
        kyc_approved=kyc_approved,
        execution_blocked_reason=None if kyc_approved else kyc_reason,
        summary=summary,
    )


def get_split_rule_detail(
    db: Session,
    *,
    user: User,
    rule_id: uuid.UUID,
) -> SplitRuleDetailResponse:
    """Return full details, activation readiness, and execution history for one rule."""
    rule = _get_active_owned_rule(db, user=user, rule_id=rule_id)
    return _build_detail_response(db, user=user, rule=rule)


def get_rule_by_destination(
    db: Session,
    *,
    user: User,
    destination_type: SplitDestinationType,
    destination_id: uuid.UUID,
) -> SplitRuleByDestinationResponse:
    """Check if an owned destination already has a configured rule (used to redirect to edit)."""
    _validate_and_load_destination(
        db,
        user=user,
        destination_type=destination_type,
        destination_id=destination_id,
    )
    existing = _find_existing_rule_for_destination(
        db,
        destination_type=destination_type,
        destination_id=destination_id,
    )
    if existing is None:
        return SplitRuleByDestinationResponse(exists=False, rule=None)

    kyc_approved, kyc_reason = _check_kyc_eligibility(db, user)
    wallets_by_id, beneficiaries_by_id = _load_destinations_for_rules(db, [existing])
    return SplitRuleByDestinationResponse(
        exists=True,
        rule=_serialize_rule(
            existing,
            wallets_by_id=wallets_by_id,
            beneficiaries_by_id=beneficiaries_by_id,
            kyc_approved=kyc_approved,
            kyc_reason=kyc_reason,
        ),
    )


def update_split_rule(
    db: Session,
    *,
    user: User,
    rule_id: uuid.UUID,
    fields_set: set[str],
    name: str | None = None,
    destination_type: SplitDestinationType | None = None,
    destination_id: uuid.UUID | None = None,
    method: SplitAllocationMethod | None = None,
    value: int | float | None = None,
    priority: int | None = None,
) -> SplitRuleDetailResponse:
    """Update a Split Rule's fields without initiating execution."""
    rule = _get_active_owned_rule(db, user=user, rule_id=rule_id, for_update=True)

    if "name" in fields_set and name is not None:
        cleaned_name = name.strip()
        if not cleaned_name:
            raise SplitRuleValidationError("Rule name is required.")
        rule.name = cleaned_name[:100]

    if "priority" in fields_set and priority is not None:
        if priority < 1 or priority > 10:
            raise SplitRuleValidationError("Priority must be between 1 and 10.")
        rule.priority = priority

    if ("destination_type" in fields_set) ^ ("destination_id" in fields_set):
        if "destination_type" in fields_set and destination_type != rule.destination_type:
            raise SplitRuleValidationError(
                "Specify both destination_type and destination_id when switching destinations."
            )
        if "destination_id" in fields_set and destination_id is not None:
            destination_type = rule.destination_type  # type: ignore[assignment]

    if "destination_id" in fields_set and destination_id is not None:
        target_type: SplitDestinationType = (
            destination_type
            if destination_type is not None
            else rule.destination_type  # type: ignore[assignment]
        )
        current_dest_id = (
            rule.wallet_id if rule.destination_type == "wallet" else rule.beneficiary_id
        )
        if target_type != rule.destination_type or destination_id != current_dest_id:
            _validate_and_load_destination(
                db,
                user=user,
                destination_type=target_type,
                destination_id=destination_id,
            )
            duplicate = _find_existing_rule_for_destination(
                db,
                destination_type=target_type,
                destination_id=destination_id,
                exclude_rule_id=rule.id,
            )
            if duplicate is not None:
                raise SplitRuleDuplicateDestinationError(
                    "Selected destination already has another split rule.",
                    existing_rule_id=duplicate.id,
                )
            rule.destination_type = target_type
            rule.wallet_id = destination_id if target_type == "wallet" else None
            rule.beneficiary_id = (
                destination_id if target_type == "beneficiary" else None
            )

    if "method" in fields_set and method is not None and method != rule.method:
        if "value" not in fields_set or value is None:
            raise SplitRuleValidationError(
                "Provide a valid allocation value when changing allocation method."
            )
        target_method = method
    else:
        target_method = (
            method
            if "method" in fields_set and method is not None
            else rule.method  # type: ignore[assignment]
        )

    if "value" in fields_set and value is not None:
        try:
            rule.value = parse_rule_value_for_method(
                method=target_method, raw_value=value
            )
        except ValueError as exc:
            raise SplitRuleValidationError(str(exc)) from exc
        rule.method = target_method
    elif "method" in fields_set and method is not None:
        rule.method = method

    db.add(rule)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise SplitRuleDuplicateDestinationError(
            "Selected destination already has another split rule."
        ) from exc
    db.refresh(rule)

    return _build_detail_response(db, user=user, rule=rule)


def activate_split_rule(
    db: Session,
    *,
    user: User,
    rule_id: uuid.UUID,
) -> SplitRuleDetailResponse:
    """Explicitly activate a reviewed draft or paused rule (requires KYC Approved)."""
    rule = _get_active_owned_rule(db, user=user, rule_id=rule_id, for_update=True)

    kyc_approved, kyc_reason = _check_kyc_eligibility(db, user)
    if not kyc_approved:
        raise SplitRuleKycRequiredError(
            kyc_reason or "KYC approval is required before activating split rules."
        )

    wallets_by_id, beneficiaries_by_id = _load_destinations_for_rules(db, [rule])
    dest_summary = _build_destination_summary(
        rule, wallets_by_id, beneficiaries_by_id
    )
    if not dest_summary.available:
        raise SplitRuleValidationError(
            dest_summary.unavailable_reason
            or "Destination is unavailable; update the destination before activating."
        )

    if rule.status != "active":
        rule.status = "active"
        db.add(rule)
        db.commit()
        db.refresh(rule)

    return _build_detail_response(db, user=user, rule=rule)


def pause_split_rule(
    db: Session,
    *,
    user: User,
    rule_id: uuid.UUID,
) -> SplitRuleDetailResponse:
    """Pause an active rule so future salary cycles skip it until resumed."""
    rule = _get_active_owned_rule(db, user=user, rule_id=rule_id, for_update=True)

    if rule.status == "draft":
        raise SplitRuleStateError(
            "Draft rules cannot be paused. Activate the rule first or edit/delete the draft."
        )

    if rule.status != "paused":
        rule.status = "paused"
        db.add(rule)
        db.commit()
        db.refresh(rule)

    return _build_detail_response(db, user=user, rule=rule)


def resume_split_rule(
    db: Session,
    *,
    user: User,
    rule_id: uuid.UUID,
) -> SplitRuleDetailResponse:
    """Resume a paused rule back to active status (requires KYC Approved)."""
    rule = _get_active_owned_rule(db, user=user, rule_id=rule_id, for_update=True)

    if rule.status == "draft":
        raise SplitRuleStateError(
            "Draft rules must be reviewed and activated rather than resumed."
        )

    kyc_approved, kyc_reason = _check_kyc_eligibility(db, user)
    if not kyc_approved:
        raise SplitRuleKycRequiredError(
            kyc_reason or "KYC approval is required before resuming split rules."
        )

    wallets_by_id, beneficiaries_by_id = _load_destinations_for_rules(db, [rule])
    dest_summary = _build_destination_summary(
        rule, wallets_by_id, beneficiaries_by_id
    )
    if not dest_summary.available:
        raise SplitRuleValidationError(
            dest_summary.unavailable_reason
            or "Destination is unavailable; update the destination before resuming."
        )

    if rule.status != "active":
        rule.status = "active"
        db.add(rule)
        db.commit()
        db.refresh(rule)

    return _build_detail_response(db, user=user, rule=rule)


def soft_delete_split_rule(
    db: Session,
    *,
    user: User,
    rule_id: uuid.UUID,
) -> None:
    """Soft-delete a Split Rule while keeping execution records intact."""
    rule = _get_active_owned_rule(db, user=user, rule_id=rule_id, for_update=True)
    rule.is_deleted = True
    rule.deleted_at = datetime.now(UTC)
    db.add(rule)
    db.commit()
