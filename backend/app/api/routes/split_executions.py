"""Split Execution Engine REST API endpoints: Manual Run Now, Reconciliation & Retries (FR-18, FR-19)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import require_kyc_approved, require_verified_email
from app.core.database import get_db
from app.models.user import User
from app.providers import PaymentProvider, get_active_payment_provider
from app.services.email import EmailSender, get_email_sender
from app.schemas.split_execution import (
    RunNowConfirmRequest,
    RunNowConfirmResponse,
    RunNowPreviewResponse,
    SplitExecutionListResponse,
    SplitExecutionRead,
)
from app.services.split_engine import (
    SplitExecutionConflictError,
    SplitExecutionNotFoundError,
    SplitExecutionOwnershipError,
    SplitExecutionPreconditionError,
    SplitExecutionValidationError,
    confirm_manual_split,
    get_split_execution_detail,
    list_split_executions,
    preview_manual_split,
    reconcile_split_execution,
    retry_split_execution_item,
)

router = APIRouter(prefix="/split-executions", tags=["split-executions"])


def _raise_execution_http_error(exc: Exception) -> None:
    if isinstance(exc, SplitExecutionNotFoundError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    if isinstance(exc, (SplitExecutionOwnershipError, SplitExecutionPreconditionError)):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    if isinstance(exc, SplitExecutionConflictError):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    if isinstance(exc, SplitExecutionValidationError):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    raise exc


@router.get(
    "",
    response_model=SplitExecutionListResponse,
    status_code=status.HTTP_200_OK,
)
def list_split_executions_route(
    limit: int = Query(default=25, ge=1, le=100),
    status_filter: str | None = Query(default=None, alias="status", max_length=32),
    trigger_type: str | None = Query(default=None, max_length=16),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> SplitExecutionListResponse:
    """List automatic and manual split executions for the authenticated user."""
    try:
        return list_split_executions(
            db,
            user=current_user,
            limit=limit,
            status_filter=status_filter,
            trigger_filter=trigger_type,
        )
    except SplitExecutionValidationError as exc:
        _raise_execution_http_error(exc)
        raise  # pragma: no cover


@router.get(
    "/run-now/preview",
    response_model=RunNowPreviewResponse,
    status_code=status.HTTP_200_OK,
)
def preview_run_now_route(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> RunNowPreviewResponse:
    """Preview eligible manual Run Now allocations against unallocated salary balance."""
    return preview_manual_split(db, user=current_user)


@router.post(
    "/run-now/confirm",
    response_model=RunNowConfirmResponse,
    status_code=status.HTTP_200_OK,
)
def confirm_run_now_route(
    payload: RunNowConfirmRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_kyc_approved),
    payment_provider: PaymentProvider = Depends(get_active_payment_provider),
    email_sender: EmailSender = Depends(get_email_sender),
) -> RunNowConfirmResponse:
    """Confirm and execute manual Run Now idempotently on eligible salary balance."""
    try:
        return confirm_manual_split(
            db,
            user=current_user,
            idempotency_key=payload.idempotency_key,
            payment_provider=payment_provider,
            email_sender=email_sender,
        )
    except (
        SplitExecutionPreconditionError,
        SplitExecutionConflictError,
    ) as exc:
        _raise_execution_http_error(exc)
        raise  # pragma: no cover


@router.get(
    "/{execution_id}",
    response_model=SplitExecutionRead,
    status_code=status.HTTP_200_OK,
)
def get_split_execution_detail_route(
    execution_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> SplitExecutionRead:
    """Return full itemized breakdown for one split execution."""
    try:
        return get_split_execution_detail(
            db, user=current_user, execution_id=execution_id
        )
    except (SplitExecutionNotFoundError, SplitExecutionOwnershipError) as exc:
        _raise_execution_http_error(exc)
        raise  # pragma: no cover


@router.post(
    "/{execution_id}/reconcile",
    response_model=SplitExecutionRead,
    status_code=status.HTTP_200_OK,
)
def reconcile_split_execution_route(
    execution_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_kyc_approved),
    payment_provider: PaymentProvider = Depends(get_active_payment_provider),
    email_sender: EmailSender = Depends(get_email_sender),
) -> SplitExecutionRead:
    """Reconcile pending/uncertain beneficiary transfers before freeing holds or retrying."""
    try:
        return reconcile_split_execution(
            db,
            user=current_user,
            execution_id=execution_id,
            payment_provider=payment_provider,
            email_sender=email_sender,
        )
    except (
        SplitExecutionNotFoundError,
        SplitExecutionOwnershipError,
        SplitExecutionPreconditionError,
    ) as exc:
        _raise_execution_http_error(exc)
        raise  # pragma: no cover


@router.post(
    "/items/{item_id}/retry",
    response_model=SplitExecutionRead,
    status_code=status.HTTP_200_OK,
)
def retry_split_execution_item_route(
    item_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_kyc_approved),
    payment_provider: PaymentProvider = Depends(get_active_payment_provider),
    email_sender: EmailSender = Depends(get_email_sender),
) -> SplitExecutionRead:
    """Retry a failed beneficiary transfer (reconciles pending state first; blocks if still pending)."""
    try:
        return retry_split_execution_item(
            db,
            user=current_user,
            item_id=item_id,
            payment_provider=payment_provider,
            email_sender=email_sender,
        )
    except (
        SplitExecutionNotFoundError,
        SplitExecutionOwnershipError,
        SplitExecutionPreconditionError,
        SplitExecutionConflictError,
    ) as exc:
        _raise_execution_http_error(exc)
        raise  # pragma: no cover
