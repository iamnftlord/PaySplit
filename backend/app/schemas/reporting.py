"""Pydantic schemas for Dashboard summary, Transactions, Receipts, and Statements (FR-21 -> FR-23)."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel

from app.schemas.profile import OnboardingStatusResponse
from app.schemas.salary import ExpectedSalaryScheduleResponse, SalaryAccountBalanceSummary, SalaryAccountRead
from app.schemas.split_execution import SplitExecutionRead
from app.schemas.wallet import WalletRead


class LedgerEntryLegRead(BaseModel):
    """Individual debit or credit leg belonging to a transaction."""

    id: uuid.UUID
    account_id: uuid.UUID
    account_name: str
    account_type: str
    direction: Literal["debit", "credit"]
    amount_kobo: int
    formatted_amount: str
    currency: str


class LinkedExecutionRef(BaseModel):
    """Execution link surfaced on a transaction detail record."""

    id: uuid.UUID
    execution_ref: str
    trigger_type: str
    status: str


class LinkedRuleRef(BaseModel):
    """Rule reference surfaced on a transaction detail record (snapshot-safe)."""

    id: uuid.UUID | None = None
    name: str


class TransactionSummaryRead(BaseModel):
    """Canonical transaction row returned by GET /transactions and Dashboard."""

    id: uuid.UUID
    reference: str
    transaction_type: str
    transaction_type_label: str
    category_or_destination: str
    category_label: str = ""
    status: str
    amount_kobo: int
    formatted_amount: str
    fee_kobo: int
    formatted_fee: str
    currency: str
    is_inflow_to_customer: bool
    is_internal_transfer: bool
    source_label: str
    destination_label: str
    description: str | None = None
    provider_reference: str | None = None
    wallet_id: uuid.UUID | None = None
    beneficiary_id: uuid.UUID | None = None
    split_execution_id: uuid.UUID | None = None
    split_rule_id: uuid.UUID | None = None
    receipt_available: bool
    occurred_at: datetime
    created_at: datetime


class TransactionDetailRead(TransactionSummaryRead):
    """Full transaction detail view including balanced legs, rule/exec links, and notices (FR-23)."""

    linked_execution: LinkedExecutionRef | None = None
    linked_rule: LinkedRuleRef | None = None
    failure_reason: str | None = None
    status_notice: str | None = None
    entries: list[LedgerEntryLegRead] = []


class TransactionListResponse(BaseModel):
    """Filtered list of user ledger transactions."""

    transactions: list[TransactionSummaryRead]
    total_count: int
    filtered_count: int


class MonthlyCashFlowBucket(BaseModel):
    """Monthly settled inflow and allocation breakdown for dashboard chart."""

    month_key: str
    label: str
    full_date_label: str
    salary_received_kobo: int
    wallets_allocated_kobo: int
    beneficiaries_transferred_kobo: int


class DashboardSetupPrompt(BaseModel):
    """Actionable prompt guiding incomplete setup or split configuration."""

    key: str
    title: str
    description: str
    action_label: str
    action_route: str


class DashboardSummaryResponse(BaseModel):
    """Aggregated authoritative dashboard overview (FR-21)."""

    period_key: str
    period_label: str
    salary_account: SalaryAccountRead | None = None
    salary_balance: SalaryAccountBalanceSummary | None = None
    salary_received_kobo: int
    formatted_salary_received: str
    total_allocated_kobo: int
    formatted_total_allocated: str
    wallets_allocated_kobo: int
    formatted_wallets_allocated: str
    beneficiaries_allocated_kobo: int
    formatted_beneficiaries_allocated: str
    total_wallet_balance_kobo: int
    formatted_total_wallet_balance: str
    remaining_salary_kobo: int
    formatted_remaining_salary: str
    active_rules_count: int
    total_rules_count: int
    allocation_pct_of_salary: float
    expected_salary: ExpectedSalaryScheduleResponse
    run_now_eligible: bool
    run_now_eligible_amount_kobo: int
    wallets: list[WalletRead] = []
    target_wallet_count: int
    recent_splits: list[SplitExecutionRead] = []
    recent_transactions: list[TransactionSummaryRead] = []
    monthly_cashflow: list[MonthlyCashFlowBucket] = []
    onboarding: OnboardingStatusResponse
    setup_prompts: list[DashboardSetupPrompt] = []


class StatementSummaryResponse(BaseModel):
    """Reconciled financial statement totals derived directly from ledger entries (11.6)."""

    start_date: date
    end_date: date
    period_label: str
    currency: str = "NGN"
    opening_balance_kobo: int
    formatted_opening_balance: str
    salary_received_kobo: int
    formatted_salary_received: str
    internal_wallet_allocations_kobo: int
    formatted_internal_wallet_allocations: str
    beneficiary_payouts_kobo: int
    formatted_beneficiary_payouts: str
    total_fees_kobo: int
    formatted_total_fees: str
    net_external_change_kobo: int
    closing_balance_kobo: int
    formatted_closing_balance: str
    salary_account_opening_kobo: int
    salary_account_closing_kobo: int
    reconciled_to_ledger: bool
    transaction_count: int
