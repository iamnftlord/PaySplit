"""KYC verification record ORM model."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Optional

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base

if TYPE_CHECKING:
    from app.models.user import User


class KycRecord(Base):
    """Stores a user's KYC verification state with masked/hashed identity identifiers."""

    __tablename__ = "kyc_records"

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
    country: Mapped[str] = mapped_column(String(2), nullable=False)
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="not_started", server_default="not_started"
    )

    provider: Mapped[str] = mapped_column(
        String(32), nullable=False, default="mock", server_default="mock"
    )
    provider_reference: Mapped[Optional[str]] = mapped_column(
        String(128), nullable=True, index=True
    )
    provider_raw_status: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

    # Identity stage (BVN or NIN in Nigeria). Raw identifiers are never stored.
    id_type: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    masked_identifier: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    identifier_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    identity_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="not_started", server_default="not_started"
    )
    identity_otp_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    identity_otp_expires_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    identity_otp_attempts: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    identity_verified_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Liveness stage
    liveness_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="not_started", server_default="not_started"
    )
    liveness_reference: Mapped[Optional[str]] = mapped_column(
        String(128), nullable=True
    )
    liveness_simulated_outcome: Mapped[Optional[str]] = mapped_column(
        String(32), nullable=True
    )
    liveness_submitted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    liveness_verified_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    failure_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    next_action: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    approved_at: Mapped[Optional[datetime]] = mapped_column(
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

    user: Mapped["User"] = relationship(back_populates="kyc_record")
