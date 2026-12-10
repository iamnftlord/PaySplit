"""Pydantic schemas for PaySplit Admin Portal (FR-29 -> FR-33)."""

from __future__ import annotations

import re
import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

_ADMIN_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _validate_admin_email(value: Any) -> str:
    if not isinstance(value, str):
        raise ValueError("Email must be a string.")
    cleaned = value.strip().lower()
    if not _ADMIN_EMAIL_RE.match(cleaned):
        raise ValueError("Enter a valid administrator email address.")
    return cleaned

from app.schemas.salary import SalaryAccountBalanceSummary, SalaryAccountRead
from app.schemas.split_execution import SplitExecutionRead


class AdminLoginRequest(BaseModel):
    """Admin credential sign-in payload."""

    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value: Any) -> str:
        return _validate_admin_email(value)


class AdminForgotPasswordRequest(BaseModel):
    """Initiate an admin password reset code delivery."""

    email: str = Field(min_length=3, max_length=255)

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value: Any) -> str:
        return _validate_admin_email(value)


class AdminResetPasswordRequest(BaseModel):
    """Complete admin password reset with 6-digit verification code and new password."""

    email: str = Field(min_length=3, max_length=255)
    code: str = Field(min_length=6, max_length=12)
    new_password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(min_length=8, max_length=128)

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value: Any) -> str:
        return _validate_admin_email(value)

    @field_validator("code")
    @classmethod
    def normalize_code(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned.isdigit() or len(cleaned) != 6:
            raise ValueError("Reset code must be a 6-digit numeric code.")
        return cleaned

    @model_validator(mode="after")
    def check_match(self) -> "AdminResetPasswordRequest":
        if self.new_password != self.confirm_password:
            raise ValueError("New password and confirm password must match.")
        return self


class AdminPublic(BaseModel):
    """Public profile summary for an authenticated administrator."""

    id: uuid.UUID
    first_name: str
    last_name: str
    email: str
    phone_number: str | None = None
    role: str
    is_active: bool
    last_login_at: datetime | None = None
    created_at: datetime


class AdminLoginResponse(BaseModel):
    """Admin authentication response with scoped admin JWT."""

    access_token: str
    token_type: str = "bearer"
    expires_in: int
    admin: AdminPublic


class AdminProfileUpdateRequest(BaseModel):
    """Admin profile update payload (FR-33); re-authenticates sensitive phone changes."""

    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    phone_number: str | None = Field(default=None, max_length=32)
    current_password: str | None = Field(default=None, max_length=128)

    @field_validator("first_name", "last_name", mode="before")
    @classmethod
    def strip_names(cls, value: Any) -> str:
        if not isinstance(value, str):
            raise ValueError("Name must be a string.")
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Name cannot be empty.")
        return cleaned

    @field_validator("phone_number", mode="before")
    @classmethod
    def normalize_phone(cls, value: Any) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("Phone number must be a string.")
        cleaned = value.strip()
        return cleaned if cleaned else None


class AdminChangePasswordRequest(BaseModel):
    """Admin password rotation payload requiring current password."""

    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(min_length=8, max_length=128)

    @model_validator(mode="after")
    def check_match(self) -> "AdminChangePasswordRequest":
        if self.new_password != self.confirm_password:
            raise ValueError("New password and confirm password must match.")
        return self


class AdminAuditLogRead(BaseModel):
    """Serialized immutable audit log entry (14.2)."""

    id: uuid.UUID
    admin_id: uuid.UUID | None = None
    admin_email: str | None = None
    action: str
    target_type: str | None = None
    target_id: str | None = None
    summary: str
    metadata_json: dict[str, Any] | None = None
    ip_address: str | None = None
    created_at: datetime


class AdminAuditLogListResponse(BaseModel):
    logs: list[AdminAuditLogRead]
    total_count: int


class AdminOverviewResponse(BaseModel):
    """Platform KPIs for the Admin Overview (14.3)."""

    total_users: int
    verified_users: int
    unverified_users: int
    payin_eligible_users: int
    total_confirmed_salary_paid_kobo: int
    formatted_total_confirmed_salary_paid: str
    admin_test_payin_total_kobo: int
    formatted_admin_test_payin_total: str
    total_payin_runs: int
    provider_env: str
    recent_audit_logs: list[AdminAuditLogRead] = []


class AdminCustomerSummary(BaseModel):
    """Customer row returned in admin user search/listing (14.4)."""

    id: uuid.UUID
    first_name: str
    last_name: str
    email: str
    country: str | None = None
    email_verified: bool
    profile_completed: bool
    kyc_status: str
    kyc_id_type: str | None = None
    is_verified: bool
    is_active: bool
    has_active_salary_account: bool
    salary_account_bank_name: str | None = None
    salary_account_number_masked: str | None = None
    salary_account_currency: str = "NGN"
    expected_salary_day: int | None = None
    monthly_salary_baseline_kobo: int | None = None
    formatted_monthly_salary_baseline: str | None = None
    paid_this_month: bool = False
    payin_eligible: bool
    payin_ineligible_reason: str | None = None
    confirmed_salary_total_kobo: int
    formatted_confirmed_salary_total: str
    created_at: datetime


class AdminCustomerListResponse(BaseModel):
    users: list[AdminCustomerSummary]
    total_count: int
    filtered_count: int


class AdminWalletSummary(BaseModel):
    id: uuid.UUID
    name: str
    category: str
    accent_color: str | None = None
    currency: str
    target_amount_kobo: int | None = None
    formatted_target_amount: str | None = None
    target_progress_pct: float | None = None
    available_balance_kobo: int
    formatted_available_balance: str
    linked_rule_name: str | None = None
    linked_rule_status: str | None = None
    created_at: datetime


class AdminWalletActivityItem(BaseModel):
    transaction_id: uuid.UUID
    reference: str
    wallet_id: uuid.UUID
    wallet_name: str
    category: str
    transaction_type: str
    direction: Literal["credit", "debit"]
    status: str
    amount_kobo: int
    formatted_amount: str
    occurred_at: datetime


class AdminBeneficiarySummary(BaseModel):
    id: uuid.UUID
    name: str
    category: str
    bank_name: str
    account_number_masked: str
    account_name: str
    linked_rule_name: str | None = None
    linked_rule_status: str | None = None
    created_at: datetime


class AdminSplitRuleSummary(BaseModel):
    id: uuid.UUID
    name: str
    destination_type: str
    destination_name: str
    method: str
    formatted_allocation: str
    priority: int
    status: str
    is_deleted: bool
    created_at: datetime


class AdminSalaryTransactionSummary(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    user_email: str
    user_full_name: str
    salary_account_number_masked: str | None = None
    provider: str
    provider_env: str
    provider_ref: str
    amount_kobo: int
    formatted_amount: str
    currency: str
    status: str
    is_admin_test: bool
    sender_name: str | None = None
    sender_bank: str | None = None
    narration: str | None = None
    ledger_transaction_id: uuid.UUID | None = None
    split_execution_id: uuid.UUID | None = None
    split_execution_status: str | None = None
    occurred_at: datetime
    confirmed_at: datetime | None = None
    created_at: datetime


class AdminSalaryTransactionListResponse(BaseModel):
    transactions: list[AdminSalaryTransactionSummary]
    total_count: int
    filtered_count: int


class AdminSalaryTransactionDetailResponse(BaseModel):
    transaction: AdminSalaryTransactionSummary
    linked_execution: SplitExecutionRead | None = None


class AdminCustomerDetailResponse(BaseModel):
    """Comprehensive admin inspection view of one registered user (14.4, FR-31)."""

    user: AdminCustomerSummary
    country: str | None = None
    phone_number: str | None = None
    profile_photo_data_url: str | None = None
    kyc_id_type: str | None = None
    kyc_masked_id_number: str | None = None
    kyc_provider: str | None = None
    kyc_identity_status: str | None = None
    kyc_liveness_status: str | None = None
    kyc_identity_verified_at: datetime | None = None
    kyc_liveness_submitted_at: datetime | None = None
    kyc_failure_reason: str | None = None
    kyc_approved_at: datetime | None = None
    salary_account: SalaryAccountRead | None = None
    salary_balance: SalaryAccountBalanceSummary | None = None
    wallets: list[AdminWalletSummary] = []
    wallet_activity: list[AdminWalletActivityItem] = []
    beneficiaries: list[AdminBeneficiarySummary] = []
    split_rules: list[AdminSplitRuleSummary] = []
    salary_transactions: list[AdminSalaryTransactionSummary] = []
    split_executions: list[SplitExecutionRead] = []


class AdminPayinPreviewRule(BaseModel):
    id: uuid.UUID
    name: str
    destination_type: str
    destination_name: str
    method: str
    formatted_allocation: str
    priority: int
    status: str


class AdminPayinPreviewResponse(BaseModel):
    """Pre-flight preview for admin salary pay-in testing (14.5)."""

    user: AdminCustomerSummary
    salary_account: SalaryAccountRead
    current_balance_kobo: int
    formatted_current_balance: str
    provider_env: str
    active_rules: list[AdminPayinPreviewRule] = []


class AdminPayinExecuteRequest(BaseModel):
    """Payload to initiate an isolated provider-flow salary pay-in test (14.5, 14.6)."""

    user_id: uuid.UUID
    amount_kobo: int
    simulated_status: Literal["confirmed", "received"] = "confirmed"
    sender_name: str = Field(default="Admin Test Payroll", max_length=120)
    narration: str | None = Field(default=None, max_length=200)

    @field_validator("amount_kobo", mode="before")
    @classmethod
    def check_amount(cls, value: Any) -> int:
        if isinstance(value, bool) or type(value) is not int or value <= 0:
            raise ValueError("amount_kobo must be a positive integer in kobo.")
        return value


class AdminPayinRuleBreakdownItem(BaseModel):
    split_rule_id: uuid.UUID | None = None
    rule_name: str
    destination_type: str
    destination_name: str
    method: str
    priority: int
    requested_amount_kobo: int
    formatted_requested_amount: str
    allocated_amount_kobo: int
    formatted_allocated_amount: str
    status: str
    reason: str | None = None


class AdminPayinRunRead(BaseModel):
    """Recorded outcome of an admin-initiated salary pay-in run (14.6)."""

    id: uuid.UUID
    admin_id: uuid.UUID | None = None
    admin_email: str | None = None
    user_id: uuid.UUID
    user_email: str
    user_full_name: str
    incoming_payment_id: uuid.UUID | None = None
    split_execution_id: uuid.UUID | None = None
    provider_env: str
    provider_ref: str
    submitted_status: str
    submitted_amount_kobo: int
    formatted_submitted_amount: str
    confirmed_amount_kobo: int
    formatted_confirmed_amount: str
    remaining_salary_kobo: int
    formatted_remaining_salary: str
    overall_result: str
    is_confirmed: bool
    rule_breakdown: list[AdminPayinRuleBreakdownItem] = []
    created_at: datetime


class AdminPayinRunListResponse(BaseModel):
    runs: list[AdminPayinRunRead]
    total_count: int
