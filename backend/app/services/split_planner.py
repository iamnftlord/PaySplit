"""Pure, database-free split planning algorithm (FR-15, FR-18, FR-19)."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from app.services.ledger import format_kobo_as_ngn

PlannerMethod = Literal["fixed", "percentage"]
PlannerDestinationType = Literal["wallet", "beneficiary"]
PlannedAction = Literal["execute", "skipped"]
ExecutionOverallStatus = Literal[
    "successful",
    "partially_completed",
    "failed",
    "pending",
]


@dataclass(frozen=True)
class PlannableRule:
    """Immutable rule input passed into `plan_split`."""

    rule_id: uuid.UUID
    name: str
    destination_type: PlannerDestinationType
    destination_id: uuid.UUID
    method: PlannerMethod
    # Stored minor integer: exact kobo (> 0) for `fixed`; basis points (1..10000) for `percentage`.
    value: int
    priority: int
    created_at: datetime


@dataclass(frozen=True)
class PlannedSplitItem:
    """Deterministic per-rule allocation decision before ledger/provider execution."""

    rule: PlannableRule
    action: PlannedAction
    requested_amount_kobo: int
    actual_amount_kobo: int
    available_at_evaluation_kobo: int
    skip_reason: str | None = None


@dataclass(frozen=True)
class SplitPlan:
    """Complete deterministic allocation plan across ordered active rules."""

    salary_amount_kobo: int
    available_before_kobo: int
    items: tuple[PlannedSplitItem, ...]
    planned_total_kobo: int
    planned_wallet_total_kobo: int
    planned_beneficiary_total_kobo: int
    remaining_after_plan_kobo: int


def compute_requested_kobo(
    *,
    salary_amount_kobo: int,
    method: PlannerMethod,
    value: int,
) -> int:
    """Calculate requested minor units cleanly without floating-point rounding drift.

    Percentage rules always multiply against the original confirmed `salary_amount_kobo`
    using basis points (`10000` = `100.00%`) and integer floor division so totals can never
    round above available funds.
    """
    if salary_amount_kobo <= 0:
        return 0
    if method == "fixed":
        return max(0, int(value))
    if value <= 0:
        return 0
    return (salary_amount_kobo * int(value)) // 10_000


def compute_execution_status(item_statuses: Sequence[str]) -> ExecutionOverallStatus:
    """Resolve authoritative SplitExecution status from per-item states (FR-19).

    - Any `pending` item keeps overall execution in `pending` until reconciled.
    - Otherwise, all `successful` -> `successful`.
    - Mix of `successful` with `skipped`/`failed` -> `partially_completed`.
    - Zero `successful` items -> `failed`.
    """
    if not item_statuses:
        return "failed"

    n_pending = sum(1 for st in item_statuses if st == "pending")
    if n_pending > 0:
        return "pending"

    n_success = sum(1 for st in item_statuses if st == "successful")
    if n_success == len(item_statuses):
        return "successful"
    if n_success > 0:
        return "partially_completed"
    return "failed"


def plan_split(
    salary_amount_kobo: int,
    available_kobo: int,
    rules: Sequence[PlannableRule],
) -> SplitPlan:
    """Deterministically plan allocations without side effects or DB access (9.2).

    Invariants enforced:
    1. Rules execute in ascending priority order (`1` highest -> `10` lowest);
       equal priority ties break by earliest `created_at`, then deterministic `rule_id`.
    2. Percentage rules always use original `salary_amount_kobo` as their base.
    3. Every rule (fixed or percentage) must fit completely within remaining funds:
       if `requested > remaining`, it is recorded as `Skipped — Insufficient Funds`
       (never partially fulfilled) and evaluation continues to subsequent rules.
    4. Floor rounding and sequential deduction guarantee `planned_total_kobo <= available_kobo`.
    """
    normalized_salary = max(0, int(salary_amount_kobo))
    remaining = max(0, int(available_kobo))
    available_before = remaining

    ordered_rules = sorted(
        rules,
        key=lambda r: (r.priority, r.created_at, str(r.rule_id)),
    )

    planned_items: list[PlannedSplitItem] = []
    wallet_total = 0
    beneficiary_total = 0

    for rule in ordered_rules:
        requested_kobo = compute_requested_kobo(
            salary_amount_kobo=normalized_salary,
            method=rule.method,
            value=rule.value,
        )

        if requested_kobo <= 0:
            planned_items.append(
                PlannedSplitItem(
                    rule=rule,
                    action="skipped",
                    requested_amount_kobo=0,
                    actual_amount_kobo=0,
                    available_at_evaluation_kobo=remaining,
                    skip_reason="Skipped — Calculated allocation amount is ₦0.00.",
                )
            )
            continue

        if requested_kobo <= remaining:
            planned_items.append(
                PlannedSplitItem(
                    rule=rule,
                    action="execute",
                    requested_amount_kobo=requested_kobo,
                    actual_amount_kobo=requested_kobo,
                    available_at_evaluation_kobo=remaining,
                    skip_reason=None,
                )
            )
            remaining -= requested_kobo
            if rule.destination_type == "wallet":
                wallet_total += requested_kobo
            else:
                beneficiary_total += requested_kobo
        else:
            planned_items.append(
                PlannedSplitItem(
                    rule=rule,
                    action="skipped",
                    requested_amount_kobo=requested_kobo,
                    actual_amount_kobo=0,
                    available_at_evaluation_kobo=remaining,
                    skip_reason=(
                        f"Skipped — Insufficient Funds "
                        f"(requested {format_kobo_as_ngn(requested_kobo)}, "
                        f"available {format_kobo_as_ngn(remaining)})."
                    ),
                )
            )

    planned_total = wallet_total + beneficiary_total
    return SplitPlan(
        salary_amount_kobo=normalized_salary,
        available_before_kobo=available_before,
        items=tuple(planned_items),
        planned_total_kobo=planned_total,
        planned_wallet_total_kobo=wallet_total,
        planned_beneficiary_total_kobo=beneficiary_total,
        remaining_after_plan_kobo=remaining,
    )
