"""Double-entry ledger ORM models: accounts, transactions, and immutable entries."""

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
    from app.models.user import User

LedgerAccountType = Literal["salary_account", "wallet", "external", "system"]
TransactionType = Literal[
    "salary_receipt",
    "wallet_allocation",
    "wallet_to_salary",
    "beneficiary_transfer",
    "fee",
    "reversal",
    "adjustment",
]
TransactionStatus = Literal["pending", "successful", "failed", "reversed"]
EntryDirection = Literal["debit", "credit"]

VALID_LEDGER_ACCOUNT_TYPES: frozenset[str] = frozenset(
    {"salary_account", "wallet", "external", "system"}
)
VALID_TRANSACTION_TYPES: frozenset[str] = frozenset(
    {
        "salary_receipt",
        "wallet_allocation",
        "wallet_to_salary",
        "beneficiary_transfer",
        "fee",
        "reversal",
        "adjustment",
    }
)
VALID_TRANSACTION_STATUSES: frozenset[str] = frozenset(
    {"pending", "successful", "failed", "reversed"}
)
VALID_ENTRY_DIRECTIONS: frozenset[str] = frozenset({"debit", "credit"})


class LedgerAccount(Base):
    """Account node in PaySplit's double-entry chart of accounts."""

    __tablename__ = "ledger_accounts"
    __table_args__ = (
        CheckConstraint(
            "account_type IN ('salary_account', 'wallet', 'external', 'system')",
            name="account_type",
        ),
        CheckConstraint("char_length(currency) = 3", name="currency_len"),
        CheckConstraint(
            "(NOT allow_negative) OR (account_type IN ('external', 'system'))",
            name="customer_non_negative",
        ),
        Index("ix_ledger_accounts_user_type", "user_id", "account_type"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    account_type: Mapped[str] = mapped_column(String(32), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    currency: Mapped[str] = mapped_column(
        String(3), nullable=False, default="NGN", server_default="NGN"
    )
    allow_negative: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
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

    user: Mapped[Optional["User"]] = relationship(back_populates="ledger_accounts")
    entries: Mapped[list["LedgerEntry"]] = relationship(
        back_populates="account",
        order_by="LedgerEntry.created_at",
    )


class LedgerTransaction(Base):
    """Auditable financial transaction grouping balanced debit/credit ledger entries."""

    __tablename__ = "transactions"
    __table_args__ = (
        CheckConstraint(
            "transaction_type IN ("
            "'salary_receipt', 'wallet_allocation', 'wallet_to_salary', "
            "'beneficiary_transfer', 'fee', 'reversal', 'adjustment'"
            ")",
            name="transaction_type",
        ),
        CheckConstraint(
            "status IN ('pending', 'successful', 'failed', 'reversed')",
            name="status",
        ),
        CheckConstraint("amount_kobo > 0", name="amount_positive"),
        CheckConstraint("char_length(currency) = 3", name="currency_len"),
        CheckConstraint(
            "reversed_transaction_id IS NULL OR reversed_transaction_id <> id",
            name="no_self_reversal",
        ),
        Index(
            "uq_transactions_reversed_transaction_id",
            "reversed_transaction_id",
            unique=True,
            postgresql_where=text("reversed_transaction_id IS NOT NULL"),
        ),
        Index("ix_transactions_user_created", "user_id", "created_at"),
        Index("ix_transactions_status", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    reference: Mapped[str] = mapped_column(
        String(64), unique=True, nullable=False
    )
    transaction_type: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="successful", server_default="successful"
    )
    idempotency_key: Mapped[str] = mapped_column(
        String(128), unique=True, nullable=False
    )
    amount_kobo: Mapped[int] = mapped_column(BigInteger, nullable=False)
    currency: Mapped[str] = mapped_column(
        String(3), nullable=False, default="NGN", server_default="NGN"
    )
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    provider_reference: Mapped[Optional[str]] = mapped_column(
        String(128), nullable=True, index=True
    )
    reversed_transaction_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("transactions.id", ondelete="RESTRICT"),
        nullable=True,
    )
    metadata_json: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSONB().with_variant(JSON(), "sqlite"), nullable=True
    )
    settled_at: Mapped[Optional[datetime]] = mapped_column(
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

    user: Mapped[Optional["User"]] = relationship(back_populates="transactions")
    entries: Mapped[list["LedgerEntry"]] = relationship(
        back_populates="transaction",
        order_by="LedgerEntry.created_at",
    )
    reversed_transaction: Mapped[Optional["LedgerTransaction"]] = relationship(
        remote_side="LedgerTransaction.id",
        back_populates="reversal_transaction",
    )
    reversal_transaction: Mapped[Optional["LedgerTransaction"]] = relationship(
        back_populates="reversed_transaction",
        uselist=False,
    )


class LedgerEntry(Base):
    """Immutable single debit or credit leg belonging to a LedgerTransaction."""

    __tablename__ = "ledger_entries"
    __table_args__ = (
        CheckConstraint(
            "direction IN ('debit', 'credit')",
            name="direction",
        ),
        CheckConstraint("amount_kobo > 0", name="amount_positive"),
        CheckConstraint("char_length(currency) = 3", name="currency_len"),
        Index("ix_ledger_entries_account_tx", "account_id", "transaction_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    transaction_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("transactions.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    account_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("ledger_accounts.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    direction: Mapped[str] = mapped_column(String(16), nullable=False)
    amount_kobo: Mapped[int] = mapped_column(BigInteger, nullable=False)
    currency: Mapped[str] = mapped_column(
        String(3), nullable=False, default="NGN", server_default="NGN"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    transaction: Mapped["LedgerTransaction"] = relationship(back_populates="entries")
    account: Mapped["LedgerAccount"] = relationship(back_populates="entries")
