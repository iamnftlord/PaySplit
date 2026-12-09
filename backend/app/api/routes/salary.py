"""Salary collection account, expected salary date, and incoming payment webhook routes."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.api.deps import require_kyc_approved, require_verified_email
from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.models.salary import SalaryAccount
from app.models.user import User
from app.providers import PaymentProvider, get_active_payment_provider
from app.providers.exceptions import (
    ProviderAuthError,
    ProviderUnavailableError,
    ProviderValidationError,
)
from app.services.email import EmailSender, get_email_sender
from app.schemas.salary import (
    ExpectedSalaryDayUpdateRequest,
    ExpectedSalaryScheduleResponse,
    IncomingPaymentRead,
    IncomingPaymentWebhookResponse,
    PaystackWebhookResponse,
    SalaryAccountBalanceSummary,
    SalaryAccountDetailResponse,
    SalaryAccountRead,
    SalaryFundingInitRequest,
    SalaryFundingInitResponse,
    SalaryFundingVerifyRequest,
)
from app.services.ledger import format_kobo_as_ngn, get_account_balance
from app.services.paystack_service import (
    handle_paystack_webhook,
    initialize_salary_funding_checkout,
    verify_salary_funding_checkout,
)
from app.services.salary import (
    IncomingPaymentValidationError,
    SalaryAccountNotFoundError,
    SalaryProvisioningPreconditionError,
    build_salary_account_next_step,
    describe_expected_salary_schedule,
    format_balance_summary,
    format_payment_read,
    get_salary_account_by_user,
    list_recent_incoming_payments,
    process_incoming_payment_webhook,
    provision_or_get_salary_account,
    update_expected_salary_day,
)

router = APIRouter(prefix="/salary-account", tags=["salary-account"])
webhooks_router = APIRouter(prefix="/webhooks/payments", tags=["webhooks"])


def _build_detail_response(
    db: Session,
    *,
    user: User,
    account: SalaryAccount | None,
) -> SalaryAccountDetailResponse:
    balance_summary = None
    recent_payments = []
    if account is not None:
        balance = get_account_balance(db, account.ledger_account_id)
        balance_summary = SalaryAccountBalanceSummary(**format_balance_summary(balance))
        recent_payments = [
            IncomingPaymentRead(**format_payment_read(item))
            for item in list_recent_incoming_payments(db, user_id=user.id)
        ]

    schedule = ExpectedSalaryScheduleResponse(
        **describe_expected_salary_schedule(db, user)
    )
    return SalaryAccountDetailResponse(
        account=SalaryAccountRead.model_validate(account) if account else None,
        balance=balance_summary,
        expected_salary=schedule,
        recent_incoming_payments=recent_payments,
        next_step=build_salary_account_next_step(account),
    )


@router.get(
    "",
    response_model=SalaryAccountDetailResponse,
    status_code=status.HTTP_200_OK,
)
def get_salary_account(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_kyc_approved),
) -> SalaryAccountDetailResponse:
    """Return the KYC-approved user's salary account, ledger balance, and recent receipts."""
    account = get_salary_account_by_user(db, current_user.id)
    return _build_detail_response(db, user=current_user, account=account)


@router.post(
    "/provision",
    response_model=SalaryAccountDetailResponse,
    status_code=status.HTTP_200_OK,
)
def provision_salary_account(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_kyc_approved),
    settings: Settings = Depends(get_settings),
    payment_provider: PaymentProvider = Depends(get_active_payment_provider),
) -> SalaryAccountDetailResponse:
    """Provision the dedicated virtual salary account once KYC is approved."""
    try:
        account = provision_or_get_salary_account(
            db,
            user=current_user,
            settings=settings,
            payment_provider=payment_provider,
            force_retry=False,
        )
    except SalaryProvisioningPreconditionError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc

    return _build_detail_response(db, user=current_user, account=account)


@router.post(
    "/retry",
    response_model=SalaryAccountDetailResponse,
    status_code=status.HTTP_200_OK,
)
def retry_salary_account_provisioning(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_kyc_approved),
    settings: Settings = Depends(get_settings),
    payment_provider: PaymentProvider = Depends(get_active_payment_provider),
) -> SalaryAccountDetailResponse:
    """Retry provisioning for a pending or failed salary collection account."""
    try:
        account = provision_or_get_salary_account(
            db,
            user=current_user,
            settings=settings,
            payment_provider=payment_provider,
            force_retry=True,
        )
    except SalaryProvisioningPreconditionError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc

    return _build_detail_response(db, user=current_user, account=account)


@router.get(
    "/expected-date",
    response_model=ExpectedSalaryScheduleResponse,
    status_code=status.HTTP_200_OK,
)
def get_expected_salary_date(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> ExpectedSalaryScheduleResponse:
    """Return the user's configured expected salary day and computed next estimate."""
    return ExpectedSalaryScheduleResponse(
        **describe_expected_salary_schedule(db, current_user)
    )


@router.put(
    "/expected-date",
    response_model=ExpectedSalaryScheduleResponse,
    status_code=status.HTTP_200_OK,
)
def set_expected_salary_date(
    payload: ExpectedSalaryDayUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_verified_email),
) -> ExpectedSalaryScheduleResponse:
    """Set or update the monthly expected salary day (1–31) without triggering any split."""
    updated_user = update_expected_salary_day(
        db,
        user=current_user,
        expected_salary_day=payload.expected_salary_day,
    )
    return ExpectedSalaryScheduleResponse(
        **describe_expected_salary_schedule(db, updated_user)
    )


@webhooks_router.post(
    "/incoming",
    response_model=IncomingPaymentWebhookResponse,
    status_code=status.HTTP_200_OK,
)
def receive_incoming_payment_webhook(
    payload: dict[str, Any],
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    payment_provider: PaymentProvider = Depends(get_active_payment_provider),
    email_sender: EmailSender = Depends(get_email_sender),
    x_webhook_signature: str | None = Header(
        default=None, alias="X-Webhook-Signature"
    ),
) -> IncomingPaymentWebhookResponse:
    """Process a signed provider webhook for incoming salary deposits idempotently."""
    try:
        result = process_incoming_payment_webhook(
            db,
            payload=payload,
            signature=x_webhook_signature,
            payment_provider=payment_provider,
            settings=settings,
            email_sender=email_sender,
        )
    except ProviderAuthError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc
    except (ProviderValidationError, IncomingPaymentValidationError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except SalaryAccountNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc

    return IncomingPaymentWebhookResponse(
        received=True,
        duplicate=result.duplicate,
        status_changed=result.status_changed,
        message=result.message,
        payment=IncomingPaymentRead(**format_payment_read(result.payment)),
        salary_account_balance_kobo=result.balance.available_balance_kobo,
        formatted_available_balance=format_kobo_as_ngn(
            result.balance.available_balance_kobo
        ),
    )


@router.post(
    "/fund/initialize",
    response_model=SalaryFundingInitResponse,
    status_code=status.HTTP_200_OK,
)
def initialize_salary_funding_route(
    payload: SalaryFundingInitRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_kyc_approved),
    settings: Settings = Depends(get_settings),
    payment_provider: PaymentProvider = Depends(get_active_payment_provider),
) -> SalaryFundingInitResponse:
    """Initialize a Paystack Checkout salary deposit for the authenticated KYC user."""
    try:
        return initialize_salary_funding_checkout(
            db,
            user=current_user,
            amount_kobo=payload.amount_kobo,
            callback_url=payload.callback_url,
            settings=settings,
            payment_provider=payment_provider,
        )
    except SalaryProvisioningPreconditionError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    except ProviderAuthError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc
    except ProviderValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except ProviderUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc


@router.post(
    "/fund/verify",
    response_model=IncomingPaymentWebhookResponse,
    status_code=status.HTTP_200_OK,
)
def verify_salary_funding_route(
    payload: SalaryFundingVerifyRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_kyc_approved),
    settings: Settings = Depends(get_settings),
    payment_provider: PaymentProvider = Depends(get_active_payment_provider),
    email_sender: EmailSender = Depends(get_email_sender),
) -> IncomingPaymentWebhookResponse:
    """Verify a Paystack Checkout salary deposit and trigger idempotent salary split."""
    try:
        return verify_salary_funding_checkout(
            db,
            user=current_user,
            reference=payload.reference,
            fallback_amount_kobo=payload.amount_kobo,
            settings=settings,
            payment_provider=payment_provider,
            email_sender=email_sender,
        )
    except SalaryProvisioningPreconditionError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    except ProviderAuthError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    except ProviderValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except ProviderUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc


@webhooks_router.post(
    "/paystack",
    response_model=PaystackWebhookResponse,
    status_code=status.HTTP_200_OK,
)
async def receive_paystack_webhook(
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    payment_provider: PaymentProvider = Depends(get_active_payment_provider),
    email_sender: EmailSender = Depends(get_email_sender),
    x_paystack_signature: str | None = Header(
        default=None, alias="X-Paystack-Signature"
    ),
) -> PaystackWebhookResponse:
    """Process HMAC-SHA512 signed Paystack webhooks idempotently (charge, VA, transfer)."""
    raw_body = await request.body()
    try:
        return handle_paystack_webhook(
            db,
            raw_body=raw_body,
            signature=x_paystack_signature,
            settings=settings,
            payment_provider=payment_provider,
            email_sender=email_sender,
        )
    except ProviderAuthError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc
    except (ProviderValidationError, IncomingPaymentValidationError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except SalaryAccountNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
