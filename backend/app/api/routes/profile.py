"""Profile & onboarding gate endpoints (verified-email protected)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, status

from app.api.deps import require_verified_email
from app.models.user import User
from app.schemas.auth import OnboardingStatusResponse

router = APIRouter(prefix="/profile", tags=["profile"])


@router.get(
    "/onboarding-status",
    response_model=OnboardingStatusResponse,
    status_code=status.HTTP_200_OK,
)
def get_onboarding_status(
    current_user: User = Depends(require_verified_email),
) -> OnboardingStatusResponse:
    """Return onboarding progress; blocked until the user's email is verified."""
    return OnboardingStatusResponse(
        email_verified=current_user.email_verified,
        profile_completed=False,
        kyc_status="not_started",
    )
