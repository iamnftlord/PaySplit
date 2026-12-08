"""add employer salary photo password updated to users

Revision ID: 685b2b2859ab
Revises: 0eb9da259064
Create Date: 2026-12-08 22:40:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "685b2b2859ab"
down_revision: Union[str, Sequence[str], None] = "0eb9da259064"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add salary income source, profile photo, and password update timestamp fields to users."""
    bind = op.get_bind()
    insp = sa.inspect(bind)
    existing_cols = {c["name"] for c in insp.get_columns("users")}
    existing_checks = {c["name"] for c in insp.get_check_constraints("users")}

    if "employer_name" not in existing_cols:
        op.add_column("users", sa.Column("employer_name", sa.String(length=120), nullable=True))
    if "monthly_salary_baseline_kobo" not in existing_cols:
        op.add_column(
            "users",
            sa.Column("monthly_salary_baseline_kobo", sa.BigInteger(), nullable=True),
        )
    if "ck_users_monthly_salary_baseline_non_negative" not in existing_checks:
        op.create_check_constraint(
            op.f("ck_users_monthly_salary_baseline_non_negative"),
            "users",
            "monthly_salary_baseline_kobo IS NULL OR monthly_salary_baseline_kobo >= 0",
        )
    if "salary_currency" not in existing_cols:
        op.add_column(
            "users",
            sa.Column("salary_currency", sa.String(length=3), server_default="NGN", nullable=False),
        )
    if "profile_photo_data_url" not in existing_cols:
        op.add_column("users", sa.Column("profile_photo_data_url", sa.Text(), nullable=True))
    if "password_updated_at" not in existing_cols:
        op.add_column(
            "users",
            sa.Column("password_updated_at", sa.DateTime(timezone=True), nullable=True),
        )


def downgrade() -> None:
    """Remove extended profile & salary income fields from users."""
    op.drop_column("users", "password_updated_at")
    op.drop_column("users", "profile_photo_data_url")
    op.drop_column("users", "salary_currency")
    op.drop_constraint(
        op.f("ck_users_monthly_salary_baseline_non_negative"), "users", type_="check"
    )
    op.drop_column("users", "monthly_salary_baseline_kobo")
    op.drop_column("users", "employer_name")
