"""KYC verification & eligibility gate API endpoints (FR-04, FR-05, FR-06)."""

from __future__ import annotations

import hmac

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import require_kyc_approved, require_verified_email
from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.models.kyc_record import KycRecord
from app.models.user import User
from app.providers import KycProvider, get_kyc_provider, verify_dojah_webhook_signature
from app.services.email import EmailSender, get_email_sender
from app.schemas.kyc import (
    KycEligibilityResponse,
    KycIdentityCodeVerifyRequest,
    KycIdentitySubmitRequest,
    KycLivenessSubmitRequest,
    KycLivenessSyncRequest,
    KycProviderWebhookPayload,
    KycStatusResponse,
)
from app.services.kyc import (
    KycPreconditionError,
    KycProviderFailureError,
    KycVerificationError,
    _is_mock_kyc_simulation_allowed,
    apply_liveness_provider_result,
    build_kyc_status_response,
    get_or_none_kyc_record,
    submit_kyc_identity,
    submit_kyc_liveness,
    sync_kyc_liveness_result,
    verify_kyc_identity_code,
)

router = APIRouter(prefix="/kyc", tags=["kyc"])


@router.get(
    "/status",
    response_model=KycStatusResponse,
    status_code=status.HTTP_200_OK,
)
def get_kyc_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    settings: Settings = Depends(get_settings),
) -> KycStatusResponse:
    """Return the user's current KYC status, masked identifier, and next step."""
    record = get_or_none_kyc_record(db, current_user)
    return build_kyc_status_response(
        current_user,
        record,
        active_provider=settings.kyc_provider,
        simulation_allowed=_is_mock_kyc_simulation_allowed(settings),
    )


@router.post(
    "/identity",
    response_model=KycStatusResponse,
    status_code=status.HTTP_200_OK,
)
def submit_identity(
    payload: KycIdentitySubmitRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    settings: Settings = Depends(get_settings),
    kyc_provider: KycProvider = Depends(get_kyc_provider),
) -> KycStatusResponse:
    """Submit Nigeria BVN or NIN for identity verification; stores only masked/hashed IDs."""
    try:
        record, dev_code = submit_kyc_identity(
            db,
            user=current_user,
            id_type=payload.id_type,
            id_number=payload.id_number,
            require_verification_code=payload.require_verification_code,
            settings=settings,
            kyc_provider=kyc_provider,
        )
    except KycPreconditionError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except KycVerificationError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except KycProviderFailureError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    return build_kyc_status_response(
        current_user,
        record,
        dev_verification_code=dev_code,
        active_provider=settings.kyc_provider,
        simulation_allowed=_is_mock_kyc_simulation_allowed(settings),
    )


@router.post(
    "/identity/verify-code",
    response_model=KycStatusResponse,
    status_code=status.HTTP_200_OK,
)
def verify_identity_code(
    payload: KycIdentityCodeVerifyRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    settings: Settings = Depends(get_settings),
) -> KycStatusResponse:
    """Submit the optional 6-digit verification code when required by the KYC provider."""
    try:
        record = verify_kyc_identity_code(
            db,
            user=current_user,
            code=payload.code,
            settings=settings,
        )
    except KycVerificationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    return build_kyc_status_response(
        current_user,
        record,
        active_provider=settings.kyc_provider,
        simulation_allowed=_is_mock_kyc_simulation_allowed(settings),
    )


@router.post(
    "/liveness",
    response_model=KycStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
def submit_liveness(
    payload: KycLivenessSubmitRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    settings: Settings = Depends(get_settings),
    kyc_provider: KycProvider = Depends(get_kyc_provider),
) -> KycStatusResponse:
    """Submit biometric liveness; stays pending_review until provider result arrives."""
    try:
        record = submit_kyc_liveness(
            db,
            user=current_user,
            selfie_token=payload.selfie_token,
            image_base64=payload.image_base64,
            simulated_outcome=payload.simulated_outcome,
            settings=settings,
            kyc_provider=kyc_provider,
        )
    except KycPreconditionError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except KycVerificationError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except KycProviderFailureError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    return build_kyc_status_response(
        current_user,
        record,
        active_provider=settings.kyc_provider,
        simulation_allowed=_is_mock_kyc_simulation_allowed(settings),
    )


@router.post(
    "/liveness/sync",
    response_model=KycStatusResponse,
    status_code=status.HTTP_200_OK,
)
def sync_liveness(
    payload: KycLivenessSyncRequest | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    settings: Settings = Depends(get_settings),
    kyc_provider: KycProvider = Depends(get_kyc_provider),
    email_sender: EmailSender = Depends(get_email_sender),
) -> KycStatusResponse:
    """Retrieve the asynchronous liveness result from the KYC provider."""
    try:
        record = sync_kyc_liveness_result(
            db,
            user=current_user,
            override_outcome=payload.simulated_outcome if payload else None,
            settings=settings,
            kyc_provider=kyc_provider,
            email_sender=email_sender,
        )
    except KycPreconditionError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except KycProviderFailureError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    return build_kyc_status_response(
        current_user,
        record,
        active_provider=settings.kyc_provider,
        simulation_allowed=_is_mock_kyc_simulation_allowed(settings),
    )


@router.post(
    "/webhooks/provider",
    response_model=KycStatusResponse,
    status_code=status.HTTP_200_OK,
)
async def receive_kyc_provider_webhook(
    request: Request,
    payload: KycProviderWebhookPayload,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    email_sender: EmailSender = Depends(get_email_sender),
    x_webhook_signature: str | None = Header(default=None, alias="X-Webhook-Signature"),
    x_dojah_signature: str | None = Header(default=None, alias="x-dojah-signature"),
    x_dojah_signature_v2: str | None = Header(
        default=None, alias="x-dojah-signature-v2"
    ),
) -> KycStatusResponse:
    """Process an inbound KYC provider webhook via PaySplit's status mapping layer."""
    if settings.is_production and settings.kyc_provider == "mock":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Not found.",
        )

    if settings.kyc_provider == "dojah" and settings.dojah_mode in {"sandbox", "live"}:
        if settings.dojah_webhook_secret or settings.dojah_secret_key:
            raw_body = await request.body()
            if not verify_dojah_webhook_signature(
                raw_body=raw_body,
                x_dojah_signature=x_dojah_signature,
                x_dojah_signature_v2=x_dojah_signature_v2,
                webhook_secret=settings.dojah_webhook_secret,
                secret_key=settings.dojah_secret_key,
            ):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid Dojah webhook signature.",
                )
    elif settings.mock_webhook_secret:
        if not x_webhook_signature or not hmac.compare_digest(
            x_webhook_signature.strip(), settings.mock_webhook_secret
        ):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid webhook signature.",
            )

    record: KycRecord | None = None
    if payload.liveness_reference:
        record = db.scalar(
            select(KycRecord).where(
                KycRecord.liveness_reference == payload.liveness_reference
            )
        )
    elif payload.provider_reference:
        record = db.scalar(
            select(KycRecord).where(
                KycRecord.provider_reference == payload.provider_reference
            )
        )

    if record is None or record.user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="KYC verification record not found.",
        )

    updated = apply_liveness_provider_result(
        db,
        user=record.user,
        record=record,
        provider_raw_status=payload.provider_status,
        failure_reason=payload.failure_reason,
        next_action=None,
        email_sender=email_sender,
    )
    return build_kyc_status_response(record.user, updated)


@router.get(
    "/eligibility",
    response_model=KycEligibilityResponse,
    status_code=status.HTTP_200_OK,
)
def check_financial_eligibility(
    current_user: User = Depends(require_kyc_approved),
) -> KycEligibilityResponse:
    """Protected eligibility endpoint proving backend enforcement of require_kyc_approved."""
    status_value = current_user.kyc_record.status if current_user.kyc_record else "not_started"
    return KycEligibilityResponse(
        eligible=True,
        kyc_status=status_value,  # type: ignore[arg-type]
        message="All mandatory verification checks passed. Restricted financial actions are unlocked.",
    )
