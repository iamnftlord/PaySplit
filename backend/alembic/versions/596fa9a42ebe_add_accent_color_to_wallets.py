"""add accent color to wallets

Revision ID: 596fa9a42ebe
Revises: 014c7366e029
Create Date: 2026-12-08 10:02:13.738201

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "596fa9a42ebe"
down_revision: Union[str, Sequence[str], None] = "014c7366e029"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column("wallets", sa.Column("accent_color", sa.String(length=16), nullable=True))
    op.create_check_constraint(
        "ck_wallets_accent_color",
        "wallets",
        "accent_color IS NULL OR accent_color IN ('green', 'coral', 'violet', 'blue')",
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint("ck_wallets_accent_color", "wallets", type_="check")
    op.drop_column("wallets", "accent_color")
