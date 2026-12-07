"""Unit tests for the pure database-free `plan_split` engine (Phase 9.2)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from app.services.split_planner import (
    PlannableRule,
    compute_execution_status,
    plan_split,
)


def _rule(
    *,
    name: str,
    priority: int,
    method: str,
    value: int,
    created_offset_minutes: int = 0,
    destination_type: str = "wallet",
) -> PlannableRule:
    base = datetime(2026, 1, 1, 9, 0, tzinfo=UTC)
    return PlannableRule(
        rule_id=uuid.uuid4(),
        name=name,
        destination_type=destination_type,  # type: ignore[arg-type]
        destination_id=uuid.uuid4(),
        method=method,  # type: ignore[arg-type]
        value=value,
        priority=priority,
        created_at=base + timedelta(minutes=created_offset_minutes),
    )


def test_priority_ordering_and_earlier_created_tie_breaking() -> None:
    earlier = _rule(name="Tie Earlier", priority=2, method="fixed", value=10_000_00, created_offset_minutes=0)
    later = _rule(name="Tie Later", priority=2, method="fixed", value=10_000_00, created_offset_minutes=5)
    highest = _rule(name="Top Priority", priority=1, method="fixed", value=25_000_00, created_offset_minutes=20)
    lowest = _rule(name="Lowest Priority", priority=9, method="fixed", value=5_000_00, created_offset_minutes=1)

    plan = plan_split(100_000_00, 100_000_00, [lowest, later, highest, earlier])
    names = [item.rule.name for item in plan.items]
    assert names == ["Top Priority", "Tie Earlier", "Tie Later", "Lowest Priority"]
    assert plan.planned_total_kobo == 50_000_00
    assert plan.remaining_after_plan_kobo == 50_000_00


def test_percentage_uses_original_salary_amount_not_remaining_balance() -> None:
    fixed_first = _rule(name="Rent Fixed", priority=1, method="fixed", value=40_000_00)
    pct_second = _rule(
        name="Savings 25%",
        priority=2,
        method="percentage",
        value=2500,  # 25.00%
        destination_type="beneficiary",
    )

    # Salary is ₦100,000 -> after Rent takes ₦40,000 (leaving ₦60,000),
    # Savings 25% STILL calculates 25% of original ₦100,000 = ₦25,000 (NOT 25% of ₦60,000)!
    plan = plan_split(100_000_00, 100_000_00, [pct_second, fixed_first])
    assert plan.items[0].actual_amount_kobo == 40_000_00
    assert plan.items[1].requested_amount_kobo == 25_000_00
    assert plan.items[1].actual_amount_kobo == 25_000_00
    assert plan.planned_wallet_total_kobo == 40_000_00
    assert plan.planned_beneficiary_total_kobo == 25_000_00
    assert plan.remaining_after_plan_kobo == 35_000_00


def test_fixed_and_percentage_skip_without_partial_and_continue_evaluating_later_rules() -> None:
    p1_big = _rule(name="Too Large Fixed", priority=1, method="fixed", value=80_000_00)
    p2_fits = _rule(name="Fits Fixed", priority=2, method="fixed", value=40_000_00)
    p3_pct_too_big = _rule(name="Too Big 50%", priority=3, method="percentage", value=5000)
    p4_fits_small = _rule(name="Small 10%", priority=4, method="percentage", value=1000)

    # Original salary ₦100,000, currently available ₦60,000:
    # P1 needs ₦80k > ₦60k -> skipped (never partially allocated!)
    # P2 needs ₦40k <= ₦60k -> executes (remaining drops to ₦20k)
    # P3 needs 50% of ₦100k = ₦50k > ₦20k -> skipped
    # P4 needs 10% of ₦100k = ₦10k <= ₦20k -> executes (remaining drops to ₦10k)
    plan = plan_split(100_000_00, 60_000_00, [p4_fits_small, p3_pct_too_big, p2_fits, p1_big])

    actions = [(i.rule.name, i.action, i.actual_amount_kobo) for i in plan.items]
    assert actions == [
        ("Too Large Fixed", "skipped", 0),
        ("Fits Fixed", "execute", 40_000_00),
        ("Too Big 50%", "skipped", 0),
        ("Small 10%", "execute", 10_000_00),
    ]
    assert "Insufficient Funds" in (plan.items[0].skip_reason or "")
    assert plan.items[0].requested_amount_kobo == 80_000_00
    assert plan.items[0].available_at_evaluation_kobo == 60_000_00
    assert plan.planned_total_kobo == 50_000_00
    assert plan.remaining_after_plan_kobo == 10_000_00


def test_rounding_never_exceeds_available_funds() -> None:
    # 3 rules each asking 33.34% (`3334` bps) on odd 1001 kobo available/salary.
    # Total requested bps = 100.02%: floor arithmetic + available check guarantees total <= available!
    rules = [
        _rule(name=f"Third {idx}", priority=idx, method="percentage", value=3334)
        for idx in (1, 2, 3)
    ]
    plan = plan_split(1001, 1001, rules)
    assert plan.planned_total_kobo <= 1001
    assert plan.remaining_after_plan_kobo >= 0
    # 1001 * 3334 // 10000 = 333 each -> 3 * 333 = 999 <= 1001
    assert [i.actual_amount_kobo for i in plan.items] == [333, 333, 333]
    assert plan.remaining_after_plan_kobo == 2

    # If remaining is strictly smaller than third rule's exact kobo (e.g. 999 available for three 334-kobo rules),
    # third is cleanly skipped instead of exceeding funds.
    tight_rules = [
        _rule(name=f"Tight {idx}", priority=idx, method="percentage", value=3334)
        for idx in (1, 2, 3)
    ]
    tight_plan = plan_split(1002, 1001, tight_rules)  # each requests 1002*3334//10000 = 334 kobo (3*334=1002 > 1001!)
    assert tight_plan.planned_total_kobo == 668
    assert tight_plan.items[2].action == "skipped"
    assert tight_plan.planned_total_kobo <= 1001


def test_overall_execution_status_resolution() -> None:
    assert compute_execution_status(["successful", "successful"]) == "successful"
    assert compute_execution_status(["successful", "skipped"]) == "partially_completed"
    assert compute_execution_status(["successful", "failed"]) == "partially_completed"
    assert compute_execution_status(["skipped", "failed"]) == "failed"
    assert compute_execution_status(["skipped"]) == "failed"
    assert compute_execution_status(["successful", "pending"]) == "pending"
    assert compute_execution_status(["pending"]) == "pending"
    assert compute_execution_status([]) == "failed"
