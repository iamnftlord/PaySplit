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
_VALID_PAYMENT_PROVIDERS = frozenset({"mock", "paystack"})
_VALID_EMAIL_PROVIDERS = frozenset({"auto", "console", "smtp", "termii", "resend"})
_VALID_TERMII_MODES = frozenset({"mock", "live"})
_VALID_RESEND_MODES = frozenset({"mock", "live"})
_VALID_KYC_PROVIDERS = frozenset({"mock", "dojah"})
_VALID_DOJAH_MODES = frozenset({"mock", "sandbox", "live"})
_DEFAULT_DEV_JWT_SECRET = "dev-only-insecure-secret-change-me-32bytes"


def _parse_bool(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    normalized = value.strip().lower()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off", ""}:
        return False
    raise ValueError(f"Invalid boolean environment value: {value!r}")


def _parse_positive_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        parsed = int(raw.strip())
    except ValueError as exc:
        raise ValueError(f"{name} must be an integer, got {raw!r}") from exc
    if parsed <= 0:
        raise ValueError(f"{name} must be positive, got {parsed}")
    return parsed


def _optional_str(name: str) -> str | None:
    raw = os.getenv(name)
    if raw is None:
        return None
    cleaned = raw.strip()
    if not cleaned:
        return None
    # Treat unedited <placeholder> tokens from sample configs as unset.
    if cleaned.startswith("<") and cleaned.endswith(">"):
        return None
    return cleaned


@dataclass(frozen=True)
class Settings:
    """Immutable, validated application settings."""

    app_env: str
    app_name: str
    log_level: str
    database_url: str
    jwt_secret_key: str
    jwt_algorithm: str
    access_token_expire_minutes: int
    email_verification_expire_minutes: int
    resend_verification_cooldown_seconds: int
    resend_verification_max_per_hour: int
    payment_provider: str
    kyc_provider: str
    mock_webhook_secret: str | None
    cors_origins: tuple[str, ...]
    feature_wallet_to_salary_transfer: bool
    email_provider: str = "auto"
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: str | None = None
    smtp_from_email: str = "noreply@paysplit.local"
    smtp_from_name: str = "PaySplit"
    smtp_use_tls: bool = True
    smtp_use_ssl: bool = False
    smtp_timeout_seconds: int = 10
    termii_mode: str = "mock"
    termii_base_url: str = "https://api.ng.termii.com"
    termii_api_key: str | None = None
    termii_email_configuration_id: str = "mock-email-config-id"
    termii_sender_id: str = "PaySplit"
    termii_timeout_seconds: int = 10
    resend_mode: str = "mock"
    resend_base_url: str = "https://api.resend.com"
    resend_api_key: str | None = None
    resend_from_email: str = "onboarding@resend.dev"
    resend_from_name: str = "PaySplit"
    resend_timeout_seconds: int = 10
    dojah_mode: str = "sandbox"
    dojah_base_url: str = "https://sandbox.dojah.io"
    dojah_app_id: str | None = None
    dojah_secret_key: str | None = None
    dojah_webhook_secret: str | None = None
    dojah_timeout_seconds: int = 15
    dojah_liveness_threshold: float = 50.0
    paystack_base_url: str = "https://api.paystack.co"
    paystack_secret_key: str | None = None
    paystack_public_key: str | None = None
    paystack_preferred_bank: str = "wema-bank"
    paystack_timeout_seconds: int = 20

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
        if not self.jwt_secret_key.strip():
            raise ValueError("JWT_SECRET_KEY must not be empty.")
        if self.is_production and self.jwt_secret_key == _DEFAULT_DEV_JWT_SECRET:
            raise ValueError(
                "JWT_SECRET_KEY must be overridden from the dev default in production."
            )
        if self.is_production and len(self.jwt_secret_key) < 32:
            raise ValueError("JWT_SECRET_KEY must be at least 32 characters in production.")
        if "*" in self.cors_origins:
            raise ValueError(
                "CORS_ORIGINS cannot contain '*' when credentialed requests are enabled."
            )
        if self.email_provider not in _VALID_EMAIL_PROVIDERS:
            raise ValueError(
                f"EMAIL_PROVIDER must be one of {sorted(_VALID_EMAIL_PROVIDERS)}, "
                f"got {self.email_provider!r}"
            )
        if self.termii_mode not in _VALID_TERMII_MODES:
            raise ValueError(
                f"TERMII_MODE must be one of {sorted(_VALID_TERMII_MODES)}, "
                f"got {self.termii_mode!r}"
            )
        if self.resend_mode not in _VALID_RESEND_MODES:
            raise ValueError(
                f"RESEND_MODE must be one of {sorted(_VALID_RESEND_MODES)}, "
                f"got {self.resend_mode!r}"
            )
        if self.smtp_use_tls and self.smtp_use_ssl:
            raise ValueError("SMTP_USE_TLS and SMTP_USE_SSL cannot both be true.")
        if self.smtp_port < 1 or self.smtp_port > 65535:
            raise ValueError("SMTP_PORT must be between 1 and 65535.")
        if self.email_provider == "smtp" and not self.smtp_host:
            raise ValueError("SMTP_HOST is required when EMAIL_PROVIDER='smtp'.")
        if self.termii_mode == "live" and not self.termii_api_key:
            raise ValueError("TERMII_API_KEY is required when TERMII_MODE='live'.")
        if self.email_provider == "termii" and self.termii_mode == "live":
            if not self.termii_email_configuration_id.strip():
                raise ValueError(
                    "TERMII_EMAIL_CONFIGURATION_ID is required when TERMII_MODE='live'."
                )
        if self.resend_mode == "live" and not self.resend_api_key:
            raise ValueError("RESEND_API_KEY is required when RESEND_MODE='live'.")
        if self.email_provider == "resend" and self.resend_mode == "live":
            if not self.resend_from_email.strip():
                raise ValueError(
                    "RESEND_FROM_EMAIL is required when RESEND_MODE='live'."
                )
        if self.is_production and self.resolved_email_provider == "console":
            raise ValueError("Console email sender cannot be used in production.")
        if self.is_production and self.resolved_email_provider == "termii":
            if self.termii_mode != "live":
                raise ValueError("Mock Termii provider cannot be used in production.")
        if self.is_production and self.resolved_email_provider == "resend":
            if self.resend_mode != "live":
                raise ValueError("Mock Resend provider cannot be used in production.")
        if self.kyc_provider not in _VALID_KYC_PROVIDERS:
            raise ValueError(
                f"KYC_PROVIDER must be one of {sorted(_VALID_KYC_PROVIDERS)}, "
                f"got {self.kyc_provider!r}"
            )
        if self.dojah_mode not in _VALID_DOJAH_MODES:
            raise ValueError(
                f"DOJAH_MODE must be one of {sorted(_VALID_DOJAH_MODES)}, "
                f"got {self.dojah_mode!r}"
            )
        if (self.is_production or self.dojah_mode == "live") and self.kyc_provider == "dojah":
            if self.dojah_mode in {"sandbox", "live"} and (
                not self.dojah_app_id or not self.dojah_secret_key
            ):
                raise ValueError(
                    f"DOJAH_APP_ID and DOJAH_SECRET_KEY are required when DOJAH_MODE={self.dojah_mode!r}."
                )
        if self.is_production and self.kyc_provider == "dojah" and self.dojah_mode == "mock":
            raise ValueError("Mock Dojah KYC mode cannot be used in production.")
        if self.payment_provider not in _VALID_PAYMENT_PROVIDERS:
            raise ValueError(
                f"PAYMENT_PROVIDER must be one of {sorted(_VALID_PAYMENT_PROVIDERS)}, "
                f"got {self.payment_provider!r}"
            )
        if self.payment_provider == "paystack" and not self.paystack_secret_key:
            raise ValueError(
                "PAYSTACK_SECRET_KEY is required when PAYMENT_PROVIDER='paystack'."
            )
        if self.is_production and self.payment_provider == "mock":
            raise ValueError("Mock payment provider cannot be used in production.")

    @property
    def resolved_email_provider(self) -> str:
        if self.email_provider == "auto":
            if self.resend_api_key:
                return "resend"
            return "smtp" if self.smtp_host else "console"
        return self.email_provider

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

    smtp_username = _optional_str("SMTP_USERNAME")
    default_from = smtp_username or "noreply@paysplit.local"

    termii_sender_id = (
        os.getenv("TERMII_SENDER_ID", "PaySplit").strip() or "PaySplit"
    )
    resend_api_key = _optional_str("RESEND_API_KEY")
    default_resend_mode = "live" if resend_api_key else "mock"
    resend_mode = os.getenv("RESEND_MODE", default_resend_mode).strip().lower()
    dojah_mode = os.getenv("DOJAH_MODE", "sandbox").strip().lower()
    default_dojah_url = (
        "https://api.dojah.io"
        if dojah_mode == "live"
        else "https://sandbox.dojah.io"
    )
    raw_dojah_threshold = os.getenv("DOJAH_LIVENESS_THRESHOLD", "50.0").strip()
    try:
        dojah_liveness_threshold = float(raw_dojah_threshold)
    except ValueError as exc:
        raise ValueError(
            f"DOJAH_LIVENESS_THRESHOLD must be a number, got {raw_dojah_threshold!r}"
        ) from exc

    return Settings(
        app_env=os.getenv("APP_ENV", "development").strip().lower(),
        app_name=os.getenv("APP_NAME", "PaySplit").strip() or "PaySplit",
        log_level=os.getenv("LOG_LEVEL", "INFO").strip().upper(),
        database_url=os.getenv(
            "DATABASE_URL",
            "postgresql+psycopg2://postgres:postgres@localhost:5432/paysplit",
        ).strip(),
        jwt_secret_key=os.getenv("JWT_SECRET_KEY", _DEFAULT_DEV_JWT_SECRET).strip(),
        jwt_algorithm=os.getenv("JWT_ALGORITHM", "HS256").strip(),
        access_token_expire_minutes=_parse_positive_int(
            "ACCESS_TOKEN_EXPIRE_MINUTES", 60
        ),
        email_verification_expire_minutes=_parse_positive_int(
            "EMAIL_VERIFICATION_EXPIRE_MINUTES", 15
        ),
        resend_verification_cooldown_seconds=_parse_positive_int(
            "RESEND_VERIFICATION_COOLDOWN_SECONDS", 60
        ),
        resend_verification_max_per_hour=_parse_positive_int(
            "RESEND_VERIFICATION_MAX_PER_HOUR", 5
        ),
        payment_provider=os.getenv("PAYMENT_PROVIDER", "mock").strip().lower(),
        kyc_provider=os.getenv("KYC_PROVIDER", "mock").strip().lower(),
        mock_webhook_secret=_optional_str("MOCK_WEBHOOK_SECRET"),
        cors_origins=origins,
        feature_wallet_to_salary_transfer=_parse_bool(
            os.getenv("FEATURE_WALLET_TO_SALARY_TRANSFER"),
            default=False,
        ),
        email_provider=os.getenv("EMAIL_PROVIDER", "auto").strip().lower(),
        smtp_host=_optional_str("SMTP_HOST"),
        smtp_port=_parse_positive_int("SMTP_PORT", 587),
        smtp_username=smtp_username,
        smtp_password=_optional_str("SMTP_PASSWORD"),
        smtp_from_email=os.getenv("SMTP_FROM_EMAIL", default_from).strip()
        or default_from,
        smtp_from_name=os.getenv("SMTP_FROM_NAME", "PaySplit").strip() or "PaySplit",
        smtp_use_tls=_parse_bool(os.getenv("SMTP_USE_TLS"), default=True),
        smtp_use_ssl=_parse_bool(os.getenv("SMTP_USE_SSL"), default=False),
        smtp_timeout_seconds=_parse_positive_int("SMTP_TIMEOUT_SECONDS", 10),
        termii_mode=os.getenv("TERMII_MODE", "mock").strip().lower(),
        termii_base_url=os.getenv(
            "TERMII_BASE_URL", "https://api.ng.termii.com"
        ).strip().rstrip("/"),
        termii_api_key=_optional_str("TERMII_API_KEY"),
        termii_email_configuration_id=os.getenv(
            "TERMII_EMAIL_CONFIGURATION_ID", "mock-email-config-id"
        ).strip(),
        termii_sender_id=termii_sender_id,
        termii_timeout_seconds=_parse_positive_int("TERMII_TIMEOUT_SECONDS", 10),
        resend_mode=resend_mode,
        resend_base_url=os.getenv(
            "RESEND_BASE_URL", "https://api.resend.com"
        ).strip().rstrip("/"),
        resend_api_key=resend_api_key,
        resend_from_email=os.getenv(
            "RESEND_FROM_EMAIL", "onboarding@resend.dev"
        ).strip()
        or "onboarding@resend.dev",
        resend_from_name=os.getenv("RESEND_FROM_NAME", "PaySplit").strip() or "PaySplit",
        resend_timeout_seconds=_parse_positive_int("RESEND_TIMEOUT_SECONDS", 10),
        dojah_mode=dojah_mode,
        dojah_base_url=os.getenv("DOJAH_BASE_URL", default_dojah_url)
        .strip()
        .rstrip("/"),
        dojah_app_id=_optional_str("DOJAH_APP_ID"),
        dojah_secret_key=_optional_str("DOJAH_SECRET_KEY"),
        dojah_webhook_secret=_optional_str("DOJAH_WEBHOOK_SECRET"),
        dojah_timeout_seconds=_parse_positive_int("DOJAH_TIMEOUT_SECONDS", 15),
        dojah_liveness_threshold=dojah_liveness_threshold,
        paystack_base_url=os.getenv("PAYSTACK_BASE_URL", "https://api.paystack.co")
        .strip()
        .rstrip("/"),
        paystack_secret_key=_optional_str("PAYSTACK_SECRET_KEY"),
        paystack_public_key=_optional_str("PAYSTACK_PUBLIC_KEY"),
        paystack_preferred_bank=os.getenv("PAYSTACK_PREFERRED_BANK", "wema-bank").strip()
        or "wema-bank",
        paystack_timeout_seconds=_parse_positive_int("PAYSTACK_TIMEOUT_SECONDS", 20),
    )
