"""PaySplit Admin Portal REST API routes (FR-29 -> FR-33)."""

from __future__ import annotations

import uuid
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin
from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.models.admin import AdminUser
from app.providers import PaymentProvider, get_active_payment_provider
from app.schemas.admin import (
    AdminAuditLogListResponse,
    AdminChangePasswordRequest,
    AdminCustomerDetailResponse,
    AdminCustomerListResponse,
    AdminForgotPasswordRequest,
    AdminLoginRequest,
    AdminLoginResponse,
    AdminOverviewResponse,
    AdminPayinExecuteRequest,
    AdminPayinPreviewResponse,
    AdminPayinRunListResponse,
    AdminPayinRunRead,
    AdminProfileUpdateRequest,
    AdminPublic,
    AdminResetPasswordRequest,
    AdminSalaryTransactionDetailResponse,
    AdminSalaryTransactionListResponse,
)
from app.schemas.auth import MessageResponse
from app.services.admin import (
    AdminAuthError,
    AdminConflictError,
    AdminEnvironmentBlockedError,
    AdminNotFoundError,
    AdminReauthError,
    AdminValidationError,
    authenticate_admin,
    change_admin_password,
    execute_admin_payin,
    get_admin_overview,
    get_admin_payin_run_detail,
    get_admin_user_detail,
    get_platform_salary_transaction_detail,
    list_admin_audit_logs,
    list_admin_payin_runs,
    list_admin_users,
    list_platform_salary_transactions,
    preview_admin_payin,
    request_admin_password_reset,
    reset_admin_password,
    serialize_admin,
    update_admin_profile,
)
from app.services.email import EmailSender, get_email_sender

router = APIRouter(prefix="/admin", tags=["admin"])


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("X-Forwarded-For", "").strip()
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else None


def _raise_admin_http_error(exc: Exception) -> None:
    if isinstance(exc, AdminAuthError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc
    if isinstance(exc, (AdminReauthError, AdminEnvironmentBlockedError)):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    if isinstance(exc, AdminNotFoundError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    if isinstance(exc, AdminConflictError):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    if isinstance(exc, AdminValidationError):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    raise exc


@router.post(
    "/auth/login",
    response_model=AdminLoginResponse,
    status_code=status.HTTP_200_OK,
)
def admin_login_route(
    payload: AdminLoginRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AdminLoginResponse:
    """Authenticate an administrator using isolated admin credentials."""
    try:
        admin, token, expires_in = authenticate_admin(
            db,
            email=payload.email,
            password=payload.password,
            settings=settings,
            ip_address=_client_ip(request),
        )
    except AdminAuthError as exc:
        _raise_admin_http_error(exc)
        raise  # pragma: no cover

    return AdminLoginResponse(
        access_token=token,
        expires_in=expires_in,
        admin=serialize_admin(admin),
    )


@router.post(
    "/auth/forgot-password",
    response_model=MessageResponse,
    status_code=status.HTTP_200_OK,
)
def admin_forgot_password_route(
    payload: AdminForgotPasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    email_sender: EmailSender = Depends(get_email_sender),
) -> MessageResponse:
    """Request an admin password reset code."""
    msg = request_admin_password_reset(
        db,
        email=payload.email,
        settings=settings,
        email_sender=email_sender,
        ip_address=_client_ip(request),
    )
    return MessageResponse(message=msg)


@router.post(
    "/auth/reset-password",
    response_model=MessageResponse,
    status_code=status.HTTP_200_OK,
)
def admin_reset_password_route(
    payload: AdminResetPasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> MessageResponse:
    """Reset admin password using a valid 6-digit verification code."""
    try:
        msg = reset_admin_password(
            db,
            email=payload.email,
            code=payload.code,
            new_password=payload.new_password,
            settings=settings,
            ip_address=_client_ip(request),
        )
    except (AdminAuthError, AdminValidationError) as exc:
        _raise_admin_http_error(exc)
        raise  # pragma: no cover
    return MessageResponse(message=msg)


@router.get(
    "/auth/me",
    response_model=AdminPublic,
    status_code=status.HTTP_200_OK,
)
def admin_me_route(
    current_admin: AdminUser = Depends(get_current_admin),
) -> AdminPublic:
    """Return currently signed-in administrator profile."""
    return serialize_admin(current_admin)


@router.get(
    "/overview",
    response_model=AdminOverviewResponse,
    status_code=status.HTTP_200_OK,
)
def admin_overview_route(
    db: Session = Depends(get_db),
    current_admin: AdminUser = Depends(get_current_admin),
    settings: Settings = Depends(get_settings),
) -> AdminOverviewResponse:
    """Return platform overview metrics (14.3)."""
    _ = current_admin
    return get_admin_overview(db, settings=settings)


@router.get(
    "/users",
    response_model=AdminCustomerListResponse,
    status_code=status.HTTP_200_OK,
)
def admin_list_users_route(
    search: str | None = Query(default=None, max_length=120),
    verification_status: str | None = Query(default=None, max_length=24),
    eligible_only: bool = Query(default=False),
    db: Session = Depends(get_db),
    current_admin: AdminUser = Depends(get_current_admin),
) -> AdminCustomerListResponse:
    """Search and filter customer accounts with clear KYC/salary-account eligibility (14.4)."""
    _ = current_admin
    try:
        return list_admin_users(
            db,
            search=search,
            verification_status=verification_status,
            eligible_only=eligible_only,
        )
    except AdminValidationError as exc:
        _raise_admin_http_error(exc)
        raise  # pragma: no cover


@router.get(
    "/users/{user_id}",
    response_model=AdminCustomerDetailResponse,
    status_code=status.HTTP_200_OK,
)
def admin_user_detail_route(
    user_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_admin: AdminUser = Depends(get_current_admin),
    settings: Settings = Depends(get_settings),
) -> AdminCustomerDetailResponse:
    """Inspect a customer's profile, masked destinations, rules, transactions, and executions."""
    _ = current_admin
    try:
        return get_admin_user_detail(db, user_id=user_id, settings=settings)
    except AdminNotFoundError as exc:
        _raise_admin_http_error(exc)
        raise  # pragma: no cover


@router.get(
    "/transactions",
    response_model=AdminSalaryTransactionListResponse,
    status_code=status.HTTP_200_OK,
)
def admin_list_salary_transactions_route(
    user_id: uuid.UUID | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status", max_length=24),
    search: str | None = Query(default=None, max_length=120),
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    include_admin_tests: bool = Query(default=True),
    limit: int = Query(default=100, ge=1, le=200),
    db: Session = Depends(get_db),
    current_admin: AdminUser = Depends(get_current_admin),
) -> AdminSalaryTransactionListResponse:
    """List platform-wide salary transactions with user, date, status, and search filters (14.7)."""
    _ = current_admin
    try:
        return list_platform_salary_transactions(
            db,
            user_id=user_id,
            status_filter=status_filter,
            search=search,
            start_date=start_date,
            end_date=end_date,
            include_admin_tests=include_admin_tests,
            limit=limit,
        )
    except AdminValidationError as exc:
        _raise_admin_http_error(exc)
        raise  # pragma: no cover


@router.get(
    "/transactions/{payment_id}",
    response_model=AdminSalaryTransactionDetailResponse,
    status_code=status.HTTP_200_OK,
)
def admin_salary_transaction_detail_route(
    payment_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_admin: AdminUser = Depends(get_current_admin),
) -> AdminSalaryTransactionDetailResponse:
    """Inspect a platform salary payment alongside its split execution items."""
    _ = current_admin
    try:
        return get_platform_salary_transaction_detail(db, payment_id=payment_id)
    except AdminNotFoundError as exc:
        _raise_admin_http_error(exc)
        raise  # pragma: no cover


@router.get(
    "/pay-in/eligible-users/{user_id}/preview",
    response_model=AdminPayinPreviewResponse,
    status_code=status.HTTP_200_OK,
)
def admin_preview_payin_route(
    user_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_admin: AdminUser = Depends(get_current_admin),
    settings: Settings = Depends(get_settings),
) -> AdminPayinPreviewResponse:
    """Preview an eligible user's provisioned salary account and active rules before pay-in test."""
    _ = current_admin
    try:
        return preview_admin_payin(db, user_id=user_id, settings=settings)
    except (AdminNotFoundError, AdminConflictError) as exc:
        _raise_admin_http_error(exc)
        raise  # pragma: no cover


@router.post(
    "/pay-in/execute",
    response_model=AdminPayinRunRead,
    status_code=status.HTTP_200_OK,
)
def admin_execute_payin_route(
    payload: AdminPayinExecuteRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_admin: AdminUser = Depends(get_current_admin),
    settings: Settings = Depends(get_settings),
    payment_provider: PaymentProvider = Depends(get_active_payment_provider),
    email_sender: EmailSender = Depends(get_email_sender),
) -> AdminPayinRunRead:
    """Trigger an isolated pay-in test exercising the provider event & split engine flow."""
    try:
        return execute_admin_payin(
            db,
            admin=current_admin,
            user_id=payload.user_id,
            amount_kobo=payload.amount_kobo,
            simulated_status=payload.simulated_status,
            sender_name=payload.sender_name,
            narration=payload.narration,
            settings=settings,
            payment_provider=payment_provider,
            email_sender=email_sender,
            ip_address=_client_ip(request),
        )
    except (
        AdminNotFoundError,
        AdminConflictError,
        AdminEnvironmentBlockedError,
    ) as exc:
        _raise_admin_http_error(exc)
        raise  # pragma: no cover


@router.get(
    "/pay-in/runs",
    response_model=AdminPayinRunListResponse,
    status_code=status.HTTP_200_OK,
)
def admin_list_payin_runs_route(
    user_id: uuid.UUID | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_admin: AdminUser = Depends(get_current_admin),
) -> AdminPayinRunListResponse:
    """List admin-initiated salary pay-in runs and outcomes (14.6)."""
    _ = current_admin
    return list_admin_payin_runs(db, user_id=user_id, limit=limit)


@router.get(
    "/pay-in/runs/{run_id}",
    response_model=AdminPayinRunRead,
    status_code=status.HTTP_200_OK,
)
def admin_payin_run_detail_route(
    run_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_admin: AdminUser = Depends(get_current_admin),
) -> AdminPayinRunRead:
    """Return full details for one admin-initiated salary pay-in run."""
    _ = current_admin
    try:
        return get_admin_payin_run_detail(db, run_id=run_id)
    except AdminNotFoundError as exc:
        _raise_admin_http_error(exc)
        raise  # pragma: no cover


@router.get(
    "/audit-logs",
    response_model=AdminAuditLogListResponse,
    status_code=status.HTTP_200_OK,
)
def admin_audit_logs_route(
    action: str | None = Query(default=None, max_length=64),
    limit: int = Query(default=100, ge=1, le=250),
    db: Session = Depends(get_db),
    current_admin: AdminUser = Depends(get_current_admin),
) -> AdminAuditLogListResponse:
    """Query admin sign-ins and sensitive administrative action logs (14.2)."""
    _ = current_admin
    return list_admin_audit_logs(db, action=action, limit=limit)


@router.get(
    "/settings/profile",
    response_model=AdminPublic,
    status_code=status.HTTP_200_OK,
)
def admin_get_settings_profile_route(
    current_admin: AdminUser = Depends(get_current_admin),
) -> AdminPublic:
    return serialize_admin(current_admin)


@router.put(
    "/settings/profile",
    response_model=AdminPublic,
    status_code=status.HTTP_200_OK,
)
def admin_update_settings_profile_route(
    payload: AdminProfileUpdateRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_admin: AdminUser = Depends(get_current_admin),
) -> AdminPublic:
    """Update administrator first name, last name, and phone number (14.8, FR-33)."""
    try:
        return update_admin_profile(
            db,
            admin=current_admin,
            first_name=payload.first_name,
            last_name=payload.last_name,
            phone_number=payload.phone_number,
            current_password=payload.current_password,
            ip_address=_client_ip(request),
        )
    except AdminReauthError as exc:
        _raise_admin_http_error(exc)
        raise  # pragma: no cover


@router.post(
    "/settings/change-password",
    response_model=MessageResponse,
    status_code=status.HTTP_200_OK,
)
def admin_change_password_route(
    payload: AdminChangePasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_admin: AdminUser = Depends(get_current_admin),
) -> MessageResponse:
    """Rotate administrator password after verifying current password (FR-33)."""
    try:
        msg = change_admin_password(
            db,
            admin=current_admin,
            current_password=payload.current_password,
            new_password=payload.new_password,
            confirm_password=payload.confirm_password,
            ip_address=_client_ip(request),
        )
    except (AdminReauthError, AdminValidationError) as exc:
        _raise_admin_http_error(exc)
        raise  # pragma: no cover

    return MessageResponse(message=msg)
