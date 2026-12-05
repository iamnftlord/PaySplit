import type { UserPublic } from "./auth";
import { apiRequest } from "./client";

export type OnboardingStepKey = "email_verification" | "profile_setup" | "kyc_verification";
export type OnboardingStepState = "completed" | "current" | "pending";
export type OnboardingNextStep = "verify_email" | "profile_setup" | "kyc_verification" | "complete";

export interface CountryOption {
  code: string;
  name: string;
  dial_code: string;
  example: string;
  kyc_flow: "nigeria" | "international";
}

export interface OnboardingStepStatus {
  key: OnboardingStepKey;
  title: string;
  description: string;
  status: OnboardingStepState;
}

export interface OnboardingStatusResponse {
  email_verified: boolean;
  profile_completed: boolean;
  kyc_status: string;
  country: string | null;
  phone_number: string | null;
  next_step: OnboardingNextStep;
  completed_steps_count: number;
  total_steps_count: number;
  restricted_actions_unlocked: boolean;
  restricted_reason: string | null;
  steps: OnboardingStepStatus[];
}

export interface ProfileSetupPayload {
  country: string;
  phone_number: string;
}

export interface ProfileSetupResponse {
  message: string;
  user: UserPublic;
  onboarding_status: OnboardingStatusResponse;
}

export const FALLBACK_COUNTRIES: CountryOption[] = [
  {
    code: "NG",
    name: "Nigeria",
    dial_code: "+234",
    example: "0803 123 4567",
    kyc_flow: "nigeria",
  },
  {
    code: "GH",
    name: "Ghana",
    dial_code: "+233",
    example: "024 123 4567",
    kyc_flow: "international",
  },
  {
    code: "KE",
    name: "Kenya",
    dial_code: "+254",
    example: "0712 345 678",
    kyc_flow: "international",
  },
  {
    code: "GB",
    name: "United Kingdom",
    dial_code: "+44",
    example: "07700 900123",
    kyc_flow: "international",
  },
  {
    code: "US",
    name: "United States",
    dial_code: "+1",
    example: "(415) 555-0132",
    kyc_flow: "international",
  },
  {
    code: "CA",
    name: "Canada",
    dial_code: "+1",
    example: "(416) 555-0148",
    kyc_flow: "international",
  },
];

export function fetchSupportedCountries(signal?: AbortSignal): Promise<CountryOption[]> {
  return apiRequest<CountryOption[]>("/profile/countries", { signal });
}

export function fetchOnboardingStatus(
  token: string,
  signal?: AbortSignal
): Promise<OnboardingStatusResponse> {
  return apiRequest<OnboardingStatusResponse>("/profile/onboarding-status", {
    token,
    signal,
  });
}

export function setupProfile(
  token: string,
  payload: ProfileSetupPayload
): Promise<ProfileSetupResponse> {
  return apiRequest<ProfileSetupResponse>("/profile/setup", {
    method: "PUT",
    token,
    body: JSON.stringify(payload),
  });
}
