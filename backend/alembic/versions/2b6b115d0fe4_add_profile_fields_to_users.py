"""add profile fields to users

Revision ID: 2b6b115d0fe4
Revises: a8dbd7e3d75b
Create Date: 2026-12-05 17:05:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "2b6b115d0fe4"
down_revision: Union[str, Sequence[str], None] = "a8dbd7e3d75b"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add country, phone_number, and profile_completed_at columns to users."""
    op.add_column("users", sa.Column("country", sa.String(length=2), nullable=True))
    op.add_column("users", sa.Column("phone_number", sa.String(length=20), nullable=True))
    op.add_column(
        "users",
        sa.Column("profile_completed_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    """Remove profile fields from users."""
    op.drop_column("users", "profile_completed_at")
    op.drop_column("users", "phone_number")
    op.drop_column("users", "country")
