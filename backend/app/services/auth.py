"""Authentication service: registration, email verification, and login."""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.rate_limit import resend_rate_limiter
from app.core.security import (
    create_access_token,
    generate_verification_code,
    hash_password,
    hash_verification_code,
    verify_code_hash,
    verify_dummy_password,
    verify_password,
)
from app.models.email_verification import EmailVerification
from app.models.user import User
from app.schemas.auth import LoginRequest, RegisterRequest
from app.services.email import (
    ConsoleEmailSender,
    EmailDeliveryError,
    EmailSender,
    TermiiEmailSender,
)

logger = logging.getLogger(__name__)

MAX_VERIFICATION_ATTEMPTS = 5
NEUTRAL_REGISTER_MESSAGE = (
    "Registration received. If this email is eligible, a verification code has been sent."
)
NEUTRAL_RESEND_MESSAGE = (
    "If this account exists and is awaiting verification, a new code has been sent."
)


class InvalidVerificationCodeError(Exception):
    """Raised when an email verification code is invalid, used, or expired."""


class InvalidCredentialsError(Exception):
    """Raised when login email or password is incorrect."""


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _issue_verification_code(
    db: Session,
    *,
    user: User,
    settings: Settings,
    email_sender: EmailSender,
    now: datetime,
) -> str:
    """Invalidate prior unused codes, persist a new hashed code, and send email."""
    db.execute(
        update(EmailVerification)
        .where(
            EmailVerification.user_id == user.id,
            EmailVerification.used_at.is_(None),
        )
        .values(used_at=now)
    )

    code = generate_verification_code()
    verification = EmailVerification(
        user_id=user.id,
        code_hash=hash_verification_code(user.id, code, settings.jwt_secret_key),
        expires_at=now + timedelta(minutes=settings.email_verification_expire_minutes),
    )
    db.add(verification)
    db.flush()

    try:
        email_sender.send_verification_email(
            to_email=user.email,
            first_name=user.first_name,
            code=code,
            expires_minutes=settings.email_verification_expire_minutes,
        )
    except EmailDeliveryError:
        db.rollback()
        raise

    db.commit()
    return code


def should_expose_mock_otp(settings: Settings, email_sender: EmailSender) -> bool:
    """Return True only when mock OTP preview is explicitly active on a non-live channel."""
    if not settings.mock_otp_preview_active:
        return False
    if isinstance(email_sender, ConsoleEmailSender):
        return True
    return isinstance(email_sender, TermiiEmailSender) and settings.termii_mode == "mock"


def register_user(
    db: Session,
    *,
    payload: RegisterRequest,
    settings: Settings,
    email_sender: EmailSender,
) -> tuple[str, str | None]:
    """Register a user safely without disclosing whether the email already exists."""
    now = datetime.now(UTC)
    existing = db.scalar(select(User).where(User.email == payload.email))
    if existing is not None:
        # Do not overwrite existing account data or leak account existence.
        logger.info("Duplicate registration attempt handled safely for user_id=%s", existing.id)
        return NEUTRAL_REGISTER_MESSAGE, None

    user = User(
        first_name=payload.first_name,
        last_name=payload.last_name,
        email=payload.email,
        password_hash=hash_password(payload.password),
        email_verified=False,
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        logger.info("Concurrent duplicate registration handled safely.")
        return NEUTRAL_REGISTER_MESSAGE, None

    code = _issue_verification_code(
        db,
        user=user,
        settings=settings,
        email_sender=email_sender,
        now=now,
    )
    resend_rate_limiter.record_only(f"resend:{payload.email}")
    exposed_code = code if should_expose_mock_otp(settings, email_sender) else None
    return NEUTRAL_REGISTER_MESSAGE, exposed_code


def verify_email_code(
    db: Session,
    *,
    email: str,
    code: str,
    settings: Settings,
) -> tuple[User, str, int]:
    """Verify a 6-digit code and return (user, access_token, expires_in_seconds)."""
    now = datetime.now(UTC)
    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        raise InvalidVerificationCodeError("Invalid or expired verification code.")

    record = db.scalar(
        select(EmailVerification)
        .where(
            EmailVerification.user_id == user.id,
            EmailVerification.used_at.is_(None),
        )
        .order_by(EmailVerification.created_at.desc())
        .limit(1)
    )
    if record is None:
        raise InvalidVerificationCodeError("Invalid or expired verification code.")

    if _as_utc(record.expires_at) <= now:
        record.used_at = now
        db.commit()
        raise InvalidVerificationCodeError("Invalid or expired verification code.")

    if record.attempts >= MAX_VERIFICATION_ATTEMPTS:
        record.used_at = now
        db.commit()
        raise InvalidVerificationCodeError("Invalid or expired verification code.")

    if not verify_code_hash(
        user.id,
        code,
        record.code_hash,
        settings.jwt_secret_key,
    ):
        record.attempts += 1
        if record.attempts >= MAX_VERIFICATION_ATTEMPTS:
            record.used_at = now
        db.commit()
        raise InvalidVerificationCodeError("Invalid or expired verification code.")

    record.used_at = now
    user.email_verified = True
    if user.email_verified_at is None:
        user.email_verified_at = now

    db.execute(
        update(EmailVerification)
        .where(
            EmailVerification.user_id == user.id,
            EmailVerification.id != record.id,
            EmailVerification.used_at.is_(None),
        )
        .values(used_at=now)
    )
    db.commit()
    db.refresh(user)

    token, expires_in = create_access_token(user.id, settings)
    return user, token, expires_in


def resend_verification_code(
    db: Session,
    *,
    email: str,
    settings: Settings,
    email_sender: EmailSender,
) -> tuple[str, str | None]:
    """Issue a new verification code subject to per-email cooldown and hourly limits."""
    # Rate-limit by normalized email regardless of account existence to avoid enumeration.
    resend_rate_limiter.check_and_record(
        f"resend:{email}",
        cooldown_seconds=settings.resend_verification_cooldown_seconds,
        max_per_hour=settings.resend_verification_max_per_hour,
    )

    user = db.scalar(select(User).where(User.email == email))
    if user is None or user.email_verified:
        return NEUTRAL_RESEND_MESSAGE, None

    code = _issue_verification_code(
        db,
        user=user,
        settings=settings,
        email_sender=email_sender,
        now=datetime.now(UTC),
    )
    exposed_code = code if should_expose_mock_otp(settings, email_sender) else None
    return NEUTRAL_RESEND_MESSAGE, exposed_code


def authenticate_user(
    db: Session,
    *,
    payload: LoginRequest,
    settings: Settings,
) -> tuple[User, str, int]:
    """Validate credentials and return (user, access_token, expires_in_seconds)."""
    user = db.scalar(select(User).where(User.email == payload.email))
    if user is None:
        verify_dummy_password(payload.password)
        raise InvalidCredentialsError("Invalid email or password.")

    if not verify_password(payload.password, user.password_hash):
        raise InvalidCredentialsError("Invalid email or password.")

    if not user.is_active:
        raise InvalidCredentialsError("This PaySplit account has been closed.")

    token, expires_in = create_access_token(user.id, settings)
    return user, token, expires_in
