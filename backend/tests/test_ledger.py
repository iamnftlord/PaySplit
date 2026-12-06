"""Phase 4 tests: Double-entry ledger foundation, kobo precision, idempotency, balances, and reversals."""

from __future__ import annotations

import uuid

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.security import hash_password
from app.models.ledger import LedgerEntry, LedgerTransaction
from app.models.user import User
from app.services.ledger import (
    DuplicateReferenceError,
    InsufficientFundsError,
    InvalidLedgerAmountError,
    InvalidTransactionStateError,
    LedgerEntryInput,
    LedgerError,
    UnbalancedTransactionError,
    create_ledger_account,
    format_kobo_as_ngn,
    get_account_balance,
    get_or_create_system_account,
    post_transaction,
    reverse_transaction,
    settle_pending_transaction,
    verify_ledger_integrity,
)


def _create_user(db: Session, email: str = "ledger-user@example.com") -> User:
    user = User(
        first_name="Ada",
        last_name="Obi",
        email=email,
        password_hash=hash_password("StrongPass!123"),
        email_verified=True,
    )
    db.add(user)
    db.flush()
    return user


def test_balanced_transactions_post_derive_balances_and_preserve_kobo_precision(
    db_session: Session,
) -> None:
    user = _create_user(db_session)
    salary_inflow = get_or_create_system_account(
        db_session, name="Salary Clearing", account_type="external"
    )
    salary_acct = create_ledger_account(
        db_session,
        account_type="salary_account",
        name="Primary Salary Account",
        user_id=user.id,
    )
    savings_wallet = create_ledger_account(
        db_session,
        account_type="wallet",
        name="Emergency Fund",
        user_id=user.id,
    )
    rent_wallet = create_ledger_account(
        db_session,
        account_type="wallet",
        name="Rent Vault",
        user_id=user.id,
    )

    # Receive ₦250,000.55 (25,000,055 kobo) salary
    salary_tx = post_transaction(
        db_session,
        entries=[
            LedgerEntryInput(salary_inflow.id, "debit", 25_000_055),
            LedgerEntryInput(salary_acct.id, "credit", 25_000_055),
        ],
        transaction_type="salary_receipt",
        idempotency_key="sal-1001",
        user_id=user.id,
        description="December salary",
    )
    assert salary_tx.amount_kobo == 25_000_055
    assert salary_tx.status == "successful"
    assert salary_tx.settled_at is not None

    # Multi-leg balanced split: debit salary once, credit 2 wallets
    split_tx = post_transaction(
        db_session,
        entries=[
            LedgerEntryInput(salary_acct.id, "debit", 10_000_055),
            LedgerEntryInput(savings_wallet.id, "credit", 4_000_000),
            LedgerEntryInput(rent_wallet.id, "credit", 6_000_055),
        ],
        transaction_type="wallet_allocation",
        idempotency_key="split-1001",
        user_id=user.id,
    )
    assert split_tx.amount_kobo == 10_000_055
    assert len(split_tx.entries) == 3

    salary_bal = get_account_balance(db_session, salary_acct.id)
    assert salary_bal.available_balance_kobo == 15_000_000
    assert salary_bal.settled_balance_kobo == 15_000_000
    assert format_kobo_as_ngn(salary_bal.available_balance_kobo) == "₦150,000.00"

    savings_bal = get_account_balance(db_session, savings_wallet.id)
    assert savings_bal.available_balance_kobo == 4_000_000

    rent_bal = get_account_balance(db_session, rent_wallet.id)
    assert rent_bal.available_balance_kobo == 6_000_055
    assert format_kobo_as_ngn(rent_bal.available_balance_kobo) == "₦60,000.55"

    integrity = verify_ledger_integrity(db_session)
    assert integrity.balanced is True
    assert integrity.total_debits_kobo == integrity.total_credits_kobo
    assert integrity.unbalanced_transaction_ids == ()


def test_unbalanced_and_invalid_kobo_entries_are_rejected(
    db_session: Session,
) -> None:
    user = _create_user(db_session, email="unbalanced@example.com")
    ext = get_or_create_system_account(
        db_session, name="Clearing", account_type="system"
    )
    salary_acct = create_ledger_account(
        db_session,
        account_type="salary_account",
        name="Salary Account",
        user_id=user.id,
    )

    initial_tx_count = db_session.scalar(select(func.count(LedgerTransaction.id)))

    # 1. Debits != Credits
    with pytest.raises(UnbalancedTransactionError, match="Unbalanced"):
        post_transaction(
            db_session,
            entries=[
                LedgerEntryInput(ext.id, "debit", 100_00),
                LedgerEntryInput(salary_acct.id, "credit", 99_99),
            ],
            transaction_type="salary_receipt",
            idempotency_key="bad-unbalanced-1",
            user_id=user.id,
        )

    # 2. Float or bool or zero/negative amounts rejected
    for bad_amount in (100.5, True, 0, -500):
        with pytest.raises(InvalidLedgerAmountError):
            post_transaction(
                db_session,
                entries=[
                    LedgerEntryInput(ext.id, "debit", bad_amount),  # type: ignore[arg-type]
                    LedgerEntryInput(salary_acct.id, "credit", bad_amount),  # type: ignore[arg-type]
                ],
                transaction_type="salary_receipt",
                idempotency_key=f"bad-amt-{bad_amount}",
                user_id=user.id,
            )

    # 3. Single entry or same-direction-only entries rejected
    with pytest.raises(UnbalancedTransactionError):
        post_transaction(
            db_session,
            entries=[LedgerEntryInput(salary_acct.id, "credit", 50_00)],
            transaction_type="salary_receipt",
            idempotency_key="bad-single",
            user_id=user.id,
        )

    with pytest.raises(UnbalancedTransactionError):
        post_transaction(
            db_session,
            entries=[
                LedgerEntryInput(ext.id, "credit", 50_00),
                LedgerEntryInput(salary_acct.id, "credit", 50_00),
            ],
            transaction_type="salary_receipt",
            idempotency_key="bad-both-credit",
            user_id=user.id,
        )

    # 4. Mixed currencies rejected
    with pytest.raises(UnbalancedTransactionError, match="Mixed currencies"):
        post_transaction(
            db_session,
            entries=[
                LedgerEntryInput(ext.id, "debit", 50_00, currency="NGN"),
                LedgerEntryInput(salary_acct.id, "credit", 50_00, currency="USD"),
            ],
            transaction_type="salary_receipt",
            idempotency_key="bad-currency",
            user_id=user.id,
        )

    # 5. Customer accounts cannot allow negative balance
    with pytest.raises(LedgerError, match="cannot allow negative"):
        create_ledger_account(
            db_session,
            account_type="wallet",
            name="Bad Wallet",
            user_id=user.id,
            allow_negative=True,
        )

    assert db_session.scalar(select(func.count(LedgerTransaction.id))) == initial_tx_count


def test_duplicate_idempotency_key_does_not_double_post_and_db_constraint_enforces_unique(
    db_session: Session,
) -> None:
    user = _create_user(db_session, email="idempotent@example.com")
    ext = get_or_create_system_account(
        db_session, name="Salary Source", account_type="external"
    )
    salary_acct = create_ledger_account(
        db_session,
        account_type="salary_account",
        name="Salary Account",
        user_id=user.id,
    )

    tx1 = post_transaction(
        db_session,
        entries=[
            LedgerEntryInput(ext.id, "debit", 500_000_00),
            LedgerEntryInput(salary_acct.id, "credit", 500_000_00),
        ],
        transaction_type="salary_receipt",
        idempotency_key="webhook-pay-9001",
        user_id=user.id,
        reference="PS-TX-UNIQUE-REF-1",
    )

    # Replay with exact same idempotency key must return tx1 without crediting twice
    tx2 = post_transaction(
        db_session,
        entries=[
            LedgerEntryInput(ext.id, "debit", 500_000_00),
            LedgerEntryInput(salary_acct.id, "credit", 500_000_00),
        ],
        transaction_type="salary_receipt",
        idempotency_key="webhook-pay-9001",
        user_id=user.id,
        reference="PS-TX-UNIQUE-REF-1",
    )
    assert tx2.id == tx1.id

    balance = get_account_balance(db_session, salary_acct.id)
    assert balance.available_balance_kobo == 500_000_00

    # Different idempotency key with colliding explicit reference raises DuplicateReferenceError
    with pytest.raises(DuplicateReferenceError):
        post_transaction(
            db_session,
            entries=[
                LedgerEntryInput(ext.id, "debit", 100_00),
                LedgerEntryInput(salary_acct.id, "credit", 100_00),
            ],
            transaction_type="salary_receipt",
            idempotency_key="webhook-pay-9002",
            user_id=user.id,
            reference="PS-TX-UNIQUE-REF-1",
        )

    # Verify DB-level UNIQUE constraint on idempotency_key rejects raw duplicate insert
    raw_dup = LedgerTransaction(
        user_id=user.id,
        reference="PS-TX-RAW-DUP",
        transaction_type="salary_receipt",
        status="successful",
        idempotency_key="webhook-pay-9001",
        amount_kobo=10_000,
        currency="NGN",
    )
    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.add(raw_dup)
            db_session.flush()


def test_available_vs_pending_balances_and_overdraft_prevention(
    db_session: Session,
) -> None:
    user = _create_user(db_session, email="pending@example.com")
    inflow_acct = get_or_create_system_account(
        db_session, name="Provider Inflow", account_type="external"
    )
    payout_acct = get_or_create_system_account(
        db_session, name="Provider Payout", account_type="external"
    )
    salary_acct = create_ledger_account(
        db_session,
        account_type="salary_account",
        name="Salary Account",
        user_id=user.id,
    )
    wallet = create_ledger_account(
        db_session,
        account_type="wallet",
        name="Goal Wallet",
        user_id=user.id,
    )

    # 1. Pending incoming salary is NOT available until settled/confirmed
    pending_salary = post_transaction(
        db_session,
        entries=[
            LedgerEntryInput(inflow_acct.id, "debit", 200_000_00),
            LedgerEntryInput(salary_acct.id, "credit", 200_000_00),
        ],
        transaction_type="salary_receipt",
        idempotency_key="pending-sal-1",
        status="pending",
        user_id=user.id,
    )
    bal_unconfirmed = get_account_balance(db_session, salary_acct.id)
    assert bal_unconfirmed.available_balance_kobo == 0
    assert bal_unconfirmed.settled_balance_kobo == 0
    assert bal_unconfirmed.pending_inflow_kobo == 200_000_00

    # Cannot spend pending unconfirmed funds
    with pytest.raises(InsufficientFundsError):
        post_transaction(
            db_session,
            entries=[
                LedgerEntryInput(salary_acct.id, "debit", 50_000_00),
                LedgerEntryInput(wallet.id, "credit", 50_000_00),
            ],
            transaction_type="wallet_allocation",
            idempotency_key="spend-unconfirmed",
            user_id=user.id,
        )

    # 2. Confirm/settle incoming salary -> available becomes ₦200,000.00
    settle_pending_transaction(
        db_session, pending_salary.id, outcome="successful", provider_reference="prov-1"
    )
    bal_confirmed = get_account_balance(db_session, salary_acct.id)
    assert bal_confirmed.available_balance_kobo == 200_000_00
    assert bal_confirmed.settled_balance_kobo == 200_000_00
    assert bal_confirmed.pending_inflow_kobo == 0

    # Terminal state cannot regress
    with pytest.raises(InvalidTransactionStateError):
        settle_pending_transaction(db_session, pending_salary.id, outcome="failed")

    # 3. Pending outgoing beneficiary transfer acts as an immediate hold on available balance
    pending_payout = post_transaction(
        db_session,
        entries=[
            LedgerEntryInput(salary_acct.id, "debit", 120_000_00),
            LedgerEntryInput(payout_acct.id, "credit", 120_000_00),
        ],
        transaction_type="beneficiary_transfer",
        idempotency_key="payout-hold-1",
        status="pending",
        user_id=user.id,
    )
    bal_held = get_account_balance(db_session, salary_acct.id)
    assert bal_held.settled_balance_kobo == 200_000_00
    assert bal_held.pending_outflow_kobo == 120_000_00
    assert bal_held.available_balance_kobo == 80_000_00

    # Second transfer trying to use held funds must fail
    with pytest.raises(InsufficientFundsError):
        post_transaction(
            db_session,
            entries=[
                LedgerEntryInput(salary_acct.id, "debit", 100_000_00),
                LedgerEntryInput(payout_acct.id, "credit", 100_000_00),
            ],
            transaction_type="beneficiary_transfer",
            idempotency_key="payout-hold-2",
            status="pending",
            user_id=user.id,
        )

    # 4. If pending payout fails, hold is released cleanly
    settle_pending_transaction(db_session, pending_payout.id, outcome="failed")
    bal_after_fail = get_account_balance(db_session, salary_acct.id)
    assert bal_after_fail.available_balance_kobo == 200_000_00
    assert bal_after_fail.settled_balance_kobo == 200_000_00
    assert bal_after_fail.pending_outflow_kobo == 0


def test_reversal_creates_opposite_entries_never_edits_and_restores_balance(
    db_session: Session,
) -> None:
    user = _create_user(db_session, email="reversal@example.com")
    inflow_acct = get_or_create_system_account(
        db_session, name="Salary Source", account_type="external"
    )
    payout_acct = get_or_create_system_account(
        db_session, name="Beneficiary Clearing", account_type="external"
    )
    salary_acct = create_ledger_account(
        db_session,
        account_type="salary_account",
        name="Salary Account",
        user_id=user.id,
    )

    post_transaction(
        db_session,
        entries=[
            LedgerEntryInput(inflow_acct.id, "debit", 300_000_00),
            LedgerEntryInput(salary_acct.id, "credit", 300_000_00),
        ],
        transaction_type="salary_receipt",
        idempotency_key="rev-sal-1",
        user_id=user.id,
    )

    transfer_tx = post_transaction(
        db_session,
        entries=[
            LedgerEntryInput(salary_acct.id, "debit", 75_000_00),
            LedgerEntryInput(payout_acct.id, "credit", 75_000_00),
        ],
        transaction_type="beneficiary_transfer",
        idempotency_key="rev-xfer-1",
        user_id=user.id,
    )
    original_entry_ids = [e.id for e in transfer_tx.entries]
    assert get_account_balance(db_session, salary_acct.id).available_balance_kobo == 225_000_00

    # Reverse the transfer: creates brand-new opposite entries instead of deleting/editing originals
    reversal_tx = reverse_transaction(
        db_session,
        transfer_tx.id,
        idempotency_key="rev-op-1",
        reason="Recipient bank returned funds",
    )
    db_session.refresh(transfer_tx)

    assert transfer_tx.status == "reversed"
    assert [e.id for e in transfer_tx.entries] == original_entry_ids
    assert reversal_tx.transaction_type == "reversal"
    assert reversal_tx.status == "successful"
    assert reversal_tx.reversed_transaction_id == transfer_tx.id
    assert len(reversal_tx.entries) == 2

    # Opposite entries: payout_acct debited, salary_acct credited
    entries_by_acct = {e.account_id: e for e in reversal_tx.entries}
    assert entries_by_acct[salary_acct.id].direction == "credit"
    assert entries_by_acct[salary_acct.id].amount_kobo == 75_000_00
    assert entries_by_acct[payout_acct.id].direction == "debit"
    assert entries_by_acct[payout_acct.id].amount_kobo == 75_000_00

    # Balance is restored to exact pre-transfer kobo
    restored_bal = get_account_balance(db_session, salary_acct.id)
    assert restored_bal.available_balance_kobo == 300_000_00
    assert restored_bal.settled_balance_kobo == 300_000_00

    # Retrying reversal with same idempotency_key returns existing reversal_tx without double-crediting
    reversal_retry = reverse_transaction(
        db_session, transfer_tx.id, idempotency_key="rev-op-1"
    )
    assert reversal_retry.id == reversal_tx.id
    assert get_account_balance(db_session, salary_acct.id).available_balance_kobo == 300_000_00

    # Reversing same transaction with a NEW idempotency_key is rejected
    with pytest.raises(InvalidTransactionStateError, match="already been reversed"):
        reverse_transaction(db_session, transfer_tx.id, idempotency_key="rev-op-2")

    # Reversing a reversal transaction itself is rejected
    with pytest.raises(InvalidTransactionStateError, match="Cannot reverse a reversal"):
        reverse_transaction(db_session, reversal_tx.id, idempotency_key="rev-op-3")

    integrity = verify_ledger_integrity(db_session)
    assert integrity.balanced is True
    assert integrity.total_debits_kobo == 375_000_00 + 75_000_00
    assert integrity.total_credits_kobo == integrity.total_debits_kobo
