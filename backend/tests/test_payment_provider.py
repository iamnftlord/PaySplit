"""Tests for PaymentProvider contract and MockProvider guarantees."""

from datetime import UTC

import pytest

from app.providers import (
    AccountLookupRequest,
    IncomingPaymentStatus,
    MockProvider,
    PaymentProvider,
    ProviderAuthError,
    ProviderNotFoundError,
    ProviderValidationError,
    TransferRequest,
    TransferStatus,
    VirtualAccountRequest,
    VirtualAccountStatus,
    get_payment_provider,
)


def test_get_payment_provider_returns_cached_singleton() -> None:
    get_payment_provider.cache_clear()
    first = get_payment_provider()
    second = get_payment_provider()
    assert isinstance(first, PaymentProvider)
    assert isinstance(first, MockProvider)
    assert first is second


def test_mock_provider_lists_supported_banks() -> None:
    provider = MockProvider()
    banks = provider.list_banks()
    codes = {bank.bank_code for bank in banks}
    assert {"044", "058", "011", "057", "033", "999"}.issubset(codes)


def test_mock_provider_creates_deterministic_virtual_account() -> None:
    provider = MockProvider()
    req = VirtualAccountRequest(
        user_id="user-123",
        account_name="Ada Lovelace",
        email="ada@example.com",
    )

    first = provider.create_virtual_account(req)
    second = provider.create_virtual_account(req)

    assert first == second
    assert first.status == VirtualAccountStatus.ACTIVE
    assert len(first.account_number) == 10
    assert first.account_number.isdigit()
    assert first.currency == "NGN"


def test_mock_provider_rejects_blank_virtual_account_fields() -> None:
    provider = MockProvider()
    with pytest.raises(ProviderValidationError, match="user_id"):
        provider.create_virtual_account(
            VirtualAccountRequest(user_id="  ", account_name="Ada", email="a@b.com")
        )


def test_mock_provider_parses_incoming_payment_event_and_normalizes_utc() -> None:
    provider = MockProvider(webhook_secret="secret-token")
    event = provider.parse_incoming_payment_event(
        payload={
            "provider_ref": "evt_001",
            "account_number": "9012345678",
            "amount_kobo": 50_000_000,
            "currency": "ngn",
            "status": "confirmed",
            "occurred_at": "2026-12-04T12:00:00",
            "narration": "March Salary",
            "sender_name": "Acme Corp",
        },
        signature="secret-token",
    )

    assert event.provider_ref == "evt_001"
    assert event.amount_kobo == 50_000_000
    assert event.currency == "NGN"
    assert event.status == IncomingPaymentStatus.CONFIRMED
    assert event.occurred_at.tzinfo == UTC


@pytest.mark.parametrize("signature", [None, "", "wrong-token"])
def test_mock_provider_rejects_invalid_webhook_signature(
    signature: str | None,
) -> None:
    provider = MockProvider(webhook_secret="secret-token")
    with pytest.raises(ProviderAuthError, match="Invalid mock webhook signature"):
        provider.parse_incoming_payment_event(
            payload={
                "provider_ref": "evt_001",
                "account_number": "9012345678",
                "amount_kobo": 10_000,
            },
            signature=signature,
        )


@pytest.mark.parametrize("bad_amount", [0, -500, True, "1000", 12.5])
def test_mock_provider_rejects_invalid_amount_kobo(bad_amount: object) -> None:
    provider = MockProvider()
    with pytest.raises(ProviderValidationError):
        provider.parse_incoming_payment_event(
            payload={
                "provider_ref": "evt_001",
                "account_number": "9012345678",
                "amount_kobo": bad_amount,
            }
        )


def test_mock_provider_transfer_is_idempotent_and_rejects_mismatched_reuse() -> None:
    provider = MockProvider()
    req = TransferRequest(
        idempotency_key="tx-idem-1",
        source_account_ref="mock_va_1",
        destination_bank_code="058",
        destination_account_number="0123456789",
        destination_account_name="Grace Hopper",
        amount_kobo=1_500_000,
        narration="Rent split",
    )

    first = provider.initiate_transfer(req)
    second = provider.initiate_transfer(req)
    reconciled = provider.get_transfer_status("tx-idem-1")

    assert first == second == reconciled
    assert first.status == TransferStatus.SUCCESSFUL
    assert first.amount_kobo == 1_500_000

    mismatched = TransferRequest(
        idempotency_key="tx-idem-1",
        source_account_ref="mock_va_1",
        destination_bank_code="058",
        destination_account_number="0123456789",
        destination_account_name="Grace Hopper",
        amount_kobo=2_000_000,
    )
    with pytest.raises(ProviderValidationError, match="mismatched"):
        provider.initiate_transfer(mismatched)


def test_mock_provider_get_transfer_status_raises_when_missing() -> None:
    provider = MockProvider()
    with pytest.raises(ProviderNotFoundError):
        provider.get_transfer_status("does-not-exist")


def test_mock_provider_lookup_account_validates_nuban_and_bank() -> None:
    provider = MockProvider()
    res = provider.lookup_account(
        AccountLookupRequest(bank_code="058", account_number="0123456789")
    )
    assert res.verified is True
    assert res.bank_name == "GTBank"

    with pytest.raises(ProviderValidationError, match="10-digit NUBAN"):
        provider.lookup_account(
            AccountLookupRequest(bank_code="058", account_number="12345")
        )

    with pytest.raises(ProviderValidationError, match="Unsupported bank code"):
        provider.lookup_account(
            AccountLookupRequest(bank_code="000", account_number="0123456789")
        )
