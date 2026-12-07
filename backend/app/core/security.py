"""Cryptographic helpers: password hashing, verification codes, and JWT tokens."""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import uuid
from datetime import UTC, datetime, timedelta

import jwt
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher

from app.core.config import Settings

_password_hash = PasswordHash((Argon2Hasher(),))
# Precomputed dummy hash used to equalize login response timing when a user is not found.
_DUMMY_PASSWORD_HASH = _password_hash.hash("PaySplitDummy!2026")

_UPPER_RE = re.compile(r"[A-Z]")
_LOWER_RE = re.compile(r"[a-z]")
_DIGIT_RE = re.compile(r"\d")
_SPECIAL_RE = re.compile(r"[^A-Za-z0-9\s]")

PASSWORD_POLICY_DESCRIPTION = (
    "Password must be 8–128 characters and include uppercase, lowercase, "
    "a number, and a special character."
)


def validate_password_strength(password: str) -> list[str]:
    """Return a list of password rule violations, or an empty list if valid."""
    errors: list[str] = []
    if len(password) < 8 or len(password) > 128:
        errors.append("Password must be between 8 and 128 characters long.")
    if not _UPPER_RE.search(password):
        errors.append("Password must contain at least one uppercase letter.")
    if not _LOWER_RE.search(password):
        errors.append("Password must contain at least one lowercase letter.")
    if not _DIGIT_RE.search(password):
        errors.append("Password must contain at least one number.")
    if not _SPECIAL_RE.search(password):
        errors.append("Password must contain at least one special character.")
    return errors


def hash_password(password: str) -> str:
    """Hash a plaintext password using Argon2id."""
    return _password_hash.hash(password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    """Verify a plaintext password against a stored Argon2id hash."""
    return _password_hash.verify(plain_password, password_hash)


def verify_dummy_password(plain_password: str) -> None:
    """Perform a dummy Argon2 verification to mitigate timing user-enumeration."""
    _password_hash.verify(plain_password, _DUMMY_PASSWORD_HASH)


def generate_verification_code() -> str:
    """Generate a cryptographically random 6-digit email verification code."""
    return f"{secrets.randbelow(1_000_000):06d}"


def hash_verification_code(user_id: uuid.UUID, code: str, secret_key: str) -> str:
    """Compute an HMAC-SHA256 digest bound to the user ID and verification code."""
    message = f"{user_id}:{code.strip()}".encode("utf-8")
    return hmac.new(
        secret_key.encode("utf-8"),
        message,
        hashlib.sha256,
    ).hexdigest()


def verify_code_hash(
    user_id: uuid.UUID,
    code: str,
    expected_hash: str,
    secret_key: str,
) -> bool:
    """Compare a submitted verification code against its stored HMAC digest."""
    candidate = hash_verification_code(user_id, code, secret_key)
    return hmac.compare_digest(candidate, expected_hash)


def create_access_token(user_id: uuid.UUID, settings: Settings) -> tuple[str, int]:
    """Create a signed JWT access token and return (token, expires_in_seconds)."""
    now = datetime.now(UTC)
    expires_delta = timedelta(minutes=settings.access_token_expire_minutes)
    expires_at = now + expires_delta

    payload = {
        "sub": str(user_id),
        "type": "access",
        "jti": str(uuid.uuid4()),
        "iat": now,
        "exp": expires_at,
    }
    token = jwt.encode(
        payload,
        settings.jwt_secret_key,
        algorithm=settings.jwt_algorithm,
    )
    return token, int(expires_delta.total_seconds())


def decode_access_token(token: str, settings: Settings) -> uuid.UUID:
    """Decode and validate an access JWT, returning the subject UUID."""
    payload = jwt.decode(
        token,
        settings.jwt_secret_key,
        algorithms=[settings.jwt_algorithm],
        options={"require": ["sub", "exp", "iat", "type"]},
    )
    if payload.get("type") != "access":
        raise jwt.InvalidTokenError("Unexpected token type.")
    return uuid.UUID(str(payload["sub"]))


def create_admin_access_token(
    admin_id: uuid.UUID,
    role: str,
    settings: Settings,
) -> tuple[str, int]:
    """Create a signed admin-scoped JWT strictly separate from customer tokens."""
    now = datetime.now(UTC)
    expires_delta = timedelta(minutes=settings.access_token_expire_minutes)
    expires_at = now + expires_delta

    payload = {
        "sub": str(admin_id),
        "type": "admin_access",
        "role": role,
        "jti": str(uuid.uuid4()),
        "iat": now,
        "exp": expires_at,
    }
    token = jwt.encode(
        payload,
        settings.jwt_secret_key,
        algorithm=settings.jwt_algorithm,
    )
    return token, int(expires_delta.total_seconds())


def decode_admin_access_token(token: str, settings: Settings) -> uuid.UUID:
    """Decode and validate an admin-only JWT; rejects customer access tokens."""
    payload = jwt.decode(
        token,
        settings.jwt_secret_key,
        algorithms=[settings.jwt_algorithm],
        options={"require": ["sub", "exp", "iat", "type", "role"]},
    )
    if payload.get("type") != "admin_access":
        raise jwt.InvalidTokenError("Unexpected token type for admin access.")
    return uuid.UUID(str(payload["sub"]))
