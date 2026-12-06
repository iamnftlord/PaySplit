"""add split rules table

Revision ID: 77dd23b08e92
Revises: 08583676194e
Create Date: 2026-12-06 17:15:45.994098

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '77dd23b08e92'
down_revision: Union[str, Sequence[str], None] = '08583676194e'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        'split_rules',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('user_id', sa.Uuid(), nullable=False),
        sa.Column('name', sa.String(length=100), nullable=False),
        sa.Column('destination_type', sa.String(length=24), nullable=False),
        sa.Column('wallet_id', sa.Uuid(), nullable=True),
        sa.Column('beneficiary_id', sa.Uuid(), nullable=True),
        sa.Column('method', sa.String(length=24), nullable=False),
        sa.Column('value', sa.BigInteger(), nullable=False),
        sa.Column('priority', sa.Integer(), nullable=False),
        sa.Column('status', sa.String(length=24), server_default='draft', nullable=False),
        sa.Column('is_deleted', sa.Boolean(), server_default='false', nullable=False),
        sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint(
            "(destination_type = 'wallet' AND wallet_id IS NOT NULL AND beneficiary_id IS NULL) OR (destination_type = 'beneficiary' AND beneficiary_id IS NOT NULL AND wallet_id IS NULL)",
            name=op.f('ck_split_rules_single_destination'),
        ),
        sa.CheckConstraint(
            "(method = 'fixed' AND value > 0) OR (method = 'percentage' AND value >= 1 AND value <= 10000)",
            name=op.f('ck_split_rules_value_range'),
        ),
        sa.CheckConstraint("destination_type IN ('wallet', 'beneficiary')", name=op.f('ck_split_rules_destination_type')),
        sa.CheckConstraint("method IN ('fixed', 'percentage')", name=op.f('ck_split_rules_method')),
        sa.CheckConstraint("status IN ('draft', 'active', 'paused')", name=op.f('ck_split_rules_status')),
        sa.CheckConstraint('priority >= 1 AND priority <= 10', name=op.f('ck_split_rules_priority_range')),
        sa.ForeignKeyConstraint(['beneficiary_id'], ['beneficiaries.id'], name=op.f('fk_split_rules_beneficiary_id_beneficiaries'), ondelete='SET NULL'),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_split_rules_user_id_users'), ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['wallet_id'], ['wallets.id'], name=op.f('fk_split_rules_wallet_id_wallets'), ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_split_rules')),
    )
    op.create_index('ix_split_rules_user_active_priority', 'split_rules', ['user_id', 'is_deleted', 'priority', 'created_at'], unique=False)
    op.create_index(op.f('ix_split_rules_user_id'), 'split_rules', ['user_id'], unique=False)
    op.create_index(
        'uq_split_rules_active_beneficiary',
        'split_rules',
        ['beneficiary_id'],
        unique=True,
        postgresql_where=sa.text('beneficiary_id IS NOT NULL AND NOT is_deleted'),
        sqlite_where=sa.text('beneficiary_id IS NOT NULL AND is_deleted = 0'),
    )
    op.create_index(
        'uq_split_rules_active_wallet',
        'split_rules',
        ['wallet_id'],
        unique=True,
        postgresql_where=sa.text('wallet_id IS NOT NULL AND NOT is_deleted'),
        sqlite_where=sa.text('wallet_id IS NOT NULL AND is_deleted = 0'),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(
        'uq_split_rules_active_wallet',
        table_name='split_rules',
        postgresql_where=sa.text('wallet_id IS NOT NULL AND NOT is_deleted'),
        sqlite_where=sa.text('wallet_id IS NOT NULL AND is_deleted = 0'),
    )
    op.drop_index(
        'uq_split_rules_active_beneficiary',
        table_name='split_rules',
        postgresql_where=sa.text('beneficiary_id IS NOT NULL AND NOT is_deleted'),
        sqlite_where=sa.text('beneficiary_id IS NOT NULL AND is_deleted = 0'),
    )
    op.drop_index(op.f('ix_split_rules_user_id'), table_name='split_rules')
    op.drop_index('ix_split_rules_user_active_priority', table_name='split_rules')
    op.drop_table('split_rules')
