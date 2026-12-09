"""KYC business service: identity submission, OTP verification, async liveness, and eligibility."""

from __future__ import annotations

import hmac
import hashlib
import logging
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.services.email import EmailSender

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.kyc_jurisdictions import get_kyc_jurisdiction
from app.core.security import (
    generate_verification_code,
    hash_verification_code,
    verify_code_hash,
)
from app.models.kyc_record import KycRecord
from app.models.user import User
from app.providers.exceptions import ProviderError, ProviderValidationError
from app.providers.kyc import (
    KycProvider,
    PaySplitKycStatus,
    ProviderIdentityRequest,
    ProviderLivenessSubmission,
    map_provider_kyc_status,
)
from app.schemas.kyc import KycJurisdictionSummary, KycStatusResponse

logger = logging.getLogger(__name__)

MAX_KYC_OTP_ATTEMPTS = 5
KYC_OTP_EXPIRE_MINUTES = 10


class KycPreconditionError(Exception):
    """Raised when profile setup or jurisdiction prerequisites are not satisfied."""


class KycVerificationError(Exception):
    """Raised when an identity code, liveness action, or provider payload is invalid."""


class KycProviderFailureError(Exception):
    """Raised when the upstream KYC provider fails or is unavailable."""


def _is_mock_kyc_simulation_allowed(settings: Settings) -> bool:
    if settings.is_production:
        return False
    return settings.kyc_provider == "mock" or (
        settings.kyc_provider == "dojah" and settings.dojah_mode == "mock"
    )
def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def mask_identity_number(raw_number: str) -> str:
    """Mask an 11-digit BVN/NIN showing only the last 4 digits."""
    cleaned = raw_number.strip()
    if len(cleaned) <= 4:
        return "*" * len(cleaned)
    return f"{'*' * (len(cleaned) - 4)}{cleaned[-4:]}"


def hash_identity_number(user_id, id_type: str, raw_number: str, secret_key: str) -> str:
    """Derive a keyed SHA-256 digest so raw identifiers are never stored in plaintext."""
    payload = f"{user_id}:{id_type}:{raw_number}".encode("utf-8")
    return hmac.new(secret_key.encode("utf-8"), payload, hashlib.sha256).hexdigest()


def is_kyc_fully_approved(user: User, record: KycRecord | None) -> bool:
    """Rule 3.5: overall status is Approved only when all mandatory checks pass."""
    if not user.email_verified or not user.profile_completed:
        return False
    if record is None:
        return False
    return (
        record.status == "approved"
        and record.identity_status == "passed"
        and record.liveness_status == "approved"
    )


def _compute_overall_status(user: User, record: KycRecord) -> PaySplitKycStatus:
    """Enforce mandatory checks before allowing overall status='approved'."""
    if (
        user.email_verified
        and user.profile_completed
        and record.identity_status == "passed"
        and record.liveness_status == "approved"
    ):
        return "approved"

    if record.liveness_status in {
        "pending_review",
        "action_required",
        "rejected",
        "re_verification_required",
    }:
        return record.liveness_status  # type: ignore[return-value]

    if record.identity_status == "code_required":
        return "action_required"
    if record.identity_status == "failed":
        return "rejected"
    if record.identity_status == "passed":
        return "in_progress"
    return "not_started"


def _build_jurisdiction_summary(country_code: str | None) -> KycJurisdictionSummary | None:
    config = get_kyc_jurisdiction(country_code)
    if config is None:
        return None
    return KycJurisdictionSummary(
        country_code=config.country_code,
        country_name=config.country_name,
        flow=config.flow,
        enabled=config.enabled,
        identity_methods=list(config.identity_methods),
        requires_liveness=config.requires_liveness,
        placeholder_message=config.placeholder_message,
    )


def build_kyc_status_response(
    user: User,
    record: KycRecord | None,
    *,
    dev_verification_code: str | None = None,
    active_provider: str = "mock",
    simulation_allowed: bool = False,
) -> KycStatusResponse:
    """Serialize safe KYC status and next-step guidance for the user."""
    jurisdiction = _build_jurisdiction_summary(user.country)

    if record is None:
        next_action = "Complete your profile setup first."
        if user.profile_completed:
            if jurisdiction and not jurisdiction.enabled:
                next_action = jurisdiction.placeholder_message
            else:
                next_action = "Select BVN or NIN and submit your identity details."
        return KycStatusResponse(
            status="not_started",
            country=user.country,
            jurisdiction=jurisdiction,
            provider=active_provider,
            next_action=next_action,
            restricted_actions_unlocked=False,
            can_retry_identity=bool(user.profile_completed and jurisdiction and jurisdiction.enabled),
            can_retry_liveness=False,
            simulation_allowed=simulation_allowed,
        )

    unlocked = is_kyc_fully_approved(user, record)
    can_retry_identity = record.status in {
        "not_started",
        "in_progress",
        "action_required",
        "rejected",
        "re_verification_required",
    } and record.liveness_status != "pending_review"

    can_retry_liveness = record.identity_status == "passed" and record.liveness_status in {
        "not_started",
        "action_required",
        "rejected",
        "re_verification_required",
    }

    return KycStatusResponse(
        status=record.status,  # type: ignore[arg-type]
        country=user.country or record.country,
        jurisdiction=jurisdiction,
        provider=record.provider,
        provider_raw_status=record.provider_raw_status,
        id_type=record.id_type,  # type: ignore[arg-type]
        masked_identifier=record.masked_identifier,
        identity_status=record.identity_status,
        liveness_status=record.liveness_status,
        failure_reason=record.failure_reason,
        next_action=record.next_action,
        restricted_actions_unlocked=unlocked,
        can_retry_identity=can_retry_identity,
        can_retry_liveness=can_retry_liveness,
        simulation_allowed=simulation_allowed,
        dev_verification_code=dev_verification_code,
        identity_verified_at=record.identity_verified_at,
        liveness_submitted_at=record.liveness_submitted_at,
        liveness_verified_at=record.liveness_verified_at,
        approved_at=record.approved_at,
    )


def get_or_none_kyc_record(db: Session, user: User) -> KycRecord | None:
    """Return the user's KycRecord if one exists."""
    return db.scalar(select(KycRecord).where(KycRecord.user_id == user.id))


def _get_or_create_kyc_record(db: Session, user: User) -> KycRecord:
    record = get_or_none_kyc_record(db, user)
    if record is None:
        record = KycRecord(
            user_id=user.id,
            country=user.country or "NG",
            status="not_started",
            provider="mock",
            identity_status="not_started",
            liveness_status="not_started",
        )
        db.add(record)
        db.flush()
    return record


def submit_kyc_identity(
    db: Session,
    *,
    user: User,
    id_type: str,
    id_number: str,
    require_verification_code: bool,
    settings: Settings,
    kyc_provider: KycProvider,
) -> tuple[KycRecord, str | None]:
    """Submit Nigeria BVN or NIN to the KYC provider and persist masked/hashed state."""
    if not user.profile_completed or not user.country:
        raise KycPreconditionError(
            "Complete profile setup (country and phone number) before starting KYC."
        )

    jurisdiction = get_kyc_jurisdiction(user.country)
    if jurisdiction is None or not jurisdiction.enabled:
        message = (
            jurisdiction.placeholder_message
            if jurisdiction and jurisdiction.placeholder_message
            else "KYC is not yet enabled for your selected country."
        )
        raise KycPreconditionError(message)

    if id_type not in jurisdiction.identity_methods:
        raise KycPreconditionError(
            f"Identity method '{id_type}' is not supported for {jurisdiction.country_name}."
        )

    record = get_or_none_kyc_record(db, user)
    if record is not None and is_kyc_fully_approved(user, record):
        raise KycVerificationError("Your KYC is already approved.")

    try:
        provider_result = kyc_provider.submit_identity(
            ProviderIdentityRequest(
                user_id=str(user.id),
                country=user.country,
                id_type=id_type,  # type: ignore[arg-type]
                id_number=id_number,
                first_name=user.first_name,
                last_name=user.last_name,
                phone_number=user.phone_number,
                require_verification_code=require_verification_code,
            )
        )
    except ProviderError as exc:
        logger.warning("KYC identity provider error for user_id=%s: %s", user.id, exc)
        raise KycProviderFailureError(str(exc)) from exc

    now = datetime.now(UTC)
    record = _get_or_create_kyc_record(db, user)
    record.country = user.country
    record.provider = provider_result.provider_name
    record.provider_reference = provider_result.provider_reference
    record.provider_raw_status = provider_result.provider_raw_status
    record.id_type = id_type
    record.masked_identifier = mask_identity_number(id_number)
    record.identifier_hash = hash_identity_number(
        user.id, id_type, id_number, settings.jwt_secret_key
    )
    # Reset downstream liveness & approval whenever identity is (re)submitted.
    record.liveness_status = "not_started"
    record.liveness_reference = None
    record.liveness_simulated_outcome = None
    record.liveness_submitted_at = None
    record.liveness_verified_at = None
    record.approved_at = None

    dev_code: str | None = None
    if provider_result.code_required:
        otp = generate_verification_code()
        record.identity_status = "code_required"
        record.identity_otp_hash = hash_verification_code(
            user.id, otp, settings.jwt_secret_key
        )
        record.identity_otp_expires_at = now + timedelta(minutes=KYC_OTP_EXPIRE_MINUTES)
        record.identity_otp_attempts = 0
        record.identity_verified_at = None
        record.failure_reason = None
        record.next_action = (
            provider_result.next_action
            or "Enter the 6-digit verification code to confirm your identity check."
        )
        logger.info(
            "DEV KYC OTP issued user_id=%s method=%s masked=%s code=%s",
            user.id,
            id_type,
            record.masked_identifier,
            otp,
        )
        if _is_mock_kyc_simulation_allowed(settings):
            dev_code = otp
    elif provider_result.passed:
        record.identity_status = "passed"
        record.identity_otp_hash = None
        record.identity_otp_expires_at = None
        record.identity_otp_attempts = 0
        record.identity_verified_at = now
        record.failure_reason = None
        record.next_action = (
            provider_result.next_action
            or "Proceed to biometric liveness verification."
        )
    else:
        record.identity_status = "failed"
        record.identity_otp_hash = None
        record.identity_otp_expires_at = None
        record.identity_otp_attempts = 0
        record.identity_verified_at = None
        record.failure_reason = provider_result.failure_reason
        record.next_action = provider_result.next_action

    record.status = _compute_overall_status(user, record)
    db.add(record)
    db.commit()
    db.refresh(record)
    return record, dev_code


def verify_kyc_identity_code(
    db: Session,
    *,
    user: User,
    code: str,
    settings: Settings,
) -> KycRecord:
    """Verify the optional 6-digit KYC identity confirmation code."""
    record = get_or_none_kyc_record(db, user)
    if record is None or record.identity_status != "code_required" or not record.identity_otp_hash:
        raise KycVerificationError("No active identity verification code is pending.")

    now = datetime.now(UTC)
    if record.identity_otp_expires_at is None or _as_utc(record.identity_otp_expires_at) <= now:
        record.identity_otp_hash = None
        record.identity_status = "failed"
        record.failure_reason = "The verification code expired."
        record.next_action = "Resubmit your BVN or NIN to request a new code."
        record.status = _compute_overall_status(user, record)
        db.commit()
        raise KycVerificationError("Invalid or expired verification code.")

    if record.identity_otp_attempts >= MAX_KYC_OTP_ATTEMPTS:
        record.identity_otp_hash = None
        record.identity_status = "failed"
        record.failure_reason = "Maximum verification code attempts exceeded."
        record.next_action = "Resubmit your BVN or NIN to restart identity verification."
        record.status = _compute_overall_status(user, record)
        db.commit()
        raise KycVerificationError("Invalid or expired verification code.")

    if not verify_code_hash(user.id, code, record.identity_otp_hash, settings.jwt_secret_key):
        record.identity_otp_attempts += 1
        if record.identity_otp_attempts >= MAX_KYC_OTP_ATTEMPTS:
            record.identity_otp_hash = None
            record.identity_status = "failed"
            record.failure_reason = "Maximum verification code attempts exceeded."
            record.next_action = "Resubmit your BVN or NIN to restart identity verification."
            record.status = _compute_overall_status(user, record)
        db.commit()
        raise KycVerificationError("Invalid or expired verification code.")

    record.identity_status = "passed"
    record.identity_otp_hash = None
    record.identity_otp_expires_at = None
    record.identity_otp_attempts = 0
    record.identity_verified_at = now
    record.provider_raw_status = "IDENTITY_PASSED"
    record.failure_reason = None
    record.next_action = "Identity confirmed. Complete biometric liveness verification."
    record.status = _compute_overall_status(user, record)

    db.add(record)
    db.commit()
    db.refresh(record)
    return record


def submit_kyc_liveness(
    db: Session,
    *,
    user: User,
    selfie_token: str | None,
    image_base64: str | None,
    simulated_outcome: str,
    settings: Settings,
    kyc_provider: KycProvider,
) -> KycRecord:
    """Submit biometric liveness; record stays pending_review until provider result arrives."""
    if not user.profile_completed or not user.country:
        raise KycPreconditionError("Complete profile setup before starting liveness.")

    record = get_or_none_kyc_record(db, user)
    if record is None or record.identity_status != "passed":
        raise KycPreconditionError(
            "Complete identity verification (BVN or NIN) before biometric liveness."
        )
    if is_kyc_fully_approved(user, record):
        raise KycVerificationError("Your KYC is already approved.")

    effective_outcome = (
        simulated_outcome if _is_mock_kyc_simulation_allowed(settings) else None
    )

    try:
        provider_result = kyc_provider.submit_liveness(
            ProviderLivenessSubmission(
                user_id=str(user.id),
                country=user.country,
                identity_reference=record.provider_reference,
                selfie_token=selfie_token,
                image_base64=image_base64,
                simulated_outcome=effective_outcome,
            )
        )
    except ProviderValidationError as exc:
        raise KycPreconditionError(str(exc)) from exc
    except ProviderError as exc:
        raise KycProviderFailureError(str(exc)) from exc

    now = datetime.now(UTC)
    record.liveness_status = "pending_review"
    record.liveness_reference = provider_result.liveness_reference
    record.liveness_simulated_outcome = effective_outcome
    record.liveness_submitted_at = now
    record.liveness_verified_at = None
    record.approved_at = None
    record.provider_raw_status = provider_result.provider_raw_status
    record.failure_reason = None
    record.next_action = (
        provider_result.next_action
        or "Your biometric liveness check is pending provider review."
    )
    record.status = _compute_overall_status(user, record)

    db.add(record)
    db.commit()
    db.refresh(record)
    return record


def apply_liveness_provider_result(
    db: Session,
    *,
    user: User,
    record: KycRecord,
    provider_raw_status: str,
    failure_reason: str | None,
    next_action: str | None,
    email_sender: "EmailSender | None" = None,
) -> KycRecord:
    """Map provider status via status mapping layer and evaluate overall approval rule."""
    mapped = map_provider_kyc_status(provider_raw_status)
    now = datetime.now(UTC)

    record.provider_raw_status = provider_raw_status
    record.failure_reason = failure_reason
    record.next_action = next_action

    if mapped == "approved":
        record.liveness_status = "approved"
        record.liveness_verified_at = now
        # Rule 3.5: overall status becomes approved ONLY if all mandatory checks passed.
        record.status = _compute_overall_status(user, record)
        if record.status == "approved":
            record.approved_at = now
            record.failure_reason = None
            record.next_action = (
                next_action or "KYC approved. Your PaySplit financial features are unlocked."
            )
        else:
            record.approved_at = None
            record.next_action = "Complete all remaining mandatory checks to gain approval."
    elif mapped in {"action_required", "rejected", "re_verification_required"}:
        record.liveness_status = mapped
        record.liveness_verified_at = None
        record.approved_at = None
        record.status = _compute_overall_status(user, record)
    else:
        record.liveness_status = "pending_review"
        record.liveness_verified_at = None
        record.approved_at = None
        record.status = _compute_overall_status(user, record)

    db.add(record)
    db.commit()
    db.refresh(record)

    if record.status in {"approved", "rejected", "manual_review"}:
        try:
            from app.services.notifications import notify_verification_result

            notify_verification_result(
                db, user=user, record=record, email_sender=email_sender
            )
            db.commit()
        except Exception:
            logger.exception("Non-fatal error dispatching KYC result notification.")
    return record


def sync_kyc_liveness_result(
    db: Session,
    *,
    user: User,
    override_outcome: str | None,
    settings: Settings,
    kyc_provider: KycProvider,
    email_sender: "EmailSender | None" = None,
) -> KycRecord:
    """Fetch asynchronous liveness result from the KYC provider and apply status mapping."""
    record = get_or_none_kyc_record(db, user)
    if record is None or not record.liveness_reference:
        raise KycPreconditionError("No biometric liveness submission found.")

    effective_outcome = record.liveness_simulated_outcome
    if override_outcome is not None and _is_mock_kyc_simulation_allowed(settings):
        effective_outcome = override_outcome
        record.liveness_simulated_outcome = override_outcome

    try:
        provider_result = kyc_provider.fetch_liveness_result(
            liveness_reference=record.liveness_reference,
            simulated_outcome=effective_outcome,
        )
    except ProviderError as exc:
        raise KycProviderFailureError(str(exc)) from exc

    return apply_liveness_provider_result(
        db,
        user=user,
        record=record,
        provider_raw_status=provider_result.provider_raw_status,
        failure_reason=provider_result.failure_reason,
        next_action=provider_result.next_action,
        email_sender=email_sender,
    )
