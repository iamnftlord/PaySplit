"""Tests for settings validation."""

import pytest

from app.core.config import Settings


def _base_kwargs() -> dict:
    return {
        "app_env": "development",
        "app_name": "PaySplit",
        "log_level": "INFO",
        "database_url": "postgresql+psycopg2://user:pass@localhost:5432/paysplit",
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
