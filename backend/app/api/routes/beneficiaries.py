"""Banks directory and Beneficiary management REST API routes (FR-12, FR-13)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import require_verified_email
from app.core.database import get_db
from app.models.user import User
from app.providers import PaymentProvider, get_active_payment_provider
from app.schemas.beneficiary import (
    BankListResponse,
    BeneficiaryCreateRequest,
    BeneficiaryDeleteResponse,
    BeneficiaryDetailResponse,
    BeneficiaryListResponse,
    BeneficiaryLookupRequest,
    BeneficiaryLookupResponse,
    BeneficiaryUpdateRequest,
)
from app.services.beneficiaries import (
    BeneficiaryNotFoundError,
    BeneficiaryOwnershipError,
    BeneficiaryProviderError,
    BeneficiaryValidationError,
    create_beneficiary,
    get_beneficiary_detail,
    list_beneficiaries,
    list_supported_banks,
    lookup_beneficiary_account,
    soft_delete_beneficiary,
    update_beneficiary,
)

banks_router = APIRouter(prefix="/banks", tags=["banks"])
router = APIRouter(prefix="/beneficiaries", tags=["beneficiaries"])


def _raise_beneficiary_http_error(exc: Exception) -> None:
    if isinstance(exc, BeneficiaryNotFoundError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    if isinstance(exc, BeneficiaryOwnershipError):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    if isinstance(exc, BeneficiaryValidationError):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    if isinstance(exc, BeneficiaryProviderError):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc
    raise exc


@banks_router.get(
    "",
    response_model=BankListResponse,
    status_code=status.HTTP_200_OK,
)
def get_banks_route(
    payment_provider: PaymentProvider = Depends(get_active_payment_provider),
) -> BankListResponse:
    """Return supported banks from the active payment provider."""
    return list_supported_banks(payment_provider)


@router.post(
    "/lookup",
    response_model=BeneficiaryLookupResponse,
    status_code=status.HTTP_200_OK,
)
def lookup_beneficiary_route(
    payload: BeneficiaryLookupRequest,
    _current_user: User = Depends(require_verified_email),
    payment_provider: PaymentProvider = Depends(get_active_payment_provider),
) -> BeneficiaryLookupResponse:
    """Resolve and verify an external bank account holder name via provider."""
    try:
        return lookup_beneficiary_account(
            payment_provider=payment_provider,
            bank_code=payload.bank_code,
            account_number=payload.account_number,
        )
    except (BeneficiaryValidationError, BeneficiaryProviderError) as exc:
        _raise_beneficiary_http_error(exc)
        raise  # pragma: no cover


@router.get(
    "",
    response_model=BeneficiaryListResponse,
    status_code=status.HTTP_200_OK,
)
def list_beneficiaries_route(
    category: str | None = Query(default=None, max_length=32),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> BeneficiaryListResponse:
    """List saved external Beneficiaries (excluding soft-deleted records)."""
    try:
        return list_beneficiaries(db, user=current_user, category=category)
    except BeneficiaryValidationError as exc:
        _raise_beneficiary_http_error(exc)
        raise  # pragma: no cover


@router.post(
    "",
    response_model=BeneficiaryDetailResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_beneficiary_route(
    payload: BeneficiaryCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    payment_provider: PaymentProvider = Depends(get_active_payment_provider),
) -> BeneficiaryDetailResponse:
    """Create a saved Beneficiary after provider lookup (never initiates any transfer)."""
    try:
        return create_beneficiary(
            db,
            user=current_user,
            payment_provider=payment_provider,
            name=payload.name,
            category=payload.category,
            bank_code=payload.bank_code,
            account_number=payload.account_number,
            confirmed_account_name=payload.confirmed_account_name,
            narration=payload.narration,
        )
    except (BeneficiaryValidationError, BeneficiaryProviderError) as exc:
        _raise_beneficiary_http_error(exc)
        raise  # pragma: no cover


@router.get(
    "/{beneficiary_id}",
    response_model=BeneficiaryDetailResponse,
    status_code=status.HTTP_200_OK,
)
def get_beneficiary_detail_route(
    beneficiary_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> BeneficiaryDetailResponse:
    """Return Beneficiary details with masked account number and transfer history."""
    try:
        return get_beneficiary_detail(
            db, user=current_user, beneficiary_id=beneficiary_id
        )
    except (BeneficiaryNotFoundError, BeneficiaryOwnershipError) as exc:
        _raise_beneficiary_http_error(exc)
        raise  # pragma: no cover


@router.put(
    "/{beneficiary_id}",
    response_model=BeneficiaryDetailResponse,
    status_code=status.HTTP_200_OK,
)
def update_beneficiary_route(
    beneficiary_id: uuid.UUID,
    payload: BeneficiaryUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
    payment_provider: PaymentProvider = Depends(get_active_payment_provider),
) -> BeneficiaryDetailResponse:
    """Update Beneficiary metadata or revalidate changed bank/account details."""
    try:
        return update_beneficiary(
            db,
            user=current_user,
            beneficiary_id=beneficiary_id,
            payment_provider=payment_provider,
            fields_set=set(payload.model_fields_set),
            name=payload.name,
            category=payload.category,
            bank_code=payload.bank_code,
            account_number=payload.account_number,
            confirmed_account_name=payload.confirmed_account_name,
            narration=payload.narration,
        )
    except (
        BeneficiaryNotFoundError,
        BeneficiaryOwnershipError,
        BeneficiaryValidationError,
        BeneficiaryProviderError,
    ) as exc:
        _raise_beneficiary_http_error(exc)
        raise  # pragma: no cover


@router.delete(
    "/{beneficiary_id}",
    response_model=BeneficiaryDeleteResponse,
    status_code=status.HTTP_200_OK,
)
def delete_beneficiary_route(
    beneficiary_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> BeneficiaryDeleteResponse:
    """Soft-delete a Beneficiary while preserving all historical transfer records."""
    try:
        soft_delete_beneficiary(
            db, user=current_user, beneficiary_id=beneficiary_id
        )
    except (BeneficiaryNotFoundError, BeneficiaryOwnershipError) as exc:
        _raise_beneficiary_http_error(exc)
        raise  # pragma: no cover

    return BeneficiaryDeleteResponse(
        deleted=True,
        beneficiary_id=beneficiary_id,
        message="Beneficiary removed. Historical transfer records remain preserved.",
    )
