"""SplitExecution and SplitExecutionItem ORM models (FR-18, FR-19, FR-20, FR-28)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal, Optional

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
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
    from app.models.beneficiary import Beneficiary
    from app.models.ledger import LedgerTransaction
    from app.models.salary import IncomingPayment
    from app.models.split_rule import SplitRule
    from app.models.user import User
    from app.models.wallet import Wallet

SplitTriggerType = Literal["automatic", "manual"]
SplitExecutionStatus = Literal[
    "processing",
    "successful",
    "partially_completed",
    "failed",
    "pending",
]
SplitExecutionItemStatus = Literal["successful", "pending", "failed", "skipped"]

VALID_SPLIT_TRIGGERS: frozenset[str] = frozenset({"automatic", "manual"})
VALID_SPLIT_EXECUTION_STATUSES: frozenset[str] = frozenset(
    {"processing", "successful", "partially_completed", "failed", "pending"}
)
VALID_SPLIT_ITEM_STATUSES: frozenset[str] = frozenset(
    {"successful", "pending", "failed", "skipped"}
)


class SplitExecution(Base):
    """Single automatic or manual split batch run over a user's active SplitRules."""

    __tablename__ = "split_executions"
    __table_args__ = (
        CheckConstraint(
            "trigger_type IN ('automatic', 'manual')",
            name="trigger_type",
        ),
        CheckConstraint(
            "status IN ('processing', 'successful', 'partially_completed', 'failed', 'pending')",
            name="status",
        ),
        CheckConstraint("char_length(currency) = 3", name="currency_len"),
        CheckConstraint("salary_amount_kobo >= 0", name="salary_non_negative"),
        CheckConstraint("available_before_kobo >= 0", name="available_non_negative"),
        Index(
            "uq_split_executions_source_payment",
            "source_payment_id",
            unique=True,
            postgresql_where=text("source_payment_id IS NOT NULL"),
            sqlite_where=text("source_payment_id IS NOT NULL"),
        ),
        Index("ix_split_executions_user_created", "user_id", "created_at"),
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
    execution_ref: Mapped[str] = mapped_column(
        String(64), unique=True, nullable=False
    )
    source_payment_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("incoming_payments.id", ondelete="RESTRICT"),
        nullable=True,
    )
    trigger_type: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="processing", server_default="processing"
    )
    currency: Mapped[str] = mapped_column(
        String(3), nullable=False, default="NGN", server_default="NGN"
    )
    salary_amount_kobo: Mapped[int] = mapped_column(BigInteger, nullable=False)
    available_before_kobo: Mapped[int] = mapped_column(BigInteger, nullable=False)
    total_wallet_allocated_kobo: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    total_beneficiary_allocated_kobo: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    total_pending_kobo: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    remaining_salary_kobo: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    idempotency_key: Mapped[str] = mapped_column(
        String(128), unique=True, nullable=False
    )
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    completed_at: Mapped[Optional[datetime]] = mapped_column(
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

    user: Mapped["User"] = relationship(back_populates="split_executions")
    source_payment: Mapped[Optional["IncomingPayment"]] = relationship()
    items: Mapped[list["SplitExecutionItem"]] = relationship(
        back_populates="execution",
        cascade="all, delete-orphan",
        order_by="SplitExecutionItem.priority.asc(), SplitExecutionItem.created_at.asc()",
    )


class SplitExecutionItem(Base):
    """Per-rule execution record with immutable snapshots, ledger tx link, and retry log."""

    __tablename__ = "split_execution_items"
    __table_args__ = (
        CheckConstraint(
            "destination_type IN ('wallet', 'beneficiary')",
            name="destination_type",
        ),
        CheckConstraint("method IN ('fixed', 'percentage')", name="method"),
        CheckConstraint(
            "status IN ('successful', 'pending', 'failed', 'skipped')",
            name="status",
        ),
        CheckConstraint("priority >= 1 AND priority <= 10", name="priority_range"),
        CheckConstraint("requested_amount_kobo >= 0", name="requested_non_negative"),
        CheckConstraint("actual_amount_kobo >= 0", name="actual_non_negative"),
        Index(
            "ix_split_execution_items_exec_priority",
            "execution_id",
            "priority",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    execution_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("split_executions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    split_rule_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("split_rules.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    destination_type: Mapped[str] = mapped_column(String(24), nullable=False)
    wallet_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("wallets.id", ondelete="SET NULL"),
        nullable=True,
    )
    beneficiary_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("beneficiaries.id", ondelete="SET NULL"),
        nullable=True,
    )
    rule_name_snapshot: Mapped[str] = mapped_column(String(100), nullable=False)
    destination_name_snapshot: Mapped[str] = mapped_column(String(120), nullable=False)
    destination_detail_snapshot: Mapped[Optional[str]] = mapped_column(
        String(180), nullable=True
    )
    method: Mapped[str] = mapped_column(String(24), nullable=False)
    value: Mapped[int] = mapped_column(BigInteger, nullable=False)
    priority: Mapped[int] = mapped_column(Integer, nullable=False)
    requested_amount_kobo: Mapped[int] = mapped_column(BigInteger, nullable=False)
    actual_amount_kobo: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    available_at_evaluation_kobo: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    ledger_transaction_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("transactions.id", ondelete="RESTRICT"),
        unique=True,
        nullable=True,
    )
    provider_ref: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    idempotency_key: Mapped[str] = mapped_column(
        String(128), unique=True, nullable=False
    )
    retry_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    last_attempt_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    attempt_history: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB().with_variant(JSON(), "sqlite"),
        nullable=False,
        default=list,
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

    execution: Mapped["SplitExecution"] = relationship(back_populates="items")
    split_rule: Mapped[Optional["SplitRule"]] = relationship()
    wallet: Mapped[Optional["Wallet"]] = relationship()
    beneficiary: Mapped[Optional["Beneficiary"]] = relationship()
    ledger_transaction: Mapped[Optional["LedgerTransaction"]] = relationship()
