"""SplitRule ORM model for salary distribution configuration (FR-14 -> FR-17)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Literal, Optional

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base

if TYPE_CHECKING:
    from app.models.beneficiary import Beneficiary
    from app.models.user import User
    from app.models.wallet import Wallet

SplitDestinationType = Literal["wallet", "beneficiary"]
SplitAllocationMethod = Literal["fixed", "percentage"]
SplitRuleStatus = Literal["draft", "active", "paused"]

VALID_DESTINATION_TYPES: frozenset[str] = frozenset({"wallet", "beneficiary"})
VALID_ALLOCATION_METHODS: frozenset[str] = frozenset({"fixed", "percentage"})
VALID_SPLIT_RULE_STATUSES: frozenset[str] = frozenset({"draft", "active", "paused"})


class SplitRule(Base):
    """Salary distribution rule mapping one destination to fixed kobo or percentage bps."""

    __tablename__ = "split_rules"
    __table_args__ = (
        CheckConstraint(
            "destination_type IN ('wallet', 'beneficiary')",
            name="destination_type",
        ),
        CheckConstraint(
            "(destination_type = 'wallet' AND wallet_id IS NOT NULL AND beneficiary_id IS NULL) "
            "OR (destination_type = 'beneficiary' AND beneficiary_id IS NOT NULL AND wallet_id IS NULL)",
            name="single_destination",
        ),
        CheckConstraint(
            "method IN ('fixed', 'percentage')",
            name="method",
        ),
        # Stored `value`: kobo (> 0) for `fixed`; basis points (1..10000 = 0.01%..100.00%) for `percentage`.
        CheckConstraint(
            "(method = 'fixed' AND value > 0) "
            "OR (method = 'percentage' AND value >= 1 AND value <= 10000)",
            name="value_range",
        ),
        CheckConstraint(
            "priority >= 1 AND priority <= 10",
            name="priority_range",
        ),
        CheckConstraint(
            "status IN ('draft', 'active', 'paused')",
            name="status",
        ),
        Index(
            "uq_split_rules_active_wallet",
            "wallet_id",
            unique=True,
            postgresql_where=text("wallet_id IS NOT NULL AND NOT is_deleted"),
            sqlite_where=text("wallet_id IS NOT NULL AND is_deleted = 0"),
        ),
        Index(
            "uq_split_rules_active_beneficiary",
            "beneficiary_id",
            unique=True,
            postgresql_where=text("beneficiary_id IS NOT NULL AND NOT is_deleted"),
            sqlite_where=text("beneficiary_id IS NOT NULL AND is_deleted = 0"),
        ),
        Index(
            "ix_split_rules_user_active_priority",
            "user_id",
            "is_deleted",
            "priority",
            "created_at",
        ),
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
    name: Mapped[str] = mapped_column(String(100), nullable=False)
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
    method: Mapped[str] = mapped_column(String(24), nullable=False)
    value: Mapped[int] = mapped_column(BigInteger, nullable=False)
    priority: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="draft", server_default="draft"
    )
    is_deleted: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    deleted_at: Mapped[Optional[datetime]] = mapped_column(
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

    user: Mapped["User"] = relationship(back_populates="split_rules")
    wallet: Mapped[Optional["Wallet"]] = relationship()
    beneficiary: Mapped[Optional["Beneficiary"]] = relationship()
