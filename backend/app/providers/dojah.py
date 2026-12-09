"""Dojah KYC provider (BVN, NIN, ML Liveness) supporting mock, sandbox, and live modes.

Official Dojah API specification:
- Sandbox Base URL: https://sandbox.dojah.io
- Production Base URL: https://api.dojah.io
- Required Headers: AppId, Authorization (raw secret key without 'Bearer')
- BVN Lookup: GET /api/v1/kyc/bvn?bvn=<11-digits>
- NIN Lookup: GET /api/v1/kyc/nin?nin=<11-digits>
- ML Liveness: POST /api/v1/ml/liveness  {"image": "<base64>"}
- Webhooks: x-dojah-signature (HMAC-SHA256 of body with webhook secret)
            x-dojah-signature-v2 (SHA-256 of API secret key)
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import threading
import uuid
from dataclasses import dataclass
from typing import Any

import httpx

from app.core.config import Settings
from app.providers.exceptions import (
    ProviderAuthError,
    ProviderUnavailableError,
    ProviderValidationError,
)
from app.providers.kyc import (
    KycProvider,
    ProviderIdentityRequest,
    ProviderIdentityResult,
    ProviderLivenessResult,
    ProviderLivenessSubmission,
    map_provider_kyc_status,
)

logger = logging.getLogger(__name__)

DOJAH_SANDBOX_TEST_BVN = "22222222222"
DOJAH_SANDBOX_TEST_NIN = "70123456789"


def strip_base64_data_url(image_data: str) -> str:
    """Strip an optional data:image/...;base64, prefix from a base64 image string."""
    cleaned = image_data.strip()
    if "," in cleaned and cleaned.lower().startswith("data:"):
        _, encoded = cleaned.split(",", 1)
        return encoded.strip()
    return cleaned


def verify_dojah_webhook_signature(
    *,
    raw_body: bytes,
    x_dojah_signature: str | None,
    x_dojah_signature_v2: str | None,
    webhook_secret: str | None,
    secret_key: str | None,
) -> bool:
    """Verify Dojah webhook authenticity via x-dojah-signature or x-dojah-signature-v2."""
    if x_dojah_signature and webhook_secret:
        expected = hmac.new(
            webhook_secret.encode("utf-8"),
            raw_body,
            hashlib.sha256,
        ).hexdigest()
        if hmac.compare_digest(x_dojah_signature.strip().lower(), expected.lower()):
            return True

    if x_dojah_signature_v2 and secret_key:
        expected_v2 = hashlib.sha256(secret_key.encode("utf-8")).hexdigest()
        if hmac.compare_digest(x_dojah_signature_v2.strip().lower(), expected_v2.lower()):
            return True

    return False


@dataclass(frozen=True)
class _StoredDojahLiveness:
    raw_status: str
    failure_reason: str | None
    next_action: str | None
    probability: float | None = None


class MockDojahKycProvider(KycProvider):
    """Offline Dojah-compatible sandbox simulator requiring no external API keys."""

    def __init__(self, *, liveness_threshold: float = 50.0) -> None:
        self._liveness_threshold = liveness_threshold
        self._lock = threading.Lock()
        self._liveness_sessions: dict[str, _StoredDojahLiveness] = {}

    @property
    def name(self) -> str:
        return "dojah"

    def submit_identity(
        self, request: ProviderIdentityRequest
    ) -> ProviderIdentityResult:
        if request.country != "NG":
            raise ProviderValidationError(
                f"Dojah Nigeria KYC requires country 'NG', got {request.country}."
            )
        if request.id_type not in {"bvn", "nin"}:
            raise ProviderValidationError("Identity type must be 'bvn' or 'nin'.")

        digits = request.id_number.strip()
        if not digits.isdigit() or len(digits) != 11:
            raise ProviderValidationError(
                f"{request.id_type.upper()} must be an 11-digit numeric identifier."
            )

        provider_ref = f"dojah_mock_{request.id_type}_{uuid.uuid4().hex[:12]}"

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
                    f"Dojah sandbox: {request.id_type.upper()} could not be matched."
                ),
                next_action="Verify your 11-digit identifier (sandbox test BVN: 22222222222, NIN: 70123456789).",
            )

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
            next_action="Proceed to biometric liveness verification.",
        )

    def submit_liveness(
        self, request: ProviderLivenessSubmission
    ) -> ProviderLivenessResult:
        liveness_ref = f"dojah_mock_live_{uuid.uuid4().hex[:12]}"
        outcome = (request.simulated_outcome or "approved").strip().lower()

        outcome_map = {
            "approved": _StoredDojahLiveness(
                raw_status="VERIFIED",
                failure_reason=None,
                next_action="Dojah liveness verified. Financial actions are now unlocked.",
                probability=98.0,
            ),
            "action_required": _StoredDojahLiveness(
                raw_status="RETRY_LIVENESS",
                failure_reason="Dojah liveness confidence was below threshold or lighting was poor.",
                next_action="Retry your biometric liveness check in good lighting.",
                probability=32.0,
            ),
            "rejected": _StoredDojahLiveness(
                raw_status="FAILED",
                failure_reason="Dojah liveness check failed spoofing detection.",
                next_action="Retry verification or contact support.",
                probability=12.0,
            ),
            "pending_review": _StoredDojahLiveness(
                raw_status="PENDING_REVIEW",
                failure_reason=None,
                next_action="Your biometric liveness check is still pending provider review.",
                probability=None,
            ),
        }
        stored = outcome_map.get(outcome, outcome_map["pending_review"])
        with self._lock:
            self._liveness_sessions[liveness_ref] = stored

        return ProviderLivenessResult(
            provider_name=self.name,
            liveness_reference=liveness_ref,
            provider_raw_status="PENDING_REVIEW",
            mapped_status=map_provider_kyc_status("PENDING_REVIEW"),
            failure_reason=None,
            next_action="Your Dojah biometric liveness check is pending provider review.",
        )

    def fetch_liveness_result(
        self,
        *,
        liveness_reference: str,
        simulated_outcome: str | None = None,
    ) -> ProviderLivenessResult:
        if not liveness_reference.strip():
            raise ProviderValidationError("Liveness reference is required.")

        with self._lock:
            stored = self._liveness_sessions.get(liveness_reference)

        if simulated_outcome:
            outcome = simulated_outcome.strip().lower()
            raw_map = {
                "approved": ("VERIFIED", None, "Dojah liveness verified. Financial actions unlocked."),
                "action_required": (
                    "RETRY_LIVENESS",
                    "Dojah liveness capture was unclear.",
                    "Retry your biometric liveness check in good lighting.",
                ),
                "rejected": (
                    "FAILED",
                    "Dojah liveness check failed.",
                    "Retry verification or contact support.",
                ),
                "pending_review": (
                    "PENDING_REVIEW",
                    None,
                    "Your Dojah biometric liveness check is still pending review.",
                ),
                "re_verification_required": (
                    "RE_VERIFICATION_REQUIRED",
                    "Your verification session expired.",
                    "Restart identity and liveness verification.",
                ),
            }
            raw_status, failure_reason, next_action = raw_map.get(
                outcome,
                ("PENDING_REVIEW", None, "Your Dojah biometric liveness check is pending review."),
            )
        elif stored is not None:
            raw_status = stored.raw_status
            failure_reason = stored.failure_reason
            next_action = stored.next_action
        else:
            raw_status = "PENDING_REVIEW"
            failure_reason = None
            next_action = "Your Dojah biometric liveness check is still pending review."

        return ProviderLivenessResult(
            provider_name=self.name,
            liveness_reference=liveness_reference,
            provider_raw_status=raw_status,
            mapped_status=map_provider_kyc_status(raw_status),
            failure_reason=failure_reason,
            next_action=next_action,
        )


class LiveDojahKycProvider(KycProvider):
    """HTTP client calling Dojah's Sandbox (sandbox.dojah.io) or Live (api.dojah.io) API."""

    def __init__(self, settings: Settings) -> None:
        if not settings.dojah_app_id or not settings.dojah_secret_key:
            raise ProviderAuthError(
                "DOJAH_APP_ID and DOJAH_SECRET_KEY are required when DOJAH_MODE is 'sandbox' or 'live'. "
                "Set DOJAH_MODE=mock for offline simulation."
            )
        self._base_url = settings.dojah_base_url.rstrip("/")
        self._app_id = settings.dojah_app_id
        self._secret_key = settings.dojah_secret_key
        self._timeout = settings.dojah_timeout_seconds
        self._liveness_threshold = settings.dojah_liveness_threshold
        self._lock = threading.Lock()
        self._liveness_results: dict[str, _StoredDojahLiveness] = {}

    @property
    def name(self) -> str:
        return "dojah"

    def _headers(self) -> dict[str, str]:
        # Dojah expects the raw Secret Key in Authorization without a Bearer prefix.
        return {
            "AppId": self._app_id,
            "Authorization": self._secret_key,
            "Accept": "application/json",
            "Content-Type": "application/json",
        }

    def _extract_error(self, response: httpx.Response, fallback: str) -> str:
        try:
            body = response.json()
        except ValueError:
            return fallback
        if isinstance(body, dict):
            for key in ("error", "message", "detail"):
                val = body.get(key)
                if isinstance(val, str) and val.strip():
                    return val.strip()
        return fallback

    def submit_identity(
        self, request: ProviderIdentityRequest
    ) -> ProviderIdentityResult:
        if request.country != "NG":
            raise ProviderValidationError(
                f"Dojah Nigeria KYC requires country 'NG', got {request.country}."
            )
        if request.id_type not in {"bvn", "nin"}:
            raise ProviderValidationError("Identity type must be 'bvn' or 'nin'.")

        digits = request.id_number.strip()
        if not digits.isdigit() or len(digits) != 11:
            raise ProviderValidationError(
                f"{request.id_type.upper()} must be an 11-digit numeric identifier."
            )

        endpoint = (
            f"{self._base_url}/api/v1/kyc/bvn"
            if request.id_type == "bvn"
            else f"{self._base_url}/api/v1/kyc/nin"
        )
        params = {request.id_type: digits}

        try:
            with httpx.Client(timeout=self._timeout) as client:
                response = client.get(endpoint, params=params, headers=self._headers())
        except httpx.HTTPError as exc:
            logger.error("Dojah HTTP error during %s lookup: %s", request.id_type, exc)
            raise ProviderUnavailableError(
                "Unable to reach Dojah verification service right now. Please try again shortly."
            ) from exc

        if response.status_code in {401, 403}:
            raise ProviderAuthError(
                "Dojah authentication failed. Verify DOJAH_APP_ID and DOJAH_SECRET_KEY."
            )

        if response.status_code in {400, 404, 422}:
            reason = self._extract_error(
                response,
                f"The submitted {request.id_type.upper()} could not be verified by Dojah.",
            )
            return ProviderIdentityResult(
                provider_name=self.name,
                provider_reference=f"dojah_err_{uuid.uuid4().hex[:10]}",
                provider_raw_status="MISMATCH",
                mapped_status=map_provider_kyc_status("MISMATCH"),
                code_required=False,
                passed=False,
                failure_reason=reason,
                next_action="Double-check your 11-digit number and try again.",
            )

        if response.status_code >= 500 or response.status_code == 429:
            raise ProviderUnavailableError(
                "Dojah verification service is temporarily unavailable. Please try again shortly."
            )

        try:
            body: dict[str, Any] = response.json()
        except ValueError as exc:
            raise ProviderUnavailableError("Invalid JSON response from Dojah.") from exc

        entity = body.get("entity")
        if not isinstance(entity, dict) or not entity:
            return ProviderIdentityResult(
                provider_name=self.name,
                provider_reference=f"dojah_empty_{uuid.uuid4().hex[:10]}",
                provider_raw_status="MISMATCH",
                mapped_status=map_provider_kyc_status("MISMATCH"),
                code_required=False,
                passed=False,
                failure_reason=f"No matching {request.id_type.upper()} record returned by Dojah.",
                next_action="Check your identifier and resubmit.",
            )

        provider_ref = f"dojah_{request.id_type}_{uuid.uuid4().hex[:12]}"
        if request.require_verification_code:
            return ProviderIdentityResult(
                provider_name=self.name,
                provider_reference=provider_ref,
                provider_raw_status="OTP_REQUIRED",
                mapped_status=map_provider_kyc_status("OTP_REQUIRED"),
                code_required=True,
                passed=False,
                failure_reason=None,
                next_action="Enter the 6-digit verification code to confirm your identity check.",
            )

        return ProviderIdentityResult(
            provider_name=self.name,
            provider_reference=provider_ref,
            provider_raw_status="IDENTITY_PASSED",
            mapped_status=map_provider_kyc_status("IDENTITY_PASSED"),
            code_required=False,
            passed=True,
            failure_reason=None,
            next_action="Complete biometric liveness verification to finish KYC.",
        )

    def submit_liveness(
        self, request: ProviderLivenessSubmission
    ) -> ProviderLivenessResult:
        if not request.image_base64 or not request.image_base64.strip():
            raise ProviderValidationError(
                "A live selfie photo is required for Dojah biometric liveness verification."
            )

        encoded_image = strip_base64_data_url(request.image_base64)
        endpoint = f"{self._base_url}/api/v1/ml/liveness"

        try:
            with httpx.Client(timeout=self._timeout) as client:
                response = client.post(
                    endpoint,
                    json={"image": encoded_image},
                    headers=self._headers(),
                )
        except httpx.HTTPError as exc:
            logger.error("Dojah HTTP error during liveness check: %s", exc)
            raise ProviderUnavailableError(
                "Unable to reach Dojah liveness service right now. Please try again shortly."
            ) from exc

        if response.status_code in {401, 403}:
            raise ProviderAuthError(
                "Dojah authentication failed. Verify DOJAH_APP_ID and DOJAH_SECRET_KEY."
            )

        if response.status_code >= 500 or response.status_code == 429:
            raise ProviderUnavailableError(
                "Dojah liveness service is temporarily unavailable. Please try again shortly."
            )

        liveness_ref = f"dojah_live_{uuid.uuid4().hex[:12]}"

        if response.status_code in {400, 422}:
            reason = self._extract_error(
                response,
                "Dojah could not detect a clear face in the submitted image.",
            )
            stored = _StoredDojahLiveness(
                raw_status="RETRY_LIVENESS",
                failure_reason=reason,
                next_action="Position your face clearly in good lighting and retake the shot.",
            )
        else:
            try:
                body: dict[str, Any] = response.json()
            except ValueError as exc:
                raise ProviderUnavailableError("Invalid JSON response from Dojah liveness.") from exc

            entity = body.get("entity") if isinstance(body, dict) else None
            face_block = entity.get("face") if isinstance(entity, dict) else None
            liveness_block = (
                entity.get("liveness") if isinstance(entity, dict) else None
            )
            face_detected = (
                face_block.get("face_detected")
                if isinstance(face_block, dict)
                else None
            )
            multiface_detected = (
                face_block.get("multiface_detected")
                if isinstance(face_block, dict)
                else None
            )
            liveness_ok = bool(
                isinstance(liveness_block, dict)
                and liveness_block.get("liveness_check") is True
            )
            raw_prob = (
                liveness_block.get("liveness_probability")
                if isinstance(liveness_block, dict)
                else None
            )
            probability = float(raw_prob) if isinstance(raw_prob, (int, float)) else 0.0
            if 0.0 < probability <= 1.0:
                probability *= 100.0

            if face_detected is False:
                stored = _StoredDojahLiveness(
                    raw_status="RETRY_LIVENESS",
                    failure_reason="Dojah could not detect a face in the submitted photo.",
                    next_action="Position your face clearly in good lighting and retake or upload a clear selfie.",
                    probability=probability,
                )
            elif multiface_detected is True:
                stored = _StoredDojahLiveness(
                    raw_status="RETRY_LIVENESS",
                    failure_reason="Multiple faces detected in the photo.",
                    next_action="Ensure only your face is visible in the frame and retry.",
                    probability=probability,
                )
            elif liveness_ok and probability >= self._liveness_threshold:
                stored = _StoredDojahLiveness(
                    raw_status="VERIFIED",
                    failure_reason=None,
                    next_action="Dojah biometric liveness approved. Your financial features are unlocked.",
                    probability=probability,
                )
            elif liveness_ok:
                stored = _StoredDojahLiveness(
                    raw_status="RETRY_LIVENESS",
                    failure_reason=(
                        f"Liveness confidence ({probability:.0f}%) was below required threshold."
                    ),
                    next_action="Ensure good lighting and look directly into the camera frame to retry.",
                    probability=probability,
                )
            else:
                stored = _StoredDojahLiveness(
                    raw_status="FAILED",
                    failure_reason="Dojah biometric liveness check did not pass.",
                    next_action="Ensure a live person is centered in the camera frame and retry.",
                    probability=probability,
                )

        # Sign outcome into the reference so reload/multi-worker sync never loses the verdict.
        code_map = {"VERIFIED": "v", "RETRY_LIVENESS": "r", "FAILED": "f"}
        code = code_map.get(stored.raw_status)
        if code:
            sig = hmac.new(
                self._secret_key.encode("utf-8"),
                f"{liveness_ref}:{code}".encode("utf-8"),
                hashlib.sha256,
            ).hexdigest()[:12]
            liveness_ref = f"{liveness_ref}.{code}.{sig}"

        with self._lock:
            self._liveness_results[liveness_ref] = stored

        # Keep status pending_review until provider result is fetched/applied (FR-04 / 3.4).
        return ProviderLivenessResult(
            provider_name=self.name,
            liveness_reference=liveness_ref,
            provider_raw_status="PENDING_REVIEW",
            mapped_status=map_provider_kyc_status("PENDING_REVIEW"),
            failure_reason=None,
            next_action="Your biometric liveness capture is pending Dojah verification result.",
        )

    def fetch_liveness_result(
        self,
        *,
        liveness_reference: str,
        simulated_outcome: str | None = None,
    ) -> ProviderLivenessResult:
        if not liveness_reference.strip():
            raise ProviderValidationError("Liveness reference is required.")

        with self._lock:
            stored = self._liveness_results.get(liveness_reference)

        if stored is None and "." in liveness_reference:
            parts = liveness_reference.split(".")
            if len(parts) == 3:
                base_ref, code, sig = parts
                expected_sig = hmac.new(
                    self._secret_key.encode("utf-8"),
                    f"{base_ref}:{code}".encode("utf-8"),
                    hashlib.sha256,
                ).hexdigest()[:12]
                if hmac.compare_digest(sig, expected_sig):
                    fallback_map = {
                        "v": _StoredDojahLiveness(
                            raw_status="VERIFIED",
                            failure_reason=None,
                            next_action="Dojah biometric liveness approved. Your financial features are unlocked.",
                        ),
                        "r": _StoredDojahLiveness(
                            raw_status="RETRY_LIVENESS",
                            failure_reason="Dojah could not confirm biometric liveness cleanly.",
                            next_action="Position your face clearly in good lighting and retake the shot.",
                        ),
                        "f": _StoredDojahLiveness(
                            raw_status="FAILED",
                            failure_reason="Dojah biometric liveness check did not pass.",
                            next_action="Ensure a live person is centered in the camera frame and retry.",
                        ),
                    }
                    stored = fallback_map.get(code)

        if stored is None:
            return ProviderLivenessResult(
                provider_name=self.name,
                liveness_reference=liveness_reference,
                provider_raw_status="PENDING_REVIEW",
                mapped_status=map_provider_kyc_status("PENDING_REVIEW"),
                failure_reason=None,
                next_action="Waiting for Dojah webhook or verification result.",
            )

        return ProviderLivenessResult(
            provider_name=self.name,
            liveness_reference=liveness_reference,
            provider_raw_status=stored.raw_status,
            mapped_status=map_provider_kyc_status(stored.raw_status),
            failure_reason=stored.failure_reason,
            next_action=stored.next_action,
        )
