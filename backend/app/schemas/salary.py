"""Pydantic request and response schemas for salary account and expected salary date (FR-07, FR-08)."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class ExpectedSalaryDayUpdateRequest(BaseModel):
    """Payload to set or update the user's monthly expected salary day (1–31)."""

    expected_salary_day: int | None = Field(default=None, ge=1, le=31)


class ExpectedSalaryScheduleResponse(BaseModel):
    """Expected monthly salary estimate; never treated as confirmed payment."""

    expected_salary_day: int | None = None
    next_expected_date: date | None = None
    is_estimate: bool = True
    triggers_split: bool = False
    has_confirmed_salary_this_cycle: bool = False
    salary_awaited: bool = True
    status_label: str
    awaited_notice: str


class SalaryAccountRead(BaseModel):
    """Serialized dedicated virtual salary collection account."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    account_name: str | None = None
    account_number: str | None = None
    bank_name: str | None = None
    bank_code: str | None = None
    currency: str
    status: Literal["pending", "active", "failed"]
    provider: str
    provider_ref: str | None = None
    failure_reason: str | None = None
    provisioned_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class SalaryAccountBalanceSummary(BaseModel):
    """Authoritative balance derived from double-entry ledger records."""

    account_id: uuid.UUID
    currency: str
    available_balance_kobo: int
    settled_balance_kobo: int
    pending_inflow_kobo: int
    pending_outflow_kobo: int
    formatted_available_balance: str
    formatted_pending_inflow: str


class IncomingPaymentRead(BaseModel):
    """Serialized incoming salary payment record tied to ledger transaction."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    provider: str
    provider_ref: str
    ledger_transaction_id: uuid.UUID | None = None
    amount_kobo: int
    formatted_amount: str
    currency: str
    status: Literal["received", "confirmed", "failed"]
    narration: str | None = None
    sender_name: str | None = None
    sender_bank: str | None = None
    occurred_at: datetime
    confirmed_at: datetime | None = None
    created_at: datetime


class SalaryAccountDetailResponse(BaseModel):
    """Combined salary account details, ledger balance, schedule, and recent receipts."""

    account: SalaryAccountRead | None = None
    balance: SalaryAccountBalanceSummary | None = None
    expected_salary: ExpectedSalaryScheduleResponse
    recent_incoming_payments: list[IncomingPaymentRead] = []
    next_step: str | None = None


class IncomingPaymentWebhookResponse(BaseModel):
    """Response returned by the incoming-payment webhook processor."""

    received: bool = True
    duplicate: bool = False
    status_changed: bool = False
    message: str
    payment: IncomingPaymentRead | None = None
    salary_account_balance_kobo: int | None = None
    formatted_available_balance: str | None = None


class IncomingPaymentWebhookRequest(BaseModel):
    """Flexible incoming payment webhook payload forwarded to PaymentProvider parser."""

    provider_ref: str = Field(min_length=1, max_length=128)
    account_number: str = Field(min_length=1, max_length=32)
    amount_kobo: Any
    currency: str = "NGN"
    status: str = "confirmed"
    occurred_at: Any = None
    narration: str | None = None
    sender_name: str | None = None
    sender_bank: str | None = None


class SalaryFundingInitRequest(BaseModel):
    """Initialize a Paystack Checkout salary deposit for the authenticated user."""

    amount_kobo: int = Field(ge=10_000, le=500_000_000_00)
    callback_url: str | None = Field(default=None, max_length=500)


class SalaryFundingInitResponse(BaseModel):
    """Checkout redirect details returned to the frontend."""

    provider: str
    reference: str
    authorization_url: str
    access_code: str | None = None
    amount_kobo: int
    formatted_amount: str


class SalaryFundingVerifyRequest(BaseModel):
    """Verify and settle an initialized salary funding transaction by reference."""

    reference: str = Field(min_length=4, max_length=128)
    amount_kobo: int | None = Field(default=None, ge=10_000, le=500_000_000_00)


class PaystackWebhookResponse(BaseModel):
    """Response acknowledged cleanly back to Paystack webhook caller."""

    received: bool = True
    event: str
    handled: bool = True
    duplicate: bool = False
    message: str
