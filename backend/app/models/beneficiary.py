"""External Beneficiary ORM model with soft-delete support (FR-12, FR-13)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Literal, Optional

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base

if TYPE_CHECKING:
    from app.models.user import User

BeneficiaryCategory = Literal[
    "Emergency",
    "Family",
    "Personal",
    "Rent",
    "Utilities",
    "Education",
    "Bills",
    "Other",
]

VALID_BENEFICIARY_CATEGORIES: tuple[str, ...] = (
    "Emergency",
    "Family",
    "Personal",
    "Rent",
    "Utilities",
    "Education",
    "Bills",
    "Other",
)

BENEFICIARY_CATEGORY_LOOKUP: dict[str, str] = {
    cat.lower(): cat for cat in VALID_BENEFICIARY_CATEGORIES
}


class Beneficiary(Base):
    """Saved external bank recipient for automated PaySplit salary transfers."""

    __tablename__ = "beneficiaries"
    __table_args__ = (
        CheckConstraint(
            "category IN ("
            "'Emergency', 'Family', 'Personal', 'Rent', 'Utilities', "
            "'Education', 'Bills', 'Other'"
            ")",
            name="category",
        ),
        Index(
            "ix_beneficiaries_user_active_created",
            "user_id",
            "is_deleted",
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
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    bank_code: Mapped[str] = mapped_column(String(16), nullable=False)
    bank_name: Mapped[str] = mapped_column(String(120), nullable=False)
    account_number: Mapped[str] = mapped_column(String(32), nullable=False)
    account_name: Mapped[str] = mapped_column(String(150), nullable=False)
    narration: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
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

    user: Mapped["User"] = relationship(back_populates="beneficiaries")
