"""KYC provider abstraction, status mapping layer, and normalized domain models."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Literal

PaySplitKycStatus = Literal[
    "not_started",
    "in_progress",
    "pending_review",
    "action_required",
    "approved",
    "rejected",
    "re_verification_required",
]

VALID_KYC_STATUSES: frozenset[str] = frozenset(
    {
        "not_started",
        "in_progress",
        "pending_review",
        "action_required",
        "approved",
        "rejected",
        "re_verification_required",
    }
)

# Authoritative status mapping layer translating heterogeneous vendor statuses
# into PaySplit's canonical KYC lifecycle states (Step 3.6 / FR-05).
_PROVIDER_STATUS_MAP: dict[str, PaySplitKycStatus] = {
    "NOT_STARTED": "not_started",
    "INITIATED": "in_progress",
    "IN_PROGRESS": "in_progress",
    "IDENTITY_PASSED": "in_progress",
    "OTP_REQUIRED": "action_required",
    "AWAITING_CODE": "action_required",
    "ACTION_REQUIRED": "action_required",
    "RETRY_LIVENESS": "action_required",
    "RETRY_REQUIRED": "action_required",
    "PENDING": "pending_review",
    "PENDING_REVIEW": "pending_review",
    "PROCESSING": "pending_review",
    "IN_REVIEW": "pending_review",
    "MANUAL_REVIEW": "pending_review",
    "APPROVED": "approved",
    "VERIFIED": "approved",
    "PASSED": "approved",
    "SUCCESS": "approved",
    "REJECTED": "rejected",
    "FAILED": "rejected",
    "DECLINED": "rejected",
    "MISMATCH": "rejected",
    "EXPIRED": "re_verification_required",
    "REVERIFY": "re_verification_required",
    "RE_VERIFICATION_REQUIRED": "re_verification_required",
}


def map_provider_kyc_status(raw_status: str | None) -> PaySplitKycStatus:
    """Map a provider-specific status string to PaySplit's canonical KYC status.

    Unknown or missing vendor statuses fail-safe to 'pending_review' so unverified
    accounts can never be accidentally treated as approved.
    """
    if not raw_status or not raw_status.strip():
        return "pending_review"
    normalized = raw_status.strip().upper().replace("-", "_").replace(" ", "_")
    return _PROVIDER_STATUS_MAP.get(normalized, "pending_review")


@dataclass(frozen=True)
class ProviderIdentityRequest:
    """Normalized request sent to a KYC provider for BVN or NIN verification."""

    user_id: str
    country: str
    id_type: Literal["bvn", "nin"]
    id_number: str
    first_name: str
    last_name: str
    phone_number: str | None
    require_verification_code: bool = False


@dataclass(frozen=True)
class ProviderIdentityResult:
    """Normalized response from a KYC provider for identity verification."""

    provider_name: str
    provider_reference: str
    provider_raw_status: str
    mapped_status: PaySplitKycStatus
    code_required: bool
    passed: bool
    failure_reason: str | None = None
    next_action: str | None = None


@dataclass(frozen=True)
class ProviderLivenessSubmission:
    """Request sent to initiate or submit biometric liveness verification."""

    user_id: str
    country: str
    identity_reference: str | None
    selfie_token: str | None = None
    image_base64: str | None = None
    simulated_outcome: str | None = None


@dataclass(frozen=True)
class ProviderLivenessResult:
    """Normalized liveness status returned by a KYC provider."""

    provider_name: str
    liveness_reference: str
    provider_raw_status: str
    mapped_status: PaySplitKycStatus
    failure_reason: str | None = None
    next_action: str | None = None


class KycProvider(ABC):
    """Abstract contract for identity & biometric liveness verification providers."""

    @property
    @abstractmethod
    def name(self) -> str:
        """Identifier of the KYC provider implementation."""

    @abstractmethod
    def submit_identity(
        self, request: ProviderIdentityRequest
    ) -> ProviderIdentityResult:
        """Submit BVN or NIN identity details for verification."""

    @abstractmethod
    def submit_liveness(
        self, request: ProviderLivenessSubmission
    ) -> ProviderLivenessResult:
        """Submit biometric liveness check; stays pending until result arrives."""

    @abstractmethod
    def fetch_liveness_result(
        self,
        *,
        liveness_reference: str,
        simulated_outcome: str | None = None,
    ) -> ProviderLivenessResult:
        """Retrieve the latest asynchronous liveness result from the provider."""
