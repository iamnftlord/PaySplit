"""Pydantic request and response schemas for authentication."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from app.core.security import validate_password_strength


def _strip_required_name(value: str, field_label: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{field_label} is required.")
    return cleaned


class RegisterRequest(BaseModel):
    """Payload for new user registration."""

    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(min_length=1, max_length=128)

    @field_validator("first_name")
    @classmethod
    def validate_first_name(cls, value: str) -> str:
        return _strip_required_name(value, "First name")

    @field_validator("last_name")
    @classmethod
    def validate_last_name(cls, value: str) -> str:
        return _strip_required_name(value, "Last name")

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()

    @field_validator("password")
    @classmethod
    def check_password_strength(cls, value: str) -> str:
        violations = validate_password_strength(value)
        if violations:
            raise ValueError(" ".join(violations))
        return value

    @model_validator(mode="after")
    def passwords_must_match(self) -> RegisterRequest:
        if self.password != self.confirm_password:
            raise ValueError("Password and confirm password must match.")
        return self


class VerifyEmailRequest(BaseModel):
    """Payload to verify a user's email with a 6-digit code."""

    email: EmailStr
    code: str = Field(min_length=6, max_length=12)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()

    @field_validator("code")
    @classmethod
    def normalize_code(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned.isdigit() or len(cleaned) != 6:
            raise ValueError("Verification code must be a 6-digit numeric code.")
        return cleaned


class ResendVerificationRequest(BaseModel):
    """Payload to request a fresh verification code."""

    email: EmailStr

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class LoginRequest(BaseModel):
    """Payload to authenticate with email and password."""

    email: EmailStr
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class UserPublic(BaseModel):
    """Safe public representation of an authenticated user."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    first_name: str
    last_name: str
    email: str
    email_verified: bool
    country: str | None = None
    phone_number: str | None = None
    profile_completed: bool = False
    profile_completed_at: datetime | None = None
    created_at: datetime


class MessageResponse(BaseModel):
    """Generic status message response (with optional mock OTP in test mode)."""

    message: str
    dev_verification_code: str | None = None


class LoginResponse(BaseModel):
    """Authenticated session response containing JWT access token."""

    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int
    user: UserPublic


class VerifyEmailResponse(LoginResponse):
    """Email verification response issuing an active session for immediate onboarding."""

    message: str


class OnboardingStatusResponse(BaseModel):
    """Minimal onboarding gate summary for Phase 1 verified-email checks."""

    email_verified: bool
    profile_completed: bool
    kyc_status: str
