"""Purpose Wallets REST API endpoints (FR-09, FR-10)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import require_verified_email
from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.models.user import User
from app.providers import PaymentProvider, get_active_payment_provider
from app.schemas.wallet import (
    WalletCreateRequest,
    WalletDeleteResponse,
    WalletDetailResponse,
    WalletListResponse,
    WalletMoveToSalaryPreviewResponse,
    WalletMoveToSalaryRequest,
    WalletMoveToSalaryResponse,
    WalletUpdateRequest,
)
from app.services.wallets import (
    WalletDeleteBlockedError,
    WalletMoveConflictError,
    WalletMoveForbiddenError,
    WalletMoveUnsupportedError,
    WalletNotFoundError,
    WalletOwnershipError,
    WalletValidationError,
    create_wallet,
    delete_wallet,
    get_wallet_detail,
    list_wallets,
    move_wallet_to_salary,
    preview_wallet_move_to_salary,
    update_wallet,
)

router = APIRouter(prefix="/wallets", tags=["wallets"])


def _raise_wallet_http_error(exc: Exception) -> None:
    if isinstance(exc, WalletNotFoundError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    if isinstance(exc, (WalletOwnershipError, WalletMoveUnsupportedError, WalletMoveForbiddenError)):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    if isinstance(exc, (WalletDeleteBlockedError, WalletMoveConflictError)):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    if isinstance(exc, WalletValidationError):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    raise exc


def _is_move_to_salary_supported(settings: Settings, provider: PaymentProvider) -> bool:
    return bool(
        settings.feature_wallet_to_salary_transfer
        and provider.supports_wallet_to_salary_transfer
    )


@router.get(
    "",
    response_model=WalletListResponse,
    status_code=status.HTTP_200_OK,
)
def get_wallets_route(
    category: str | None = Query(default=None, max_length=32),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    settings: Settings = Depends(get_settings),
    provider: PaymentProvider = Depends(get_active_payment_provider),
) -> WalletListResponse:
    """List Wallets owned by the authenticated user with ledger balances and totals."""
    try:
        return list_wallets(
            db,
            user=current_user,
            category=category,
            move_to_salary_supported=_is_move_to_salary_supported(settings, provider),
        )
    except WalletValidationError as exc:
        _raise_wallet_http_error(exc)
        raise  # pragma: no cover


@router.post(
    "",
    response_model=WalletDetailResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_wallet_route(
    payload: WalletCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    settings: Settings = Depends(get_settings),
    provider: PaymentProvider = Depends(get_active_payment_provider),
) -> WalletDetailResponse:
    """Create a new Wallet starting at zero balance paired with a ledger account."""
    try:
        return create_wallet(
            db,
            user=current_user,
            name=payload.name,
            category=payload.category,
            accent_color=payload.accent_color,
            target_amount_kobo=payload.target_amount_kobo,
            description=payload.description,
            move_to_salary_supported=_is_move_to_salary_supported(settings, provider),
        )
    except WalletValidationError as exc:
        _raise_wallet_http_error(exc)
        raise  # pragma: no cover


@router.get(
    "/{wallet_id}",
    response_model=WalletDetailResponse,
    status_code=status.HTTP_200_OK,
)
def get_wallet_detail_route(
    wallet_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    settings: Settings = Depends(get_settings),
    provider: PaymentProvider = Depends(get_active_payment_provider),
) -> WalletDetailResponse:
    """Return full Wallet detail, balance metrics, goal progress, and recent ledger activity."""
    try:
        return get_wallet_detail(
            db,
            user=current_user,
            wallet_id=wallet_id,
            move_to_salary_supported=_is_move_to_salary_supported(settings, provider),
        )
    except (WalletNotFoundError, WalletOwnershipError) as exc:
        _raise_wallet_http_error(exc)
        raise  # pragma: no cover


@router.put(
    "/{wallet_id}",
    response_model=WalletDetailResponse,
    status_code=status.HTTP_200_OK,
)
def update_wallet_route(
    wallet_id: uuid.UUID,
    payload: WalletUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    settings: Settings = Depends(get_settings),
    provider: PaymentProvider = Depends(get_active_payment_provider),
) -> WalletDetailResponse:
    """Edit a Wallet's name, category, description, or optional target (set/edit/remove)."""
    try:
        return update_wallet(
            db,
            user=current_user,
            wallet_id=wallet_id,
            fields_set=set(payload.model_fields_set),
            name=payload.name,
            category=payload.category,
            accent_color=payload.accent_color,
            target_amount_kobo=payload.target_amount_kobo,
            description=payload.description,
            move_to_salary_supported=_is_move_to_salary_supported(settings, provider),
        )
    except (
        WalletNotFoundError,
        WalletOwnershipError,
        WalletValidationError,
    ) as exc:
        _raise_wallet_http_error(exc)
        raise  # pragma: no cover


@router.delete(
    "/{wallet_id}",
    response_model=WalletDeleteResponse,
    status_code=status.HTTP_200_OK,
)
def delete_wallet_route(
    wallet_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> WalletDeleteResponse:
    """Delete a zero-balance Wallet without pending transactions."""
    try:
        delete_wallet(db, user=current_user, wallet_id=wallet_id)
    except (
        WalletNotFoundError,
        WalletOwnershipError,
        WalletDeleteBlockedError,
    ) as exc:
        _raise_wallet_http_error(exc)
        raise  # pragma: no cover

    return WalletDeleteResponse(
        deleted=True,
        wallet_id=wallet_id,
        message="Wallet deleted successfully.",
    )


@router.get(
    "/{wallet_id}/move-to-salary/preview",
    response_model=WalletMoveToSalaryPreviewResponse,
    status_code=status.HTTP_200_OK,
)
def preview_wallet_move_to_salary_route(
    wallet_id: uuid.UUID,
    amount_kobo: int | None = Query(default=None, gt=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    settings: Settings = Depends(get_settings),
    provider: PaymentProvider = Depends(get_active_payment_provider),
) -> WalletMoveToSalaryPreviewResponse:
    """Return confirmation data (source, destination, fees) for moving Wallet funds back to Salary Account."""
    try:
        return preview_wallet_move_to_salary(
            db,
            user=current_user,
            wallet_id=wallet_id,
            amount_kobo=amount_kobo,
            move_to_salary_supported=_is_move_to_salary_supported(settings, provider),
        )
    except (
        WalletNotFoundError,
        WalletOwnershipError,
        WalletMoveUnsupportedError,
        WalletValidationError,
    ) as exc:
        _raise_wallet_http_error(exc)
        raise  # pragma: no cover


@router.post(
    "/{wallet_id}/move-to-salary",
    response_model=WalletMoveToSalaryResponse,
    status_code=status.HTTP_200_OK,
)
def move_wallet_to_salary_route(
    wallet_id: uuid.UUID,
    payload: WalletMoveToSalaryRequest,
    idempotency_key_header: str | None = Header(default=None, alias="Idempotency-Key"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    settings: Settings = Depends(get_settings),
    provider: PaymentProvider = Depends(get_active_payment_provider),
) -> WalletMoveToSalaryResponse:
    """Execute an internal idempotent movement from a Wallet back to the Salary Account (FR-11)."""
    header_key = (
        idempotency_key_header.strip() if idempotency_key_header else None
    )
    body_key = payload.idempotency_key
    if body_key and header_key and body_key != header_key:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Conflicting idempotency_key between request body and Idempotency-Key header.",
        )
    resolved_idem_key = body_key or header_key
    if not resolved_idem_key:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="An idempotency_key (in request body or Idempotency-Key header) is required.",
        )

    try:
        return move_wallet_to_salary(
            db,
            user=current_user,
            wallet_id=wallet_id,
            amount_kobo=payload.amount_kobo,
            idempotency_key=resolved_idem_key,
            note=payload.note,
            move_to_salary_supported=_is_move_to_salary_supported(settings, provider),
        )
    except (
        WalletNotFoundError,
        WalletOwnershipError,
        WalletMoveUnsupportedError,
        WalletMoveForbiddenError,
        WalletMoveConflictError,
        WalletValidationError,
    ) as exc:
        _raise_wallet_http_error(exc)
        raise  # pragma: no cover
