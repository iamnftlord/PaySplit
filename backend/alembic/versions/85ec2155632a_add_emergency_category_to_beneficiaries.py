"""add emergency category to beneficiaries

Revision ID: 85ec2155632a
Revises: 596fa9a42ebe
Create Date: 2026-12-08 11:40:00.000000

"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = "85ec2155632a"
down_revision: Union[str, Sequence[str], None] = "596fa9a42ebe"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Allow 'Emergency' in beneficiaries.category check constraint."""
    op.drop_constraint(op.f("ck_beneficiaries_category"), "beneficiaries", type_="check")
    op.create_check_constraint(
        op.f("ck_beneficiaries_category"),
        "beneficiaries",
        "category IN ('Emergency', 'Family', 'Personal', 'Rent', 'Utilities', 'Education', 'Bills', 'Other')",
    )


def downgrade() -> None:
    """Revert beneficiaries.category check constraint."""
    op.drop_constraint(op.f("ck_beneficiaries_category"), "beneficiaries", type_="check")
    op.create_check_constraint(
        op.f("ck_beneficiaries_category"),
        "beneficiaries",
        "category IN ('Family', 'Personal', 'Rent', 'Utilities', 'Education', 'Bills', 'Other')",
    )
