"""External Beneficiary service handling account lookup, masking, revalidation, and soft-delete (FR-12, FR-13)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.beneficiary import (
    BENEFICIARY_CATEGORY_LOOKUP,
    VALID_BENEFICIARY_CATEGORIES,
    Beneficiary,
)
from app.models.ledger import LedgerTransaction
from app.models.split_rule import SplitRule
from app.models.user import User
from app.providers import (
    AccountLookupRequest,
    AccountLookupResult,
    PaymentProvider,
    ProviderError,
    ProviderNotFoundError,
    ProviderUnavailableError,
    ProviderValidationError,
)
from app.schemas.beneficiary import (
    BankListResponse,
    BankOption,
    BeneficiaryDetailResponse,
    BeneficiaryLinkedRuleSummary,
    BeneficiaryListResponse,
    BeneficiaryLookupResponse,
    BeneficiaryRead,
    BeneficiaryTransferItem,
)
from app.schemas.split_rule import format_percentage_from_bps
from app.services.ledger import format_kobo_as_ngn


class BeneficiaryError(Exception):
    """Base domain exception for Beneficiary operations."""


class BeneficiaryNotFoundError(BeneficiaryError):
    """Raised when a beneficiary does not exist or has been soft-deleted."""


class BeneficiaryOwnershipError(BeneficiaryError):
    """Raised when a user tries to access or mutate another user's beneficiary."""


class BeneficiaryValidationError(BeneficiaryError):
    """Raised when beneficiary inputs or account lookup verification fail."""


class BeneficiaryProviderError(BeneficiaryError):
    """Raised when the payment provider is temporarily unreachable during account lookup."""


def mask_account_number(account_number: str) -> tuple[str, str]:
    """Return `(masked, last4)` keeping only the trailing digits visible by default (7.6)."""
    cleaned = account_number.strip()
    if len(cleaned) <= 4:
        visible = cleaned[-1:] if cleaned else ""
        masked = f"{'*' * max(0, len(cleaned) - len(visible))}{visible}"
        return masked, cleaned
    last4 = cleaned[-4:]
    masked = f"{'*' * (len(cleaned) - 4)}{last4}"
    return masked, last4


def _serialize_beneficiary(beneficiary: Beneficiary) -> BeneficiaryRead:
    masked, last4 = mask_account_number(beneficiary.account_number)
    return BeneficiaryRead(
        id=beneficiary.id,
        user_id=beneficiary.user_id,
        name=beneficiary.name,
        category=beneficiary.category,  # type: ignore[arg-type]
        bank_code=beneficiary.bank_code,
        bank_name=beneficiary.bank_name,
        account_number_masked=masked,
        account_last4=last4,
        account_name=beneficiary.account_name,
        narration=beneficiary.narration,
        created_at=beneficiary.created_at,
        updated_at=beneficiary.updated_at,
    )


def _lookup_with_provider(
    payment_provider: PaymentProvider,
    *,
    bank_code: str,
    account_number: str,
) -> AccountLookupResult:
    try:
        result = payment_provider.lookup_account(
            AccountLookupRequest(
                bank_code=bank_code.strip(),
                account_number=account_number.strip(),
            )
        )
    except (ProviderValidationError, ProviderNotFoundError) as exc:
        raise BeneficiaryValidationError(str(exc)) from exc
    except ProviderUnavailableError as exc:
        raise BeneficiaryProviderError(
            "Unable to verify account details with the payment provider right now."
        ) from exc
    except ProviderError as exc:
        raise BeneficiaryValidationError(str(exc)) from exc

    if not result.verified or not result.account_name.strip():
        raise BeneficiaryValidationError(
            "Account verification failed. Check the selected bank and account number."
        )
    return result


def list_supported_banks(payment_provider: PaymentProvider) -> BankListResponse:
    """Return supported banks from the configured payment provider directory."""
    banks = [
        BankOption(bank_code=b.bank_code, bank_name=b.bank_name)
        for b in payment_provider.list_banks()
    ]
    return BankListResponse(banks=banks)


def lookup_beneficiary_account(
    *,
    payment_provider: PaymentProvider,
    bank_code: str,
    account_number: str,
) -> BeneficiaryLookupResponse:
    """Resolve and return the verified external account holder name for confirmation."""
    result = _lookup_with_provider(
        payment_provider, bank_code=bank_code, account_number=account_number
    )
    masked, last4 = mask_account_number(result.account_number)
    return BeneficiaryLookupResponse(
        bank_code=result.bank_code,
        bank_name=result.bank_name,
        account_number_masked=masked,
        account_last4=last4,
        account_name=result.account_name.strip(),
        verified=True,
    )


def _get_active_owned_beneficiary(
    db: Session,
    *,
    user: User,
    beneficiary_id: uuid.UUID,
    for_update: bool = False,
) -> Beneficiary:
    stmt = select(Beneficiary).where(Beneficiary.id == beneficiary_id)
    if for_update:
        stmt = stmt.with_for_update()

    beneficiary = db.scalar(stmt)
    if beneficiary is None:
        raise BeneficiaryNotFoundError("Beneficiary not found.")
    if beneficiary.user_id != user.id:
        raise BeneficiaryOwnershipError(
            "You do not have permission to access this beneficiary."
        )
    if beneficiary.is_deleted:
        raise BeneficiaryNotFoundError("Beneficiary has been removed.")
    return beneficiary


def _fetch_beneficiary_transfers(
    db: Session,
    *,
    user_id: uuid.UUID,
    beneficiary_id: uuid.UUID,
    limit: int = 20,
) -> tuple[list[BeneficiaryTransferItem], int]:
    """Query historical ledger transfers associated with `beneficiary_id`."""
    rows = db.scalars(
        select(LedgerTransaction)
        .where(
            LedgerTransaction.user_id == user_id,
            LedgerTransaction.transaction_type == "beneficiary_transfer",
        )
        .order_by(LedgerTransaction.created_at.desc())
    ).all()

    target_id_str = str(beneficiary_id)
    matched = [
        tx
        for tx in rows
        if isinstance(tx.metadata_json, dict)
        and str(tx.metadata_json.get("beneficiary_id", "")) == target_id_str
    ]
    items = [
        BeneficiaryTransferItem(
            transaction_id=tx.id,
            reference=tx.reference,
            status=tx.status,
            amount_kobo=tx.amount_kobo,
            formatted_amount=format_kobo_as_ngn(tx.amount_kobo),
            currency=tx.currency,
            description=tx.description,
            provider_reference=tx.provider_reference,
            occurred_at=tx.settled_at or tx.created_at,
            created_at=tx.created_at,
        )
        for tx in matched[:limit]
    ]
    return items, len(matched)


def create_beneficiary(
    db: Session,
    *,
    user: User,
    payment_provider: PaymentProvider,
    name: str,
    category: str,
    bank_code: str,
    account_number: str,
    confirmed_account_name: str | None = None,
    narration: str | None = None,
) -> BeneficiaryDetailResponse:
    """Save an external Beneficiary after provider lookup verification (never initiates transfer)."""
    cleaned_name = name.strip()
    if not cleaned_name:
        raise BeneficiaryValidationError("Beneficiary name is required.")

    normalized_category = BENEFICIARY_CATEGORY_LOOKUP.get(category.strip().lower())
    if normalized_category is None:
        raise BeneficiaryValidationError(
            f"Unsupported beneficiary category. Choose one of: {', '.join(VALID_BENEFICIARY_CATEGORIES)}."
        )

    lookup = _lookup_with_provider(
        payment_provider,
        bank_code=bank_code,
        account_number=account_number,
    )
    resolved_account_name = lookup.account_name.strip()

    if (
        confirmed_account_name is not None
        and confirmed_account_name.strip().lower() != resolved_account_name.lower()
    ):
        raise BeneficiaryValidationError(
            "Confirmed account name does not match provider lookup. Please verify the account again."
        )

    cleaned_narration = narration.strip() if narration else None
    if cleaned_narration == "":
        cleaned_narration = None

    beneficiary = Beneficiary(
        user_id=user.id,
        name=cleaned_name[:100],
        category=normalized_category,
        bank_code=lookup.bank_code,
        bank_name=lookup.bank_name,
        account_number=lookup.account_number,
        account_name=resolved_account_name[:150],
        narration=cleaned_narration[:255] if cleaned_narration else None,
        is_deleted=False,
    )
    db.add(beneficiary)
    db.commit()
    db.refresh(beneficiary)

    return get_beneficiary_detail(db, user=user, beneficiary_id=beneficiary.id)


def list_beneficiaries(
    db: Session,
    *,
    user: User,
    category: str | None = None,
) -> BeneficiaryListResponse:
    """List active (non-deleted) Beneficiaries owned by `user`."""
    stmt = select(Beneficiary).where(
        Beneficiary.user_id == user.id,
        Beneficiary.is_deleted.is_(False),
    )
    if category is not None and category.strip():
        normalized = BENEFICIARY_CATEGORY_LOOKUP.get(category.strip().lower())
        if normalized is None:
            raise BeneficiaryValidationError(
                f"Unsupported beneficiary category. Choose one of: {', '.join(VALID_BENEFICIARY_CATEGORIES)}."
            )
        stmt = stmt.where(Beneficiary.category == normalized)

    rows = list(db.scalars(stmt.order_by(Beneficiary.created_at.desc())).all())
    serialized = [_serialize_beneficiary(item) for item in rows]

    return BeneficiaryListResponse(
        beneficiaries=serialized,
        beneficiary_count=len(serialized),
        categories=list(VALID_BENEFICIARY_CATEGORIES),
    )


def get_beneficiary_detail(
    db: Session,
    *,
    user: User,
    beneficiary_id: uuid.UUID,
) -> BeneficiaryDetailResponse:
    """Return FR-13 Beneficiary details, linked rule placeholder, and transfer history."""
    beneficiary = _get_active_owned_beneficiary(
        db, user=user, beneficiary_id=beneficiary_id
    )
    transfers, transfer_count = _fetch_beneficiary_transfers(
        db, user_id=user.id, beneficiary_id=beneficiary.id
    )
    linked_rule_row = db.scalar(
        select(SplitRule).where(
            SplitRule.beneficiary_id == beneficiary.id,
            SplitRule.is_deleted.is_(False),
        )
    )
    linked_rule = None
    if linked_rule_row is not None:
        method_val = linked_rule_row.method
        api_val = (
            linked_rule_row.value
            if method_val == "fixed"
            else format_percentage_from_bps(linked_rule_row.value)
        )
        formatted_alloc = (
            format_kobo_as_ngn(linked_rule_row.value)
            if method_val == "fixed"
            else f"{api_val}%"
        )
        linked_rule = BeneficiaryLinkedRuleSummary(
            id=linked_rule_row.id,
            name=linked_rule_row.name,
            method=method_val,  # type: ignore[arg-type]
            value=api_val,
            formatted_allocation=formatted_alloc,
            priority=linked_rule_row.priority,
            status=linked_rule_row.status,
        )

    return BeneficiaryDetailResponse(
        beneficiary=_serialize_beneficiary(beneficiary),
        linked_rule=linked_rule,
        recent_transfers=transfers,
        transfer_count=transfer_count,
    )


def update_beneficiary(
    db: Session,
    *,
    user: User,
    beneficiary_id: uuid.UUID,
    payment_provider: PaymentProvider,
    fields_set: set[str],
    name: str | None = None,
    category: str | None = None,
    bank_code: str | None = None,
    account_number: str | None = None,
    confirmed_account_name: str | None = None,
    narration: str | None = None,
) -> BeneficiaryDetailResponse:
    """Update Beneficiary fields and re-verify via provider if bank or account changes."""
    beneficiary = _get_active_owned_beneficiary(
        db, user=user, beneficiary_id=beneficiary_id, for_update=True
    )

    if "name" in fields_set and name is not None:
        cleaned_name = name.strip()
        if not cleaned_name:
            raise BeneficiaryValidationError("Beneficiary name is required.")
        beneficiary.name = cleaned_name[:100]

    if "category" in fields_set and category is not None:
        normalized = BENEFICIARY_CATEGORY_LOOKUP.get(category.strip().lower())
        if normalized is None:
            raise BeneficiaryValidationError(
                f"Unsupported beneficiary category. Choose one of: {', '.join(VALID_BENEFICIARY_CATEGORIES)}."
            )
        beneficiary.category = normalized

    if "narration" in fields_set:
        cleaned_narration = narration.strip() if narration else None
        beneficiary.narration = (
            cleaned_narration[:255] if cleaned_narration else None
        )

    effective_bank_code = (
        bank_code.strip()
        if "bank_code" in fields_set and bank_code is not None
        else beneficiary.bank_code
    )
    effective_account_number = (
        account_number.strip()
        if "account_number" in fields_set and account_number is not None
        else beneficiary.account_number
    )

    bank_or_account_changed = (
        effective_bank_code != beneficiary.bank_code
        or effective_account_number != beneficiary.account_number
    )
    if bank_or_account_changed:
        lookup = _lookup_with_provider(
            payment_provider,
            bank_code=effective_bank_code,
            account_number=effective_account_number,
        )
        resolved_account_name = lookup.account_name.strip()
        if (
            confirmed_account_name is not None
            and confirmed_account_name.strip().lower() != resolved_account_name.lower()
        ):
            raise BeneficiaryValidationError(
                "Confirmed account name does not match provider lookup. Please verify the account again."
            )
        beneficiary.bank_code = lookup.bank_code
        beneficiary.bank_name = lookup.bank_name
        beneficiary.account_number = lookup.account_number
        beneficiary.account_name = resolved_account_name[:150]

    db.add(beneficiary)
    db.commit()
    db.refresh(beneficiary)

    return get_beneficiary_detail(db, user=user, beneficiary_id=beneficiary.id)


def soft_delete_beneficiary(
    db: Session,
    *,
    user: User,
    beneficiary_id: uuid.UUID,
) -> None:
    """Soft-delete a Beneficiary so historical transfer records stay intact."""
    beneficiary = _get_active_owned_beneficiary(
        db, user=user, beneficiary_id=beneficiary_id, for_update=True
    )
    beneficiary.is_deleted = True
    beneficiary.deleted_at = datetime.now(UTC)
    db.add(beneficiary)
    db.commit()
