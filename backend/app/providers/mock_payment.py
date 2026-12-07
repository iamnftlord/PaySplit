"""Mock PaymentProvider implementation for local and sandbox development."""

from __future__ import annotations

import hashlib
import hmac
import threading
from datetime import UTC, datetime
from typing import Any

from app.providers.exceptions import (
    ProviderAuthError,
    ProviderNotFoundError,
    ProviderValidationError,
)
from app.providers.payment import (
    AccountLookupRequest,
    AccountLookupResult,
    BankInfo,
    IncomingPaymentEvent,
    IncomingPaymentStatus,
    PaymentProvider,
    TransferRequest,
    TransferResult,
    TransferStatus,
    VirtualAccountRequest,
    VirtualAccountResult,
    VirtualAccountStatus,
)

MOCK_BANKS: dict[str, str] = {
    "044": "Access Bank",
    "058": "GTBank",
    "011": "First Bank",
    "057": "Zenith Bank",
    "033": "UBA",
    "999": "PaySplit Mock Bank",
}


def _require_positive_kobo(value: Any, field_name: str = "amount_kobo") -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ProviderValidationError(f"{field_name} must be an integer in minor units.")
    if value <= 0:
        raise ProviderValidationError(f"{field_name} must be positive.")
    return value


def _require_non_empty(value: str, field_name: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ProviderValidationError(f"{field_name} must not be empty.")
    return cleaned


def _normalize_utc(value: Any) -> datetime:
    if value is None:
        return datetime.now(UTC)
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value)
        except ValueError as exc:
            raise ProviderValidationError("Invalid occurred_at ISO timestamp.") from exc
    else:
        raise ProviderValidationError("occurred_at must be an ISO string or datetime.")

    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def _transfer_fingerprint(request: TransferRequest) -> tuple[str, str, str, int, str]:
    return (
        request.source_account_ref.strip(),
        request.destination_bank_code.strip(),
        request.destination_account_number.strip(),
        request.amount_kobo,
        request.currency.strip().upper(),
    )


class MockProvider(PaymentProvider):
    """Thread-safe deterministic sandbox PaymentProvider."""

    @property
    def supports_wallet_to_salary_transfer(self) -> bool:
        return True

    def __init__(self, webhook_secret: str | None = None) -> None:
        self._webhook_secret = webhook_secret
        self._lock = threading.Lock()
        self._transfers_by_key: dict[str, TransferResult] = {}
        self._transfer_fingerprints: dict[str, tuple[str, str, str, int, str]] = {}

    def list_banks(self) -> tuple[BankInfo, ...]:
        return tuple(
            BankInfo(bank_code=code, bank_name=name)
            for code, name in sorted(MOCK_BANKS.items())
        )

    def create_virtual_account(
        self, request: VirtualAccountRequest
    ) -> VirtualAccountResult:
        user_id = _require_non_empty(request.user_id, "user_id")
        account_name = _require_non_empty(request.account_name, "account_name")
        _require_non_empty(request.email, "email")
        currency = _require_non_empty(request.currency, "currency").upper()

        digest = hashlib.sha256(user_id.encode("utf-8")).hexdigest()
        numeric_suffix = str(int(digest[:10], 16) % 100_000_000).zfill(8)
        account_number = f"90{numeric_suffix}"

        return VirtualAccountResult(
            provider_ref=f"mock_va_{digest[:12]}",
            account_number=account_number,
            account_name=f"PaySplit - {account_name}",
            bank_name=MOCK_BANKS["999"],
            bank_code="999",
            currency=currency,
            status=VirtualAccountStatus.ACTIVE,
        )

    def parse_incoming_payment_event(
        self,
        payload: dict[str, Any],
        signature: str | None = None,
    ) -> IncomingPaymentEvent:
        if self._webhook_secret is not None:
            if not signature or not hmac.compare_digest(
                signature, self._webhook_secret
            ):
                raise ProviderAuthError("Invalid mock webhook signature.")

        if not isinstance(payload, dict):
            raise ProviderValidationError("Webhook payload must be a JSON object.")

        missing = [
            key
            for key in ("provider_ref", "account_number", "amount_kobo")
            if key not in payload or payload[key] is None
        ]
        if missing:
            raise ProviderValidationError(
                f"Missing required payload fields: {', '.join(missing)}"
            )

        provider_ref = _require_non_empty(str(payload["provider_ref"]), "provider_ref")
        account_number = _require_non_empty(
            str(payload["account_number"]), "account_number"
        )
        amount_kobo = _require_positive_kobo(payload["amount_kobo"])
        currency = _require_non_empty(
            str(payload.get("currency", "NGN")), "currency"
        ).upper()

        raw_status = str(payload.get("status", IncomingPaymentStatus.CONFIRMED)).lower()
        try:
            status = IncomingPaymentStatus(raw_status)
        except ValueError as exc:
            raise ProviderValidationError(
                f"Unsupported incoming payment status: {raw_status!r}"
            ) from exc

        occurred_at = _normalize_utc(payload.get("occurred_at"))

        return IncomingPaymentEvent(
            provider_ref=provider_ref,
            account_number=account_number,
            amount_kobo=amount_kobo,
            currency=currency,
            status=status,
            occurred_at=occurred_at,
            narration=payload.get("narration"),
            sender_name=payload.get("sender_name"),
            sender_bank=payload.get("sender_bank"),
            raw_payload=dict(payload),
        )

    def initiate_transfer(self, request: TransferRequest) -> TransferResult:
        idempotency_key = _require_non_empty(
            request.idempotency_key, "idempotency_key"
        )
        _require_non_empty(request.source_account_ref, "source_account_ref")
        bank_code = _require_non_empty(
            request.destination_bank_code, "destination_bank_code"
        )
        account_number = _require_non_empty(
            request.destination_account_number, "destination_account_number"
        )
        _require_non_empty(
            request.destination_account_name, "destination_account_name"
        )
        amount_kobo = _require_positive_kobo(request.amount_kobo)

        if bank_code not in MOCK_BANKS:
            raise ProviderValidationError(f"Unsupported bank code: {bank_code}")
        if len(account_number) != 10 or not account_number.isdigit():
            raise ProviderValidationError("Account number must be a 10-digit NUBAN.")

        fingerprint = _transfer_fingerprint(request)

        with self._lock:
            existing = self._transfers_by_key.get(idempotency_key)
            if existing is not None:
                if self._transfer_fingerprints[idempotency_key] != fingerprint:
                    raise ProviderValidationError(
                        "Idempotency key reused with mismatched transfer parameters."
                    )
                return existing

            digest = hashlib.sha256(idempotency_key.encode("utf-8")).hexdigest()
            result = TransferResult(
                provider_ref=f"mock_tr_{digest[:12]}",
                idempotency_key=idempotency_key,
                status=TransferStatus.SUCCESSFUL,
                amount_kobo=amount_kobo,
                fee_kobo=0,
            )
            self._transfers_by_key[idempotency_key] = result
            self._transfer_fingerprints[idempotency_key] = fingerprint
            return result

    def get_transfer_status(self, idempotency_key: str) -> TransferResult:
        cleaned_key = _require_non_empty(idempotency_key, "idempotency_key")
        with self._lock:
            result = self._transfers_by_key.get(cleaned_key)
            if result is None:
                raise ProviderNotFoundError(
                    f"No transfer found for idempotency_key={cleaned_key!r}"
                )
            return result

    def lookup_account(
        self, request: AccountLookupRequest
    ) -> AccountLookupResult:
        account_number = request.account_number.strip()
        bank_code = request.bank_code.strip()

        if bank_code not in MOCK_BANKS:
            raise ProviderValidationError(f"Unsupported bank code: {bank_code}")
        if len(account_number) != 10 or not account_number.isdigit():
            raise ProviderValidationError("Account number must be a 10-digit NUBAN.")

        return AccountLookupResult(
            bank_code=bank_code,
            bank_name=MOCK_BANKS[bank_code],
            account_number=account_number,
            account_name=f"MOCK ACCOUNT {account_number[-4:]}",
            verified=True,
        )
