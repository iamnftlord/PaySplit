"""FastAPI dependencies for authentication and email-verification enforcement."""

from __future__ import annotations

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.core.security import decode_access_token, decode_admin_access_token
from app.models.admin import AdminUser
from app.models.user import User
from app.services.kyc import get_or_none_kyc_record, is_kyc_fully_approved

_bearer_scheme = HTTPBearer(auto_error=False)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> User:
    """Authenticate the caller from a Bearer JWT access token."""
    unauthorized = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentication credentials are missing or invalid.",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise unauthorized

    try:
        user_id = decode_access_token(credentials.credentials, settings)
    except (jwt.PyJWTError, ValueError):
        raise unauthorized from None

    user = db.get(User, user_id)
    if user is None:
        raise unauthorized
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This PaySplit account has been closed.",
        )
    return user


def get_current_admin(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AdminUser:
    """Authenticate an administrator from a Bearer admin-scoped JWT; rejects customers."""
    unauthorized = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Admin authentication credentials are missing or invalid.",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise unauthorized

    try:
        admin_id = decode_admin_access_token(credentials.credentials, settings)
    except (jwt.PyJWTError, ValueError):
        raise unauthorized from None

    admin = db.get(AdminUser, admin_id)
    if admin is None:
        raise unauthorized
    if not admin.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This administrator account is disabled.",
        )
    return admin


def require_verified_email(
    current_user: User = Depends(get_current_user),
) -> User:
    """Block financial and profile-setup routes until the user's email is verified."""
    if not current_user.email_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Email verification is required before accessing this resource.",
        )
    return current_user


def require_kyc_approved(
    current_user: User = Depends(require_verified_email),
    db: Session = Depends(get_db),
) -> User:
    """Block restricted financial routes until profile setup and KYC are approved."""
    if not current_user.profile_completed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Profile setup is required before accessing this financial action. "
                "Please select your country and phone number first."
            ),
        )

    record = get_or_none_kyc_record(db, current_user)
    if not is_kyc_fully_approved(current_user, record):
        kyc_status = record.status if record is not None else "not_started"
        next_step = (
            record.next_action
            if record is not None and record.next_action
            else "Complete your identity verification (BVN or NIN) and biometric liveness check."
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"KYC approval is required before accessing this financial action "
                f"(current status: {kyc_status}). {next_step}"
            ),
        )

    return current_user
