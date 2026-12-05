"""Jurisdiction configuration for regional KYC flows (FR-04 / Phase 3.9 placeholder)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

KycIdentityMethod = Literal["bvn", "nin"]


@dataclass(frozen=True)
class KycJurisdictionConfig:
    """Regional KYC capabilities and rules for a country code."""

    country_code: str
    country_name: str
    flow: Literal["nigeria", "international"]
    enabled: bool
    identity_methods: tuple[KycIdentityMethod, ...]
    requires_liveness: bool
    placeholder_message: str | None = None


KYC_JURISDICTIONS: dict[str, KycJurisdictionConfig] = {
    "NG": KycJurisdictionConfig(
        country_code="NG",
        country_name="Nigeria",
        flow="nigeria",
        enabled=True,
        identity_methods=("bvn", "nin"),
        requires_liveness=True,
        placeholder_message=None,
    ),
    "GH": KycJurisdictionConfig(
        country_code="GH",
        country_name="Ghana",
        flow="international",
        enabled=False,
        identity_methods=(),
        requires_liveness=True,
        placeholder_message=(
            "International KYC verification for Ghana is configured as a placeholder "
            "for post-v1 launch. Nigeria (BVN/NIN) is currently active."
        ),
    ),
    "KE": KycJurisdictionConfig(
        country_code="KE",
        country_name="Kenya",
        flow="international",
        enabled=False,
        identity_methods=(),
        requires_liveness=True,
        placeholder_message=(
            "International KYC verification for Kenya is configured as a placeholder "
            "for post-v1 launch. Nigeria (BVN/NIN) is currently active."
        ),
    ),
    "GB": KycJurisdictionConfig(
        country_code="GB",
        country_name="United Kingdom",
        flow="international",
        enabled=False,
        identity_methods=(),
        requires_liveness=True,
        placeholder_message=(
            "International KYC verification for the United Kingdom is configured as a "
            "placeholder for post-v1 launch. Nigeria (BVN/NIN) is currently active."
        ),
    ),
    "US": KycJurisdictionConfig(
        country_code="US",
        country_name="United States",
        flow="international",
        enabled=False,
        identity_methods=(),
        requires_liveness=True,
        placeholder_message=(
            "International KYC verification for the United States is configured as a "
            "placeholder for post-v1 launch. Nigeria (BVN/NIN) is currently active."
        ),
    ),
    "CA": KycJurisdictionConfig(
        country_code="CA",
        country_name="Canada",
        flow="international",
        enabled=False,
        identity_methods=(),
        requires_liveness=True,
        placeholder_message=(
            "International KYC verification for Canada is configured as a placeholder "
            "for post-v1 launch. Nigeria (BVN/NIN) is currently active."
        ),
    ),
}


def get_kyc_jurisdiction(country_code: str | None) -> KycJurisdictionConfig | None:
    """Look up regional KYC configuration for an ISO alpha-2 country code."""
    if not country_code:
        return None
    return KYC_JURISDICTIONS.get(country_code.strip().upper())
