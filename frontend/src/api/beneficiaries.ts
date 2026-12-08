import { apiRequest } from "./client";

export type BeneficiaryCategory =
  | "Emergency"
  | "Family"
  | "Personal"
  | "Rent"
  | "Utilities"
  | "Education"
  | "Bills"
  | "Other";

export const BENEFICIARY_CATEGORIES: readonly BeneficiaryCategory[] = [
  "Emergency",
  "Family",
  "Personal",
  "Rent",
  "Utilities",
  "Education",
  "Bills",
  "Other",
] as const;

export interface BankOption {
  bank_code: string;
  bank_name: string;
}

export interface BankListResponse {
  banks: BankOption[];
}

export interface BeneficiaryLookupResponse {
  bank_code: string;
  bank_name: string;
  account_number_masked: string;
  account_last4: string;
  account_name: string;
  verified: boolean;
}

export interface BeneficiaryLinkedRuleSummary {
  id: string;
  name: string;
  method: "fixed" | "percentage";
  value: number;
  formatted_allocation?: string | null;
  priority: number;
  status: string;
}

export interface BeneficiaryTransferItem {
  transaction_id: string;
  reference: string;
  status: string;
  amount_kobo: number;
  formatted_amount: string;
  currency: string;
  description: string | null;
  provider_reference: string | null;
  occurred_at: string;
  created_at: string;
}

export interface BeneficiaryRead {
  id: string;
  user_id: string;
  name: string;
  category: BeneficiaryCategory;
  bank_code: string;
  bank_name: string;
  account_number_masked: string;
  account_last4: string;
  account_name: string;
  narration: string | null;
  created_at: string;
  updated_at: string;
}

export interface BeneficiaryListResponse {
  beneficiaries: BeneficiaryRead[];
  beneficiary_count: number;
  categories: string[];
}

export interface BeneficiaryDetailResponse {
  beneficiary: BeneficiaryRead;
  linked_rule: BeneficiaryLinkedRuleSummary | null;
  recent_transfers: BeneficiaryTransferItem[];
  transfer_count: number;
}

export interface BeneficiaryDeleteResponse {
  deleted: boolean;
  beneficiary_id: string;
  message: string;
}

export interface BeneficiaryCreatePayload {
  name: string;
  category: BeneficiaryCategory;
  bank_code: string;
  account_number: string;
  confirmed_account_name: string | null;
  narration: string | null;
}

export interface BeneficiaryUpdatePayload {
  name?: string;
  category?: BeneficiaryCategory;
  bank_code?: string;
  account_number?: string;
  confirmed_account_name?: string | null;
  narration?: string | null;
}

export function fetchBanks(signal?: AbortSignal): Promise<BankListResponse> {
  return apiRequest<BankListResponse>("/banks", { signal });
}

export function lookupBeneficiaryAccount(
  token: string,
  payload: { bank_code: string; account_number: string }
): Promise<BeneficiaryLookupResponse> {
  return apiRequest<BeneficiaryLookupResponse>("/beneficiaries/lookup", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function fetchBeneficiaries(
  token: string,
  category?: string | null,
  signal?: AbortSignal
): Promise<BeneficiaryListResponse> {
  const query = category ? `?category=${encodeURIComponent(category)}` : "";
  return apiRequest<BeneficiaryListResponse>(`/beneficiaries${query}`, {
    token,
    signal,
  });
}

export function fetchBeneficiaryDetail(
  token: string,
  beneficiaryId: string,
  signal?: AbortSignal
): Promise<BeneficiaryDetailResponse> {
  return apiRequest<BeneficiaryDetailResponse>(
    `/beneficiaries/${encodeURIComponent(beneficiaryId)}`,
    { token, signal }
  );
}

export function createBeneficiary(
  token: string,
  payload: BeneficiaryCreatePayload
): Promise<BeneficiaryDetailResponse> {
  return apiRequest<BeneficiaryDetailResponse>("/beneficiaries", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function updateBeneficiary(
  token: string,
  beneficiaryId: string,
  payload: BeneficiaryUpdatePayload
): Promise<BeneficiaryDetailResponse> {
  return apiRequest<BeneficiaryDetailResponse>(
    `/beneficiaries/${encodeURIComponent(beneficiaryId)}`,
    {
      method: "PUT",
      token,
      body: JSON.stringify(payload),
    }
  );
}

export function deleteBeneficiary(
  token: string,
  beneficiaryId: string
): Promise<BeneficiaryDeleteResponse> {
  return apiRequest<BeneficiaryDeleteResponse>(
    `/beneficiaries/${encodeURIComponent(beneficiaryId)}`,
    {
      method: "DELETE",
      token,
    }
  );
}
