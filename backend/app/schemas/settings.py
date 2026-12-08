"""Pydantic schemas for User Settings, Security Actions, and Notification Preferences (FR-24, FR-25)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.kyc import KycStatusResponse
from app.schemas.profile import OnboardingStatusResponse
from app.schemas.salary import ExpectedSalaryScheduleResponse, SalaryAccountRead
from app.schemas.wallet import WalletRead


class SettingsUserProfileRead(BaseModel):
    """Profile and account metadata surfaced in Settings (FR-25)."""

    id: uuid.UUID
    first_name: str
    last_name: str
    email: str
    email_verified: bool
    country: str | None = None
    phone_number: str | None = None
    profile_completed: bool
    expected_salary_day: int | None = None
    employer_name: str | None = None
    monthly_salary_baseline_kobo: int | None = None
    salary_currency: str = "NGN"
    profile_photo_data_url: str | None = None
    password_updated_at: datetime | None = None
    is_active: bool
    created_at: datetime


class AccountSettingsOverviewResponse(BaseModel):
    """Unified Settings overview combining profile, KYC status, salary account, and closure guard."""

    user: SettingsUserProfileRead
    onboarding: OnboardingStatusResponse
    kyc: KycStatusResponse
    salary_account: SalaryAccountRead | None = None
    masked_salary_account_number: str | None = None
    expected_salary: ExpectedSalaryScheduleResponse
    wallets: list[WalletRead] = []
    can_close_account: bool
    close_account_blocked_reason: str | None = None
    closure_policy_notes: list[str]


class ProfileUpdateSettingsRequest(BaseModel):
    """Update profile fields; changing sensitive contact info requires password re-auth."""

    first_name: str | None = Field(default=None, min_length=1, max_length=100)
    last_name: str | None = Field(default=None, min_length=1, max_length=100)
    country: str | None = Field(default=None, min_length=2, max_length=2)
    phone_number: str | None = Field(default=None, max_length=32)
    expected_salary_day: int | None = Field(default=None, ge=1, le=31)
    employer_name: str | None = Field(default=None, max_length=120)
    monthly_salary_baseline_kobo: int | None = None
    salary_currency: str | None = Field(default=None, min_length=3, max_length=3)
    profile_photo_data_url: str | None = Field(default=None, max_length=550_000)
    current_password: str | None = Field(default=None, max_length=128)

    @field_validator("first_name", "last_name", mode="before")
    @classmethod
    def check_names(cls, value: Any) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("Name must be a string.")
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Name cannot be empty.")
        return cleaned

    @field_validator("employer_name", mode="before")
    @classmethod
    def normalize_employer(cls, value: Any) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("Employer must be a string.")
        cleaned = value.strip()
        return cleaned if cleaned else None

    @field_validator("monthly_salary_baseline_kobo", mode="before")
    @classmethod
    def check_monthly_salary_baseline_kobo(cls, value: Any) -> int | None:
        if value is None:
            return None
        if isinstance(value, bool) or type(value) is not int:
            raise ValueError("Monthly salary amount must be a non-negative integer in kobo.")
        if value < 0:
            raise ValueError("Monthly salary amount cannot be negative.")
        return value

    @field_validator("salary_currency", mode="before")
    @classmethod
    def normalize_salary_currency(cls, value: Any) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("Currency must be a string.")
        cleaned = value.strip().upper()
        if cleaned not in {"NGN", "USD", "GBP", "EUR", "GHS", "KES"}:
            raise ValueError("Unsupported salary currency.")
        return cleaned

    @field_validator("profile_photo_data_url", mode="before")
    @classmethod
    def check_profile_photo(cls, value: Any) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("Profile photo must be a string.")
        cleaned = value.strip()
        if not cleaned:
            return None
        allowed_prefixes = (
            "data:image/png;base64,",
            "data:image/jpeg;base64,",
            "data:image/jpg;base64,",
            "data:image/webp;base64,",
        )
        if not cleaned.startswith(allowed_prefixes):
            raise ValueError("Profile photo must be a valid PNG, JPEG, or WebP image.")
        return cleaned

    @field_validator("country", mode="before")
    @classmethod
    def normalize_country(cls, value: Any) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("Country code must be a string.")
        cleaned = value.strip().upper()
        return cleaned if cleaned else None

    @field_validator("phone_number", mode="before")
    @classmethod
    def normalize_phone(cls, value: Any) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("Phone number must be a string.")
        cleaned = value.strip()
        return cleaned if cleaned else None


class ChangePasswordRequest(BaseModel):
    """Sensitive password change payload requiring current password re-authentication."""

    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(min_length=8, max_length=128)

    @model_validator(mode="after")
    def validate_match(self) -> "ChangePasswordRequest":
        if self.new_password != self.confirm_password:
            raise ValueError("New password and confirm password must match.")
        return self


class CloseAccountRequest(BaseModel):
    """Consequential account closure payload requiring re-authentication and typed confirmation."""

    current_password: str = Field(min_length=1, max_length=128)
    confirmation_text: str = Field(min_length=1, max_length=32)


class MandatoryNotificationDescriptor(BaseModel):
    """Non-disableable security, compliance, or service notice."""

    key: str
    title: str
    description: str
    locked: bool = True
    enabled: bool = True


class NotificationChannelsRead(BaseModel):
    """Channel availability metadata aligned with FR-24 capabilities."""

    email_supported: bool = True
    in_app_supported: bool = True
    push_supported: bool = False
    sms_supported: bool = False


class NotificationPreferencesRead(BaseModel):
    """Customer's notification preferences separating optional toggles from mandatory notices."""

    email_salary_received: bool
    email_disbursement_receipt: bool
    email_failed_transfer_alert: bool
    email_monthly_split_summary: bool
    in_app_enabled: bool
    channels: NotificationChannelsRead
    mandatory_notices: list[MandatoryNotificationDescriptor]


class NotificationPreferencesUpdateRequest(BaseModel):
    """Update optional transactional notification toggles (never impacts ledger execution)."""

    email_salary_received: bool
    email_disbursement_receipt: bool
    email_failed_transfer_alert: bool
    email_monthly_split_summary: bool


class NotificationEventRead(BaseModel):
    """Recorded notification entry exposed in Settings / Notifications history."""

    id: uuid.UUID
    event_type: str
    category: Literal["mandatory", "optional"] | str
    channel: str
    title: str
    summary: str
    email_status: str
    is_read: bool
    created_at: datetime


class NotificationFeedResponse(BaseModel):
    """List of recorded notification events and unread count."""

    notifications: list[NotificationEventRead]
    unread_count: int


class MonthlySummaryDispatchRequest(BaseModel):
    """Request to compute/send a monthly split summary email (defaults to current/last cycle)."""

    year: int | None = Field(default=None, ge=2020, le=2100)
    month: int | None = Field(default=None, ge=1, le=12)


class MonthlySummaryDispatchResponse(BaseModel):
    """Result after previewing/dispatching a monthly split summary email."""

    period_label: str
    deduplicated: bool
    email_status: str
    salary_received_kobo: int
    formatted_salary_received: str
    wallets_allocated_kobo: int
    formatted_wallets_allocated: str
    beneficiaries_transferred_kobo: int
    formatted_beneficiaries_transferred: str
    remaining_salary_kobo: int
    formatted_remaining_salary: str
    successful_split_runs: int
    notification: NotificationEventRead
