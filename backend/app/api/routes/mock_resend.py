"""Dev-only Resend mock API endpoints mirroring Resend's REST Emails API."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.providers.exceptions import ProviderValidationError
from app.providers.resend import (
    MockResendProvider,
    ResendEmailRequest,
    get_resend_provider,
)

router = APIRouter(prefix="/mock/resend", tags=["mock-resend"])


class MockResendSendPayload(BaseModel):
    from_address: str = Field(alias="from", default="PaySplit <onboarding@resend.dev>")
    to: list[str]
    subject: str
    text: str | None = None
    html: str | None = None
    reply_to: str | None = None


class MockResendSendResponse(BaseModel):
    id: str


class MockResendOutboxItem(BaseModel):
    id: str
    from_address: str
    recipients: list[str]
    subject: str
    code: str | None
    text: str | None
    tags: dict[str, str]
    created_at: datetime


def _require_mock_resend() -> MockResendProvider:
    provider = get_resend_provider()
    if not isinstance(provider, MockResendProvider):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Mock Resend endpoints are unavailable when RESEND_MODE=live.",
        )
    return provider


@router.post(
    "/emails",
    response_model=MockResendSendResponse,
    status_code=status.HTTP_200_OK,
)
def mock_send_email(payload: MockResendSendPayload) -> MockResendSendResponse:
    """Mock mirror of Resend's POST /emails endpoint."""
    provider = _require_mock_resend()
    try:
        res = provider.send_email(
            ResendEmailRequest(
                to=tuple(payload.to),
                subject=payload.subject,
                from_email=payload.from_address,
                from_name="",
                text=payload.text,
                html=payload.html,
                reply_to=payload.reply_to,
            )
        )
    except ProviderValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    return MockResendSendResponse(id=res.id)


@router.get(
    "/outbox",
    response_model=list[MockResendOutboxItem],
    status_code=status.HTTP_200_OK,
)
def list_mock_resend_outbox(
    limit: int = Query(default=20, ge=1, le=100),
) -> list[MockResendOutboxItem]:
    """Inspect recent mock Resend email & OTP dispatches in local development."""
    provider = _require_mock_resend()
    return [
        MockResendOutboxItem(
            id=entry.id,
            from_address=entry.from_address,
            recipients=list(entry.recipients),
            subject=entry.subject,
            code=entry.code,
            text=entry.text,
            tags=entry.tags,
            created_at=entry.created_at,
        )
        for entry in provider.get_outbox(limit=limit)
    ]
