"""add kyc otp attempts and liveness outcome columns

Revision ID: e1b3c7d92f04
Revises: c4f19a8d21b0
Create Date: 2026-12-05 19:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "e1b3c7d92f04"
down_revision: Union[str, Sequence[str], None] = "c4f19a8d21b0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add identity_otp_attempts and liveness_simulated_outcome to kyc_records."""
    op.add_column(
        "kyc_records",
        sa.Column(
            "identity_otp_attempts",
            sa.Integer(),
            server_default="0",
            nullable=False,
        ),
    )
    op.add_column(
        "kyc_records",
        sa.Column("liveness_simulated_outcome", sa.String(length=32), nullable=True),
    )


def downgrade() -> None:
    """Remove identity_otp_attempts and liveness_simulated_outcome from kyc_records."""
    op.drop_column("kyc_records", "liveness_simulated_outcome")
    op.drop_column("kyc_records", "identity_otp_attempts")
