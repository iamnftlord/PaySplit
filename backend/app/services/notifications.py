"""Transactional email notifications, deduplication, and preference enforcement (FR-24)."""

from __future__ import annotations

import calendar
import html
import logging
import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.kyc_record import KycRecord
from app.models.ledger import LedgerTransaction
from app.models.notification import NotificationEvent, NotificationPreference
from app.models.salary import IncomingPayment, SalaryAccount
from app.models.split_execution import SplitExecution, SplitExecutionItem
from app.models.user import User
from app.schemas.settings import (
    MandatoryNotificationDescriptor,
    MonthlySummaryDispatchResponse,
    NotificationChannelsRead,
    NotificationEventRead,
    NotificationFeedResponse,
    NotificationPreferencesRead,
)
from app.services.email import EmailSender
from app.services.ledger import format_kobo_as_ngn
from app.services.salary import LAGOS_TZ

logger = logging.getLogger(__name__)

MANDATORY_NOTICES: list[MandatoryNotificationDescriptor] = [
    MandatoryNotificationDescriptor(
        key="welcome_verify",
        title="Welcome & Email Verification",
        description="Account verification codes and onboarding security confirmations.",
    ),
    MandatoryNotificationDescriptor(
        key="verification_result",
        title="KYC Verification Result",
        description="Mandatory identity verification outcomes and compliance action notices.",
    ),
    MandatoryNotificationDescriptor(
        key="security_notice",
        title="Security & Account Changes",
        description="Alerts for password changes, account closure, and sensitive security updates.",
    ),
]


def mask_account_number(account_number: str | None) -> str:
    """Return a masked bank account representation exposing at most the last 4 digits."""
    if not account_number:
        return "****"
    cleaned = account_number.strip()
    if len(cleaned) <= 4:
        return f"****{cleaned}"
    return f"****{cleaned[-4:]}"


def _render_transactional_html(
    *,
    heading: str,
    greeting: str,
    paragraphs: list[str],
    highlights: list[tuple[str, str]] | None = None,
    footer_note: str = "Mandatory or transactional notice from PaySplit. Sensitive account numbers and identity numbers are omitted for your security.",
) -> str:
    escaped_heading = html.escape(heading)
    escaped_greeting = html.escape(greeting)
    para_html = "".join(
        f'<p style="margin: 0 0 12px; color: #475467; font-size: 14px; line-height: 1.55;">{html.escape(p)}</p>'
        for p in paragraphs
    )
    highlights_html = ""
    if highlights:
        rows_html = "".join(
            f"""
            <tr>
              <td style="padding: 8px 12px; border-bottom: 1px solid #EAECF0; color: #667085; font-size: 13px;">{html.escape(label)}</td>
              <td style="padding: 8px 12px; border-bottom: 1px solid #EAECF0; color: #101828; font-size: 13px; font-weight: 600; text-align: right;">{html.escape(value)}</td>
            </tr>
            """
            for label, value in highlights
        )
        highlights_html = f"""
        <table style="width: 100%; border-collapse: collapse; margin: 16px 0; background: #F9FAFB; border: 1px solid #EAECF0; border-radius: 10px;">
          {rows_html}
        </table>
        """

    return f"""\
<!doctype html>
<html>
  <body style="font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #101828; background: #F8FAFC; padding: 20px;">
    <div style="max-width: 520px; margin: 0 auto; background: #FFFFFF; padding: 28px; border: 1px solid #EAECF0; border-radius: 16px;">
      <div style="font-size: 13px; font-weight: 700; letter-spacing: 0.04em; color: #249AF3; text-transform: uppercase;">PaySplit</div>
      <h2 style="margin: 8px 0 16px; font-size: 20px; color: #101828;">{escaped_heading}</h2>
      <p style="margin: 0 0 14px; color: #101828; font-size: 14px; font-weight: 500;">{escaped_greeting}</p>
      {para_html}
      {highlights_html}
      <p style="margin: 18px 0 0; padding-top: 14px; border-top: 1px solid #F2F4F7; font-size: 12px; color: #667085;">
        {html.escape(footer_note)}
      </p>
    </div>
  </body>
</html>
"""


def get_or_create_notification_preferences(
    db: Session,
    user_id: uuid.UUID,
) -> NotificationPreference:
    """Return the user's NotificationPreference row, creating defaults if absent."""
    pref = db.scalar(
        select(NotificationPreference).where(NotificationPreference.user_id == user_id)
    )
    if pref is None:
        pref = NotificationPreference(
            user_id=user_id,
            email_salary_received=True,
            email_disbursement_receipt=True,
            email_failed_transfer_alert=True,
            email_monthly_split_summary=True,
            in_app_enabled=True,
        )
        db.add(pref)
        db.flush()
    return pref


def serialize_notification_preferences(
    pref: NotificationPreference,
) -> NotificationPreferencesRead:
    return NotificationPreferencesRead(
        email_salary_received=pref.email_salary_received,
        email_disbursement_receipt=pref.email_disbursement_receipt,
        email_failed_transfer_alert=pref.email_failed_transfer_alert,
        email_monthly_split_summary=pref.email_monthly_split_summary,
        in_app_enabled=pref.in_app_enabled,
        channels=NotificationChannelsRead(
            email_supported=True,
            in_app_supported=True,
            push_supported=False,
            sms_supported=False,
        ),
        mandatory_notices=list(MANDATORY_NOTICES),
    )


def update_notification_preferences(
    db: Session,
    *,
    user: User,
    email_salary_received: bool,
    email_disbursement_receipt: bool,
    email_failed_transfer_alert: bool,
    email_monthly_split_summary: bool,
) -> NotificationPreferencesRead:
    pref = get_or_create_notification_preferences(db, user.id)
    pref.email_salary_received = bool(email_salary_received)
    pref.email_disbursement_receipt = bool(email_disbursement_receipt)
    pref.email_failed_transfer_alert = bool(email_failed_transfer_alert)
    pref.email_monthly_split_summary = bool(email_monthly_split_summary)
    db.add(pref)
    db.commit()
    db.refresh(pref)
    return serialize_notification_preferences(pref)


def list_notification_events(
    db: Session,
    *,
    user_id: uuid.UUID,
    limit: int = 30,
) -> NotificationFeedResponse:
    events = list(
        db.scalars(
            select(NotificationEvent)
            .where(NotificationEvent.user_id == user_id)
            .order_by(NotificationEvent.created_at.desc())
            .limit(limit)
        ).all()
    )
    unread_count = int(
        db.scalar(
            select(func.count(NotificationEvent.id)).where(
                NotificationEvent.user_id == user_id,
                NotificationEvent.is_read.is_(False),
            )
        )
        or 0
    )
    return NotificationFeedResponse(
        notifications=[
            NotificationEventRead(
                id=ev.id,
                event_type=ev.event_type,
                category=ev.category,
                channel=ev.channel,
                title=ev.title,
                summary=ev.summary,
                email_status=ev.email_status,
                is_read=ev.is_read,
                created_at=ev.created_at,
            )
            for ev in events
        ],
        unread_count=unread_count,
    )


def mark_notifications_read(
    db: Session,
    *,
    user_id: uuid.UUID,
    event_id: uuid.UUID | None = None,
) -> int:
    """Mark one notification or all unread notifications for the user as read."""
    stmt = select(NotificationEvent).where(
        NotificationEvent.user_id == user_id,
        NotificationEvent.is_read.is_(False),
    )
    if event_id is not None:
        stmt = stmt.where(NotificationEvent.id == event_id)
    rows = list(db.scalars(stmt).all())
    for row in rows:
        row.is_read = True
        db.add(row)
    db.commit()
    return len(rows)


def _is_email_allowed(
    pref: NotificationPreference,
    *,
    event_type: str,
    category: str,
) -> bool:
    if category == "mandatory":
        return True
    if event_type == "salary_received":
        return bool(pref.email_salary_received)
    if event_type == "disbursement_receipt":
        return bool(pref.email_disbursement_receipt)
    if event_type == "failed_transfer_alert":
        return bool(pref.email_failed_transfer_alert)
    if event_type == "monthly_split_summary":
        return bool(pref.email_monthly_split_summary)
    return True


def _dispatch_notification(
    db: Session,
    *,
    user: User,
    event_type: str,
    category: str,
    dedupe_key: str,
    title: str,
    summary: str,
    subject: str,
    text_body: str,
    html_body: str,
    email_sender: EmailSender | None = None,
) -> tuple[NotificationEvent, bool]:
    """Send + record a deduplicated notification safely (never aborts ledger state).

    Returns `(event_row, deduplicated_flag)`.
    """
    normalized_key = dedupe_key.strip()[:180]
    existing = db.scalar(
        select(NotificationEvent).where(NotificationEvent.dedupe_key == normalized_key)
    )
    if existing is not None:
        return existing, True

    pref = get_or_create_notification_preferences(db, user.id)
    should_email = _is_email_allowed(pref, event_type=event_type, category=category)

    email_status = "suppressed_by_preference"
    if should_email:
        if email_sender is None:
            email_status = "skipped"
        else:
            try:
                email_sender.send_transactional_email(
                    template_key=event_type,
                    to_email=user.email,
                    subject=subject,
                    text_body=text_body,
                    html_body=html_body,
                )
                email_status = "sent"
            except Exception as exc:  # pragma: no cover - delivery failure guard
                logger.warning(
                    "Transactional email dispatch failed event_type=%s user_id=%s err=%s",
                    event_type,
                    user.id,
                    exc.__class__.__name__,
                )
                email_status = "failed"

    event = NotificationEvent(
        user_id=user.id,
        event_type=event_type,
        category=category,
        dedupe_key=normalized_key,
        channel="email",
        title=title[:160],
        summary=summary,
        email_status=email_status,
        is_read=False,
    )
    try:
        with db.begin_nested():
            db.add(event)
            db.flush()
    except IntegrityError:
        existing_race = db.scalar(
            select(NotificationEvent).where(
                NotificationEvent.dedupe_key == normalized_key
            )
        )
        if existing_race is not None:
            return existing_race, True
        raise

    return event, False


def notify_verification_result(
    db: Session,
    *,
    user: User,
    record: KycRecord,
    email_sender: EmailSender | None = None,
) -> NotificationEvent | None:
    """Send mandatory KYC verification outcome email without exposing raw IDs (13.3)."""
    if record.status not in {"approved", "rejected", "manual_review"}:
        return None

    first_name = user.first_name.strip() or "there"
    submission_ref = record.liveness_reference or str(record.id)
    dedupe_key = f"kyc_result:{user.id}:{record.id}:{record.status}:{submission_ref}"

    if record.status == "approved":
        subject = "Your PaySplit identity verification is approved"
        title = "Identity verification approved"
        summary = "Your KYC review passed. Your dedicated salary account and split tools are unlocked."
        paragraphs = [
            "Good news — your identity verification check has been approved.",
            "You can now provision your dedicated salary collection account, configure automatic split rules, and manage transfers inside PaySplit.",
        ]
        highlights = [("Verification Status", "Approved"), ("Account Tier", "Tier 1")]
    elif record.status == "manual_review":
        subject = "PaySplit identity verification is under review"
        title = "Verification requires review"
        summary = "Your verification check is undergoing manual review before financial actions unlock."
        paragraphs = [
            "Your latest identity verification submission requires additional review.",
            "Open PaySplit KYC Status to check required follow-up steps or re-submit a clear biometric check.",
        ]
        highlights = [("Verification Status", "Manual Review")]
    else:
        subject = "PaySplit identity verification needs attention"
        title = "Identity verification unsuccessful"
        summary = "Your recent verification attempt could not be approved. Please retry in PaySplit."
        paragraphs = [
            "We could not verify your latest submission.",
            record.next_action
            or "Please open your PaySplit account to review your verification status and try again.",
        ]
        highlights = [("Verification Status", "Rejected")]

    text_body = (
        f"Hi {first_name},\n\n"
        + "\n\n".join(paragraphs)
        + "\n\nFor your security, sensitive identity numbers are never included in emails.\n"
    )
    html_body = _render_transactional_html(
        heading=title,
        greeting=f"Hi {first_name},",
        paragraphs=paragraphs,
        highlights=highlights,
    )

    event, _ = _dispatch_notification(
        db,
        user=user,
        event_type="verification_result",
        category="mandatory",
        dedupe_key=dedupe_key,
        title=title,
        summary=summary,
        subject=subject,
        text_body=text_body,
        html_body=html_body,
        email_sender=email_sender,
    )
    return event


def notify_salary_received(
    db: Session,
    *,
    user: User,
    payment: IncomingPayment,
    salary_account: SalaryAccount,
    email_sender: EmailSender | None = None,
) -> NotificationEvent:
    """Send optional confirmed salary received notification (masked account details only)."""
    first_name = user.first_name.strip() or "there"
    formatted_amount = format_kobo_as_ngn(payment.amount_kobo)
    masked_acct = mask_account_number(salary_account.account_number)
    bank_label = salary_account.bank_name or "PaySplit Salary Account"
    occurred_text = (payment.confirmed_at or payment.occurred_at).astimezone(LAGOS_TZ).strftime(
        "%b %d, %Y at %I:%M %p WAT"
    )

    subject = f"Salary received: {formatted_amount}"
    title = f"Salary deposit confirmed ({formatted_amount})"
    summary = f"Confirmed deposit of {formatted_amount} into your {bank_label} ({masked_acct})."
    paragraphs = [
        f"A salary deposit of {formatted_amount} has settled in your dedicated collection account.",
        "Any active split rules configured on your account are evaluated automatically using the confirmed deposit amount.",
    ]
    highlights = [
        ("Amount Credited", formatted_amount),
        ("Salary Account", f"{bank_label} ({masked_acct})"),
        ("Settled On", occurred_text),
    ]
    if payment.sender_name:
        highlights.append(("Sender", payment.sender_name[:60]))

    text_body = (
        f"Hi {first_name},\n\n"
        f"{summary}\n"
        f"Settled on: {occurred_text}\n\n"
        "Open PaySplit to view your split execution breakdown and updated balances.\n"
    )
    html_body = _render_transactional_html(
        heading="Salary Deposit Confirmed",
        greeting=f"Hi {first_name},",
        paragraphs=paragraphs,
        highlights=highlights,
    )

    event, _ = _dispatch_notification(
        db,
        user=user,
        event_type="salary_received",
        category="optional",
        dedupe_key=f"salary_received:{payment.id}",
        title=title,
        summary=summary,
        subject=subject,
        text_body=text_body,
        html_body=html_body,
        email_sender=email_sender,
    )
    return event


def notify_disbursement_receipt(
    db: Session,
    *,
    user: User,
    item: SplitExecutionItem,
    destination_label: str,
    reference: str | None,
    email_sender: EmailSender | None = None,
) -> NotificationEvent:
    """Send optional receipt email per successful split disbursement (13.3)."""
    first_name = user.first_name.strip() or "there"
    amount_kobo = item.actual_amount_kobo or item.requested_amount_kobo
    formatted_amount = format_kobo_as_ngn(amount_kobo)
    kind_label = (
        "Wallet Allocation"
        if item.destination_type == "wallet"
        else "Beneficiary Disbursement"
    )
    ref_text = reference or str(item.id)

    subject = f"Receipt: {formatted_amount} to {destination_label}"
    title = f"Disbursement completed ({formatted_amount})"
    summary = f"{kind_label} of {formatted_amount} to {destination_label} succeeded (Ref: {ref_text})."
    paragraphs = [
        f"Your split instruction ({item.rule_name_snapshot}) settled {formatted_amount} to {destination_label}.",
        "You can download a PDF receipt anytime from your PaySplit Transactions page.",
    ]
    highlights = [
        ("Type", kind_label),
        ("Destination", destination_label),
        ("Amount", formatted_amount),
        ("Reference", ref_text),
    ]

    text_body = (
        f"Hi {first_name},\n\n"
        f"{summary}\n\n"
        "Sign in to PaySplit to download your PDF receipt.\n"
    )
    html_body = _render_transactional_html(
        heading="Disbursement Receipt",
        greeting=f"Hi {first_name},",
        paragraphs=paragraphs,
        highlights=highlights,
    )

    event, _ = _dispatch_notification(
        db,
        user=user,
        event_type="disbursement_receipt",
        category="optional",
        dedupe_key=f"disbursement_receipt:{item.id}",
        title=title,
        summary=summary,
        subject=subject,
        text_body=text_body,
        html_body=html_body,
        email_sender=email_sender,
    )
    return event


def notify_failed_transfer_alert(
    db: Session,
    *,
    user: User,
    item: SplitExecutionItem,
    destination_label: str,
    reason: str | None,
    email_sender: EmailSender | None = None,
) -> NotificationEvent:
    """Send optional alert email when a split disbursement fails."""
    first_name = user.first_name.strip() or "there"
    formatted_amount = format_kobo_as_ngn(item.requested_amount_kobo)
    safe_reason = (
        (reason or "The transfer could not be completed by the payment provider.")
        .strip()
        [:160]
    )

    subject = f"Action needed: Split disbursement of {formatted_amount} failed"
    title = f"Transfer failed ({destination_label})"
    summary = (
        f"Disbursement of {formatted_amount} to {destination_label} failed. "
        "Your balance remains safely uncharged."
    )
    paragraphs = [
        f"A scheduled transfer of {formatted_amount} to {destination_label} ({item.rule_name_snapshot}) could not be completed.",
        "No permanent balance deduction was left on your salary account. You can reconcile or retry this item safely inside Split Executions.",
    ]
    highlights = [
        ("Destination", destination_label),
        ("Requested Amount", formatted_amount),
        ("Reason", safe_reason),
    ]

    text_body = (
        f"Hi {first_name},\n\n"
        f"{summary}\n"
        f"Details: {safe_reason}\n"
    )
    html_body = _render_transactional_html(
        heading="Failed Transfer Alert",
        greeting=f"Hi {first_name},",
        paragraphs=paragraphs,
        highlights=highlights,
    )

    event, _ = _dispatch_notification(
        db,
        user=user,
        event_type="failed_transfer_alert",
        category="optional",
        dedupe_key=f"failed_transfer_alert:{item.id}:attempt:{item.retry_count}",
        title=title,
        summary=summary,
        subject=subject,
        text_body=text_body,
        html_body=html_body,
        email_sender=email_sender,
    )
    return event


def notify_security_event(
    db: Session,
    *,
    user: User,
    dedupe_key: str,
    title: str,
    summary: str,
    email_sender: EmailSender | None = None,
) -> NotificationEvent:
    """Send mandatory security notice (password update, closure, re-auth sensitive change)."""
    first_name = user.first_name.strip() or "there"
    text_body = (
        f"Hi {first_name},\n\n"
        f"{summary}\n\n"
        "If you did not perform this change, please contact PaySplit support immediately.\n"
    )
    html_body = _render_transactional_html(
        heading=title,
        greeting=f"Hi {first_name},",
        paragraphs=[
            summary,
            "If you did not authorize this security update, reset your password or contact support immediately.",
        ],
        highlights=[("Security Event", title)],
    )
    event, _ = _dispatch_notification(
        db,
        user=user,
        event_type="security_notice",
        category="mandatory",
        dedupe_key=dedupe_key,
        title=title,
        summary=summary,
        subject=f"PaySplit security alert: {title}",
        text_body=text_body,
        html_body=html_body,
        email_sender=email_sender,
    )
    return event


def send_monthly_split_summary(
    db: Session,
    *,
    user: User,
    year: int | None = None,
    month: int | None = None,
    email_sender: EmailSender | None = None,
) -> MonthlySummaryDispatchResponse:
    """Compute and send a deduplicated monthly split summary email for `(year, month)`."""
    now_lagos = datetime.now(LAGOS_TZ)
    target_year = year or now_lagos.year
    target_month = month or now_lagos.month
    last_day = calendar.monthrange(target_year, target_month)[1]

    start_lagos = datetime(target_year, target_month, 1, 0, 0, 0, tzinfo=LAGOS_TZ)
    end_lagos = datetime(target_year, target_month, last_day, 23, 59, 59, 999999, tzinfo=LAGOS_TZ)
    start_utc = start_lagos.astimezone(UTC)
    end_utc = end_lagos.astimezone(UTC)

    period_label = start_lagos.strftime("%B %Y")

    txs = list(
        db.scalars(
            select(LedgerTransaction).where(
                LedgerTransaction.user_id == user.id,
                LedgerTransaction.status == "successful",
                LedgerTransaction.created_at >= start_utc,
                LedgerTransaction.created_at <= end_utc,
            )
        ).all()
    )
    # Use settled_at when present; re-filter cleanly so historical tests work too
    all_user_txs = list(
        db.scalars(
            select(LedgerTransaction).where(
                LedgerTransaction.user_id == user.id,
                LedgerTransaction.status == "successful",
            )
        ).all()
    )
    txs_in_period = [
        tx
        for tx in all_user_txs
        if start_utc <= ((tx.settled_at or tx.created_at).replace(tzinfo=UTC) if (tx.settled_at or tx.created_at).tzinfo is None else (tx.settled_at or tx.created_at).astimezone(UTC)) <= end_utc
    ]

    salary_received_kobo = sum(
        tx.amount_kobo for tx in txs_in_period if tx.transaction_type == "salary_receipt"
    )
    wallets_allocated_kobo = sum(
        tx.amount_kobo for tx in txs_in_period if tx.transaction_type == "wallet_allocation"
    )
    beneficiaries_transferred_kobo = sum(
        tx.amount_kobo
        for tx in txs_in_period
        if tx.transaction_type == "beneficiary_transfer"
    )

    executions = list(
        db.scalars(
            select(SplitExecution).where(
                SplitExecution.user_id == user.id,
                SplitExecution.created_at >= start_utc,
                SplitExecution.created_at <= end_utc,
            )
        ).all()
    )
    successful_runs = sum(1 for ex in executions if ex.status in {"successful", "partially_completed"})

    salary_acct = db.scalar(select(SalaryAccount).where(SalaryAccount.user_id == user.id))
    remaining_salary_kobo = 0
    if salary_acct is not None:
        from app.services.ledger import get_account_balance

        remaining_salary_kobo = get_account_balance(
            db, salary_acct.ledger_account_id
        ).available_balance_kobo

    first_name = user.first_name.strip() or "there"
    formatted_salary = format_kobo_as_ngn(salary_received_kobo)
    formatted_wallets = format_kobo_as_ngn(wallets_allocated_kobo)
    formatted_beneficiaries = format_kobo_as_ngn(beneficiaries_transferred_kobo)
    formatted_remaining = format_kobo_as_ngn(remaining_salary_kobo)

    subject = f"Your {period_label} PaySplit Monthly Split Summary"
    title = f"Monthly Split Summary — {period_label}"
    summary_text = (
        f"{period_label}: Received {formatted_salary}, split {formatted_wallets} to Wallets and "
        f"{formatted_beneficiaries} to Beneficiaries across {successful_runs} run(s)."
    )
    paragraphs = [
        f"Here is your PaySplit activity summary for {period_label}.",
        "You can download full reconciled CSV or PDF statements anytime under Transactions.",
    ]
    highlights = [
        ("Confirmed Salary Received", formatted_salary),
        ("Allocated to Wallets", formatted_wallets),
        ("Sent to Beneficiaries", formatted_beneficiaries),
        ("Current Salary Account Balance", formatted_remaining),
        ("Completed Split Runs", str(successful_runs)),
    ]

    text_body = f"Hi {first_name},\n\n{summary_text}\n"
    html_body = _render_transactional_html(
        heading=title,
        greeting=f"Hi {first_name},",
        paragraphs=paragraphs,
        highlights=highlights,
    )

    event, deduplicated = _dispatch_notification(
        db,
        user=user,
        event_type="monthly_split_summary",
        category="optional",
        dedupe_key=f"monthly_summary:{user.id}:{target_year:04d}-{target_month:02d}",
        title=title,
        summary=summary_text,
        subject=subject,
        text_body=text_body,
        html_body=html_body,
        email_sender=email_sender,
    )
    db.commit()
    db.refresh(event)

    return MonthlySummaryDispatchResponse(
        period_label=period_label,
        deduplicated=deduplicated,
        email_status=event.email_status,
        salary_received_kobo=salary_received_kobo,
        formatted_salary_received=formatted_salary,
        wallets_allocated_kobo=wallets_allocated_kobo,
        formatted_wallets_allocated=formatted_wallets,
        beneficiaries_transferred_kobo=beneficiaries_transferred_kobo,
        formatted_beneficiaries_transferred=formatted_beneficiaries,
        remaining_salary_kobo=remaining_salary_kobo,
        formatted_remaining_salary=formatted_remaining,
        successful_split_runs=successful_runs,
        notification=NotificationEventRead(
            id=event.id,
            event_type=event.event_type,
            category=event.category,
            channel=event.channel,
            title=event.title,
            summary=event.summary,
            email_status=event.email_status,
            is_read=event.is_read,
            created_at=event.created_at,
        ),
    )
