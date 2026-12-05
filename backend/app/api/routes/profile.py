"""Profile & onboarding endpoints (verified-email protected)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.api.deps import require_verified_email
from app.core.countries import list_supported_countries
from app.core.database import get_db
from app.models.user import User
from app.schemas.auth import UserPublic
from app.schemas.profile import (
    CountryOption,
    OnboardingStatusResponse,
    ProfileSetupRequest,
    ProfileSetupResponse,
)
from app.services.profile import build_onboarding_status, update_user_profile

router = APIRouter(prefix="/profile", tags=["profile"])


@router.get(
    "/countries",
    response_model=list[CountryOption],
    status_code=status.HTTP_200_OK,
)
def get_supported_countries() -> list[CountryOption]:
    """Return supported countries and phone formatting metadata."""
    return [
        CountryOption(
            code=rule.code,
            name=rule.name,
            dial_code=rule.dial_code,
            example=rule.example,
            kyc_flow=rule.kyc_flow,
        )
        for rule in list_supported_countries()
    ]


@router.get(
    "/onboarding-status",
    response_model=OnboardingStatusResponse,
    status_code=status.HTTP_200_OK,
)
def get_onboarding_status(
    current_user: User = Depends(require_verified_email),
) -> OnboardingStatusResponse:
    """Return resumable onboarding progress; blocked until the user's email is verified."""
    return build_onboarding_status(current_user)


@router.put(
    "/setup",
    response_model=ProfileSetupResponse,
    status_code=status.HTTP_200_OK,
)
def setup_profile(
    payload: ProfileSetupRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> ProfileSetupResponse:
    """Save or update country and country-validated phone number on the user profile."""
    updated_user = update_user_profile(
        db,
        user=current_user,
        country=payload.country,
        phone_number=payload.phone_number,
    )
    return ProfileSetupResponse(
        message="Profile setup saved successfully.",
        user=UserPublic.model_validate(updated_user),
        onboarding_status=build_onboarding_status(updated_user),
    )
