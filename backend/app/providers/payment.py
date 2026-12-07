"""Abstract PaymentProvider interface and canonical provider models."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum
from typing import Any


class VirtualAccountStatus(StrEnum):
    PENDING = "pending"
    ACTIVE = "active"
    FAILED = "failed"


class IncomingPaymentStatus(StrEnum):
    RECEIVED = "received"
    CONFIRMED = "confirmed"
    FAILED = "failed"


class TransferStatus(StrEnum):
    PENDING = "pending"
    SUCCESSFUL = "successful"
    FAILED = "failed"


@dataclass(frozen=True)
class BankInfo:
    """Supported bank directory entry."""

    bank_code: str
    bank_name: str


@dataclass(frozen=True)
class VirtualAccountRequest:
    """Input required to provision a dedicated virtual salary account."""

    user_id: str
    account_name: str
    email: str
    currency: str = "NGN"
    identity_reference: str | None = None


@dataclass(frozen=True)
class VirtualAccountResult:
    """Provider response for virtual account creation."""

    provider_ref: str
    account_number: str
    account_name: str
    bank_name: str
    bank_code: str
    currency: str
    status: VirtualAccountStatus


@dataclass(frozen=True)
class IncomingPaymentEvent:
    """Canonical incoming-payment event parsed from a provider payload."""

    provider_ref: str
    account_number: str
    amount_kobo: int
    currency: str
    status: IncomingPaymentStatus
    occurred_at: datetime
    narration: str | None = None
    sender_name: str | None = None
    sender_bank: str | None = None
    raw_payload: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class TransferRequest:
    """Input required to initiate an external transfer to a beneficiary."""

    idempotency_key: str
    source_account_ref: str
    destination_bank_code: str
    destination_account_number: str
    destination_account_name: str
    amount_kobo: int
    currency: str = "NGN"
    narration: str | None = None


@dataclass(frozen=True)
class TransferResult:
    """Provider response for an initiated or reconciled transfer."""

    provider_ref: str
    idempotency_key: str
    status: TransferStatus
    amount_kobo: int
    fee_kobo: int = 0
    failure_reason: str | None = None


@dataclass(frozen=True)
class AccountLookupRequest:
    """Input required to resolve an external bank account name."""

    bank_code: str
    account_number: str


@dataclass(frozen=True)
class AccountLookupResult:
    """Provider response for external bank account lookup."""

    bank_code: str
    bank_name: str
    account_number: str
    account_name: str
    verified: bool


class PaymentProvider(ABC):
    """Contract that all PaySplit payment providers must implement."""

    @property
    def supports_wallet_to_salary_transfer(self) -> bool:
        """Whether this payment provider supports internal Wallet -> Salary transfers."""
        return False

    @abstractmethod
    def list_banks(self) -> tuple[BankInfo, ...]:
        """Return the list of supported destination banks."""

    @abstractmethod
    def create_virtual_account(
        self, request: VirtualAccountRequest
    ) -> VirtualAccountResult:
        """Provision a dedicated virtual collection account for a user."""

    @abstractmethod
    def parse_incoming_payment_event(
        self,
        payload: dict[str, Any],
        signature: str | None = None,
    ) -> IncomingPaymentEvent:
        """Verify and normalize a provider incoming-payment event payload."""

    @abstractmethod
    def initiate_transfer(self, request: TransferRequest) -> TransferResult:
        """Initiate an idempotent transfer to an external bank account."""

    @abstractmethod
    def get_transfer_status(self, idempotency_key: str) -> TransferResult:
        """Fetch/reconcile the latest authoritative status of a transfer."""

    @abstractmethod
    def lookup_account(
        self, request: AccountLookupRequest
    ) -> AccountLookupResult:
        """Resolve and verify an external bank account's holder name."""
