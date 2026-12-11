"""Termii verification provider (Email Token API + Send/Verify Token API).

Implements Termii's documented API contracts:
- Email Token API: POST {base_url}/api/email/otp/send
- Send Token API:  POST {base_url}/api/sms/otp/send
- Verify Token API: POST {base_url}/api/sms/otp/verify
"""

from __future__ import annotations

import hmac
import logging
import secrets
import string
import threading
import uuid
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from typing import Any, Literal

import httpx

from app.core.config import Settings, get_settings
from app.providers.exceptions import (
    ProviderAuthError,
    ProviderUnavailableError,
    ProviderValidationError,
)

logger = logging.getLogger(__name__)

_VALID_CHANNELS = frozenset({"dnd", "generic", "whatsapp"})
_VALID_PIN_TYPES = frozenset({"NUMERIC", "ALPHANUMERIC"})


@dataclass(frozen=True)
class TermiiEmailOtpRequest:
    """Payload matching Termii's POST /api/email/otp/send specification."""

    email_address: str
    code: str
    email_configuration_id: str


@dataclass(frozen=True)
class TermiiEmailOtpResponse:
    """Response matching Termii's POST /api/email/otp/send specification."""

    code: str
    message: str
    message_id: str


@dataclass(frozen=True)
class TermiiSmsOtpSendRequest:
    """Payload matching Termii's POST /api/sms/otp/send specification."""

    to: str
    sender_id: str
    channel: Literal["dnd", "generic", "whatsapp"] = "dnd"
    pin_type: Literal["NUMERIC", "ALPHANUMERIC"] = "NUMERIC"
    pin_attempts: int = 3
    pin_time_to_live: int = 5
    pin_length: int = 6
    pin_placeholder: str = "< 1234 >"
    message_text: str = (
        "Your PaySplit verification code is < 1234 >. It expires in 5 minutes."
    )


@dataclass(frozen=True)
class TermiiSmsOtpSendResponse:
    """Response matching Termii's POST /api/sms/otp/send specification."""

    pin_id: str
    to: str
    sms_status: str
    code: str


@dataclass(frozen=True)
class TermiiSmsOtpVerifyRequest:
    """Payload matching Termii's POST /api/sms/otp/verify specification."""

    pin_id: str
    pin: str


@dataclass(frozen=True)
class TermiiSmsOtpVerifyResponse:
    """Response matching Termii's POST /api/sms/otp/verify specification."""

    pin_id: str
    verified: bool
    status: Literal["Verified", "Failed", "Expired"]
    msisdn: str


@dataclass(frozen=True)
class MockTermiiOutboxEntry:
    """Sanitized record of a mock Termii OTP dispatch for local dev & tests."""

    channel: Literal["email", "sms", "whatsapp"]
    recipient: str
    code: str
    reference_id: str
    message: str
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))


@dataclass
class _StoredPinSession:
    pin_id: str
    msisdn: str
    pin: str
    expires_at: datetime
    attempts_left: int
    verified: bool = False


class TermiiProvider(ABC):
    """Contract for Termii Email OTP and SMS/WhatsApp Token APIs."""

    @abstractmethod
    def send_email_otp(
        self, request: TermiiEmailOtpRequest
    ) -> TermiiEmailOtpResponse:
        """Send an OTP code via Termii's Email Token API."""

    @abstractmethod
    def send_token(
        self, request: TermiiSmsOtpSendRequest
    ) -> TermiiSmsOtpSendResponse:
        """Generate and send an OTP token via Termii's Send Token API."""

    @abstractmethod
    def verify_token(
        self, request: TermiiSmsOtpVerifyRequest
    ) -> TermiiSmsOtpVerifyResponse:
        """Verify an OTP token via Termii's Verify Token API."""


def _validate_email_otp_request(request: TermiiEmailOtpRequest) -> None:
    if not request.email_address.strip() or "@" not in request.email_address:
        raise ProviderValidationError("Valid email_address is required.")
    if not request.code.strip():
        raise ProviderValidationError("OTP code is required.")
    if not request.email_configuration_id.strip():
        raise ProviderValidationError("email_configuration_id is required.")


def _validate_sms_send_request(request: TermiiSmsOtpSendRequest) -> str:
    cleaned_to = request.to.strip()
    if not cleaned_to.isdigit() or len(cleaned_to) < 10 or len(cleaned_to) > 15:
        raise ProviderValidationError(
            "Recipient 'to' must be an international phone number without '+' (10-15 digits)."
        )
    if not request.sender_id.strip():
        raise ProviderValidationError("Sender 'from' ID is required.")
    if request.channel not in _VALID_CHANNELS:
        raise ProviderValidationError(
            f"Unsupported Termii channel: {request.channel!r}"
        )
    if request.pin_type not in _VALID_PIN_TYPES:
        raise ProviderValidationError(
            f"Unsupported Termii pin_type: {request.pin_type!r}"
        )
    if request.pin_length < 4 or request.pin_length > 8:
        raise ProviderValidationError("pin_length must be between 4 and 8.")
    if request.pin_attempts < 1:
        raise ProviderValidationError("pin_attempts must be at least 1.")
    if request.pin_time_to_live < 1:
        raise ProviderValidationError("pin_time_to_live must be at least 1 minute.")
    if not request.pin_placeholder or request.pin_placeholder not in request.message_text:
        raise ProviderValidationError(
            "message_text must contain pin_placeholder."
        )
    return cleaned_to


def _generate_pin(pin_type: str, length: int) -> str:
    alphabet = (
        string.digits
        if pin_type == "NUMERIC"
        else string.ascii_uppercase + string.digits
    )
    return "".join(secrets.choice(alphabet) for _ in range(length))


class MockTermiiProvider(TermiiProvider):
    """Thread-safe local mock simulating Termii's Email and Send/Verify Token APIs."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._pins: dict[str, _StoredPinSession] = {}
        self._outbox: list[MockTermiiOutboxEntry] = []

    def send_email_otp(
        self, request: TermiiEmailOtpRequest
    ) -> TermiiEmailOtpResponse:
        _validate_email_otp_request(request)
        email = request.email_address.strip().lower()
        code = request.code.strip()
        message_id = f"trm_mock_msg_{uuid.uuid4().hex[:16]}"

        with self._lock:
            self._outbox.append(
                MockTermiiOutboxEntry(
                    channel="email",
                    recipient=email,
                    code=code,
                    reference_id=message_id,
                    message=f"Termii Email OTP (config={request.email_configuration_id})",
                )
            )

        logger.info(
            "MOCK TERMII [POST /api/email/otp/send] to=%s config_id=%s code=%s message_id=%s",
            email,
            request.email_configuration_id,
            code,
            message_id,
        )
        return TermiiEmailOtpResponse(
            code="ok",
            message="Email sent successfully",
            message_id=message_id,
        )

    def send_token(
        self, request: TermiiSmsOtpSendRequest
    ) -> TermiiSmsOtpSendResponse:
        recipient = _validate_sms_send_request(request)
        pin = _generate_pin(request.pin_type, request.pin_length)
        pin_id = str(uuid.uuid4())
        rendered_message = request.message_text.replace(request.pin_placeholder, pin)
        expires_at = datetime.now(UTC) + timedelta(minutes=request.pin_time_to_live)

        with self._lock:
            self._pins[pin_id] = _StoredPinSession(
                pin_id=pin_id,
                msisdn=recipient,
                pin=pin,
                expires_at=expires_at,
                attempts_left=request.pin_attempts,
            )
            outbox_channel: Literal["sms", "whatsapp"] = (
                "whatsapp" if request.channel == "whatsapp" else "sms"
            )
            self._outbox.append(
                MockTermiiOutboxEntry(
                    channel=outbox_channel,
                    recipient=recipient,
                    code=pin,
                    reference_id=pin_id,
                    message=rendered_message,
                )
            )

        logger.info(
            "MOCK TERMII [POST /api/sms/otp/send] to=%s channel=%s pin_id=%s pin=%s",
            recipient,
            request.channel,
            pin_id,
            pin,
        )
        return TermiiSmsOtpSendResponse(
            pin_id=pin_id,
            to=recipient,
            sms_status="Success",
            code="Ok",
        )

    def verify_token(
        self, request: TermiiSmsOtpVerifyRequest
    ) -> TermiiSmsOtpVerifyResponse:
        pin_id = request.pin_id.strip()
        pin = request.pin.strip()
        if not pin_id or not pin:
            raise ProviderValidationError("pin_id and pin are required.")

        now = datetime.now(UTC)
        with self._lock:
            session = self._pins.get(pin_id)
            if session is None:
                return TermiiSmsOtpVerifyResponse(
                    pin_id=pin_id,
                    verified=False,
                    status="Failed",
                    msisdn="",
                )

            if session.verified:
                return TermiiSmsOtpVerifyResponse(
                    pin_id=pin_id,
                    verified=False,
                    status="Failed",
                    msisdn=session.msisdn,
                )

            if session.expires_at <= now:
                return TermiiSmsOtpVerifyResponse(
                    pin_id=pin_id,
                    verified=False,
                    status="Expired",
                    msisdn=session.msisdn,
                )

            if session.attempts_left <= 0:
                return TermiiSmsOtpVerifyResponse(
                    pin_id=pin_id,
                    verified=False,
                    status="Failed",
                    msisdn=session.msisdn,
                )

            session.attempts_left -= 1
            if hmac.compare_digest(pin, session.pin):
                session.verified = True
                return TermiiSmsOtpVerifyResponse(
                    pin_id=pin_id,
                    verified=True,
                    status="Verified",
                    msisdn=session.msisdn,
                )

            return TermiiSmsOtpVerifyResponse(
                pin_id=pin_id,
                verified=False,
                status="Failed",
                msisdn=session.msisdn,
            )

    def get_outbox(
        self,
        limit: int = 20,
        *,
        recipient: str | None = None,
        channel: Literal["email", "sms", "whatsapp"] | None = None,
    ) -> list[MockTermiiOutboxEntry]:
        """Return the most recent mock Termii dispatches (newest first)."""
        normalized_recipient = recipient.strip().lower() if recipient else None
        with self._lock:
            entries = reversed(self._outbox)
            results: list[MockTermiiOutboxEntry] = []
            for entry in entries:
                if normalized_recipient and entry.recipient.lower() != normalized_recipient:
                    continue
                if channel and entry.channel != channel:
                    continue
                results.append(entry)
                if len(results) >= limit:
                    break
            return results

    def clear(self) -> None:
        """Reset stored mock pins and outbox entries (for testing)."""
        with self._lock:
            self._pins.clear()
            self._outbox.clear()


class LiveTermiiProvider(TermiiProvider):
    """HTTP client calling Termii's production REST API."""

    def __init__(self, settings: Settings) -> None:
        if not settings.termii_api_key:
            raise ProviderAuthError("TERMII_API_KEY is required for LiveTermiiProvider.")
        self._base_url = settings.termii_base_url.rstrip("/")
        self._api_key = settings.termii_api_key
        self._timeout = settings.termii_timeout_seconds

    def _post(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        url = f"{self._base_url}{path}"
        try:
            with httpx.Client(timeout=self._timeout) as client:
                response = client.post(
                    url,
                    json={"api_key": self._api_key, **body},
                    headers={"Content-Type": "application/json"},
                )
        except httpx.HTTPError as exc:
            logger.error("Termii HTTP error on %s: %s", path, exc.__class__.__name__)
            raise ProviderUnavailableError(
                "Termii verification service is temporarily unavailable."
            ) from exc

        if response.status_code in {401, 403}:
            raise ProviderAuthError("Termii API authentication failed.")
        if response.status_code >= 500:
            raise ProviderUnavailableError("Termii service returned an upstream error.")
        if response.status_code >= 400:
            raise ProviderValidationError(
                f"Termii rejected verification request (HTTP {response.status_code})."
            )

        return response.json()

    def send_email_otp(
        self, request: TermiiEmailOtpRequest
    ) -> TermiiEmailOtpResponse:
        _validate_email_otp_request(request)
        data = self._post(
            "/api/email/otp/send",
            {
                "email_address": request.email_address.strip().lower(),
                "code": request.code.strip(),
                "email_configuration_id": request.email_configuration_id.strip(),
            },
        )
        return TermiiEmailOtpResponse(
            code=str(data.get("code", "ok")),
            message=str(data.get("message", "Email sent successfully")),
            message_id=str(data.get("message_id", "")),
        )

    def send_token(
        self, request: TermiiSmsOtpSendRequest
    ) -> TermiiSmsOtpSendResponse:
        recipient = _validate_sms_send_request(request)
        data = self._post(
            "/api/sms/otp/send",
            {
                "pin_type": request.pin_type,
                "to": recipient,
                "from": request.sender_id.strip(),
                "channel": request.channel,
                "pin_attempts": request.pin_attempts,
                "pin_time_to_live": request.pin_time_to_live,
                "pin_length": request.pin_length,
                "pin_placeholder": request.pin_placeholder,
                "message_text": request.message_text,
            },
        )
        return TermiiSmsOtpSendResponse(
            pin_id=str(data.get("pinId") or data.get("pin_id") or ""),
            to=str(data.get("to", recipient)),
            sms_status=str(data.get("smsStatus", "Success")),
            code=str(data.get("code", "Ok")),
        )

    def verify_token(
        self, request: TermiiSmsOtpVerifyRequest
    ) -> TermiiSmsOtpVerifyResponse:
        data = self._post(
            "/api/sms/otp/verify",
            {
                "pin_id": request.pin_id.strip(),
                "pin": request.pin.strip(),
            },
        )
        raw_verified = data.get("verified")
        verified = raw_verified is True or str(raw_verified).lower() == "true"
        raw_status = str(data.get("status", "Verified" if verified else "Failed"))
        status: Literal["Verified", "Failed", "Expired"] = (
            raw_status if raw_status in {"Verified", "Failed", "Expired"} else "Failed"
        )
        return TermiiSmsOtpVerifyResponse(
            pin_id=str(data.get("pinId") or data.get("pin_id") or request.pin_id),
            verified=verified,
            status=status,
            msisdn=str(data.get("msisdn", "")),
        )


@lru_cache(maxsize=1)
def _cached_mock_termii() -> MockTermiiProvider:
    return MockTermiiProvider()


def get_termii_provider(settings: Settings | None = None) -> TermiiProvider:
    """Return the configured TermiiProvider (mock singleton or live HTTP client)."""
    resolved = settings or get_settings()
    if resolved.termii_mode == "mock":
        return _cached_mock_termii()
    return LiveTermiiProvider(resolved)
