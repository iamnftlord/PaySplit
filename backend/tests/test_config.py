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


def test_cors_origins_strip_trailing_slashes_and_mock_otp_flag_safety(monkeypatch) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("JWT_SECRET_KEY", "a" * 32)
    monkeypatch.setenv("PAYMENT_PROVIDER", "paystack")
    monkeypatch.setenv("PAYSTACK_SECRET_KEY", "sk_test_example_secret_12345")
    monkeypatch.setenv("KYC_PROVIDER", "mock")
    monkeypatch.setenv("EMAIL_PROVIDER", "termii")
    monkeypatch.setenv("TERMII_MODE", "mock")
    monkeypatch.setenv("FEATURE_MOCK_OTP_PREVIEW", "true")
    monkeypatch.setenv(
        "CORS_ORIGINS",
        "http://localhost:5173, https://pay-split-psi.vercel.app/",
    )

    from app.core.config import get_settings

    get_settings.cache_clear()
    try:
        loaded = get_settings()
        assert loaded.cors_origins == (
            "http://localhost:5173",
            "https://pay-split-psi.vercel.app",
        )
        assert loaded.mock_otp_preview_active is True
    finally:
        get_settings.cache_clear()

    # When real email delivery is active (live Termii or SMTP), mock OTP preview is always False.
    live_termii = Settings(
        **{
            **_base_kwargs(),
            "app_env": "production",
            "jwt_secret_key": "a" * 32,
            "payment_provider": "paystack",
            "paystack_secret_key": "sk_test_example_secret_12345",
            "email_provider": "termii",
            "termii_mode": "live",
            "termii_api_key": "live-key",
            "termii_email_configuration_id": "live-cfg",
            "feature_mock_otp_preview": True,
        }
    )
    assert live_termii.mock_otp_preview_active is False

    smtp_prod = Settings(
        **{
            **_base_kwargs(),
            "app_env": "production",
            "jwt_secret_key": "a" * 32,
            "payment_provider": "paystack",
            "paystack_secret_key": "sk_test_example_secret_12345",
            "email_provider": "smtp",
            "smtp_host": "smtp.example.com",
            "feature_mock_otp_preview": True,
        }
    )
    assert smtp_prod.mock_otp_preview_active is False
