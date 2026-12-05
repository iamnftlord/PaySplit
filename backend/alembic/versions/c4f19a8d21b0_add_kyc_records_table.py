"""add kyc_records table

Revision ID: c4f19a8d21b0
Revises: 2b6b115d0fe4
Create Date: 2026-12-05 18:55:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "c4f19a8d21b0"
down_revision: Union[str, Sequence[str], None] = "2b6b115d0fe4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create kyc_records table."""
    op.create_table(
        "kyc_records",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("country", sa.String(length=2), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("provider", sa.String(length=32), nullable=False),
        sa.Column("provider_reference", sa.String(length=128), nullable=True),
        sa.Column("provider_raw_status", sa.String(length=64), nullable=True),
        sa.Column("id_type", sa.String(length=32), nullable=True),
        sa.Column("masked_identifier", sa.String(length=32), nullable=True),
        sa.Column("identifier_hash", sa.String(length=64), nullable=True),
        sa.Column("identity_status", sa.String(length=32), nullable=False),
        sa.Column("identity_otp_hash", sa.String(length=64), nullable=True),
        sa.Column("identity_otp_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("identity_verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("liveness_status", sa.String(length=32), nullable=False),
        sa.Column("liveness_reference", sa.String(length=128), nullable=True),
        sa.Column("liveness_submitted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("liveness_verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("failure_reason", sa.Text(), nullable=True),
        sa.Column("next_action", sa.Text(), nullable=True),
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_kyc_records_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_kyc_records")),
        sa.UniqueConstraint("user_id", name=op.f("uq_kyc_records_user_id")),
    )
    op.create_index(
        op.f("ix_kyc_records_provider_reference"),
        "kyc_records",
        ["provider_reference"],
        unique=False,
    )
    op.create_index(
        op.f("ix_kyc_records_user_id"),
        "kyc_records",
        ["user_id"],
        unique=True,
    )


def downgrade() -> None:
    """Drop kyc_records table."""
    op.drop_index(op.f("ix_kyc_records_user_id"), table_name="kyc_records")
    op.drop_index(op.f("ix_kyc_records_provider_reference"), table_name="kyc_records")
    op.drop_table("kyc_records")
