"""Dashboard summary, Transaction history/detail, PDF Receipts, and Statement exports (FR-21 -> FR-23)."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from app.api.deps import require_verified_email
from app.core.database import get_db
from app.models.user import User
from app.schemas.reporting import (
    DashboardSummaryResponse,
    StatementSummaryResponse,
    TransactionDetailRead,
    TransactionListResponse,
)
from app.services.reporting import (
    ReceiptUnavailableError,
    ReportingValidationError,
    TransactionAccessNotFoundError,
    TransactionOwnershipError,
    export_statement,
    generate_transaction_receipt_pdf,
    get_dashboard_summary,
    get_statement_summary,
    get_transaction_detail,
    list_transactions,
)
from app.services.salary import LAGOS_TZ

dashboard_router = APIRouter(prefix="/dashboard", tags=["dashboard"])
transactions_router = APIRouter(prefix="/transactions", tags=["transactions"])
statements_router = APIRouter(prefix="/statements", tags=["statements"])


def _raise_reporting_error(exc: Exception) -> None:
    if isinstance(exc, TransactionAccessNotFoundError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    if isinstance(exc, TransactionOwnershipError):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    if isinstance(exc, ReceiptUnavailableError):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    if isinstance(exc, ReportingValidationError):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    raise exc


def _default_statement_dates() -> tuple[date, date]:
    today = datetime.now(LAGOS_TZ).date()
    return today.replace(day=1), today


@dashboard_router.get(
    "/summary",
    response_model=DashboardSummaryResponse,
    status_code=status.HTTP_200_OK,
)
def get_dashboard_summary_route(
    period: Literal["this_month", "last_30_days", "all_time"] = Query(
        default="this_month"
    ),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> DashboardSummaryResponse:
    """Return authoritative dashboard metrics, wallets, splits, cashflow, and prompts."""
    return get_dashboard_summary(db, user=current_user, period=period)


@transactions_router.get(
    "",
    response_model=TransactionListResponse,
    status_code=status.HTTP_200_OK,
)
def list_transactions_route(
    transaction_type: str | None = Query(default=None, max_length=32),
    destination_group: Literal["all", "wallet", "beneficiary"] | None = Query(
        default=None
    ),
    flow: Literal["all", "money_in", "money_out"] | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status", max_length=24),
    wallet_id: uuid.UUID | None = Query(default=None),
    beneficiary_id: uuid.UUID | None = Query(default=None),
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    search: str | None = Query(default=None, max_length=120),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> TransactionListResponse:
    """Query central transaction history with filters and search (FR-22)."""
    try:
        return list_transactions(
            db,
            user=current_user,
            transaction_type=transaction_type,
            destination_group=destination_group,
            flow=flow,
            status_filter=status_filter,
            wallet_id=wallet_id,
            beneficiary_id=beneficiary_id,
            start_date=start_date,
            end_date=end_date,
            search=search,
            limit=limit,
            offset=offset,
        )
    except ReportingValidationError as exc:
        _raise_reporting_error(exc)
        raise  # pragma: no cover


@transactions_router.get(
    "/{transaction_id}",
    response_model=TransactionDetailRead,
    status_code=status.HTTP_200_OK,
)
def get_transaction_detail_route(
    transaction_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> TransactionDetailRead:
    """Inspect a single transaction, balanced ledger entries, and linked split rule (FR-23)."""
    try:
        return get_transaction_detail(
            db, user=current_user, transaction_id=transaction_id
        )
    except (TransactionAccessNotFoundError, TransactionOwnershipError) as exc:
        _raise_reporting_error(exc)
        raise  # pragma: no cover


@transactions_router.get(
    "/{transaction_id}/receipt.pdf",
    status_code=status.HTTP_200_OK,
)
def download_transaction_receipt_pdf_route(
    transaction_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> Response:
    """Download a PDF receipt for a successful transaction (11.5)."""
    try:
        filename, pdf_bytes = generate_transaction_receipt_pdf(
            db, user=current_user, transaction_id=transaction_id
        )
    except (
        TransactionAccessNotFoundError,
        TransactionOwnershipError,
        ReceiptUnavailableError,
    ) as exc:
        _raise_reporting_error(exc)
        raise  # pragma: no cover

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@statements_router.get(
    "/summary",
    response_model=StatementSummaryResponse,
    status_code=status.HTTP_200_OK,
)
def get_statement_summary_route(
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> StatementSummaryResponse:
    """Return ledger-reconciled statement totals for the chosen date range."""
    default_start, default_end = _default_statement_dates()
    resolved_start = start_date or default_start
    resolved_end = end_date or default_end
    try:
        return get_statement_summary(
            db, user=current_user, start_date=resolved_start, end_date=resolved_end
        )
    except ReportingValidationError as exc:
        _raise_reporting_error(exc)
        raise  # pragma: no cover


@statements_router.get(
    "/export",
    status_code=status.HTTP_200_OK,
)
def export_statement_route(
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    export_format: Literal["csv", "pdf"] = Query(default="csv", alias="format"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> Response:
    """Export a ledger-reconciled CSV or PDF account statement (11.6)."""
    default_start, default_end = _default_statement_dates()
    resolved_start = start_date or default_start
    resolved_end = end_date or default_end
    try:
        filename, media_type, content = export_statement(
            db,
            user=current_user,
            start_date=resolved_start,
            end_date=resolved_end,
            export_format=export_format,
        )
    except ReportingValidationError as exc:
        _raise_reporting_error(exc)
        raise  # pragma: no cover

    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
