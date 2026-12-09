import { apiRequest } from "./client";

export type PaySplitKycStatus =
  | "not_started"
  | "in_progress"
  | "pending_review"
  | "action_required"
  | "approved"
  | "rejected"
  | "re_verification_required";

export type KycIdentityMethod = "bvn" | "nin";

export type SimulatedLivenessOutcome =
  | "approved"
  | "action_required"
  | "rejected"
  | "pending_review"
  | "re_verification_required";

export interface KycJurisdictionSummary {
  country_code: string;
  country_name: string;
  flow: "nigeria" | "international";
  enabled: boolean;
  identity_methods: KycIdentityMethod[];
  requires_liveness: boolean;
  placeholder_message: string | null;
}

export interface KycStatusResponse {
  status: PaySplitKycStatus;
  country: string | null;
  jurisdiction: KycJurisdictionSummary | null;
  provider: string;
  provider_raw_status: string | null;
  id_type: KycIdentityMethod | null;
  masked_identifier: string | null;
  identity_status: string;
  liveness_status: string;
  failure_reason: string | null;
  next_action: string | null;
  restricted_actions_unlocked: boolean;
  can_retry_identity: boolean;
  can_retry_liveness: boolean;
  simulation_allowed?: boolean;
  dev_verification_code: string | null;
  identity_verified_at: string | null;
  liveness_submitted_at: string | null;
  liveness_verified_at: string | null;
  approved_at: string | null;
}

export interface KycEligibilityResponse {
  eligible: boolean;
  kyc_status: PaySplitKycStatus;
  message: string;
}

export function fetchKycStatus(
  token: string,
  signal?: AbortSignal
): Promise<KycStatusResponse> {
  return apiRequest<KycStatusResponse>("/kyc/status", { token, signal });
}

export function submitKycIdentity(
  token: string,
  payload: {
    id_type: KycIdentityMethod;
    id_number: string;
    require_verification_code?: boolean;
  }
): Promise<KycStatusResponse> {
  return apiRequest<KycStatusResponse>("/kyc/identity", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function verifyKycIdentityCode(
  token: string,
  code: string
): Promise<KycStatusResponse> {
  return apiRequest<KycStatusResponse>("/kyc/identity/verify-code", {
    method: "POST",
    token,
    body: JSON.stringify({ code }),
  });
}

export function submitKycLiveness(
  token: string,
  payload: {
    selfie_token?: string;
    image_base64?: string;
    simulated_outcome?: SimulatedLivenessOutcome;
  }
): Promise<KycStatusResponse> {
  return apiRequest<KycStatusResponse>("/kyc/liveness", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function syncKycLiveness(
  token: string,
  simulated_outcome?: SimulatedLivenessOutcome
): Promise<KycStatusResponse> {
  return apiRequest<KycStatusResponse>("/kyc/liveness/sync", {
    method: "POST",
    token,
    body: JSON.stringify(simulated_outcome ? { simulated_outcome } : {}),
  });
}

export function checkKycEligibility(
  token: string,
  signal?: AbortSignal
): Promise<KycEligibilityResponse> {
  return apiRequest<KycEligibilityResponse>("/kyc/eligibility", { token, signal });
}
