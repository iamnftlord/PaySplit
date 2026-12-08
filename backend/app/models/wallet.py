"""Purpose Wallet ORM model (FR-09, FR-10)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Literal, Optional

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base

if TYPE_CHECKING:
    from app.models.ledger import LedgerAccount
    from app.models.user import User

WalletCategory = Literal[
    "Savings",
    "Emergency",
    "Rent",
    "Bills",
    "Education",
    "Travel",
    "Investment",
    "Other",
]

WalletAccentColor = Literal["green", "coral", "violet", "blue"]

VALID_WALLET_CATEGORIES: tuple[str, ...] = (
    "Savings",
    "Emergency",
    "Rent",
    "Bills",
    "Education",
    "Travel",
    "Investment",
    "Other",
)

WALLET_CATEGORY_LOOKUP: dict[str, str] = {
    cat.lower(): cat for cat in VALID_WALLET_CATEGORIES
}

VALID_WALLET_ACCENT_COLORS: tuple[str, ...] = (
    "green",
    "coral",
    "violet",
    "blue",
)

WALLET_ACCENT_COLOR_LOOKUP: dict[str, str] = {
    color.lower(): color for color in VALID_WALLET_ACCENT_COLORS
}


class Wallet(Base):
    """Internal PaySplit goal wallet backed 1:1 by a double-entry ledger account."""

    __tablename__ = "wallets"
    __table_args__ = (
        CheckConstraint(
            "category IN ("
            "'Savings', 'Emergency', 'Rent', 'Bills', "
            "'Education', 'Travel', 'Investment', 'Other'"
            ")",
            name="category",
        ),
        CheckConstraint(
            "accent_color IS NULL OR accent_color IN ('green', 'coral', 'violet', 'blue')",
            name="accent_color",
        ),
        CheckConstraint(
            "target_amount_kobo IS NULL OR target_amount_kobo > 0",
            name="target_positive",
        ),
        CheckConstraint("char_length(currency) = 3", name="currency_len"),
        Index("ix_wallets_user_created", "user_id", "created_at"),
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
    ledger_account_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("ledger_accounts.id", ondelete="RESTRICT"),
        unique=True,
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    accent_color: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    target_amount_kobo: Mapped[Optional[int]] = mapped_column(
        BigInteger, nullable=True
    )
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    currency: Mapped[str] = mapped_column(
        String(3), nullable=False, default="NGN", server_default="NGN"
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

    user: Mapped["User"] = relationship(back_populates="wallets")
    ledger_account: Mapped["LedgerAccount"] = relationship()
