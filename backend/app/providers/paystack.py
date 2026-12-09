"""Paystack PaymentGateway implementation supporting Test & Live modes.

Official Paystack REST API endpoints integrated here (https://api.paystack.co):
- List Banks:               GET  /bank?country=nigeria&use_cursor=false&perPage=100
- Resolve Account NUBAN:    GET  /bank/resolve?account_number=...&bank_code=...
- Create Customer:          POST /customer
- Assign Dedicated VA:      POST /dedicated_account
- Create Transfer Recip:    POST /transferrecipient
- Initiate Transfer:        POST /transfer
- Verify Transfer:          GET  /transfer/verify/{reference}
- Initialize Transaction:   POST /transaction/initialize
- Verify Transaction:       GET  /transaction/verify/{reference}
- Webhook Signature:        X-Paystack-Signature = HMAC-SHA512(secret_key, raw_body)
"""

from __future__ import annotations

import hashlib
import hmac
import re
import threading
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import httpx

from app.providers.exceptions import (
    ProviderAuthError,
    ProviderNotFoundError,
    ProviderUnavailableError,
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

_PAYSTACK_REF_RE = re.compile(r"^[a-z0-9_-]{16,100}$")
_BANK_CACHE_TTL_SECONDS = 3600.0


def verify_paystack_webhook_signature(
    *,
    raw_body: bytes,
    signature: str | None,
    secret_key: str | None,
) -> bool:
    """Verify Paystack X-Paystack-Signature (HMAC-SHA512 hex digest of raw request bytes)."""
    if not signature or not secret_key:
        return False
    expected = hmac.new(
        secret_key.encode("utf-8"),
        raw_body,
        hashlib.sha512,
    ).hexdigest()
    return hmac.compare_digest(signature.strip().lower(), expected.lower())


def normalize_paystack_reference(idempotency_key: str) -> str:
    """Convert any PaySplit idempotency key into a deterministic Paystack reference."""
    cleaned = idempotency_key.strip().lower()
    if _PAYSTACK_REF_RE.match(cleaned):
        return cleaned
    digest = hashlib.sha256(idempotency_key.strip().encode("utf-8")).hexdigest()
    return f"ps_{digest[:28]}"


def _split_full_name(account_name: str) -> tuple[str, str]:
    parts = [p for p in account_name.strip().split() if p]
    if not parts:
        return "PaySplit", "Customer"
    if len(parts) == 1:
        return parts[0], parts[0]
    return parts[0], " ".join(parts[1:])


def _parse_iso_datetime(value: Any) -> datetime:
    if not value:
        return datetime.now(UTC)
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, str):
        normalized = value.strip()
        if normalized.endswith("Z"):
            normalized = f"{normalized[:-1]}+00:00"
        try:
            dt = datetime.fromisoformat(normalized)
        except ValueError:
            return datetime.now(UTC)
    else:
        return datetime.now(UTC)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _map_paystack_transfer_status(raw_status: Any) -> TransferStatus:
    norm = str(raw_status or "").strip().lower()
    if norm == "success":
        return TransferStatus.SUCCESSFUL
    if norm in {"pending", "otp", "queued", "received"}:
        return TransferStatus.PENDING
    return TransferStatus.FAILED


@dataclass(frozen=True)
class PaystackCheckoutInitResult:
    """Response from Paystack transaction initialization."""

    authorization_url: str
    access_code: str
    reference: str


@dataclass(frozen=True)
class PaystackCheckoutVerifyResult:
    """Verified Paystack transaction status."""

    reference: str
    status: str
    amount_kobo: int
    currency: str
    paid_at: datetime
    channel: str | None
    customer_email: str | None
    metadata: dict[str, Any]
    raw_payload: dict[str, Any]


class PaystackProvider(PaymentProvider):
    """Thread-safe PaymentProvider implementation backed by Paystack REST APIs."""

    @property
    def supports_wallet_to_salary_transfer(self) -> bool:
        return True

    def __init__(
        self,
        *,
        secret_key: str,
        base_url: str = "https://api.paystack.co",
        preferred_bank: str = "wema-bank",
        timeout_seconds: int = 20,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        cleaned_secret = secret_key.strip()
        if not cleaned_secret:
            raise ValueError("Paystack secret_key must not be empty.")

        self._secret_key = cleaned_secret
        self._base_url = base_url.strip().rstrip("/") or "https://api.paystack.co"
        self._preferred_bank = preferred_bank.strip() or "wema-bank"
        self._timeout_seconds = timeout_seconds

        self._lock = threading.Lock()
        self._banks_cache: tuple[BankInfo, ...] | None = None
        self._banks_cached_at: float = 0.0
        self._recipient_cache: dict[tuple[str, str, str], str] = {}

        self._client = httpx.Client(
            base_url=self._base_url,
            timeout=float(timeout_seconds),
            headers={
                "Authorization": f"Bearer {self._secret_key}",
                "Content-Type": "application/json",
            },
            transport=transport,
        )

    def _request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        try:
            resp = self._client.request(method, path, params=params, json=json_body)
        except httpx.TimeoutException as exc:
            raise ProviderUnavailableError(
                "Paystack gateway timed out while processing the request."
            ) from exc
        except httpx.HTTPError as exc:
            raise ProviderUnavailableError(
                f"Unable to reach Paystack gateway: {exc}"
            ) from exc

        try:
            payload = resp.json() if resp.content else {}
        except ValueError:
            payload = {}

        message = str(
            payload.get("message")
            or f"Paystack returned HTTP {resp.status_code}"
        ).strip()

        if resp.status_code in {401, 403}:
            raise ProviderAuthError(f"Paystack authentication failed: {message}")
        if resp.status_code == 404:
            raise ProviderNotFoundError(message)
        if resp.status_code in {400, 422}:
            raise ProviderValidationError(message)
        if resp.status_code >= 500 or resp.status_code == 429:
            raise ProviderUnavailableError(f"Paystack temporarily unavailable: {message}")
        if not resp.is_success:
            raise ProviderValidationError(message)

        if isinstance(payload, dict) and payload.get("status") is False:
            raise ProviderValidationError(message)

        return payload if isinstance(payload, dict) else {}

    def list_banks(self) -> tuple[BankInfo, ...]:
        now = time.monotonic()
        with self._lock:
            if (
                self._banks_cache is not None
                and (now - self._banks_cached_at) < _BANK_CACHE_TTL_SECONDS
            ):
                return self._banks_cache

        payload = self._request(
            "GET",
            "/bank",
            params={"country": "nigeria", "use_cursor": "false", "perPage": "100"},
        )
        raw_items = payload.get("data") or []
        by_code: dict[str, str] = {}
        for entry in raw_items:
            if not isinstance(entry, dict):
                continue
            code = str(entry.get("code") or "").strip()
            name = str(entry.get("name") or "").strip()
            active = entry.get("active", True)
            if code and name and active:
                by_code.setdefault(code, name)

        banks = tuple(
            BankInfo(bank_code=code, bank_name=name)
            for code, name in sorted(by_code.items(), key=lambda kv: kv[1].lower())
        )
        with self._lock:
            self._banks_cache = banks
            self._banks_cached_at = time.monotonic()
        return banks

    def lookup_account(
        self, request: AccountLookupRequest
    ) -> AccountLookupResult:
        bank_code = request.bank_code.strip()
        account_number = request.account_number.strip()
        if not bank_code:
            raise ProviderValidationError("bank_code must not be empty.")
        if len(account_number) != 10 or not account_number.isdigit():
            raise ProviderValidationError("Account number must be a 10-digit NUBAN.")

        payload = self._request(
            "GET",
            "/bank/resolve",
            params={"account_number": account_number, "bank_code": bank_code},
        )
        data = payload.get("data") or {}
        account_name = str(data.get("account_name") or "").strip()
        resolved_acct = str(data.get("account_number") or account_number).strip()
        if not account_name:
            raise ProviderValidationError(
                "Account holder name could not be resolved from Paystack."
            )

        bank_name = f"Bank ({bank_code})"
        try:
            for item in self.list_banks():
                if item.bank_code == bank_code:
                    bank_name = item.bank_name
                    break
        except ProviderUnavailableError:
            # Bank directory name lookup is informational; account resolution succeeded.
            pass

        return AccountLookupResult(
            bank_code=bank_code,
            bank_name=bank_name,
            account_number=resolved_acct,
            account_name=account_name,
            verified=True,
        )

    def create_virtual_account(
        self, request: VirtualAccountRequest
    ) -> VirtualAccountResult:
        first_name, last_name = _split_full_name(request.account_name)
        customer_payload = self._request(
            "POST",
            "/customer",
            json_body={
                "email": request.email.strip(),
                "first_name": first_name,
                "last_name": last_name,
                "metadata": {"user_id": request.user_id},
            },
        )
        customer_data = customer_payload.get("data") or {}
        customer_code = str(customer_data.get("customer_code") or "").strip()
        if not customer_code:
            raise ProviderValidationError(
                "Paystack did not return a customer_code for virtual account creation."
            )

        va_payload = self._request(
            "POST",
            "/dedicated_account",
            json_body={
                "customer": customer_code,
                "preferred_bank": self._preferred_bank,
                "first_name": first_name,
                "last_name": last_name,
            },
        )
        data = va_payload.get("data") or {}
        bank_obj = data.get("bank") if isinstance(data.get("bank"), dict) else {}

        account_number = str(data.get("account_number") or "").strip()
        account_name = str(
            data.get("account_name") or f"PaySplit / {first_name} {last_name}"
        ).strip()
        bank_name = str(bank_obj.get("name") or "Paystack Partner Bank").strip()
        bank_code = str(bank_obj.get("slug") or bank_obj.get("id") or self._preferred_bank).strip()
        currency = str(data.get("currency") or request.currency or "NGN").upper()
        assigned = bool(data.get("assigned", bool(account_number)))
        provider_ref = str(
            data.get("id") or data.get("account_number") or customer_code
        ).strip()

        status = (
            VirtualAccountStatus.ACTIVE
            if assigned and account_number
            else VirtualAccountStatus.PENDING
        )

        return VirtualAccountResult(
            provider_ref=provider_ref,
            account_number=account_number,
            account_name=account_name,
            bank_name=bank_name,
            bank_code=bank_code,
            currency=currency,
            status=status,
        )

    def _get_or_create_recipient_code(self, request: TransferRequest) -> str:
        cache_key = (
            request.destination_bank_code.strip(),
            request.destination_account_number.strip(),
            request.currency.strip().upper(),
        )
        with self._lock:
            cached = self._recipient_cache.get(cache_key)
        if cached:
            return cached

        payload = self._request(
            "POST",
            "/transferrecipient",
            json_body={
                "type": "nuban",
                "name": request.destination_account_name.strip(),
                "account_number": request.destination_account_number.strip(),
                "bank_code": request.destination_bank_code.strip(),
                "currency": request.currency.strip().upper() or "NGN",
            },
        )
        recipient_code = str((payload.get("data") or {}).get("recipient_code") or "").strip()
        if not recipient_code:
            raise ProviderValidationError(
                "Paystack did not return a transfer recipient_code."
            )
        with self._lock:
            self._recipient_cache[cache_key] = recipient_code
        return recipient_code

    def initiate_transfer(self, request: TransferRequest) -> TransferResult:
        if isinstance(request.amount_kobo, bool) or not isinstance(
            request.amount_kobo, int
        ) or request.amount_kobo <= 0:
            raise ProviderValidationError("amount_kobo must be a positive integer.")

        recipient_code = self._get_or_create_recipient_code(request)
        paystack_ref = normalize_paystack_reference(request.idempotency_key)

        payload = self._request(
            "POST",
            "/transfer",
            json_body={
                "source": "balance",
                "amount": request.amount_kobo,
                "recipient": recipient_code,
                "reference": paystack_ref,
                "reason": (request.narration or "PaySplit salary disbursement")[:250],
                "currency": request.currency.strip().upper() or "NGN",
            },
        )
        data = payload.get("data") or {}
        status = _map_paystack_transfer_status(data.get("status"))
        provider_ref = str(
            data.get("transfer_code") or data.get("reference") or paystack_ref
        ).strip()
        failure_reason = None
        if status == TransferStatus.FAILED:
            failure_reason = str(
                data.get("failures") or payload.get("message") or "Transfer failed on Paystack."
            )

        return TransferResult(
            provider_ref=provider_ref,
            idempotency_key=request.idempotency_key,
            status=status,
            amount_kobo=int(data.get("amount") or request.amount_kobo),
            fee_kobo=0,
            failure_reason=failure_reason,
        )

    def get_transfer_status(self, idempotency_key: str) -> TransferResult:
        cleaned = idempotency_key.strip()
        if not cleaned:
            raise ProviderValidationError("idempotency_key must not be empty.")
        paystack_ref = normalize_paystack_reference(cleaned)

        payload = self._request("GET", f"/transfer/verify/{paystack_ref}")
        data = payload.get("data") or {}
        status = _map_paystack_transfer_status(data.get("status"))
        provider_ref = str(
            data.get("transfer_code") or data.get("reference") or paystack_ref
        ).strip()
        failure_reason = None
        if status == TransferStatus.FAILED:
            failure_reason = str(
                data.get("failures") or "Transfer reported failed by Paystack."
            )

        return TransferResult(
            provider_ref=provider_ref,
            idempotency_key=idempotency_key,
            status=status,
            amount_kobo=int(data.get("amount") or 0),
            fee_kobo=0,
            failure_reason=failure_reason,
        )

    def parse_incoming_payment_event(
        self,
        payload: dict[str, Any],
        signature: str | None = None,
    ) -> IncomingPaymentEvent:
        """Parse Paystack `charge.success` (dedicated NUBAN or checkout funding) payload."""
        if not isinstance(payload, dict):
            raise ProviderValidationError("Webhook payload must be a JSON object.")

        event_name = str(payload.get("event") or "").strip().lower()
        data = payload.get("data") if isinstance(payload.get("data"), dict) else payload

        if event_name and event_name != "charge.success":
            raise ProviderValidationError(
                f"Unsupported Paystack incoming payment event: {event_name!r}"
            )

        reference = str(
            data.get("reference") or payload.get("provider_ref") or ""
        ).strip()
        if not reference:
            raise ProviderValidationError("Missing Paystack payment reference.")

        raw_amount = data.get("amount", payload.get("amount_kobo"))
        if isinstance(raw_amount, bool) or not isinstance(raw_amount, int) or raw_amount <= 0:
            raise ProviderValidationError("Paystack payment amount must be positive kobo.")

        auth = data.get("authorization") if isinstance(data.get("authorization"), dict) else {}
        meta = data.get("metadata") if isinstance(data.get("metadata"), dict) else {}

        account_number = str(
            auth.get("receiver_bank_account_number")
            or meta.get("salary_account_number")
            or payload.get("account_number")
            or ""
        ).strip()
        if not account_number:
            raise ProviderValidationError(
                "Missing salary destination account_number in Paystack charge payload."
            )

        raw_status = str(data.get("status") or "success").strip().lower()
        if raw_status == "success":
            status = IncomingPaymentStatus.CONFIRMED
        elif raw_status in {"pending", "ongoing", "processing"}:
            status = IncomingPaymentStatus.RECEIVED
        else:
            status = IncomingPaymentStatus.FAILED

        currency = str(data.get("currency") or "NGN").strip().upper()
        occurred_at = _parse_iso_datetime(data.get("paid_at") or data.get("created_at"))
        customer = data.get("customer") if isinstance(data.get("customer"), dict) else {}

        sender_name = (
            str(auth.get("account_name") or "").strip()
            or f"{customer.get('first_name') or ''} {customer.get('last_name') or ''}".strip()
            or str(customer.get("email") or "").strip()
            or "Paystack Payment"
        )
        sender_bank = str(auth.get("sender_bank") or auth.get("bank") or "Paystack").strip()

        return IncomingPaymentEvent(
            provider_ref=reference,
            account_number=account_number,
            amount_kobo=raw_amount,
            currency=currency,
            status=status,
            occurred_at=occurred_at,
            narration=str(auth.get("narration") or meta.get("narration") or "Paystack salary funding"),
            sender_name=sender_name,
            sender_bank=sender_bank,
            raw_payload=dict(payload),
        )

    def initialize_checkout(
        self,
        *,
        email: str,
        amount_kobo: int,
        reference: str,
        callback_url: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> PaystackCheckoutInitResult:
        """Initialize a Paystack Standard Checkout session for salary funding."""
        if amount_kobo <= 0:
            raise ProviderValidationError("Funding amount must be greater than zero.")
        body: dict[str, Any] = {
            "email": email.strip(),
            "amount": amount_kobo,
            "reference": normalize_paystack_reference(reference),
            "currency": "NGN",
        }
        if callback_url:
            body["callback_url"] = callback_url
        if metadata:
            body["metadata"] = metadata

        payload = self._request("POST", "/transaction/initialize", json_body=body)
        data = payload.get("data") or {}
        auth_url = str(data.get("authorization_url") or "").strip()
        access_code = str(data.get("access_code") or "").strip()
        resolved_ref = str(data.get("reference") or body["reference"]).strip()
        if not auth_url:
            raise ProviderValidationError(
                "Paystack did not return an authorization_url."
            )
        return PaystackCheckoutInitResult(
            authorization_url=auth_url,
            access_code=access_code,
            reference=resolved_ref,
        )

    def verify_checkout(self, reference: str) -> PaystackCheckoutVerifyResult:
        """Verify an initialized Paystack transaction server-side."""
        cleaned_ref = reference.strip()
        if not cleaned_ref:
            raise ProviderValidationError("Payment reference is required.")

        payload = self._request("GET", f"/transaction/verify/{cleaned_ref}")
        data = payload.get("data") or {}
        customer = data.get("customer") if isinstance(data.get("customer"), dict) else {}
        metadata = data.get("metadata") if isinstance(data.get("metadata"), dict) else {}

        return PaystackCheckoutVerifyResult(
            reference=str(data.get("reference") or cleaned_ref).strip(),
            status=str(data.get("status") or "").strip().lower(),
            amount_kobo=int(data.get("amount") or 0),
            currency=str(data.get("currency") or "NGN").strip().upper(),
            paid_at=_parse_iso_datetime(data.get("paid_at") or data.get("created_at")),
            channel=str(data.get("channel") or "").strip() or None,
            customer_email=str(customer.get("email") or "").strip() or None,
            metadata=metadata,
            raw_payload=dict(payload),
        )
