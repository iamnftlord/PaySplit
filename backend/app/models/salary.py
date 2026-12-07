"""Salary collection account and incoming payment ORM models (FR-07, FR-08)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal, Optional

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    Uuid,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base

if TYPE_CHECKING:
    from app.models.ledger import LedgerAccount, LedgerTransaction
    from app.models.user import User

SalaryAccountStatus = Literal["pending", "active", "failed"]
IncomingPaymentRecordStatus = Literal["received", "confirmed", "failed"]

VALID_SALARY_ACCOUNT_STATUSES: frozenset[str] = frozenset(
    {"pending", "active", "failed"}
)
VALID_INCOMING_PAYMENT_STATUSES: frozenset[str] = frozenset(
    {"received", "confirmed", "failed"}
)


class SalaryAccount(Base):
    """Dedicated virtual collection account provisioned after KYC approval."""

    __tablename__ = "salary_accounts"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'active', 'failed')",
            name="status",
        ),
        CheckConstraint("char_length(currency) = 3", name="currency_len"),
        Index(
            "uq_salary_accounts_account_number",
            "account_number",
            unique=True,
            postgresql_where=text("account_number IS NOT NULL"),
        ),
        Index(
            "uq_salary_accounts_provider_ref",
            "provider_ref",
            unique=True,
            postgresql_where=text("provider_ref IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
        index=True,
    )
    ledger_account_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("ledger_accounts.id", ondelete="RESTRICT"),
        unique=True,
        nullable=False,
    )
    account_name: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    account_number: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    bank_name: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    bank_code: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    currency: Mapped[str] = mapped_column(
        String(3), nullable=False, default="NGN", server_default="NGN"
    )
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="pending", server_default="pending"
    )
    provider: Mapped[str] = mapped_column(
        String(32), nullable=False, default="mock", server_default="mock"
    )
    provider_ref: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    failure_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    provisioned_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    user: Mapped["User"] = relationship(back_populates="salary_account")
    ledger_account: Mapped["LedgerAccount"] = relationship()
    incoming_payments: Mapped[list["IncomingPayment"]] = relationship(
        back_populates="salary_account",
        order_by="IncomingPayment.occurred_at.desc()",
    )


class IncomingPayment(Base):
    """Auditable salary receipt event tied 1:1 to a unique provider reference and ledger tx."""

    __tablename__ = "incoming_payments"
    __table_args__ = (
        CheckConstraint(
            "status IN ('received', 'confirmed', 'failed')",
            name="status",
        ),
        CheckConstraint("amount_kobo > 0", name="amount_positive"),
        CheckConstraint("char_length(currency) = 3", name="currency_len"),
        Index("ix_incoming_payments_user_occurred", "user_id", "occurred_at"),
        Index("ix_incoming_payments_account_status", "salary_account_id", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    salary_account_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("salary_accounts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    provider: Mapped[str] = mapped_column(
        String(32), nullable=False, default="mock", server_default="mock"
    )
    provider_ref: Mapped[str] = mapped_column(
        String(128), unique=True, nullable=False
    )
    ledger_transaction_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("transactions.id", ondelete="RESTRICT"),
        unique=True,
        nullable=True,
    )
    amount_kobo: Mapped[int] = mapped_column(BigInteger, nullable=False)
    currency: Mapped[str] = mapped_column(
        String(3), nullable=False, default="NGN", server_default="NGN"
    )
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="received", server_default="received"
    )
    narration: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    sender_name: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    sender_bank: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    is_admin_test: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    provider_env: Mapped[str] = mapped_column(
        String(32), nullable=False, default="mock", server_default="mock"
    )
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    confirmed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    raw_payload: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSONB().with_variant(JSON(), "sqlite"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    user: Mapped["User"] = relationship(back_populates="incoming_payments")
    salary_account: Mapped["SalaryAccount"] = relationship(
        back_populates="incoming_payments"
    )
    ledger_transaction: Mapped[Optional["LedgerTransaction"]] = relationship()
