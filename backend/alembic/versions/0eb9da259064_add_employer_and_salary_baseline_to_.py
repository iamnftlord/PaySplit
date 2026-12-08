"""add employer and salary baseline to users

Revision ID: 0eb9da259064
Revises: 85ec2155632a
Create Date: 2026-12-08 22:17:39.899042

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0eb9da259064'
down_revision: Union[str, Sequence[str], None] = '85ec2155632a'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    pass


def downgrade() -> None:
    """Downgrade schema."""
    pass
