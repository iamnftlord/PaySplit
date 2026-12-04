"""Typed domain exceptions raised by PaymentProvider implementations."""


class ProviderError(Exception):
    """Base exception for all payment provider failures."""


class ProviderAuthError(ProviderError):
    """Raised when webhook signature or provider authentication fails."""


class ProviderValidationError(ProviderError):
    """Raised when inputs, payloads, or idempotency parameters are invalid."""


class ProviderNotFoundError(ProviderError):
    """Raised when a requested provider resource cannot be found."""


class ProviderUnavailableError(ProviderError):
    """Raised when the upstream provider is temporarily unreachable or times out."""
