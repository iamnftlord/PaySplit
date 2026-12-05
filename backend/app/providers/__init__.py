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
from app.providers.kyc import (
    KycProvider,
    PaySplitKycStatus,
    ProviderIdentityRequest,
    ProviderIdentityResult,
    ProviderLivenessResult,
    ProviderLivenessSubmission,
    map_provider_kyc_status,
)
from app.providers.mock_kyc import MockKycProvider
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
    "KycProvider",
    "MockKycProvider",
    "MockProvider",
    "PaySplitKycStatus",
    "PaymentProvider",
    "ProviderAuthError",
    "ProviderError",
    "ProviderIdentityRequest",
    "ProviderIdentityResult",
    "ProviderLivenessResult",
    "ProviderLivenessSubmission",
    "ProviderNotFoundError",
    "ProviderUnavailableError",
    "ProviderValidationError",
    "TransferRequest",
    "TransferResult",
    "TransferStatus",
    "VirtualAccountRequest",
    "VirtualAccountResult",
    "VirtualAccountStatus",
    "get_kyc_provider",
    "get_payment_provider",
    "map_provider_kyc_status",
]


@lru_cache(maxsize=1)
def get_payment_provider() -> PaymentProvider:
    """Return the singleton PaymentProvider instance for the active configuration."""
    settings = get_settings()
    if settings.payment_provider == "mock":
        return MockProvider(webhook_secret=settings.mock_webhook_secret)
    raise ValueError(f"Unsupported payment provider: {settings.payment_provider}")


@lru_cache(maxsize=1)
def get_kyc_provider() -> KycProvider:
    """Return the singleton KycProvider instance for the active configuration."""
    settings = get_settings()
    if settings.kyc_provider == "mock":
        return MockKycProvider()
    raise ValueError(f"Unsupported KYC provider: {settings.kyc_provider}")
