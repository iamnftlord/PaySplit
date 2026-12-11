"""Authentication API endpoints: register, verify email, resend, login, and me."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.core.rate_limit import RateLimitExceededError
from app.models.user import User
from app.schemas.auth import (
    LoginRequest,
    LoginResponse,
    MessageResponse,
    RegisterRequest,
    ResendVerificationRequest,
    UserPublic,
    VerifyEmailRequest,
    VerifyEmailResponse,
)
from app.services.auth import (
    InvalidCredentialsError,
    InvalidVerificationCodeError,
    authenticate_user,
    register_user,
    resend_verification_code,
    verify_email_code,
)
from app.services.email import EmailDeliveryError, EmailSender, get_email_sender

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post(
    "/register",
    response_model=MessageResponse,
    response_model_exclude_none=True,
    status_code=status.HTTP_202_ACCEPTED,
)
def register(
    payload: RegisterRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    email_sender: EmailSender = Depends(get_email_sender),
) -> MessageResponse:
    """Register a new account without revealing duplicate email existence."""
    try:
        message, dev_code = register_user(
            db,
            payload=payload,
            settings=settings,
            email_sender=email_sender,
        )
    except EmailDeliveryError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    return MessageResponse(message=message, dev_verification_code=dev_code)


@router.post(
    "/verify-email",
    response_model=VerifyEmailResponse,
    status_code=status.HTTP_200_OK,
)
def verify_email(
    payload: VerifyEmailRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> VerifyEmailResponse:
    """Verify a user's email address with a valid 6-digit code and issue a session token."""
    try:
        user, token, expires_in = verify_email_code(
            db,
            email=payload.email,
            code=payload.code,
            settings=settings,
        )
    except InvalidVerificationCodeError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    return VerifyEmailResponse(
        message="Email verified successfully. Welcome to PaySplit.",
        access_token=token,
        expires_in=expires_in,
        user=UserPublic.model_validate(user),
    )


@router.post(
    "/resend-verification",
    response_model=MessageResponse,
    response_model_exclude_none=True,
    status_code=status.HTTP_200_OK,
)
def resend_verification(
    payload: ResendVerificationRequest,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    email_sender: EmailSender = Depends(get_email_sender),
) -> MessageResponse:
    """Resend an email verification code subject to rate limits."""
    try:
        message, dev_code = resend_verification_code(
            db,
            email=payload.email,
            settings=settings,
            email_sender=email_sender,
        )
    except RateLimitExceededError as exc:
        response.headers["Retry-After"] = str(exc.retry_after_seconds)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(exc),
            headers={"Retry-After": str(exc.retry_after_seconds)},
        ) from exc
    except EmailDeliveryError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    return MessageResponse(message=message, dev_verification_code=dev_code)


@router.post(
    "/login",
    response_model=LoginResponse,
    status_code=status.HTTP_200_OK,
)
def login(
    payload: LoginRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> LoginResponse:
    """Authenticate a user and issue a Bearer access token."""
    try:
        user, token, expires_in = authenticate_user(
            db,
            payload=payload,
            settings=settings,
        )
    except InvalidCredentialsError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    return LoginResponse(
        access_token=token,
        expires_in=expires_in,
        user=UserPublic.model_validate(user),
    )


@router.get(
    "/me",
    response_model=UserPublic,
    status_code=status.HTTP_200_OK,
)
def get_me(current_user: User = Depends(get_current_user)) -> UserPublic:
    """Return the authenticated user's profile summary."""
    return UserPublic.model_validate(current_user)
