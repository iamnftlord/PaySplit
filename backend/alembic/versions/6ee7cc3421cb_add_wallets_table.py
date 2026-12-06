"""add wallets table

Revision ID: 6ee7cc3421cb
Revises: 8c1b937c5a33
Create Date: 2026-12-06 14:14:39.593329

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '6ee7cc3421cb'
down_revision: Union[str, Sequence[str], None] = '8c1b937c5a33'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        'wallets',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('user_id', sa.Uuid(), nullable=False),
        sa.Column('ledger_account_id', sa.Uuid(), nullable=False),
        sa.Column('name', sa.String(length=100), nullable=False),
        sa.Column('category', sa.String(length=32), nullable=False),
        sa.Column('target_amount_kobo', sa.BigInteger(), nullable=True),
        sa.Column('description', sa.Text(), nullable=True),
        sa.Column('currency', sa.String(length=3), server_default='NGN', nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint(
            "category IN ('Savings', 'Emergency', 'Rent', 'Bills', 'Education', 'Travel', 'Investment', 'Other')",
            name=op.f('ck_wallets_category'),
        ),
        sa.CheckConstraint('char_length(currency) = 3', name=op.f('ck_wallets_currency_len')),
        sa.CheckConstraint(
            'target_amount_kobo IS NULL OR target_amount_kobo > 0',
            name=op.f('ck_wallets_target_positive'),
        ),
        sa.ForeignKeyConstraint(
            ['ledger_account_id'],
            ['ledger_accounts.id'],
            name=op.f('fk_wallets_ledger_account_id_ledger_accounts'),
            ondelete='RESTRICT',
        ),
        sa.ForeignKeyConstraint(
            ['user_id'],
            ['users.id'],
            name=op.f('fk_wallets_user_id_users'),
            ondelete='CASCADE',
        ),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_wallets')),
        sa.UniqueConstraint('ledger_account_id', name=op.f('uq_wallets_ledger_account_id')),
    )
    op.create_index('ix_wallets_user_created', 'wallets', ['user_id', 'created_at'], unique=False)
    op.create_index(op.f('ix_wallets_user_id'), 'wallets', ['user_id'], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(op.f('ix_wallets_user_id'), table_name='wallets')
    op.drop_index('ix_wallets_user_created', table_name='wallets')
    op.drop_table('wallets')
