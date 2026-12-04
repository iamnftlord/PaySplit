"""Application settings loaded and validated from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv

_BACKEND_DIR = Path(__file__).resolve().parents[2]
_ROOT_DIR = _BACKEND_DIR.parent

# Load root .env first, then allow backend/.env to override if present.
load_dotenv(_ROOT_DIR / ".env", override=False)
load_dotenv(_BACKEND_DIR / ".env", override=True)

_VALID_APP_ENVS = frozenset({"development", "test", "staging", "production"})
_VALID_LOG_LEVELS = frozenset({"DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"})


def _parse_bool(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    normalized = value.strip().lower()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off", ""}:
        return False
    raise ValueError(f"Invalid boolean environment value: {value!r}")


@dataclass(frozen=True)
class Settings:
    """Immutable, validated application settings."""

    app_env: str
    app_name: str
    log_level: str
    database_url: str
    payment_provider: str
    kyc_provider: str
    mock_webhook_secret: str | None
    cors_origins: tuple[str, ...]
    feature_wallet_to_salary_transfer: bool

    def __post_init__(self) -> None:
        if self.app_env not in _VALID_APP_ENVS:
            raise ValueError(
                f"APP_ENV must be one of {sorted(_VALID_APP_ENVS)}, got {self.app_env!r}"
            )
        if self.log_level not in _VALID_LOG_LEVELS:
            raise ValueError(
                f"LOG_LEVEL must be one of {sorted(_VALID_LOG_LEVELS)}, got {self.log_level!r}"
            )
        if not self.database_url.strip():
            raise ValueError("DATABASE_URL must not be empty.")
        if "*" in self.cors_origins:
            raise ValueError(
                "CORS_ORIGINS cannot contain '*' when credentialed requests are enabled."
            )

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def is_development(self) -> bool:
        return self.app_env == "development"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached, validated application settings."""
    raw_origins = os.getenv("CORS_ORIGINS", "http://localhost:5173")
    origins = tuple(o.strip() for o in raw_origins.split(",") if o.strip())

    raw_webhook_secret = os.getenv("MOCK_WEBHOOK_SECRET")
    webhook_secret = raw_webhook_secret.strip() if raw_webhook_secret else None

    return Settings(
        app_env=os.getenv("APP_ENV", "development").strip().lower(),
        app_name=os.getenv("APP_NAME", "PaySplit").strip() or "PaySplit",
        log_level=os.getenv("LOG_LEVEL", "INFO").strip().upper(),
        database_url=os.getenv(
            "DATABASE_URL",
            "postgresql+psycopg2://postgres:postgres@localhost:5432/paysplit",
        ).strip(),
        payment_provider=os.getenv("PAYMENT_PROVIDER", "mock").strip().lower(),
        kyc_provider=os.getenv("KYC_PROVIDER", "mock").strip().lower(),
        mock_webhook_secret=webhook_secret,
        cors_origins=origins,
        feature_wallet_to_salary_transfer=_parse_bool(
            os.getenv("FEATURE_WALLET_TO_SALARY_TRANSFER"),
            default=False,
        ),
    )
