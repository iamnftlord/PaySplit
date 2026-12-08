"""Pydantic schemas for Split Rule configuration and lifecycle management (FR-14 -> FR-17)."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from pydantic import BaseModel, Field, field_validator

from app.models.split_rule import (
    SplitAllocationMethod,
    SplitDestinationType,
    SplitRuleStatus,
)


def _validate_rule_name(value: Any) -> str:
    if not isinstance(value, str):
        raise ValueError("Rule name must be a string.")
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Rule name is required.")
    if len(cleaned) > 100:
        raise ValueError("Rule name must be 100 characters or fewer.")
    return cleaned


def _validate_destination_type(value: Any) -> SplitDestinationType:
    if not isinstance(value, str):
        raise ValueError("Destination type is required.")
    cleaned = value.strip().lower()
    if cleaned not in {"wallet", "beneficiary"}:
        raise ValueError("Destination type must be 'wallet' or 'beneficiary'.")
    return cleaned  # type: ignore[return-value]


def _validate_method(value: Any) -> SplitAllocationMethod:
    if not isinstance(value, str):
        raise ValueError("Allocation method is required.")
    cleaned = value.strip().lower()
    if cleaned not in {"fixed", "percentage"}:
        raise ValueError("Allocation method must be 'fixed' or 'percentage'.")
    return cleaned  # type: ignore[return-value]


def _validate_priority(value: Any) -> int:
    if isinstance(value, bool) or type(value) is not int:
        raise ValueError("Priority must be an integer between 1 and 10.")
    if value < 1 or value > 10:
        raise ValueError("Priority must be between 1 (highest) and 10 (lowest).")
    return value


def _validate_raw_allocation_value(value: Any) -> int | float:
    """Ensure raw value is numeric and non-bool before method-specific conversion."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("Allocation value must be a positive number.")
    if value <= 0:
        raise ValueError("Allocation value must be greater than zero.")
    return value


def parse_rule_value_for_method(
    *, method: SplitAllocationMethod, raw_value: int | float
) -> int:
    """Convert API `value` to canonical DB minor integer (kobo for fixed, bps for percentage)."""
    if method == "fixed":
        if isinstance(raw_value, bool) or type(raw_value) is not int:
            raise ValueError(
                "Fixed allocation value must be a positive integer amount in kobo."
            )
        if raw_value <= 0:
            raise ValueError("Fixed allocation amount must be greater than zero.")
        return raw_value

    try:
        dec = Decimal(str(raw_value))
    except InvalidOperation as exc:
        raise ValueError("Percentage must be a valid number between 0 and 100.") from exc

    if dec <= Decimal("0") or dec > Decimal("100"):
        raise ValueError("Percentage must be greater than 0 and at most 100.")

    bps_decimal = dec * Decimal("100")
    if bps_decimal != bps_decimal.to_integral_value():
        raise ValueError("Percentage supports at most 2 decimal places (e.g. 12.5).")
    return int(bps_decimal)


def format_percentage_from_bps(bps: int) -> float | int:
    """Convert stored basis points (`1..10000`) back to clean percentage (`25` or `12.5`)."""
    if bps % 100 == 0:
        return bps // 100
    return float(Decimal(bps) / Decimal("100"))


class SplitRuleCreateRequest(BaseModel):
    """Create a split rule (always initialized in `draft` status; never executes)."""

    name: str = Field(min_length=1, max_length=100)
    destination_type: SplitDestinationType
    destination_id: uuid.UUID
    method: SplitAllocationMethod
    value: int | float
    priority: int

    @field_validator("name", mode="before")
    @classmethod
    def check_name(cls, value: Any) -> str:
        return _validate_rule_name(value)

    @field_validator("destination_type", mode="before")
    @classmethod
    def check_destination_type(cls, value: Any) -> SplitDestinationType:
        return _validate_destination_type(value)

    @field_validator("method", mode="before")
    @classmethod
    def check_method(cls, value: Any) -> SplitAllocationMethod:
        return _validate_method(value)

    @field_validator("value", mode="before")
    @classmethod
    def check_value(cls, value: Any) -> int | float:
        return _validate_raw_allocation_value(value)

    @field_validator("priority", mode="before")
    @classmethod
    def check_priority(cls, value: Any) -> int:
        return _validate_priority(value)


class SplitRuleUpdateRequest(BaseModel):
    """Edit rule configuration fields (destination, method, value, priority, name)."""

    name: str | None = None
    destination_type: SplitDestinationType | None = None
    destination_id: uuid.UUID | None = None
    method: SplitAllocationMethod | None = None
    value: int | float | None = None
    priority: int | None = None

    @field_validator("name", mode="before")
    @classmethod
    def check_name(cls, value: Any) -> str:
        if value is None:
            raise ValueError("Rule name cannot be null.")
        return _validate_rule_name(value)

    @field_validator("destination_type", mode="before")
    @classmethod
    def check_destination_type(cls, value: Any) -> SplitDestinationType:
        if value is None:
            raise ValueError("Destination type cannot be null.")
        return _validate_destination_type(value)

    @field_validator("method", mode="before")
    @classmethod
    def check_method(cls, value: Any) -> SplitAllocationMethod:
        if value is None:
            raise ValueError("Allocation method cannot be null.")
        return _validate_method(value)

    @field_validator("value", mode="before")
    @classmethod
    def check_value(cls, value: Any) -> int | float:
        if value is None:
            raise ValueError("Allocation value cannot be null.")
        return _validate_raw_allocation_value(value)

    @field_validator("priority", mode="before")
    @classmethod
    def check_priority(cls, value: Any) -> int:
        if value is None:
            raise ValueError("Priority cannot be null.")
        return _validate_priority(value)


class SplitRuleDestinationSummary(BaseModel):
    """Resolved summary of the destination Wallet or Beneficiary."""

    destination_type: SplitDestinationType
    destination_id: uuid.UUID
    name: str
    category: str | None = None
    bank_name: str | None = None
    account_number_masked: str | None = None
    account_name: str | None = None
    available: bool = True
    unavailable_reason: str | None = None


class SplitRuleRead(BaseModel):
    """Serialized Split Rule matching FR-14 through FR-17 fields."""

    id: uuid.UUID
    user_id: uuid.UUID
    name: str
    destination_type: SplitDestinationType
    destination_id: uuid.UUID
    method: SplitAllocationMethod
    value: int | float
    value_kobo: int | None = None
    percentage_bps: int | None = None
    formatted_allocation: str
    priority: int
    status: SplitRuleStatus
    operational_ready: bool
    operational_notice: str | None = None
    destination: SplitRuleDestinationSummary
    allocated_this_month_kobo: int = 0
    formatted_allocated_this_month: str = "₦0.00"
    created_at: datetime
    updated_at: datetime


class SplitRuleAllocationSegment(BaseModel):
    """Proportional slice of a monthly salary baseline allocated to one active rule."""

    rule_id: uuid.UUID
    rule_name: str
    destination_name: str
    destination_type: SplitDestinationType
    allocated_kobo: int
    formatted_allocated: str
    share_pct: float


class SplitRuleOverviewSummary(BaseModel):
    """Aggregate monthly baseline, allocated total, and spend remainder overview."""

    monthly_salary_baseline_kobo: int
    formatted_monthly_salary_baseline: str
    total_allocated_kobo: int
    formatted_total_allocated: str
    spend_remainder_kobo: int
    formatted_spend_remainder: str
    allocation_pct: float
    segments: list[SplitRuleAllocationSegment] = []


class SplitRuleCounts(BaseModel):
    """Counts per status filter tab."""

    all: int
    active: int
    paused: int
    draft: int


class SplitRuleListResponse(BaseModel):
    """Priority-sorted list of Split Rules with filter counts & eligibility banner."""

    rules: list[SplitRuleRead]
    counts: SplitRuleCounts
    kyc_approved: bool
    execution_blocked_reason: str | None = None
    summary: SplitRuleOverviewSummary | None = None


class SplitRuleExecutionHistoryPlaceholder(BaseModel):
    """Placeholder schema populated in Phase 9 when split executions execute."""

    execution_id: uuid.UUID
    execution_ref: str
    status: str
    requested_amount_kobo: int
    actual_amount_kobo: int
    executed_at: datetime


class SplitRuleDetailResponse(BaseModel):
    """Detailed rule configuration, review/activation state, and execution history."""

    rule: SplitRuleRead
    can_activate: bool
    activation_blocked_reason: str | None = None
    execution_history: list[SplitRuleExecutionHistoryPlaceholder] = []


class SplitRuleByDestinationResponse(BaseModel):
    """Lookup response for destination duplicate detection & edit redirection (8.8)."""

    exists: bool
    rule: SplitRuleRead | None = None


class SplitRuleDeleteResponse(BaseModel):
    """Confirmation payload after soft-deleting a Split Rule."""

    deleted: bool = True
    rule_id: uuid.UUID
    message: str
