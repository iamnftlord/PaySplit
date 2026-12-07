"""add split executions and items tables

Revision ID: 3a60528c46f1
Revises: 77dd23b08e92
Create Date: 2026-12-06 17:44:51.626886

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '3a60528c46f1'
down_revision: Union[str, Sequence[str], None] = '77dd23b08e92'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        'split_executions',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('user_id', sa.Uuid(), nullable=False),
        sa.Column('execution_ref', sa.String(length=64), nullable=False),
        sa.Column('source_payment_id', sa.Uuid(), nullable=True),
        sa.Column('trigger_type', sa.String(length=16), nullable=False),
        sa.Column('status', sa.String(length=32), server_default='processing', nullable=False),
        sa.Column('currency', sa.String(length=3), server_default='NGN', nullable=False),
        sa.Column('salary_amount_kobo', sa.BigInteger(), nullable=False),
        sa.Column('available_before_kobo', sa.BigInteger(), nullable=False),
        sa.Column('total_wallet_allocated_kobo', sa.BigInteger(), server_default='0', nullable=False),
        sa.Column('total_beneficiary_allocated_kobo', sa.BigInteger(), server_default='0', nullable=False),
        sa.Column('total_pending_kobo', sa.BigInteger(), server_default='0', nullable=False),
        sa.Column('remaining_salary_kobo', sa.BigInteger(), server_default='0', nullable=False),
        sa.Column('idempotency_key', sa.String(length=128), nullable=False),
        sa.Column('started_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('completed_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("status IN ('processing', 'successful', 'partially_completed', 'failed', 'pending')", name=op.f('ck_split_executions_status')),
        sa.CheckConstraint("trigger_type IN ('automatic', 'manual')", name=op.f('ck_split_executions_trigger_type')),
        sa.CheckConstraint('available_before_kobo >= 0', name=op.f('ck_split_executions_available_non_negative')),
        sa.CheckConstraint('char_length(currency) = 3', name=op.f('ck_split_executions_currency_len')),
        sa.CheckConstraint('salary_amount_kobo >= 0', name=op.f('ck_split_executions_salary_non_negative')),
        sa.ForeignKeyConstraint(['source_payment_id'], ['incoming_payments.id'], name=op.f('fk_split_executions_source_payment_id_incoming_payments'), ondelete='RESTRICT'),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_split_executions_user_id_users'), ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_split_executions')),
        sa.UniqueConstraint('execution_ref', name=op.f('uq_split_executions_execution_ref')),
        sa.UniqueConstraint('idempotency_key', name=op.f('uq_split_executions_idempotency_key')),
    )
    op.create_index('ix_split_executions_user_created', 'split_executions', ['user_id', 'created_at'], unique=False)
    op.create_index(op.f('ix_split_executions_user_id'), 'split_executions', ['user_id'], unique=False)
    op.create_index(
        'uq_split_executions_source_payment',
        'split_executions',
        ['source_payment_id'],
        unique=True,
        postgresql_where=sa.text('source_payment_id IS NOT NULL'),
        sqlite_where=sa.text('source_payment_id IS NOT NULL'),
    )
    op.create_table(
        'split_execution_items',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('execution_id', sa.Uuid(), nullable=False),
        sa.Column('split_rule_id', sa.Uuid(), nullable=True),
        sa.Column('destination_type', sa.String(length=24), nullable=False),
        sa.Column('wallet_id', sa.Uuid(), nullable=True),
        sa.Column('beneficiary_id', sa.Uuid(), nullable=True),
        sa.Column('rule_name_snapshot', sa.String(length=100), nullable=False),
        sa.Column('destination_name_snapshot', sa.String(length=120), nullable=False),
        sa.Column('destination_detail_snapshot', sa.String(length=180), nullable=True),
        sa.Column('method', sa.String(length=24), nullable=False),
        sa.Column('value', sa.BigInteger(), nullable=False),
        sa.Column('priority', sa.Integer(), nullable=False),
        sa.Column('requested_amount_kobo', sa.BigInteger(), nullable=False),
        sa.Column('actual_amount_kobo', sa.BigInteger(), server_default='0', nullable=False),
        sa.Column('available_at_evaluation_kobo', sa.BigInteger(), server_default='0', nullable=False),
        sa.Column('status', sa.String(length=32), nullable=False),
        sa.Column('reason', sa.Text(), nullable=True),
        sa.Column('ledger_transaction_id', sa.Uuid(), nullable=True),
        sa.Column('provider_ref', sa.String(length=128), nullable=True),
        sa.Column('idempotency_key', sa.String(length=128), nullable=False),
        sa.Column('retry_count', sa.Integer(), server_default='0', nullable=False),
        sa.Column('last_attempt_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('attempt_history', postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), 'sqlite'), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("destination_type IN ('wallet', 'beneficiary')", name=op.f('ck_split_execution_items_destination_type')),
        sa.CheckConstraint("method IN ('fixed', 'percentage')", name=op.f('ck_split_execution_items_method')),
        sa.CheckConstraint("status IN ('successful', 'pending', 'failed', 'skipped')", name=op.f('ck_split_execution_items_status')),
        sa.CheckConstraint('actual_amount_kobo >= 0', name=op.f('ck_split_execution_items_actual_non_negative')),
        sa.CheckConstraint('priority >= 1 AND priority <= 10', name=op.f('ck_split_execution_items_priority_range')),
        sa.CheckConstraint('requested_amount_kobo >= 0', name=op.f('ck_split_execution_items_requested_non_negative')),
        sa.ForeignKeyConstraint(['beneficiary_id'], ['beneficiaries.id'], name=op.f('fk_split_execution_items_beneficiary_id_beneficiaries'), ondelete='SET NULL'),
        sa.ForeignKeyConstraint(['execution_id'], ['split_executions.id'], name=op.f('fk_split_execution_items_execution_id_split_executions'), ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['ledger_transaction_id'], ['transactions.id'], name=op.f('fk_split_execution_items_ledger_transaction_id_transactions'), ondelete='RESTRICT'),
        sa.ForeignKeyConstraint(['split_rule_id'], ['split_rules.id'], name=op.f('fk_split_execution_items_split_rule_id_split_rules'), ondelete='SET NULL'),
        sa.ForeignKeyConstraint(['wallet_id'], ['wallets.id'], name=op.f('fk_split_execution_items_wallet_id_wallets'), ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_split_execution_items')),
        sa.UniqueConstraint('idempotency_key', name=op.f('uq_split_execution_items_idempotency_key')),
        sa.UniqueConstraint('ledger_transaction_id', name=op.f('uq_split_execution_items_ledger_transaction_id')),
    )
    op.create_index('ix_split_execution_items_exec_priority', 'split_execution_items', ['execution_id', 'priority'], unique=False)
    op.create_index(op.f('ix_split_execution_items_execution_id'), 'split_execution_items', ['execution_id'], unique=False)
    op.create_index(op.f('ix_split_execution_items_split_rule_id'), 'split_execution_items', ['split_rule_id'], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(op.f('ix_split_execution_items_split_rule_id'), table_name='split_execution_items')
    op.drop_index(op.f('ix_split_execution_items_execution_id'), table_name='split_execution_items')
    op.drop_index('ix_split_execution_items_exec_priority', table_name='split_execution_items')
    op.drop_table('split_execution_items')
    op.drop_index(
        'uq_split_executions_source_payment',
        table_name='split_executions',
        postgresql_where=sa.text('source_payment_id IS NOT NULL'),
        sqlite_where=sa.text('source_payment_id IS NOT NULL'),
    )
    op.drop_index(op.f('ix_split_executions_user_id'), table_name='split_executions')
    op.drop_index('ix_split_executions_user_created', table_name='split_executions')
    op.drop_table('split_executions')
