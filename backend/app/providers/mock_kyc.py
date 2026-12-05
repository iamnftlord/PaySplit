"""Mock KYC provider simulating Nigeria BVN/NIN, optional OTP, and async liveness."""

from __future__ import annotations

import uuid

from app.providers.exceptions import ProviderValidationError
from app.providers.kyc import (
    KycProvider,
    ProviderIdentityRequest,
    ProviderIdentityResult,
    ProviderLivenessResult,
    ProviderLivenessSubmission,
    map_provider_kyc_status,
)

_ALLOWED_SIMULATED_LIVENESS = {
    "approved": "VERIFIED",
    "action_required": "RETRY_LIVENESS",
    "rejected": "FAILED",
    "pending_review": "PENDING_REVIEW",
    "re_verification_required": "RE_VERIFICATION_REQUIRED",
}


class MockKycProvider(KycProvider):
    """Deterministic sandbox KYC provider for development and automated tests."""

    @property
    def name(self) -> str:
        return "mock"

    def submit_identity(
        self, request: ProviderIdentityRequest
    ) -> ProviderIdentityResult:
        if request.country != "NG":
            raise ProviderValidationError(
                f"Mock KYC identity verification is currently enabled for NG only, got {request.country}."
            )
        if request.id_type not in {"bvn", "nin"}:
            raise ProviderValidationError("Identity type must be 'bvn' or 'nin'.")

        digits = request.id_number.strip()
        if not digits.isdigit() or len(digits) != 11:
            raise ProviderValidationError(
                f"{request.id_type.upper()} must be an 11-digit numeric identifier."
            )

        provider_ref = f"mock_kyc_id_{uuid.uuid4().hex[:14]}"

        # Deterministic failure test vector (any 11-digit ID ending in 0000).
        if digits.endswith("0000"):
            raw_status = "MISMATCH"
            return ProviderIdentityResult(
                provider_name=self.name,
                provider_reference=provider_ref,
                provider_raw_status=raw_status,
                mapped_status=map_provider_kyc_status(raw_status),
                code_required=False,
                passed=False,
                failure_reason=(
                    f"The submitted {request.id_type.upper()} could not be matched with your profile name."
                ),
                next_action="Double-check your identifier or switch between BVN and NIN and resubmit.",
            )

        # Trigger optional verification code step when requested or via test suffix 1111.
        if request.require_verification_code or digits.endswith("1111"):
            raw_status = "OTP_REQUIRED"
            return ProviderIdentityResult(
                provider_name=self.name,
                provider_reference=provider_ref,
                provider_raw_status=raw_status,
                mapped_status=map_provider_kyc_status(raw_status),
                code_required=True,
                passed=False,
                failure_reason=None,
                next_action="Enter the 6-digit verification code to confirm your identity check.",
            )

        raw_status = "IDENTITY_PASSED"
        return ProviderIdentityResult(
            provider_name=self.name,
            provider_reference=provider_ref,
            provider_raw_status=raw_status,
            mapped_status=map_provider_kyc_status(raw_status),
            code_required=False,
            passed=True,
            failure_reason=None,
            next_action="Complete biometric liveness verification to finish KYC.",
        )

    def submit_liveness(
        self, request: ProviderLivenessSubmission
    ) -> ProviderLivenessResult:
        liveness_ref = f"mock_live_{uuid.uuid4().hex[:14]}"
        # Per FR-04 & Build Plan 3.4: liveness always starts in pending_review
        # until the provider result is asynchronously delivered/resolved.
        raw_status = "PENDING_REVIEW"
        return ProviderLivenessResult(
            provider_name=self.name,
            liveness_reference=liveness_ref,
            provider_raw_status=raw_status,
            mapped_status=map_provider_kyc_status(raw_status),
            failure_reason=None,
            next_action="Your biometric liveness check is pending provider review.",
        )

    def fetch_liveness_result(
        self,
        *,
        liveness_reference: str,
        simulated_outcome: str | None = None,
    ) -> ProviderLivenessResult:
        if not liveness_reference.strip():
            raise ProviderValidationError("Liveness reference is required.")

        outcome_key = (simulated_outcome or "approved").strip().lower()
        raw_status = _ALLOWED_SIMULATED_LIVENESS.get(outcome_key, "PENDING_REVIEW")
        mapped = map_provider_kyc_status(raw_status)

        failure_reason: str | None = None
        next_action: str | None = None
        if mapped == "approved":
            next_action = "KYC approved. Your PaySplit financial features are now unlocked."
        elif mapped == "action_required":
            failure_reason = "Biometric liveness capture was unclear or lighting was too low."
            next_action = "Retry your biometric liveness check in good lighting."
        elif mapped == "rejected":
            failure_reason = "Biometric liveness did not match your submitted identity record."
            next_action = "Retry verification or contact support if the issue persists."
        elif mapped == "re_verification_required":
            failure_reason = "Your previous verification session expired."
            next_action = "Restart identity and liveness verification."
        else:
            next_action = "Your biometric liveness check is still pending provider review."

        return ProviderLivenessResult(
            provider_name=self.name,
            liveness_reference=liveness_reference,
            provider_raw_status=raw_status,
            mapped_status=mapped,
            failure_reason=failure_reason,
            next_action=next_action,
        )
