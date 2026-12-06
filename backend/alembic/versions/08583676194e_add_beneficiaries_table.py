"""add beneficiaries table

Revision ID: 08583676194e
Revises: 6ee7cc3421cb
Create Date: 2026-12-06 16:12:41.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '08583676194e'
down_revision: Union[str, Sequence[str], None] = '6ee7cc3421cb'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        'beneficiaries',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('user_id', sa.Uuid(), nullable=False),
        sa.Column('name', sa.String(length=100), nullable=False),
        sa.Column('category', sa.String(length=32), nullable=False),
        sa.Column('bank_code', sa.String(length=16), nullable=False),
        sa.Column('bank_name', sa.String(length=120), nullable=False),
        sa.Column('account_number', sa.String(length=32), nullable=False),
        sa.Column('account_name', sa.String(length=150), nullable=False),
        sa.Column('narration', sa.String(length=255), nullable=True),
        sa.Column('is_deleted', sa.Boolean(), server_default='false', nullable=False),
        sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint(
            "category IN ('Family', 'Personal', 'Rent', 'Utilities', 'Education', 'Bills', 'Other')",
            name=op.f('ck_beneficiaries_category'),
        ),
        sa.ForeignKeyConstraint(
            ['user_id'],
            ['users.id'],
            name=op.f('fk_beneficiaries_user_id_users'),
            ondelete='CASCADE',
        ),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_beneficiaries')),
    )
    op.create_index(
        'ix_beneficiaries_user_active_created',
        'beneficiaries',
        ['user_id', 'is_deleted', 'created_at'],
        unique=False,
    )
    op.create_index(op.f('ix_beneficiaries_user_id'), 'beneficiaries', ['user_id'], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(op.f('ix_beneficiaries_user_id'), table_name='beneficiaries')
    op.drop_index('ix_beneficiaries_user_active_created', table_name='beneficiaries')
    op.drop_table('beneficiaries')
