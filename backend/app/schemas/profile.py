"""Pydantic request and response schemas for profile setup and onboarding status."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, model_validator

from app.core.countries import PhoneValidationError, validate_and_normalize_phone
from app.schemas.auth import UserPublic

OnboardingStepKey = Literal["email_verification", "profile_setup", "kyc_verification"]
OnboardingStepState = Literal["completed", "current", "pending"]
OnboardingNextStep = Literal["verify_email", "profile_setup", "kyc_verification", "complete"]


class CountryOption(BaseModel):
    """Supported country metadata exposed to the profile setup UI."""

    code: str
    name: str
    dial_code: str
    example: str
    kyc_flow: Literal["nigeria", "international"]


class ProfileSetupRequest(BaseModel):
    """Payload to save or update a user's country and phone number."""

    country: str = Field(min_length=2, max_length=2)
    phone_number: str = Field(min_length=5, max_length=32)

    @model_validator(mode="after")
    def validate_country_phone(self) -> ProfileSetupRequest:
        try:
            normalized_country, normalized_phone = validate_and_normalize_phone(
                self.country,
                self.phone_number,
            )
        except PhoneValidationError as exc:
            raise ValueError(str(exc)) from exc

        self.country = normalized_country
        self.phone_number = normalized_phone
        return self


class OnboardingStepStatus(BaseModel):
    """Individual step status inside the resumable onboarding checklist."""

    key: OnboardingStepKey
    title: str
    description: str
    status: OnboardingStepState


class OnboardingStatusResponse(BaseModel):
    """Full onboarding state used by the dashboard to guide and resume setup."""

    email_verified: bool
    profile_completed: bool
    kyc_status: str
    country: str | None = None
    phone_number: str | None = None
    next_step: OnboardingNextStep
    completed_steps_count: int
    total_steps_count: int
    restricted_actions_unlocked: bool
    restricted_reason: str | None = None
    steps: list[OnboardingStepStatus]


class ProfileSetupResponse(BaseModel):
    """Response returned after saving country and phone profile details."""

    message: str
    user: UserPublic
    onboarding_status: OnboardingStatusResponse
