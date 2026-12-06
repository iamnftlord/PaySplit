"""Pydantic request and response schemas for Banks & Beneficiaries (FR-12, FR-13)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from app.models.beneficiary import (
    BENEFICIARY_CATEGORY_LOOKUP,
    VALID_BENEFICIARY_CATEGORIES,
    BeneficiaryCategory,
)


def _validate_beneficiary_name(value: Any) -> str:
    if not isinstance(value, str):
        raise ValueError("Beneficiary name must be a string.")
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Beneficiary name is required.")
    if len(cleaned) > 100:
        raise ValueError("Beneficiary name must be 100 characters or fewer.")
    return cleaned


def _validate_beneficiary_category(value: Any) -> BeneficiaryCategory:
    if not isinstance(value, str):
        raise ValueError("Beneficiary category is required.")
    normalized = BENEFICIARY_CATEGORY_LOOKUP.get(value.strip().lower())
    if normalized is None:
        supported = ", ".join(VALID_BENEFICIARY_CATEGORIES)
        raise ValueError(
            f"Unsupported beneficiary category. Choose one of: {supported}."
        )
    return normalized  # type: ignore[return-value]


def _validate_bank_code(value: Any) -> str:
    if not isinstance(value, str):
        raise ValueError("Bank code is required.")
    cleaned = value.strip()
    if not cleaned or len(cleaned) > 16:
        raise ValueError("Bank code is invalid.")
    return cleaned


def _validate_account_number(value: Any) -> str:
    if not isinstance(value, str):
        raise ValueError("Account number is required.")
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Account number is required.")
    if not cleaned.isdigit() or len(cleaned) != 10:
        raise ValueError("Account number must be a 10-digit NUBAN.")
    return cleaned


def _validate_optional_narration(value: Any) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("Payment narration must be a string.")
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > 255:
        raise ValueError("Payment narration must be 255 characters or fewer.")
    return cleaned


def _validate_optional_confirmed_name(value: Any) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("Confirmed account name must be a string.")
    cleaned = value.strip()
    return cleaned if cleaned else None


class BankOption(BaseModel):
    """Supported bank directory entry."""

    bank_code: str
    bank_name: str


class BankListResponse(BaseModel):
    """Supported destination banks for Beneficiary creation."""

    banks: list[BankOption]


class BeneficiaryLookupRequest(BaseModel):
    """Request to verify and resolve an external account holder name via provider."""

    bank_code: str = Field(min_length=1, max_length=16)
    account_number: str = Field(min_length=1, max_length=32)

    @field_validator("bank_code", mode="before")
    @classmethod
    def check_bank_code(cls, value: Any) -> str:
        return _validate_bank_code(value)

    @field_validator("account_number", mode="before")
    @classmethod
    def check_account_number(cls, value: Any) -> str:
        return _validate_account_number(value)


class BeneficiaryLookupResponse(BaseModel):
    """Provider account lookup result with masked account number and resolved holder name."""

    bank_code: str
    bank_name: str
    account_number_masked: str
    account_last4: str
    account_name: str
    verified: bool


class BeneficiaryCreateRequest(BaseModel):
    """Payload to save an external Beneficiary (no transfer is executed)."""

    name: str = Field(min_length=1, max_length=100)
    category: BeneficiaryCategory
    bank_code: str = Field(min_length=1, max_length=16)
    account_number: str = Field(min_length=1, max_length=32)
    confirmed_account_name: str | None = None
    narration: str | None = Field(default=None, max_length=255)

    @field_validator("name", mode="before")
    @classmethod
    def check_name(cls, value: Any) -> str:
        return _validate_beneficiary_name(value)

    @field_validator("category", mode="before")
    @classmethod
    def check_category(cls, value: Any) -> BeneficiaryCategory:
        return _validate_beneficiary_category(value)

    @field_validator("bank_code", mode="before")
    @classmethod
    def check_bank_code(cls, value: Any) -> str:
        return _validate_bank_code(value)

    @field_validator("account_number", mode="before")
    @classmethod
    def check_account_number(cls, value: Any) -> str:
        return _validate_account_number(value)

    @field_validator("confirmed_account_name", mode="before")
    @classmethod
    def check_confirmed_name(cls, value: Any) -> str | None:
        return _validate_optional_confirmed_name(value)

    @field_validator("narration", mode="before")
    @classmethod
    def check_narration(cls, value: Any) -> str | None:
        return _validate_optional_narration(value)


class BeneficiaryUpdateRequest(BaseModel):
    """Payload to update Beneficiary metadata and/or re-verified bank details."""

    name: str | None = None
    category: BeneficiaryCategory | None = None
    bank_code: str | None = None
    account_number: str | None = None
    confirmed_account_name: str | None = None
    narration: str | None = None

    @field_validator("name", mode="before")
    @classmethod
    def check_name(cls, value: Any) -> str:
        if value is None:
            raise ValueError("Beneficiary name cannot be null.")
        return _validate_beneficiary_name(value)

    @field_validator("category", mode="before")
    @classmethod
    def check_category(cls, value: Any) -> BeneficiaryCategory:
        if value is None:
            raise ValueError("Beneficiary category cannot be null.")
        return _validate_beneficiary_category(value)

    @field_validator("bank_code", mode="before")
    @classmethod
    def check_bank_code(cls, value: Any) -> str:
        if value is None:
            raise ValueError("Bank code cannot be null.")
        return _validate_bank_code(value)

    @field_validator("account_number", mode="before")
    @classmethod
    def check_account_number(cls, value: Any) -> str:
        if value is None:
            raise ValueError("Account number cannot be null.")
        return _validate_account_number(value)

    @field_validator("confirmed_account_name", mode="before")
    @classmethod
    def check_confirmed_name(cls, value: Any) -> str | None:
        return _validate_optional_confirmed_name(value)

    @field_validator("narration", mode="before")
    @classmethod
    def check_narration(cls, value: Any) -> str | None:
        return _validate_optional_narration(value)


class BeneficiaryLinkedRuleSummary(BaseModel):
    """Linked split rule summary for this Beneficiary."""

    id: uuid.UUID
    name: str
    method: Literal["fixed", "percentage"]
    value: int | float
    formatted_allocation: str | None = None
    priority: int
    status: str


class BeneficiaryTransferItem(BaseModel):
    """Historical transfer entry linked to this Beneficiary (FR-13)."""

    transaction_id: uuid.UUID
    reference: str
    status: str
    amount_kobo: int
    formatted_amount: str
    currency: str
    description: str | None = None
    provider_reference: str | None = None
    occurred_at: datetime
    created_at: datetime


class BeneficiaryRead(BaseModel):
    """Serialized Beneficiary response with account number masked by default (7.6)."""

    id: uuid.UUID
    user_id: uuid.UUID
    name: str
    category: BeneficiaryCategory
    bank_code: str
    bank_name: str
    account_number_masked: str
    account_last4: str
    account_name: str
    narration: str | None = None
    created_at: datetime
    updated_at: datetime


class BeneficiaryListResponse(BaseModel):
    """List of active Beneficiaries owned by the authenticated user."""

    beneficiaries: list[BeneficiaryRead]
    beneficiary_count: int
    categories: list[str]


class BeneficiaryDetailResponse(BaseModel):
    """Full FR-13 Beneficiary detail view (no internal PaySplit Wallet balance)."""

    beneficiary: BeneficiaryRead
    linked_rule: BeneficiaryLinkedRuleSummary | None = None
    recent_transfers: list[BeneficiaryTransferItem] = []
    transfer_count: int = 0


class BeneficiaryDeleteResponse(BaseModel):
    """Confirmation payload returned after soft-deleting a Beneficiary."""

    deleted: bool = True
    beneficiary_id: uuid.UUID
    message: str
