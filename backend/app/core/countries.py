"""Country configuration and country-specific phone number validation."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

KycFlowType = Literal["nigeria", "international"]


class PhoneValidationError(ValueError):
    """Raised when a country code or phone number fails validation."""


@dataclass(frozen=True)
class CountryRule:
    """Validation and display metadata for a supported PaySplit country."""

    code: str
    name: str
    dial_code: str
    example: str
    kyc_flow: KycFlowType
    national_pattern: re.Pattern[str]
    format_hint: str


# Launch market is Nigeria; additional jurisdictions are configured for
# international phone validation and Phase 3 regional KYC placeholders.
SUPPORTED_COUNTRIES: dict[str, CountryRule] = {
    "NG": CountryRule(
        code="NG",
        name="Nigeria",
        dial_code="+234",
        example="0803 123 4567",
        kyc_flow="nigeria",
        national_pattern=re.compile(r"^[789][01]\d{8}$"),
        format_hint="Enter a valid Nigerian mobile number (e.g. 0803 123 4567 or +234 803 123 4567).",
    ),
    "GH": CountryRule(
        code="GH",
        name="Ghana",
        dial_code="+233",
        example="024 123 4567",
        kyc_flow="international",
        national_pattern=re.compile(r"^[235]\d{8}$"),
        format_hint="Enter a valid Ghanaian phone number (e.g. 024 123 4567 or +233 24 123 4567).",
    ),
    "KE": CountryRule(
        code="KE",
        name="Kenya",
        dial_code="+254",
        example="0712 345 678",
        kyc_flow="international",
        national_pattern=re.compile(r"^[17]\d{8}$"),
        format_hint="Enter a valid Kenyan phone number (e.g. 0712 345 678 or +254 712 345 678).",
    ),
    "GB": CountryRule(
        code="GB",
        name="United Kingdom",
        dial_code="+44",
        example="07700 900123",
        kyc_flow="international",
        national_pattern=re.compile(r"^7\d{9}$"),
        format_hint="Enter a valid UK mobile number (e.g. 07700 900123 or +44 7700 900123).",
    ),
    "US": CountryRule(
        code="US",
        name="United States",
        dial_code="+1",
        example="(415) 555-0132",
        kyc_flow="international",
        national_pattern=re.compile(r"^[2-9]\d{2}[2-9]\d{6}$"),
        format_hint="Enter a valid 10-digit US phone number (e.g. (415) 555-0132 or +1 415 555 0132).",
    ),
    "CA": CountryRule(
        code="CA",
        name="Canada",
        dial_code="+1",
        example="(416) 555-0148",
        kyc_flow="international",
        national_pattern=re.compile(r"^[2-9]\d{2}[2-9]\d{6}$"),
        format_hint="Enter a valid 10-digit Canadian phone number (e.g. (416) 555-0148 or +1 416 555 0148).",
    ),
}


def list_supported_countries() -> list[CountryRule]:
    """Return supported countries with launch market Nigeria first."""
    return list(SUPPORTED_COUNTRIES.values())


def get_country_rule(country_code: str) -> CountryRule:
    """Resolve an ISO 3166-1 alpha-2 country code or raise PhoneValidationError."""
    normalized = country_code.strip().upper()
    rule = SUPPORTED_COUNTRIES.get(normalized)
    if rule is None:
        raise PhoneValidationError(f"Unsupported country '{country_code.strip()}'.")
    return rule


def validate_and_normalize_phone(country_code: str, raw_phone: str) -> tuple[str, str]:
    """Validate phone_number against the selected country and return (country, E.164 phone)."""
    rule = get_country_rule(country_code)

    stripped = raw_phone.strip()
    if not stripped:
        raise PhoneValidationError("Phone number is required.")

    # Reject unexpected letters or symbols before stripping visual separators.
    if re.search(r"[^\d\s\-\(\)\+\.]", stripped):
        raise PhoneValidationError(rule.format_hint)

    has_plus = stripped.startswith("+")
    digits_only = re.sub(r"\D", "", stripped)
    dial_digits = rule.dial_code.lstrip("+")

    if not digits_only:
        raise PhoneValidationError(rule.format_hint)

    if has_plus:
        if not digits_only.startswith(dial_digits):
            raise PhoneValidationError(
                f"Phone number country code must match {rule.name} ({rule.dial_code})."
            )
        national = digits_only[len(dial_digits) :]
        # Handle mistakenly entered trunk zero after dial code, e.g. +2340803...
        if national.startswith("0") and rule.code in {"NG", "GH", "KE", "GB"}:
            national = national[1:]
    else:
        national = digits_only
        if national.startswith(dial_digits) and len(national) > len(dial_digits):
            candidate = national[len(dial_digits) :]
            if candidate.startswith("0") and rule.code in {"NG", "GH", "KE", "GB"}:
                candidate = candidate[1:]
            if rule.national_pattern.match(candidate):
                national = candidate
        if national.startswith("0") and rule.code in {"NG", "GH", "KE", "GB"}:
            national = national[1:]

    if not rule.national_pattern.match(national):
        raise PhoneValidationError(rule.format_hint)

    return rule.code, f"{rule.dial_code}{national}"
