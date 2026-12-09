"""Paystack webhook handler and salary checkout funding workflows."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.models.salary import SalaryAccount
from app.models.user import User
from app.providers import (
    PaymentProvider,
    PaystackProvider,
    ProviderAuthError,
    ProviderValidationError,
    normalize_paystack_reference,
    verify_paystack_webhook_signature,
)
from app.schemas.salary import (
    IncomingPaymentRead,
    IncomingPaymentWebhookResponse,
    PaystackWebhookResponse,
    SalaryFundingInitResponse,
)
from app.services.email import EmailSender
from app.services.ledger import format_kobo_as_ngn
from app.services.salary import (
    SalaryProvisioningPreconditionError,
    format_payment_read,
    get_salary_account_by_user,
    process_incoming_payment_webhook,
)
from app.services.split_engine import apply_outbound_transfer_webhook


def _activate_pending_virtual_account_from_webhook(
    db: Session,
    *,
    event_name: str,
    data: dict[str, Any],
) -> tuple[bool, str]:
    customer = data.get("customer") if isinstance(data.get("customer"), dict) else {}
    dedicated = (
        data.get("dedicated_account")
        if isinstance(data.get("dedicated_account"), dict)
        else data
    )
    email = str(customer.get("email") or "").strip().lower()
    if not email:
        return False, "Missing customer email on dedicatedaccount webhook."

    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        return False, "Customer not found for dedicatedaccount webhook."

    account = db.scalar(
        select(SalaryAccount)
        .where(SalaryAccount.user_id == user.id)
        .with_for_update()
    )
    if account is None:
        return False, "Salary account record not found for customer."

    if event_name == "dedicatedaccount.assign.success":
        bank = dedicated.get("bank") if isinstance(dedicated.get("bank"), dict) else {}
        acct_num = str(dedicated.get("account_number") or "").strip()
        if acct_num:
            account.account_number = acct_num
            account.account_name = str(
                dedicated.get("account_name") or account.account_name or f"PaySplit / {user.first_name}"
            )
            account.bank_name = str(bank.get("name") or account.bank_name or "Paystack Partner Bank")
            account.bank_code = str(bank.get("slug") or bank.get("id") or account.bank_code or "paystack")
            account.provider_ref = str(dedicated.get("id") or acct_num)
            account.status = "active"
            account.failure_reason = None
            account.provisioned_at = account.provisioned_at or datetime.now(UTC)
            db.add(account)
            db.commit()
            return True, "Dedicated salary account activated via Paystack webhook."
        return False, "dedicatedaccount.assign.success missing account_number."

    account.status = "failed"
    account.failure_reason = "Paystack dedicated virtual account assignment failed."
    db.add(account)
    db.commit()
    return True, "Dedicated salary account marked failed via Paystack webhook."


def handle_paystack_webhook(
    db: Session,
    *,
    raw_body: bytes,
    signature: str | None,
    settings: Settings,
    payment_provider: PaymentProvider,
    email_sender: EmailSender | None = None,
) -> PaystackWebhookResponse:
    """Verify X-Paystack-Signature (HMAC-SHA512 over raw bytes) and dispatch event."""
    secret = settings.paystack_secret_key or settings.mock_webhook_secret
    if not verify_paystack_webhook_signature(
        raw_body=raw_body,
        signature=signature,
        secret_key=secret,
    ):
        raise ProviderAuthError("Invalid Paystack webhook signature.")

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise ProviderValidationError("Invalid JSON webhook payload.") from exc

    if not isinstance(payload, dict):
        raise ProviderValidationError("Webhook payload must be a JSON object.")

    event_name = str(payload.get("event") or "").strip().lower()
    data = payload.get("data") if isinstance(payload.get("data"), dict) else {}

    if event_name == "charge.success":
        res = process_incoming_payment_webhook(
            db,
            payload=payload,
            signature=signature,
            payment_provider=payment_provider,
            settings=settings,
            email_sender=email_sender,
        )
        return PaystackWebhookResponse(
            received=True,
            event=event_name,
            handled=True,
            duplicate=res.duplicate,
            message=res.message,
        )

    if event_name in {"dedicatedaccount.assign.success", "dedicatedaccount.assign.failed"}:
        handled, msg = _activate_pending_virtual_account_from_webhook(
            db, event_name=event_name, data=data
        )
        return PaystackWebhookResponse(
            received=True,
            event=event_name,
            handled=handled,
            duplicate=False,
            message=msg,
        )

    if event_name in {"transfer.success", "transfer.failed", "transfer.reversed"}:
        outcome = event_name.split(".", 1)[1]
        if outcome == "success":
            outcome = "successful"
        matched, changed, msg = apply_outbound_transfer_webhook(
            db,
            provider_ref=str(data.get("transfer_code") or "") or None,
            reference=str(data.get("reference") or "") or None,
            outcome=outcome,
            failure_reason=str(data.get("failures") or data.get("reason") or "") or None,
            email_sender=email_sender,
        )
        return PaystackWebhookResponse(
            received=True,
            event=event_name,
            handled=matched,
            duplicate=(matched and not changed),
            message=msg,
        )

    return PaystackWebhookResponse(
        received=True,
        event=event_name or "unknown",
        handled=False,
        duplicate=False,
        message=f"Paystack event '{event_name or 'unknown'}' acknowledged without action.",
    )


def initialize_salary_funding_checkout(
    db: Session,
    *,
    user: User,
    amount_kobo: int,
    callback_url: str | None,
    settings: Settings,
    payment_provider: PaymentProvider,
) -> SalaryFundingInitResponse:
    """Create a Paystack Checkout URL (or sandbox dev URL when MockProvider is active)."""
    account = get_salary_account_by_user(db, user.id)
    if account is None or account.status != "active" or not account.account_number:
        raise SalaryProvisioningPreconditionError(
            "Provision and activate your salary account before funding via Paystack."
        )

    reference = normalize_paystack_reference(f"ps_fund_{uuid.uuid4().hex}")
    resolved_callback = callback_url or (
        f"{settings.cors_origins[0].rstrip('/')}/salary-account?paystack_ref={reference}"
        if settings.cors_origins
        else None
    )

    if isinstance(payment_provider, PaystackProvider):
        init = payment_provider.initialize_checkout(
            email=user.email,
            amount_kobo=amount_kobo,
            reference=reference,
            callback_url=resolved_callback,
            metadata={
                "user_id": str(user.id),
                "salary_account_number": account.account_number,
                "narration": "Paystack salary account funding",
            },
        )
        return SalaryFundingInitResponse(
            provider="paystack",
            reference=init.reference,
            authorization_url=init.authorization_url,
            access_code=init.access_code,
            amount_kobo=amount_kobo,
            formatted_amount=format_kobo_as_ngn(amount_kobo),
        )

    base_callback = (
        callback_url
        or f"{settings.cors_origins[0].rstrip('/')}/salary-account"
        if settings.cors_origins
        else "/salary-account"
    )
    sep = "&" if "?" in base_callback else "?"
    sandbox_url = f"{base_callback}{sep}paystack_ref={reference}&mock_amount={amount_kobo}"
    return SalaryFundingInitResponse(
        provider="mock",
        reference=reference,
        authorization_url=sandbox_url,
        access_code="mock_access_code",
        amount_kobo=amount_kobo,
        formatted_amount=format_kobo_as_ngn(amount_kobo),
    )


def verify_salary_funding_checkout(
    db: Session,
    *,
    user: User,
    reference: str,
    fallback_amount_kobo: int | None,
    settings: Settings,
    payment_provider: PaymentProvider,
    email_sender: EmailSender | None = None,
) -> IncomingPaymentWebhookResponse:
    """Verify a Paystack Checkout deposit server-side and settle into the salary ledger."""
    account = get_salary_account_by_user(db, user.id)
    if account is None or account.status != "active" or not account.account_number:
        raise SalaryProvisioningPreconditionError(
            "Active salary account is required before verifying funding."
        )

    cleaned_ref = reference.strip()
    if isinstance(payment_provider, PaystackProvider):
        verified = payment_provider.verify_checkout(cleaned_ref)
        meta_user_id = str(verified.metadata.get("user_id") or "").strip()
        if meta_user_id and meta_user_id != str(user.id):
            raise ProviderAuthError("Payment reference does not belong to your account.")
        if verified.status != "success":
            raise ProviderValidationError(
                f"Paystack reports transaction status as '{verified.status}' (not yet paid)."
            )
        webhook_payload = {
            "event": "charge.success",
            "data": {
                "reference": verified.reference,
                "amount": verified.amount_kobo,
                "currency": verified.currency,
                "status": "success",
                "paid_at": verified.paid_at.isoformat(),
                "customer": {"email": verified.customer_email or user.email},
                "authorization": {
                    "channel": verified.channel or "paystack_checkout",
                    "receiver_bank_account_number": account.account_number,
                    "sender_bank": "Paystack Checkout",
                    "account_name": f"{user.first_name} {user.last_name}".strip(),
                    "narration": "Paystack salary account funding",
                },
                "metadata": verified.metadata,
            },
        }
        sig_provider = payment_provider
    else:
        if not fallback_amount_kobo or fallback_amount_kobo <= 0:
            raise ProviderValidationError(
                "Amount is required when verifying a sandbox mock funding reference."
            )
        webhook_payload = {
            "provider_ref": cleaned_ref,
            "account_number": account.account_number,
            "amount_kobo": fallback_amount_kobo,
            "currency": account.currency,
            "status": "confirmed",
            "sender_name": f"{user.first_name} {user.last_name}".strip(),
            "sender_bank": "Paystack Sandbox",
            "narration": "Paystack sandbox salary deposit",
        }
        sig_provider = payment_provider

    signature = (
        settings.mock_webhook_secret
        if settings.payment_provider == "mock"
        else None
    )
    res = process_incoming_payment_webhook(
        db,
        payload=webhook_payload,
        signature=signature,
        payment_provider=sig_provider,
        settings=settings,
        email_sender=email_sender,
    )
    return IncomingPaymentWebhookResponse(
        received=True,
        duplicate=res.duplicate,
        status_changed=res.status_changed,
        message=res.message,
        payment=IncomingPaymentRead(**format_payment_read(res.payment)),
        salary_account_balance_kobo=res.balance.available_balance_kobo,
        formatted_available_balance=format_kobo_as_ngn(
            res.balance.available_balance_kobo
        ),
    )
