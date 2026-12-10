"""Tests for settings validation."""

import pytest

from app.core.config import Settings


def _base_kwargs() -> dict:
    return {
        "app_env": "development",
        "app_name": "PaySplit",
        "log_level": "INFO",
        "database_url": "postgresql+psycopg2://user:pass@localhost:5432/paysplit",
        "jwt_secret_key": "dev-only-insecure-secret-change-me-32bytes",
        "jwt_algorithm": "HS256",
        "access_token_expire_minutes": 60,
        "email_verification_expire_minutes": 15,
        "resend_verification_cooldown_seconds": 60,
        "resend_verification_max_per_hour": 5,
        "payment_provider": "mock",
        "kyc_provider": "mock",
        "mock_webhook_secret": None,
        "cors_origins": ("http://localhost:5173",),
        "feature_wallet_to_salary_transfer": False,
    }


def test_settings_rejects_invalid_app_env() -> None:
    kwargs = _base_kwargs()
    kwargs["app_env"] = "prod"
    with pytest.raises(ValueError, match="APP_ENV"):
        Settings(**kwargs)


def test_settings_rejects_wildcard_cors_origin() -> None:
    kwargs = _base_kwargs()
    kwargs["cors_origins"] = ("*",)
    with pytest.raises(ValueError, match="CORS_ORIGINS"):
        Settings(**kwargs)


def test_settings_rejects_empty_database_url() -> None:
    kwargs = _base_kwargs()
    kwargs["database_url"] = "   "
    with pytest.raises(ValueError, match="DATABASE_URL"):
        Settings(**kwargs)


def test_settings_rejects_default_jwt_secret_in_production() -> None:
    kwargs = _base_kwargs()
    kwargs["app_env"] = "production"
    with pytest.raises(ValueError, match="JWT_SECRET_KEY"):
        Settings(**kwargs)


def test_settings_paystack_requires_secret_key() -> None:
    kwargs = _base_kwargs()
    kwargs["payment_provider"] = "paystack"
    with pytest.raises(ValueError, match="PAYSTACK_SECRET_KEY"):
        Settings(**kwargs)

    kwargs["paystack_secret_key"] = "sk_test_example_secret_12345"
    settings = Settings(**kwargs)
    assert settings.payment_provider == "paystack"


def test_settings_rejects_mock_payment_provider_in_production() -> None:
    kwargs = _base_kwargs()
    kwargs["app_env"] = "production"
    kwargs["jwt_secret_key"] = "a" * 32
    kwargs["email_provider"] = "smtp"
    kwargs["smtp_host"] = "smtp.example.com"
    with pytest.raises(ValueError, match="Mock payment provider cannot be used in production"):
        Settings(**kwargs)


def test_settings_resend_validation() -> None:
    kwargs = _base_kwargs()
    kwargs["email_provider"] = "resend"
    kwargs["resend_mode"] = "live"
    with pytest.raises(ValueError, match="RESEND_API_KEY"):
        Settings(**kwargs)

    prod_kwargs = _base_kwargs()
    prod_kwargs["app_env"] = "production"
    prod_kwargs["jwt_secret_key"] = "a" * 32
    prod_kwargs["payment_provider"] = "paystack"
    prod_kwargs["paystack_secret_key"] = "sk_live_prod_secret"
    prod_kwargs["email_provider"] = "resend"
    prod_kwargs["resend_mode"] = "mock"
    with pytest.raises(ValueError, match="Mock Resend provider cannot be used in production"):
        Settings(**prod_kwargs)

    prod_kwargs["resend_mode"] = "live"
    prod_kwargs["resend_api_key"] = "re_live_example_key"
    prod_settings = Settings(**prod_kwargs)
    assert prod_settings.resolved_email_provider == "resend"
