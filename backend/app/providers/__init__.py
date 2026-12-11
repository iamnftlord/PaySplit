"""Payment provider abstraction and cached provider registry."""

from functools import lru_cache
import logging

from fastapi import Depends

logger = logging.getLogger(__name__)

from app.core.config import Settings, get_settings
from app.providers.exceptions import (
    ProviderAuthError,
    ProviderError,
    ProviderNotFoundError,
    ProviderUnavailableError,
    ProviderValidationError,
)
from app.providers.dojah import (
    LiveDojahKycProvider,
    MockDojahKycProvider,
    verify_dojah_webhook_signature,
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
from app.providers.paystack import (
    PaystackCheckoutInitResult,
    PaystackCheckoutVerifyResult,
    PaystackProvider,
    normalize_paystack_reference,
    verify_paystack_webhook_signature,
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

__all__ = [
    "AccountLookupRequest",
    "AccountLookupResult",
    "BankInfo",
    "IncomingPaymentEvent",
    "IncomingPaymentStatus",
    "KycProvider",
    "LiveDojahKycProvider",
    "MockDojahKycProvider",
    "MockKycProvider",
    "MockProvider",
    "PaySplitKycStatus",
    "PaymentProvider",
    "PaystackCheckoutInitResult",
    "PaystackCheckoutVerifyResult",
    "PaystackProvider",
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
    "get_active_payment_provider",
    "get_kyc_provider",
    "get_payment_provider",
    "map_provider_kyc_status",
    "normalize_paystack_reference",
    "verify_paystack_webhook_signature",
]


@lru_cache(maxsize=4)
def _cached_payment_provider(
    payment_provider: str,
    mock_webhook_secret: str | None,
    paystack_base_url: str,
    paystack_secret_key: str | None,
    paystack_preferred_bank: str,
    paystack_timeout_seconds: int,
) -> PaymentProvider:
    if payment_provider == "mock":
        return MockProvider(webhook_secret=mock_webhook_secret)
    if payment_provider == "paystack":
        if not paystack_secret_key:
            raise ValueError(
                "PAYSTACK_SECRET_KEY must be set when PAYMENT_PROVIDER='paystack'."
            )
        return PaystackProvider(
            secret_key=paystack_secret_key,
            base_url=paystack_base_url,
            preferred_bank=paystack_preferred_bank,
            timeout_seconds=paystack_timeout_seconds,
        )
    raise ValueError(f"Unsupported payment provider: {payment_provider}")


@lru_cache(maxsize=1)
def get_payment_provider() -> PaymentProvider:
    """Return the singleton PaymentProvider instance for the active configuration."""
    settings = get_settings()
    return _cached_payment_provider(
        settings.payment_provider,
        settings.mock_webhook_secret,
        settings.paystack_base_url,
        settings.paystack_secret_key,
        settings.paystack_preferred_bank,
        settings.paystack_timeout_seconds,
    )


def get_active_payment_provider(
    settings: Settings = Depends(get_settings),
) -> PaymentProvider:
    """FastAPI dependency returning the PaymentProvider for injected Settings."""
    return _cached_payment_provider(
        settings.payment_provider,
        settings.mock_webhook_secret,
        settings.paystack_base_url,
        settings.paystack_secret_key,
        settings.paystack_preferred_bank,
        settings.paystack_timeout_seconds,
    )


@lru_cache(maxsize=4)
def _cached_kyc_provider(
    app_env: str,
    kyc_provider: str,
    dojah_mode: str,
    dojah_base_url: str,
    dojah_app_id: str | None,
    dojah_secret_key: str | None,
    dojah_timeout_seconds: int,
    dojah_liveness_threshold: float,
) -> KycProvider:
    if kyc_provider == "mock":
        return MockKycProvider()
    if kyc_provider == "dojah":
        if dojah_mode == "mock":
            return MockDojahKycProvider(liveness_threshold=dojah_liveness_threshold)
        if (
            app_env != "production"
            and dojah_mode == "sandbox"
            and (not dojah_app_id or not dojah_secret_key)
        ):
            logger.warning(
                "DOJAH_MODE='sandbox' configured without DOJAH_APP_ID/DOJAH_SECRET_KEY "
                "in %s; falling back to MockDojahKycProvider.",
                app_env,
            )
            return MockDojahKycProvider(liveness_threshold=dojah_liveness_threshold)
        settings = get_settings(
            app_env=app_env,
            app_name="PaySplit",
            log_level="INFO",
            database_url="postgresql+psycopg2://localhost/unused",
            jwt_secret_key="unused-key-for-provider-instantiation-32b",
            jwt_algorithm="HS256",
            access_token_expire_minutes=60,
            email_verification_expire_minutes=15,
            resend_verification_cooldown_seconds=60,
            resend_verification_max_per_hour=5,
            payment_provider="mock",
            kyc_provider=kyc_provider,
            mock_webhook_secret=None,
            cors_origins=("http://localhost:5173",),
            feature_wallet_to_salary_transfer=False,
            dojah_mode=dojah_mode,
            dojah_base_url=dojah_base_url,
            dojah_app_id=dojah_app_id,
            dojah_secret_key=dojah_secret_key,
            dojah_timeout_seconds=dojah_timeout_seconds,
            dojah_liveness_threshold=dojah_liveness_threshold,
        )
        return LiveDojahKycProvider(settings)
    raise ValueError(f"Unsupported KYC provider: {kyc_provider}")


def get_kyc_provider(settings: Settings = Depends(get_settings)) -> KycProvider:
    """Return the configured KycProvider instance."""
    return _cached_kyc_provider(
        settings.app_env,
        settings.kyc_provider,
        settings.dojah_mode,
        settings.dojah_base_url,
        settings.dojah_app_id,
        settings.dojah_secret_key,
        settings.dojah_timeout_seconds,
        settings.dojah_liveness_threshold,
    )
