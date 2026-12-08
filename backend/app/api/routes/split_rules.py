"""Split Rules configuration and lifecycle REST API routes (FR-14 -> FR-17)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import require_verified_email
from app.core.database import get_db
from app.models.split_rule import SplitDestinationType
from app.models.user import User
from app.schemas.split_rule import (
    SplitRuleByDestinationResponse,
    SplitRuleCreateRequest,
    SplitRuleDeleteResponse,
    SplitRuleDetailResponse,
    SplitRuleListResponse,
    SplitRuleUpdateRequest,
)
from app.services.split_rules import (
    SplitRuleDuplicateDestinationError,
    SplitRuleKycRequiredError,
    SplitRuleNotFoundError,
    SplitRuleOwnershipError,
    SplitRuleStateError,
    SplitRuleValidationError,
    activate_split_rule,
    create_split_rule,
    get_rule_by_destination,
    get_split_rule_detail,
    list_split_rules,
    pause_split_rule,
    resume_split_rule,
    soft_delete_split_rule,
    update_split_rule,
)

router = APIRouter(prefix="/split-rules", tags=["split-rules"])


def _raise_split_rule_http_error(exc: Exception) -> None:
    if isinstance(exc, SplitRuleNotFoundError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    if isinstance(exc, (SplitRuleOwnershipError, SplitRuleKycRequiredError)):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    if isinstance(exc, SplitRuleDuplicateDestinationError):
        headers = (
            {"X-Existing-Rule-Id": str(exc.existing_rule_id)}
            if exc.existing_rule_id is not None
            else None
        )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
            headers=headers,
        ) from exc
    if isinstance(exc, SplitRuleStateError):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    if isinstance(exc, SplitRuleValidationError):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    raise exc


@router.get(
    "",
    response_model=SplitRuleListResponse,
    status_code=status.HTTP_200_OK,
)
def list_split_rules_route(
    status_filter: str | None = Query(default=None, alias="status", max_length=24),
    search: str | None = Query(default=None, max_length=120),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> SplitRuleListResponse:
    """List user's Split Rules sorted by priority (1->10), optionally filtered by status & search."""
    try:
        return list_split_rules(
            db, user=current_user, status_filter=status_filter, search=search
        )
    except SplitRuleValidationError as exc:
        _raise_split_rule_http_error(exc)
        raise  # pragma: no cover


@router.get(
    "/by-destination",
    response_model=SplitRuleByDestinationResponse,
    status_code=status.HTTP_200_OK,
)
def get_rule_by_destination_route(
    destination_type: SplitDestinationType = Query(...),
    destination_id: uuid.UUID = Query(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> SplitRuleByDestinationResponse:
    """Check if a destination already has a configured rule (for edit redirection)."""
    try:
        return get_rule_by_destination(
            db,
            user=current_user,
            destination_type=destination_type,
            destination_id=destination_id,
        )
    except (SplitRuleNotFoundError, SplitRuleOwnershipError) as exc:
        _raise_split_rule_http_error(exc)
        raise  # pragma: no cover


@router.post(
    "",
    response_model=SplitRuleDetailResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_split_rule_route(
    payload: SplitRuleCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> SplitRuleDetailResponse:
    """Create a new Split Rule saved in `draft` status (does not execute)."""
    try:
        return create_split_rule(
            db,
            user=current_user,
            name=payload.name,
            destination_type=payload.destination_type,
            destination_id=payload.destination_id,
            method=payload.method,
            value=payload.value,
            priority=payload.priority,
        )
    except (
        SplitRuleNotFoundError,
        SplitRuleOwnershipError,
        SplitRuleDuplicateDestinationError,
        SplitRuleValidationError,
    ) as exc:
        _raise_split_rule_http_error(exc)
        raise  # pragma: no cover


@router.get(
    "/{rule_id}",
    response_model=SplitRuleDetailResponse,
    status_code=status.HTTP_200_OK,
)
def get_split_rule_detail_route(
    rule_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> SplitRuleDetailResponse:
    """Get full Split Rule details, activation readiness, and execution history."""
    try:
        return get_split_rule_detail(db, user=current_user, rule_id=rule_id)
    except (SplitRuleNotFoundError, SplitRuleOwnershipError) as exc:
        _raise_split_rule_http_error(exc)
        raise  # pragma: no cover


@router.put(
    "/{rule_id}",
    response_model=SplitRuleDetailResponse,
    status_code=status.HTTP_200_OK,
)
def update_split_rule_route(
    rule_id: uuid.UUID,
    payload: SplitRuleUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> SplitRuleDetailResponse:
    """Edit a Split Rule configuration."""
    try:
        return update_split_rule(
            db,
            user=current_user,
            rule_id=rule_id,
            fields_set=set(payload.model_fields_set),
            name=payload.name,
            destination_type=payload.destination_type,
            destination_id=payload.destination_id,
            method=payload.method,
            value=payload.value,
            priority=payload.priority,
        )
    except (
        SplitRuleNotFoundError,
        SplitRuleOwnershipError,
        SplitRuleDuplicateDestinationError,
        SplitRuleValidationError,
    ) as exc:
        _raise_split_rule_http_error(exc)
        raise  # pragma: no cover


@router.post(
    "/{rule_id}/activate",
    response_model=SplitRuleDetailResponse,
    status_code=status.HTTP_200_OK,
)
def activate_split_rule_route(
    rule_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> SplitRuleDetailResponse:
    """Explicitly activate a draft/paused rule (requires KYC Approved; no execution)."""
    try:
        return activate_split_rule(db, user=current_user, rule_id=rule_id)
    except (
        SplitRuleNotFoundError,
        SplitRuleOwnershipError,
        SplitRuleKycRequiredError,
        SplitRuleValidationError,
    ) as exc:
        _raise_split_rule_http_error(exc)
        raise  # pragma: no cover


@router.post(
    "/{rule_id}/pause",
    response_model=SplitRuleDetailResponse,
    status_code=status.HTTP_200_OK,
)
def pause_split_rule_route(
    rule_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> SplitRuleDetailResponse:
    """Pause an active rule."""
    try:
        return pause_split_rule(db, user=current_user, rule_id=rule_id)
    except (
        SplitRuleNotFoundError,
        SplitRuleOwnershipError,
        SplitRuleStateError,
    ) as exc:
        _raise_split_rule_http_error(exc)
        raise  # pragma: no cover


@router.post(
    "/{rule_id}/resume",
    response_model=SplitRuleDetailResponse,
    status_code=status.HTTP_200_OK,
)
def resume_split_rule_route(
    rule_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> SplitRuleDetailResponse:
    """Resume a paused rule back to active status (requires KYC Approved)."""
    try:
        return resume_split_rule(db, user=current_user, rule_id=rule_id)
    except (
        SplitRuleNotFoundError,
        SplitRuleOwnershipError,
        SplitRuleKycRequiredError,
        SplitRuleStateError,
        SplitRuleValidationError,
    ) as exc:
        _raise_split_rule_http_error(exc)
        raise  # pragma: no cover


@router.delete(
    "/{rule_id}",
    response_model=SplitRuleDeleteResponse,
    status_code=status.HTTP_200_OK,
)
def delete_split_rule_route(
    rule_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> SplitRuleDeleteResponse:
    """Soft-delete a Split Rule while preserving execution history."""
    try:
        soft_delete_split_rule(db, user=current_user, rule_id=rule_id)
    except (SplitRuleNotFoundError, SplitRuleOwnershipError) as exc:
        _raise_split_rule_http_error(exc)
        raise  # pragma: no cover

    return SplitRuleDeleteResponse(
        deleted=True,
        rule_id=rule_id,
        message="Split rule deleted. Execution history remains preserved.",
    )
