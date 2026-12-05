"""Profile setup and resumable onboarding status service."""

from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy.orm import Session

from app.models.user import User
from app.schemas.profile import (
    OnboardingNextStep,
    OnboardingStatusResponse,
    OnboardingStepState,
    OnboardingStepStatus,
)

RESTRICTED_BEFORE_KYC_REASON = (
    "Complete your profile setup and identity verification (KYC) to unlock your "
    "dedicated salary collection account, active split execution, and external transfers."
)


def build_onboarding_status(
    user: User,
    *,
    kyc_status: str | None = None,
) -> OnboardingStatusResponse:
    """Compute resumable onboarding step statuses and financial eligibility state."""
    resolved_kyc_status = (
        kyc_status
        if kyc_status is not None
        else (user.kyc_record.status if user.kyc_record is not None else "not_started")
    )
    email_done = bool(user.email_verified)
    profile_done = bool(user.profile_completed)
    kyc_done = (
        resolved_kyc_status == "approved"
        and user.kyc_record is not None
        and user.kyc_record.identity_status == "passed"
        and user.kyc_record.liveness_status == "approved"
    )

    email_state: OnboardingStepState = "completed" if email_done else "current"
    if profile_done:
        profile_state: OnboardingStepState = "completed"
    elif email_done:
        profile_state = "current"
    else:
        profile_state = "pending"

    if kyc_done:
        kyc_state: OnboardingStepState = "completed"
    elif profile_done:
        kyc_state = "current"
    else:
        kyc_state = "pending"

    if not email_done:
        next_step: OnboardingNextStep = "verify_email"
    elif not profile_done:
        next_step = "profile_setup"
    elif not kyc_done:
        next_step = "kyc_verification"
    else:
        next_step = "complete"

    steps = [
        OnboardingStepStatus(
            key="email_verification",
            title="Email Verification",
            description="Confirm your email address and security credentials.",
            status=email_state,
        ),
        OnboardingStepStatus(
            key="profile_setup",
            title="Profile Setup",
            description="Select your country and verify your mobile number.",
            status=profile_state,
        ),
        OnboardingStepStatus(
            key="kyc_verification",
            title="Identity Verification (KYC)",
            description="Verify your identity (BVN or NIN in Nigeria) and biometric liveness.",
            status=kyc_state,
        ),
    ]

    completed_count = sum(1 for step in steps if step.status == "completed")

    return OnboardingStatusResponse(
        email_verified=email_done,
        profile_completed=profile_done,
        kyc_status=resolved_kyc_status,
        country=user.country,
        phone_number=user.phone_number,
        next_step=next_step,
        completed_steps_count=completed_count,
        total_steps_count=len(steps),
        restricted_actions_unlocked=kyc_done,
        restricted_reason=None if kyc_done else RESTRICTED_BEFORE_KYC_REASON,
        steps=steps,
    )


def update_user_profile(
    db: Session,
    *,
    user: User,
    country: str,
    phone_number: str,
) -> User:
    """Persist validated country and phone number against the user profile."""
    user.country = country
    user.phone_number = phone_number
    if user.profile_completed_at is None:
        user.profile_completed_at = datetime.now(UTC)

    db.add(user)
    db.commit()
    db.refresh(user)
    return user
