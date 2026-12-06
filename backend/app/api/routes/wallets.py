"""Purpose Wallets REST API endpoints (FR-09, FR-10)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import require_verified_email
from app.core.database import get_db
from app.models.user import User
from app.schemas.wallet import (
    WalletCreateRequest,
    WalletDeleteResponse,
    WalletDetailResponse,
    WalletListResponse,
    WalletUpdateRequest,
)
from app.services.wallets import (
    WalletDeleteBlockedError,
    WalletNotFoundError,
    WalletOwnershipError,
    WalletValidationError,
    create_wallet,
    delete_wallet,
    get_wallet_detail,
    list_wallets,
    update_wallet,
)

router = APIRouter(prefix="/wallets", tags=["wallets"])


def _raise_wallet_http_error(exc: Exception) -> None:
    if isinstance(exc, WalletNotFoundError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    if isinstance(exc, WalletOwnershipError):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    if isinstance(exc, WalletDeleteBlockedError):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    if isinstance(exc, WalletValidationError):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    raise exc


@router.get(
    "",
    response_model=WalletListResponse,
    status_code=status.HTTP_200_OK,
)
def get_wallets_route(
    category: str | None = Query(default=None, max_length=32),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> WalletListResponse:
    """List Wallets owned by the authenticated user with ledger balances and totals."""
    try:
        return list_wallets(db, user=current_user, category=category)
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
) -> WalletDetailResponse:
    """Create a new Wallet starting at zero balance paired with a ledger account."""
    try:
        return create_wallet(
            db,
            user=current_user,
            name=payload.name,
            category=payload.category,
            target_amount_kobo=payload.target_amount_kobo,
            description=payload.description,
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
) -> WalletDetailResponse:
    """Return full Wallet detail, balance metrics, goal progress, and recent ledger activity."""
    try:
        return get_wallet_detail(db, user=current_user, wallet_id=wallet_id)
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
            target_amount_kobo=payload.target_amount_kobo,
            description=payload.description,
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
