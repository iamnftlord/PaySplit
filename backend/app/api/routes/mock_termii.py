"""Dev-only Termii mock API endpoints mirroring Termii's official REST docs."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.providers.exceptions import ProviderValidationError
from app.providers.termii import (
    MockTermiiProvider,
    TermiiEmailOtpRequest,
    TermiiSmsOtpSendRequest,
    TermiiSmsOtpVerifyRequest,
    get_termii_provider,
)

router = APIRouter(prefix="/mock/termii", tags=["mock-termii"])


class TermiiEmailOtpPayload(BaseModel):
    api_key: str = Field(default="mock-termii-key")
    email_address: str
    code: str
    email_configuration_id: str = Field(default="mock-email-config-id")


class TermiiEmailOtpApiResponse(BaseModel):
    code: str
    message: str
    message_id: str


class TermiiSmsOtpSendPayload(BaseModel):
    api_key: str = Field(default="mock-termii-key")
    pin_type: Literal["NUMERIC", "ALPHANUMERIC"] = "NUMERIC"
    to: str
    from_: str = Field(alias="from", default="PaySplit")
    channel: Literal["dnd", "generic", "whatsapp"] = "dnd"
    pin_attempts: int = Field(default=3, ge=1, le=10)
    pin_time_to_live: int = Field(default=5, ge=1, le=60)
    pin_length: int = Field(default=6, ge=4, le=8)
    pin_placeholder: str = "< 1234 >"
    message_text: str = (
        "Your PaySplit verification code is < 1234 >. It expires in 5 minutes."
    )


class TermiiSmsOtpSendApiResponse(BaseModel):
    pinId: str
    to: str
    smsStatus: str
    code: str


class TermiiSmsOtpVerifyPayload(BaseModel):
    api_key: str = Field(default="mock-termii-key")
    pin_id: str
    pin: str


class TermiiSmsOtpVerifyApiResponse(BaseModel):
    pinId: str
    verified: bool
    status: Literal["Verified", "Failed", "Expired"]
    msisdn: str


class MockOutboxItem(BaseModel):
    channel: Literal["email", "sms", "whatsapp"]
    recipient: str
    code: str
    reference_id: str
    message: str
    created_at: datetime


def _require_mock_termii() -> MockTermiiProvider:
    provider = get_termii_provider()
    if not isinstance(provider, MockTermiiProvider):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Mock Termii endpoints are unavailable when TERMII_MODE=live.",
        )
    return provider


@router.post(
    "/api/email/otp/send",
    response_model=TermiiEmailOtpApiResponse,
    status_code=status.HTTP_200_OK,
)
def mock_send_email_otp(
    payload: TermiiEmailOtpPayload,
) -> TermiiEmailOtpApiResponse:
    """Mock mirror of Termii's POST /api/email/otp/send endpoint."""
    provider = _require_mock_termii()
    try:
        result = provider.send_email_otp(
            TermiiEmailOtpRequest(
                email_address=payload.email_address,
                code=payload.code,
                email_configuration_id=payload.email_configuration_id,
            )
        )
    except ProviderValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc

    return TermiiEmailOtpApiResponse(
        code=result.code,
        message=result.message,
        message_id=result.message_id,
    )


@router.post(
    "/api/sms/otp/send",
    response_model=TermiiSmsOtpSendApiResponse,
    status_code=status.HTTP_200_OK,
)
def mock_send_sms_otp(
    payload: TermiiSmsOtpSendPayload,
) -> TermiiSmsOtpSendApiResponse:
    """Mock mirror of Termii's POST /api/sms/otp/send endpoint."""
    provider = _require_mock_termii()
    try:
        result = provider.send_token(
            TermiiSmsOtpSendRequest(
                to=payload.to,
                sender_id=payload.from_,
                channel=payload.channel,
                pin_type=payload.pin_type,
                pin_attempts=payload.pin_attempts,
                pin_time_to_live=payload.pin_time_to_live,
                pin_length=payload.pin_length,
                pin_placeholder=payload.pin_placeholder,
                message_text=payload.message_text,
            )
        )
    except ProviderValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc

    return TermiiSmsOtpSendApiResponse(
        pinId=result.pin_id,
        to=result.to,
        smsStatus=result.sms_status,
        code=result.code,
    )


@router.post(
    "/api/sms/otp/verify",
    response_model=TermiiSmsOtpVerifyApiResponse,
    status_code=status.HTTP_200_OK,
)
def mock_verify_sms_otp(
    payload: TermiiSmsOtpVerifyPayload,
) -> TermiiSmsOtpVerifyApiResponse:
    """Mock mirror of Termii's POST /api/sms/otp/verify endpoint."""
    provider = _require_mock_termii()
    try:
        result = provider.verify_token(
            TermiiSmsOtpVerifyRequest(pin_id=payload.pin_id, pin=payload.pin)
        )
    except ProviderValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc

    return TermiiSmsOtpVerifyApiResponse(
        pinId=result.pin_id,
        verified=result.verified,
        status=result.status,
        msisdn=result.msisdn,
    )


@router.get(
    "/outbox",
    response_model=list[MockOutboxItem],
    status_code=status.HTTP_200_OK,
)
def list_mock_outbox(
    limit: int = Query(default=20, ge=1, le=100),
    recipient: str | None = Query(default=None),
    channel: Literal["email", "sms", "whatsapp"] | None = Query(default=None),
) -> list[MockOutboxItem]:
    """Inspect recent mock Termii OTP dispatches in local development."""
    provider = _require_mock_termii()
    return [
        MockOutboxItem(
            channel=entry.channel,
            recipient=entry.recipient,
            code=entry.code,
            reference_id=entry.reference_id,
            message=entry.message,
            created_at=entry.created_at,
        )
        for entry in provider.get_outbox(
            limit=limit, recipient=recipient, channel=channel
        )
    ]
