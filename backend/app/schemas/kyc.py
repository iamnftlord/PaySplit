"""Pydantic request and response schemas for KYC verification and eligibility."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.providers.kyc import PaySplitKycStatus


class KycJurisdictionSummary(BaseModel):
    """Jurisdiction capabilities exposed to the frontend KYC experience."""

    country_code: str
    country_name: str
    flow: Literal["nigeria", "international"]
    enabled: bool
    identity_methods: list[Literal["bvn", "nin"]]
    requires_liveness: bool
    placeholder_message: str | None = None


class KycIdentitySubmitRequest(BaseModel):
    """Payload to submit Nigeria BVN or NIN identity details."""

    id_type: Literal["bvn", "nin"]
    id_number: str = Field(min_length=11, max_length=20)
    require_verification_code: bool = False

    @field_validator("id_number")
    @classmethod
    def validate_eleven_digits(cls, value: str) -> str:
        cleaned = value.strip().replace(" ", "").replace("-", "")
        if not cleaned.isdigit() or len(cleaned) != 11:
            raise ValueError("Identifier must be an 11-digit numeric value.")
        return cleaned


class KycIdentityCodeVerifyRequest(BaseModel):
    """Payload to submit an identity verification OTP code when required."""

    code: str = Field(min_length=6, max_length=12)

    @field_validator("code")
    @classmethod
    def normalize_code(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned.isdigit() or len(cleaned) != 6:
            raise ValueError("Verification code must be a 6-digit numeric code.")
        return cleaned


class KycLivenessSubmitRequest(BaseModel):
    """Payload to submit biometric liveness verification."""

    selfie_token: str | None = Field(default=None, max_length=255)
    image_base64: str | None = Field(default=None, max_length=6_000_000)
    simulated_outcome: Literal[
        "approved",
        "action_required",
        "rejected",
        "pending_review",
        "re_verification_required",
    ] = "approved"


class KycLivenessSyncRequest(BaseModel):
    """Optional override for sandbox liveness polling tests."""

    simulated_outcome: Literal[
        "approved",
        "action_required",
        "rejected",
        "pending_review",
        "re_verification_required",
    ] | None = None


class KycProviderWebhookPayload(BaseModel):
    """Inbound provider status update mapped through PaySplit's status layer."""

    provider_reference: str | None = None
    liveness_reference: str | None = None
    provider_status: str = Field(min_length=1, max_length=64)
    failure_reason: str | None = Field(default=None, max_length=500)


class KycStatusResponse(BaseModel):
    """Safe KYC status response; never exposes raw BVN/NIN identifiers."""

    status: PaySplitKycStatus
    country: str | None = None
    jurisdiction: KycJurisdictionSummary | None = None
    provider: str = "mock"
    provider_raw_status: str | None = None
    id_type: Literal["bvn", "nin"] | None = None
    masked_identifier: str | None = None
    identity_status: str = "not_started"
    liveness_status: str = "not_started"
    failure_reason: str | None = None
    next_action: str | None = None
    restricted_actions_unlocked: bool = False
    can_retry_identity: bool = True
    can_retry_liveness: bool = False
    simulation_allowed: bool = False
    dev_verification_code: str | None = None
    identity_verified_at: datetime | None = None
    liveness_submitted_at: datetime | None = None
    liveness_verified_at: datetime | None = None
    approved_at: datetime | None = None


class KycEligibilityResponse(BaseModel):
    """Response returned by eligibility-gated checks once KYC is approved."""

    eligible: bool
    kyc_status: PaySplitKycStatus
    message: str
