"""Resend transactional email & OTP code provider.

Implements Resend's official REST Emails API:
- Send Email: POST {base_url}/emails (Authorization: Bearer <RESEND_API_KEY>)

Supports two modes:
- mock: thread-safe in-memory outbox for local development & automated tests
- live: real HTTPS requests to Resend (`https://api.resend.com`) via httpx
"""

from __future__ import annotations

import logging
import re
import threading
import uuid
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import UTC, datetime
from functools import lru_cache
from typing import Any

import httpx

from app.core.config import Settings, get_settings
from app.providers.exceptions import (
    ProviderAuthError,
    ProviderUnavailableError,
    ProviderValidationError,
)

logger = logging.getLogger(__name__)

_OTP_CODE_PATTERN = re.compile(r"\b(\d{6})\b")


@dataclass(frozen=True)
class ResendEmailRequest:
    """Payload matching Resend's POST /emails API contract."""

    to: tuple[str, ...]
    subject: str
    from_email: str
    from_name: str = "PaySplit"
    text: str | None = None
    html: str | None = None
    reply_to: str | None = None
    tags: tuple[tuple[str, str], ...] = ()
    code: str | None = None


@dataclass(frozen=True)
class ResendEmailResponse:
    """Normalized response returned by Resend's POST /emails endpoint."""

    id: str
    from_address: str
    to: tuple[str, ...]
    subject: str
    created_at: datetime


@dataclass(frozen=True)
class MockResendOutboxEntry:
    """Recorded email dispatch stored in local mock mode for inspection & testing."""

    id: str
    from_address: str
    recipients: tuple[str, ...]
    subject: str
    text: str | None
    html: str | None
    code: str | None
    tags: dict[str, str]
    created_at: datetime


def _format_from_header(from_name: str, from_email: str) -> str:
    cleaned_email = from_email.strip()
    cleaned_name = from_name.strip()
    if "<" in cleaned_email and ">" in cleaned_email:
        return cleaned_email
    if cleaned_name:
        return f"{cleaned_name} <{cleaned_email}>"
    return cleaned_email


def _validate_resend_request(request: ResendEmailRequest) -> tuple[str, tuple[str, ...]]:
    recipients = tuple(addr.strip().lower() for addr in request.to if addr and addr.strip())
    if not recipients:
        raise ProviderValidationError("Resend email request requires at least one recipient.")
    if any("@" not in addr for addr in recipients):
        raise ProviderValidationError("Resend recipient must be a valid email address.")
    if not request.from_email or not request.from_email.strip():
        raise ProviderValidationError("RESEND_FROM_EMAIL must not be empty.")
    if not request.subject or not request.subject.strip():
        raise ProviderValidationError("Resend email subject must not be empty.")
    if not (request.text and request.text.strip()) and not (request.html and request.html.strip()):
        raise ProviderValidationError("Resend email requires either text or html content.")
    from_address = _format_from_header(request.from_name, request.from_email)
    return from_address, recipients


def _extract_code_hint(request: ResendEmailRequest) -> str | None:
    if request.code and request.code.strip():
        return request.code.strip()
    if request.text:
        match = _OTP_CODE_PATTERN.search(request.text)
        if match:
            return match.group(1)
    return None


class ResendProvider(ABC):
    """Contract for sending transactional & verification emails via Resend."""

    @abstractmethod
    def send_email(self, request: ResendEmailRequest) -> ResendEmailResponse:
        """Dispatch an email via Resend and return the created email receipt."""


class MockResendProvider(ResendProvider):
    """Thread-safe in-memory Resend simulator for local dev and integration tests."""

    def __init__(self, *, max_entries: int = 200) -> None:
        self._max_entries = max_entries
        self._lock = threading.Lock()
        self._outbox: list[MockResendOutboxEntry] = []

    def send_email(self, request: ResendEmailRequest) -> ResendEmailResponse:
        from_address, recipients = _validate_resend_request(request)
        now = datetime.now(UTC)
        email_id = f"re_mock_{uuid.uuid4().hex[:20]}"
        code_hint = _extract_code_hint(request)
        tags_dict = {k: v for k, v in request.tags}

        entry = MockResendOutboxEntry(
            id=email_id,
            from_address=from_address,
            recipients=recipients,
            subject=request.subject.strip(),
            text=request.text,
            html=request.html,
            code=code_hint,
            tags=tags_dict,
            created_at=now,
        )

        with self._lock:
            self._outbox.append(entry)
            if len(self._outbox) > self._max_entries:
                del self._outbox[: len(self._outbox) - self._max_entries]

        logger.info(
            "MOCK RESEND [POST /emails] to=%s subject=%r code=%s id=%s",
            ",".join(recipients),
            entry.subject,
            code_hint or "-",
            email_id,
        )
        return ResendEmailResponse(
            id=email_id,
            from_address=from_address,
            to=recipients,
            subject=entry.subject,
            created_at=now,
        )

    def get_outbox(self, limit: int = 20) -> list[MockResendOutboxEntry]:
        """Return recent mock Resend emails newest-first."""
        with self._lock:
            items = list(reversed(self._outbox))
        return items[: max(1, min(limit, self._max_entries))]

    def clear_outbox(self) -> None:
        """Reset recorded mock dispatches (for test isolation)."""
        with self._lock:
            self._outbox.clear()


class LiveResendProvider(ResendProvider):
    """Production/sandbox HTTP client for Resend's REST Emails API."""

    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        if not settings.resend_api_key:
            raise ProviderAuthError("RESEND_API_KEY is required for LiveResendProvider.")
        self._base_url = settings.resend_base_url.rstrip("/")
        self._api_key = settings.resend_api_key
        self._timeout = settings.resend_timeout_seconds
        self._transport = transport

    def send_email(self, request: ResendEmailRequest) -> ResendEmailResponse:
        from_address, recipients = _validate_resend_request(request)
        payload: dict[str, Any] = {
            "from": from_address,
            "to": list(recipients),
            "subject": request.subject.strip(),
        }
        if request.text is not None:
            payload["text"] = request.text
        if request.html is not None:
            payload["html"] = request.html
        if request.reply_to and request.reply_to.strip():
            payload["reply_to"] = request.reply_to.strip()
        if request.tags:
            payload["tags"] = [{"name": k, "value": v} for k, v in request.tags]

        url = f"{self._base_url}/emails"
        client_kwargs: dict[str, Any] = {"timeout": self._timeout}
        if self._transport is not None:
            client_kwargs["transport"] = self._transport

        try:
            with httpx.Client(**client_kwargs) as client:
                response = client.post(
                    url,
                    json=payload,
                    headers={
                        "Authorization": f"Bearer {self._api_key}",
                        "Content-Type": "application/json",
                    },
                )
        except httpx.HTTPError as exc:
            logger.error("Resend HTTP error on POST /emails: %s", exc.__class__.__name__)
            raise ProviderUnavailableError(
                "Resend email service is temporarily unavailable."
            ) from exc

        error_detail = self._extract_error_message(response)
        if response.status_code in {401, 403}:
            logger.error("Resend authentication failed (HTTP %s): %s", response.status_code, error_detail)
            raise ProviderAuthError("Resend API authentication failed.")
        if response.status_code == 429 or response.status_code >= 500:
            logger.error("Resend upstream error (HTTP %s): %s", response.status_code, error_detail)
            raise ProviderUnavailableError(
                "Resend email service is temporarily unavailable."
            )
        if response.status_code >= 400:
            logger.warning("Resend validation error (HTTP %s): %s", response.status_code, error_detail)
            raise ProviderValidationError(
                f"Resend rejected email request (HTTP {response.status_code}): {error_detail}"
            )

        data = response.json()
        email_id = str(data.get("id", "")).strip()
        if not email_id:
            raise ProviderUnavailableError("Resend returned an unexpected empty email id.")

        logger.info("RESEND email dispatched id=%s to=%s", email_id, ",".join(recipients))
        return ResendEmailResponse(
            id=email_id,
            from_address=from_address,
            to=recipients,
            subject=payload["subject"],
            created_at=datetime.now(UTC),
        )

    @staticmethod
    def _extract_error_message(response: httpx.Response) -> str:
        try:
            data = response.json()
            if isinstance(data, dict) and data.get("message"):
                return str(data["message"])
        except ValueError:
            pass
        return response.text[:200] or f"HTTP {response.status_code}"


@lru_cache(maxsize=1)
def _cached_mock_resend() -> MockResendProvider:
    return MockResendProvider()


def get_resend_provider(settings: Settings | None = None) -> ResendProvider:
    """Return the configured ResendProvider (mock singleton or live HTTP client)."""
    resolved = settings or get_settings()
    if resolved.resend_mode == "mock":
        return _cached_mock_resend()
    return LiveResendProvider(resolved)
