"""Account Settings, Security Re-authentication, Notification Preferences, and Alerts API (FR-24, FR-25)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import require_verified_email
from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.models.user import User
from app.schemas.auth import MessageResponse
from app.schemas.settings import (
    AccountSettingsOverviewResponse,
    ChangePasswordRequest,
    CloseAccountRequest,
    MonthlySummaryDispatchRequest,
    MonthlySummaryDispatchResponse,
    NotificationFeedResponse,
    NotificationPreferencesRead,
    NotificationPreferencesUpdateRequest,
    ProfileUpdateSettingsRequest,
)
from app.services.email import EmailSender, get_email_sender
from app.services.notifications import (
    get_or_create_notification_preferences,
    list_notification_events,
    mark_notifications_read,
    send_monthly_split_summary,
    serialize_notification_preferences,
    update_notification_preferences,
)
from app.services.settings import (
    AccountClosureBlockedError,
    ReauthenticationRequiredError,
    SettingsValidationError,
    change_user_password,
    close_user_account,
    get_account_settings_overview,
    update_account_profile,
)

settings_router = APIRouter(prefix="/settings", tags=["settings"])
notifications_router = APIRouter(prefix="/notifications", tags=["notifications"])


def _raise_settings_http_error(exc: Exception) -> None:
    if isinstance(exc, ReauthenticationRequiredError):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    if isinstance(exc, AccountClosureBlockedError):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    if isinstance(exc, SettingsValidationError):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    raise exc


@settings_router.get(
    "/account",
    response_model=AccountSettingsOverviewResponse,
    status_code=status.HTTP_200_OK,
)
def get_settings_overview_route(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    settings: Settings = Depends(get_settings),
) -> AccountSettingsOverviewResponse:
    """Return user profile, KYC status, salary account, schedule, and closure guard."""
    return get_account_settings_overview(db, user=current_user, settings=settings)


@settings_router.put(
    "/profile",
    response_model=AccountSettingsOverviewResponse,
    status_code=status.HTTP_200_OK,
)
def update_profile_settings_route(
    payload: ProfileUpdateSettingsRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    settings: Settings = Depends(get_settings),
    email_sender: EmailSender = Depends(get_email_sender),
) -> AccountSettingsOverviewResponse:
    """Update profile info; require current password re-auth when changing phone or country."""
    fields_set = set(payload.model_fields_set)
    try:
        return update_account_profile(
            db,
            user=current_user,
            first_name=payload.first_name if "first_name" in fields_set else None,
            last_name=payload.last_name if "last_name" in fields_set else None,
            country=payload.country if "country" in fields_set else None,
            phone_number=payload.phone_number if "phone_number" in fields_set else None,
            expected_salary_day=payload.expected_salary_day,
            expected_salary_day_provided="expected_salary_day" in fields_set,
            employer_name=payload.employer_name,
            employer_name_provided="employer_name" in fields_set,
            monthly_salary_baseline_kobo=payload.monthly_salary_baseline_kobo,
            monthly_salary_baseline_provided="monthly_salary_baseline_kobo" in fields_set,
            salary_currency=payload.salary_currency,
            salary_currency_provided="salary_currency" in fields_set,
            profile_photo_data_url=payload.profile_photo_data_url,
            profile_photo_provided="profile_photo_data_url" in fields_set,
            current_password=payload.current_password,
            settings=settings,
            email_sender=email_sender,
        )
    except (ReauthenticationRequiredError, SettingsValidationError) as exc:
        _raise_settings_http_error(exc)
        raise  # pragma: no cover


@settings_router.post(
    "/security/change-password",
    response_model=MessageResponse,
    status_code=status.HTTP_200_OK,
)
def change_password_route(
    payload: ChangePasswordRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    email_sender: EmailSender = Depends(get_email_sender),
) -> MessageResponse:
    """Rotate user password after re-authenticating current password."""
    try:
        msg = change_user_password(
            db,
            user=current_user,
            current_password=payload.current_password,
            new_password=payload.new_password,
            confirm_password=payload.confirm_password,
            email_sender=email_sender,
        )
    except (ReauthenticationRequiredError, SettingsValidationError) as exc:
        _raise_settings_http_error(exc)
        raise  # pragma: no cover

    return MessageResponse(message=msg)


@settings_router.post(
    "/account/close",
    response_model=MessageResponse,
    status_code=status.HTTP_200_OK,
)
def close_account_route(
    payload: CloseAccountRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    email_sender: EmailSender = Depends(get_email_sender),
) -> MessageResponse:
    """Close customer account safely while preserving financial and audit records."""
    try:
        msg = close_user_account(
            db,
            user=current_user,
            current_password=payload.current_password,
            confirmation_text=payload.confirmation_text,
            email_sender=email_sender,
        )
    except (
        ReauthenticationRequiredError,
        AccountClosureBlockedError,
        SettingsValidationError,
    ) as exc:
        _raise_settings_http_error(exc)
        raise  # pragma: no cover

    return MessageResponse(message=msg)


@notifications_router.get(
    "/preferences",
    response_model=NotificationPreferencesRead,
    status_code=status.HTTP_200_OK,
)
def get_notification_preferences_route(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> NotificationPreferencesRead:
    """Return optional notification toggles alongside mandatory locked notices."""
    pref = get_or_create_notification_preferences(db, current_user.id)
    db.commit()
    return serialize_notification_preferences(pref)


@notifications_router.put(
    "/preferences",
    response_model=NotificationPreferencesRead,
    status_code=status.HTTP_200_OK,
)
def update_notification_preferences_route(
    payload: NotificationPreferencesUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> NotificationPreferencesRead:
    """Update optional email notification toggles without affecting financial execution."""
    return update_notification_preferences(
        db,
        user=current_user,
        email_salary_received=payload.email_salary_received,
        email_disbursement_receipt=payload.email_disbursement_receipt,
        email_failed_transfer_alert=payload.email_failed_transfer_alert,
        email_monthly_split_summary=payload.email_monthly_split_summary,
    )


@notifications_router.get(
    "",
    response_model=NotificationFeedResponse,
    status_code=status.HTTP_200_OK,
)
def list_notifications_route(
    limit: int = Query(default=30, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> NotificationFeedResponse:
    """List deduplicated notification events recorded for the authenticated user."""
    return list_notification_events(db, user_id=current_user.id, limit=limit)


@notifications_router.post(
    "/read",
    response_model=MessageResponse,
    status_code=status.HTTP_200_OK,
)
def mark_notifications_read_route(
    event_id: uuid.UUID | None = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> MessageResponse:
    """Mark one or all notifications for the user as read."""
    count = mark_notifications_read(db, user_id=current_user.id, event_id=event_id)
    return MessageResponse(message=f"Marked {count} notification(s) as read.")


@notifications_router.post(
    "/monthly-summary/send",
    response_model=MonthlySummaryDispatchResponse,
    status_code=status.HTTP_200_OK,
)
def send_monthly_summary_route(
    payload: MonthlySummaryDispatchRequest | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    email_sender: EmailSender = Depends(get_email_sender),
) -> MonthlySummaryDispatchResponse:
    """Compute and dispatch a deduplicated monthly split summary email for the period."""
    return send_monthly_split_summary(
        db,
        user=current_user,
        year=payload.year if payload else None,
        month=payload.month if payload else None,
        email_sender=email_sender,
    )
