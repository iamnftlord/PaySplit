"""User ORM model."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Optional

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Integer,
    String,
    Text,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base

if TYPE_CHECKING:
    from app.models.beneficiary import Beneficiary
    from app.models.email_verification import EmailVerification
    from app.models.kyc_record import KycRecord
    from app.models.ledger import LedgerAccount, LedgerTransaction
    from app.models.notification import NotificationEvent, NotificationPreference
    from app.models.salary import IncomingPayment, SalaryAccount
    from app.models.split_execution import SplitExecution
    from app.models.split_rule import SplitRule
    from app.models.wallet import Wallet


class User(Base):
    """Registered PaySplit customer account."""

    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint(
            "expected_salary_day IS NULL OR (expected_salary_day >= 1 AND expected_salary_day <= 31)",
            name="expected_salary_day_range",
        ),
        CheckConstraint(
            "monthly_salary_baseline_kobo IS NULL OR monthly_salary_baseline_kobo >= 0",
            name="monthly_salary_baseline_non_negative",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    first_name: Mapped[str] = mapped_column(String(100), nullable=False)
    last_name: Mapped[str] = mapped_column(String(100), nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    email_verified: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    email_verified_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    country: Mapped[Optional[str]] = mapped_column(String(2), nullable=True)
    phone_number: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    profile_completed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    expected_salary_day: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    employer_name: Mapped[Optional[str]] = mapped_column(
        String(120), nullable=True
    )
    monthly_salary_baseline_kobo: Mapped[Optional[int]] = mapped_column(
        BigInteger, nullable=True
    )
    salary_currency: Mapped[str] = mapped_column(
        String(3), nullable=False, default="NGN", server_default="NGN"
    )
    profile_photo_data_url: Mapped[Optional[str]] = mapped_column(
        Text, nullable=True
    )
    password_updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    closed_at: Mapped[Optional[datetime]] = mapped_column(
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

    email_verifications: Mapped[list["EmailVerification"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )
    kyc_record: Mapped[Optional["KycRecord"]] = relationship(
        back_populates="user",
        uselist=False,
        cascade="all, delete-orphan",
    )
    ledger_accounts: Mapped[list["LedgerAccount"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )
    transactions: Mapped[list["LedgerTransaction"]] = relationship(
        back_populates="user",
    )
    salary_account: Mapped[Optional["SalaryAccount"]] = relationship(
        back_populates="user",
        uselist=False,
        cascade="all, delete-orphan",
    )
    incoming_payments: Mapped[list["IncomingPayment"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )
    wallets: Mapped[list["Wallet"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )
    beneficiaries: Mapped[list["Beneficiary"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )
    split_rules: Mapped[list["SplitRule"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )
    split_executions: Mapped[list["SplitExecution"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )
    notification_preference: Mapped[Optional["NotificationPreference"]] = relationship(
        back_populates="user",
        uselist=False,
        cascade="all, delete-orphan",
    )
    notification_events: Mapped[list["NotificationEvent"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )

    @property
    def profile_completed(self) -> bool:
        """Return True when country and phone number have been saved."""
        return bool(self.country and self.phone_number and self.profile_completed_at)
