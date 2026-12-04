"""Payment provider abstraction and cached provider registry."""

from functools import lru_cache

from app.core.config import get_settings
from app.providers.exceptions import (
    ProviderAuthError,
    ProviderError,
    ProviderNotFoundError,
    ProviderUnavailableError,
    ProviderValidationError,
)
from app.providers.mock_payment import MockProvider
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

__all__ = [
    "AccountLookupRequest",
    "AccountLookupResult",
    "BankInfo",
    "IncomingPaymentEvent",
    "IncomingPaymentStatus",
    "MockProvider",
    "PaymentProvider",
    "ProviderAuthError",
    "ProviderError",
    "ProviderNotFoundError",
    "ProviderUnavailableError",
    "ProviderValidationError",
    "TransferRequest",
    "TransferResult",
    "TransferStatus",
    "VirtualAccountRequest",
    "VirtualAccountResult",
    "VirtualAccountStatus",
    "get_payment_provider",
]


@lru_cache(maxsize=1)
def get_payment_provider() -> PaymentProvider:
    """Return the singleton PaymentProvider instance for the active configuration."""
    settings = get_settings()
    if settings.payment_provider == "mock":
        return MockProvider(webhook_secret=settings.mock_webhook_secret)
    raise ValueError(f"Unsupported payment provider: {settings.payment_provider}")
