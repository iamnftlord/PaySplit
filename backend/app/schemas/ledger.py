"""Pydantic schemas for ledger accounts, entries, transactions, and balances."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict


class LedgerAccountSummary(BaseModel):
    """Serializable ledger account representation with computed kobo balances."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    account_type: Literal["salary_account", "wallet", "external", "system"]
    name: str
    currency: str
    available_balance_kobo: int
    settled_balance_kobo: int
    pending_inflow_kobo: int
    pending_outflow_kobo: int
    formatted_available_balance: str


class LedgerEntryRead(BaseModel):
    """Immutable debit or credit entry leg inside a transaction."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    account_id: uuid.UUID
    direction: Literal["debit", "credit"]
    amount_kobo: int
    currency: str
    created_at: datetime


class LedgerTransactionRead(BaseModel):
    """Serializable financial transaction record with nested ledger entries."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    reference: str
    transaction_type: str
    status: Literal["pending", "successful", "failed", "reversed"]
    idempotency_key: str
    amount_kobo: int
    currency: str
    description: str | None = None
    provider_reference: str | None = None
    reversed_transaction_id: uuid.UUID | None = None
    settled_at: datetime | None = None
    created_at: datetime
    entries: list[LedgerEntryRead] = []
