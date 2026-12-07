"""Admin ORM models: separate admin accounts, password resets, audit logs, and pay-in test runs (FR-29 -> FR-33)."""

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
    Integer,
    String,
    Text,
    Uuid,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base

if TYPE_CHECKING:
    from app.models.salary import IncomingPayment
    from app.models.split_execution import SplitExecution
    from app.models.user import User

AdminRole = Literal["super_admin", "admin", "support"]


class AdminUser(Base):
    """Separate PaySplit administrator identity completely isolated from customer accounts."""

    __tablename__ = "admin_users"
    __table_args__ = (
        CheckConstraint(
            "role IN ('super_admin', 'admin', 'support')",
            name="role",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    first_name: Mapped[str] = mapped_column(String(100), nullable=False)
    last_name: Mapped[str] = mapped_column(String(100), nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    phone_number: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(
        String(32), nullable=False, default="admin", server_default="admin"
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    last_login_at: Mapped[Optional[datetime]] = mapped_column(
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

    password_resets: Mapped[list["AdminPasswordReset"]] = relationship(
        back_populates="admin",
        cascade="all, delete-orphan",
    )
    audit_logs: Mapped[list["AdminAuditLog"]] = relationship(
        back_populates="admin",
    )
    payin_runs: Mapped[list["AdminPayinRun"]] = relationship(
        back_populates="admin",
    )


class AdminPasswordReset(Base):
    """HMAC-hashed single-use password reset verification codes for admins (FR-29)."""

    __tablename__ = "admin_password_resets"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    admin_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    code_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    attempts: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    used_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    admin: Mapped["AdminUser"] = relationship(back_populates="password_resets")


class AdminAuditLog(Base):
    """Immutable audit log capturing admin sign-ins and sensitive administrative operations (14.2)."""

    __tablename__ = "admin_audit_logs"
    __table_args__ = (
        Index("ix_admin_audit_logs_created", "created_at"),
        Index("ix_admin_audit_logs_admin_action", "admin_id", "action"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    admin_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    admin_email: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    target_type: Mapped[Optional[str]] = mapped_column(String(48), nullable=True)
    target_id: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    metadata_json: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSONB().with_variant(JSON(), "sqlite"), nullable=True
    )
    ip_address: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    admin: Mapped[Optional["AdminUser"]] = relationship(back_populates="audit_logs")


class AdminPayinRun(Base):
    """Auditable record of each admin-initiated pay-in test run and its split outcome (14.6)."""

    __tablename__ = "admin_payin_runs"
    __table_args__ = (
        CheckConstraint(
            "submitted_status IN ('received', 'confirmed', 'failed')",
            name="submitted_status",
        ),
        Index("ix_admin_payin_runs_created", "created_at"),
        Index("ix_admin_payin_runs_user_created", "user_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    admin_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    incoming_payment_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("incoming_payments.id", ondelete="SET NULL"),
        nullable=True,
    )
    split_execution_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("split_executions.id", ondelete="SET NULL"),
        nullable=True,
    )
    provider_env: Mapped[str] = mapped_column(
        String(32), nullable=False, default="mock", server_default="mock"
    )
    provider_ref: Mapped[str] = mapped_column(String(128), nullable=False)
    submitted_status: Mapped[str] = mapped_column(String(24), nullable=False)
    submitted_amount_kobo: Mapped[int] = mapped_column(BigInteger, nullable=False)
    confirmed_amount_kobo: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    overall_result: Mapped[str] = mapped_column(String(48), nullable=False)
    result_snapshot: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSONB().with_variant(JSON(), "sqlite"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    admin: Mapped[Optional["AdminUser"]] = relationship(back_populates="payin_runs")
    user: Mapped["User"] = relationship()
    incoming_payment: Mapped[Optional["IncomingPayment"]] = relationship()
    split_execution: Mapped[Optional["SplitExecution"]] = relationship()
