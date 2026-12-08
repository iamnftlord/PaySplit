"""Pydantic request and response schemas for Wallets (FR-09, FR-10)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from app.models.wallet import (
    VALID_WALLET_ACCENT_COLORS,
    VALID_WALLET_CATEGORIES,
    WALLET_ACCENT_COLOR_LOOKUP,
    WALLET_CATEGORY_LOOKUP,
    WalletAccentColor,
    WalletCategory,
)


def _validate_wallet_name(value: Any) -> str:
    if not isinstance(value, str):
        raise ValueError("Wallet name must be a string.")
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Wallet name is required.")
    if len(cleaned) > 100:
        raise ValueError("Wallet name must be 100 characters or fewer.")
    return cleaned


def _validate_wallet_category(value: Any) -> WalletCategory:
    if not isinstance(value, str):
        raise ValueError("Wallet category is required.")
    normalized = WALLET_CATEGORY_LOOKUP.get(value.strip().lower())
    if normalized is None:
        supported = ", ".join(VALID_WALLET_CATEGORIES)
        raise ValueError(f"Unsupported wallet category. Choose one of: {supported}.")
    return normalized  # type: ignore[return-value]


def _validate_optional_target_kobo(value: Any) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool) or type(value) is not int:
        raise ValueError("Target amount must be a positive integer amount in kobo.")
    if value <= 0:
        raise ValueError("Target amount must be greater than zero.")
    return value


def _validate_optional_description(value: Any) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("Description must be a string.")
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > 500:
        raise ValueError("Description must be 500 characters or fewer.")
    return cleaned


def _validate_optional_accent_color(value: Any) -> WalletAccentColor | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("Accent color must be a string.")
    cleaned = value.strip().lower()
    if not cleaned:
        return None
    normalized = WALLET_ACCENT_COLOR_LOOKUP.get(cleaned)
    if normalized is None:
        supported = ", ".join(VALID_WALLET_ACCENT_COLORS)
        raise ValueError(f"Unsupported accent color. Choose one of: {supported}.")
    return normalized  # type: ignore[return-value]


class WalletCreateRequest(BaseModel):
    """Payload for creating a dedicated internal PaySplit Wallet."""

    name: str = Field(min_length=1, max_length=100)
    category: WalletCategory
    accent_color: WalletAccentColor | None = None
    target_amount_kobo: int | None = None
    description: str | None = Field(default=None, max_length=500)

    @field_validator("name", mode="before")
    @classmethod
    def check_name(cls, value: Any) -> str:
        return _validate_wallet_name(value)

    @field_validator("category", mode="before")
    @classmethod
    def check_category(cls, value: Any) -> WalletCategory:
        return _validate_wallet_category(value)

    @field_validator("accent_color", mode="before")
    @classmethod
    def check_accent_color(cls, value: Any) -> WalletAccentColor | None:
        return _validate_optional_accent_color(value)

    @field_validator("target_amount_kobo", mode="before")
    @classmethod
    def check_target(cls, value: Any) -> int | None:
        return _validate_optional_target_kobo(value)

    @field_validator("description", mode="before")
    @classmethod
    def check_description(cls, value: Any) -> str | None:
        return _validate_optional_description(value)


class WalletUpdateRequest(BaseModel):
    """Payload for editing Wallet metadata and/or adding, updating, or removing a target."""

    name: str | None = None
    category: WalletCategory | None = None
    accent_color: WalletAccentColor | None = None
    target_amount_kobo: int | None = None
    description: str | None = None

    @field_validator("name", mode="before")
    @classmethod
    def check_name(cls, value: Any) -> str:
        if value is None:
            raise ValueError("Wallet name cannot be null.")
        return _validate_wallet_name(value)

    @field_validator("category", mode="before")
    @classmethod
    def check_category(cls, value: Any) -> WalletCategory:
        if value is None:
            raise ValueError("Wallet category cannot be null.")
        return _validate_wallet_category(value)

    @field_validator("accent_color", mode="before")
    @classmethod
    def check_accent_color(cls, value: Any) -> WalletAccentColor | None:
        return _validate_optional_accent_color(value)

    @field_validator("target_amount_kobo", mode="before")
    @classmethod
    def check_target(cls, value: Any) -> int | None:
        return _validate_optional_target_kobo(value)

    @field_validator("description", mode="before")
    @classmethod
    def check_description(cls, value: Any) -> str | None:
        return _validate_optional_description(value)


class WalletLinkedRuleSummary(BaseModel):
    """Linked split rule summary for this Wallet."""

    id: uuid.UUID
    name: str
    method: Literal["fixed", "percentage"]
    value: int | float
    formatted_allocation: str | None = None
    priority: int
    status: str


class WalletActivityItem(BaseModel):
    """Ledger-backed transaction entry belonging to this Wallet."""

    transaction_id: uuid.UUID
    reference: str
    transaction_type: str
    direction: Literal["debit", "credit"]
    status: str
    amount_kobo: int
    formatted_amount: str
    currency: str
    description: str | None = None
    provider_reference: str | None = None
    occurred_at: datetime
    created_at: datetime


class WalletRead(BaseModel):
    """Wallet configuration, authoritative ledger balance, and goal progress."""

    id: uuid.UUID
    user_id: uuid.UUID
    ledger_account_id: uuid.UUID
    name: str
    category: WalletCategory
    accent_color: WalletAccentColor | None = None
    description: str | None = None
    currency: str
    target_amount_kobo: int | None = None
    formatted_target_amount: str | None = None
    available_balance_kobo: int
    formatted_available_balance: str
    settled_balance_kobo: int
    pending_inflow_kobo: int
    formatted_pending_inflow: str
    pending_outflow_kobo: int
    formatted_pending_outflow: str
    total_allocated_kobo: int
    formatted_total_allocated: str
    total_moved_to_salary_kobo: int
    formatted_total_moved_to_salary: str
    target_progress_pct: float | None = None
    remaining_to_target_kobo: int | None = None
    formatted_remaining_to_target: str | None = None
    target_reached: bool = False
    target_is_informational: bool = True
    can_delete: bool
    delete_blocked_reason: str | None = None
    created_at: datetime
    updated_at: datetime


class WalletListResponse(BaseModel):
    """Summary and list of all Wallets owned by the authenticated user."""

    wallets: list[WalletRead]
    total_balance_kobo: int
    formatted_total_balance: str
    wallet_count: int
    target_wallet_count: int
    categories: list[str]
    move_to_salary_supported: bool = False


class WalletDetailResponse(BaseModel):
    """Full Wallet detail response (FR-10): metrics, linked rule slot, and recent activity."""

    wallet: WalletRead
    linked_rule: WalletLinkedRuleSummary | None = None
    recent_activity: list[WalletActivityItem] = []
    activity_count: int = 0
    move_to_salary_supported: bool = False
    move_to_salary_eligible: bool = False
    move_to_salary_blocked_reason: str | None = None


class WalletMoveToSalaryRequest(BaseModel):
    """Payload to move funds internally from a Wallet back to the user's Salary Account (FR-11)."""

    amount_kobo: int
    idempotency_key: str | None = Field(default=None, max_length=128)
    note: str | None = Field(default=None, max_length=250)

    @field_validator("amount_kobo", mode="before")
    @classmethod
    def check_amount_kobo(cls, value: Any) -> int:
        if isinstance(value, bool) or type(value) is not int:
            raise ValueError("Amount must be a positive integer amount in kobo.")
        if value <= 0:
            raise ValueError("Amount must be greater than zero.")
        return value

    @field_validator("idempotency_key", mode="before")
    @classmethod
    def check_idempotency_key(cls, value: Any) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("idempotency_key must be a string.")
        cleaned = value.strip()
        if not cleaned:
            return None
        if len(cleaned) < 4:
            raise ValueError("idempotency_key must be at least 4 characters.")
        return cleaned

    @field_validator("note", mode="before")
    @classmethod
    def check_note(cls, value: Any) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("Note must be a string.")
        cleaned = value.strip()
        return cleaned if cleaned else None


class WalletMoveToSalaryPreviewResponse(BaseModel):
    """Confirmation screen metadata before executing a Wallet -> Salary movement (12.1)."""

    feature_enabled: bool = True
    eligible: bool
    blocked_reason: str | None = None
    source_wallet_id: uuid.UUID
    source_wallet_name: str
    source_wallet_category: WalletCategory
    source_available_balance_kobo: int
    formatted_source_available_balance: str
    destination_salary_account_id: uuid.UUID | None = None
    destination_account_name: str | None = None
    destination_account_number: str | None = None
    destination_bank_name: str | None = None
    requested_amount_kobo: int | None = None
    formatted_requested_amount: str | None = None
    fee_kobo: int = 0
    formatted_fee: str = "₦0.00"
    net_credit_kobo: int | None = None
    formatted_net_credit: str | None = None
    projected_wallet_balance_kobo: int | None = None
    formatted_projected_wallet_balance: str | None = None
    currency: str = "NGN"
    is_internal_movement: bool = True


class WalletMoveToSalaryResponse(BaseModel):
    """Authoritative response after recording an internal Wallet -> Salary movement."""

    idempotent_replay: bool = False
    is_internal_movement: bool = True
    transaction_id: uuid.UUID
    reference: str
    status: str
    amount_kobo: int
    formatted_amount: str
    fee_kobo: int = 0
    formatted_fee: str = "₦0.00"
    source_wallet: WalletRead
    destination_salary_account_id: uuid.UUID
    destination_account_name: str | None = None
    destination_account_number: str | None = None
    destination_bank_name: str | None = None
    salary_account_balance_kobo: int
    formatted_salary_account_balance: str
    occurred_at: datetime
    message: str


class WalletDeleteResponse(BaseModel):
    """Confirmation payload returned after deleting an empty Wallet."""

    deleted: bool = True
    wallet_id: uuid.UUID
    message: str
