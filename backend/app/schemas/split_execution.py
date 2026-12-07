"""Pydantic schemas for Split Executions, Run Now preview/confirm, reconciliation, and retries (FR-18, FR-19)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


class SplitExecutionSourcePaymentSummary(BaseModel):
    """Confirmed incoming salary deposit that triggered an automatic split."""

    id: uuid.UUID
    provider_ref: str
    amount_kobo: int
    formatted_amount: str
    sender_name: str | None = None
    sender_bank: str | None = None
    occurred_at: datetime


class SplitExecutionItemRead(BaseModel):
    """Serialized per-rule execution breakdown item."""

    id: uuid.UUID
    split_rule_id: uuid.UUID | None = None
    rule_name: str
    destination_type: Literal["wallet", "beneficiary"]
    wallet_id: uuid.UUID | None = None
    beneficiary_id: uuid.UUID | None = None
    destination_name: str
    destination_detail: str | None = None
    method: Literal["fixed", "percentage"]
    formatted_rule_value: str | None = None
    priority: int
    requested_amount_kobo: int
    formatted_requested_amount: str
    actual_amount_kobo: int
    formatted_actual_amount: str
    available_at_evaluation_kobo: int
    status: Literal["successful", "pending", "failed", "skipped"]
    reason: str | None = None
    ledger_transaction_id: uuid.UUID | None = None
    transaction_reference: str | None = None
    transaction_status: str | None = None
    receipt_available: bool = False
    provider_ref: str | None = None
    retry_count: int
    last_attempt_at: datetime | None = None
    attempt_history: list[dict[str, Any]] = []
    created_at: datetime


class SplitExecutionRead(BaseModel):
    """Summary & itemized execution record."""

    id: uuid.UUID
    execution_ref: str
    source_payment_id: uuid.UUID | None = None
    source_payment: SplitExecutionSourcePaymentSummary | None = None
    trigger_type: Literal["automatic", "manual"]
    status: Literal["processing", "successful", "partially_completed", "failed", "pending"]
    currency: str
    salary_amount_kobo: int
    formatted_salary_amount: str
    available_before_kobo: int
    formatted_available_before: str
    total_wallet_allocated_kobo: int
    formatted_total_wallet_allocated: str
    total_beneficiary_allocated_kobo: int
    formatted_total_beneficiary_allocated: str
    total_pending_kobo: int
    formatted_total_pending: str
    remaining_salary_kobo: int
    formatted_remaining_salary: str
    started_at: datetime
    completed_at: datetime | None = None
    created_at: datetime
    items: list[SplitExecutionItemRead] = []


class SplitExecutionListResponse(BaseModel):
    """Paginated/recent list of SplitExecutions owned by the user."""

    executions: list[SplitExecutionRead]
    execution_count: int


class RunNowPreviewItem(BaseModel):
    """Preview line showing what a manual Run Now would execute or skip."""

    split_rule_id: uuid.UUID
    rule_name: str
    destination_type: Literal["wallet", "beneficiary"]
    destination_id: uuid.UUID
    destination_name: str
    destination_detail: str | None = None
    method: Literal["fixed", "percentage"]
    priority: int
    action: Literal["execute", "skipped"]
    requested_amount_kobo: int
    formatted_requested_amount: str
    expected_actual_amount_kobo: int
    formatted_expected_actual_amount: str
    skip_reason: str | None = None


class RunNowPreviewResponse(BaseModel):
    """Dry-run review returned before confirming manual Run Now (FR-18)."""

    eligible: bool
    reason: str | None = None
    kyc_approved: bool
    currency: str = "NGN"
    available_funds_kobo: int
    formatted_available_funds: str
    pending_hold_kobo: int
    formatted_pending_hold: str
    salary_base_kobo: int
    formatted_salary_base: str
    planned_total_kobo: int
    formatted_planned_total: str
    remaining_after_kobo: int
    formatted_remaining_after: str
    items: list[RunNowPreviewItem] = []


class RunNowConfirmRequest(BaseModel):
    """Explicit confirmation payload for manual Run Now with client idempotency key."""

    idempotency_key: str = Field(min_length=4, max_length=128)

    @field_validator("idempotency_key", mode="before")
    @classmethod
    def check_key(cls, value: Any) -> str:
        if not isinstance(value, str) or not value.strip():
            raise ValueError("idempotency_key is required.")
        return value.strip()


class RunNowConfirmResponse(BaseModel):
    """Result after executing manual Run Now."""

    idempotent_replay: bool = False
    execution: SplitExecutionRead
