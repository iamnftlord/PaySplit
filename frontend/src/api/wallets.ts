import { apiRequest } from "./client";

export type WalletCategory =
  | "Savings"
  | "Emergency"
  | "Rent"
  | "Bills"
  | "Education"
  | "Travel"
  | "Investment"
  | "Other";

export type WalletAccentColor = "green" | "coral" | "violet" | "blue";

export const WALLET_CATEGORIES: readonly WalletCategory[] = [
  "Savings",
  "Emergency",
  "Rent",
  "Bills",
  "Education",
  "Travel",
  "Investment",
  "Other",
] as const;

export interface WalletLinkedRuleSummary {
  id: string;
  name: string;
  method: "fixed" | "percentage";
  value: number;
  formatted_allocation?: string | null;
  priority: number;
  status: string;
}

export interface WalletActivityItem {
  transaction_id: string;
  reference: string;
  transaction_type: string;
  direction: "debit" | "credit";
  status: string;
  amount_kobo: number;
  formatted_amount: string;
  currency: string;
  description: string | null;
  provider_reference: string | null;
  occurred_at: string;
  created_at: string;
}

export interface WalletRead {
  id: string;
  user_id: string;
  ledger_account_id: string;
  name: string;
  category: WalletCategory;
  accent_color?: WalletAccentColor | null;
  description: string | null;
  currency: string;
  target_amount_kobo: number | null;
  formatted_target_amount: string | null;
  available_balance_kobo: number;
  formatted_available_balance: string;
  settled_balance_kobo: number;
  pending_inflow_kobo: number;
  formatted_pending_inflow: string;
  pending_outflow_kobo: number;
  formatted_pending_outflow: string;
  total_allocated_kobo: number;
  formatted_total_allocated: string;
  total_moved_to_salary_kobo: number;
  formatted_total_moved_to_salary: string;
  target_progress_pct: number | null;
  remaining_to_target_kobo: number | null;
  formatted_remaining_to_target: string | null;
  target_reached: boolean;
  target_is_informational: boolean;
  can_delete: boolean;
  delete_blocked_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface WalletListResponse {
  wallets: WalletRead[];
  total_balance_kobo: number;
  formatted_total_balance: string;
  wallet_count: number;
  target_wallet_count: number;
  categories: string[];
  move_to_salary_supported: boolean;
}

export interface WalletDetailResponse {
  wallet: WalletRead;
  linked_rule: WalletLinkedRuleSummary | null;
  recent_activity: WalletActivityItem[];
  activity_count: number;
  move_to_salary_supported: boolean;
  move_to_salary_eligible: boolean;
  move_to_salary_blocked_reason: string | null;
}

export interface WalletMoveToSalaryPreviewResponse {
  feature_enabled: boolean;
  eligible: boolean;
  blocked_reason: string | null;
  source_wallet_id: string;
  source_wallet_name: string;
  source_wallet_category: WalletCategory;
  source_available_balance_kobo: number;
  formatted_source_available_balance: string;
  destination_salary_account_id: string | null;
  destination_account_name: string | null;
  destination_account_number: string | null;
  destination_bank_name: string | null;
  requested_amount_kobo: number | null;
  formatted_requested_amount: string | null;
  fee_kobo: number;
  formatted_fee: string;
  net_credit_kobo: number | null;
  formatted_net_credit: string | null;
  projected_wallet_balance_kobo: number | null;
  formatted_projected_wallet_balance: string | null;
  currency: string;
  is_internal_movement: boolean;
}

export interface WalletMoveToSalaryPayload {
  amount_kobo: number;
  idempotency_key: string;
  note?: string | null;
}

export interface WalletMoveToSalaryResponse {
  idempotent_replay: boolean;
  is_internal_movement: boolean;
  transaction_id: string;
  reference: string;
  status: string;
  amount_kobo: number;
  formatted_amount: string;
  fee_kobo: number;
  formatted_fee: string;
  source_wallet: WalletRead;
  destination_salary_account_id: string;
  destination_account_name: string | null;
  destination_account_number: string | null;
  destination_bank_name: string | null;
  salary_account_balance_kobo: number;
  formatted_salary_account_balance: string;
  occurred_at: string;
  message: string;
}

export interface WalletDeleteResponse {
  deleted: boolean;
  wallet_id: string;
  message: string;
}

export interface WalletCreatePayload {
  name: string;
  category: WalletCategory;
  accent_color?: WalletAccentColor | null;
  target_amount_kobo: number | null;
  description: string | null;
}

export interface WalletUpdatePayload {
  name?: string;
  category?: WalletCategory;
  accent_color?: WalletAccentColor | null;
  target_amount_kobo?: number | null;
  description?: string | null;
}

export function fetchWallets(
  token: string,
  category?: string | null,
  signal?: AbortSignal
): Promise<WalletListResponse> {
  const query = category ? `?category=${encodeURIComponent(category)}` : "";
  return apiRequest<WalletListResponse>(`/wallets${query}`, { token, signal });
}

export function fetchWalletDetail(
  token: string,
  walletId: string,
  signal?: AbortSignal
): Promise<WalletDetailResponse> {
  return apiRequest<WalletDetailResponse>(`/wallets/${encodeURIComponent(walletId)}`, {
    token,
    signal,
  });
}

export function createWallet(
  token: string,
  payload: WalletCreatePayload
): Promise<WalletDetailResponse> {
  return apiRequest<WalletDetailResponse>("/wallets", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function updateWallet(
  token: string,
  walletId: string,
  payload: WalletUpdatePayload
): Promise<WalletDetailResponse> {
  return apiRequest<WalletDetailResponse>(`/wallets/${encodeURIComponent(walletId)}`, {
    method: "PUT",
    token,
    body: JSON.stringify(payload),
  });
}

export function deleteWallet(
  token: string,
  walletId: string
): Promise<WalletDeleteResponse> {
  return apiRequest<WalletDeleteResponse>(`/wallets/${encodeURIComponent(walletId)}`, {
    method: "DELETE",
    token,
  });
}

export function fetchWalletMoveToSalaryPreview(
  token: string,
  walletId: string,
  amountKobo?: number,
  signal?: AbortSignal
): Promise<WalletMoveToSalaryPreviewResponse> {
  const query = amountKobo ? `?amount_kobo=${amountKobo}` : "";
  return apiRequest<WalletMoveToSalaryPreviewResponse>(
    `/wallets/${encodeURIComponent(walletId)}/move-to-salary/preview${query}`,
    { token, signal }
  );
}

export function executeWalletMoveToSalary(
  token: string,
  walletId: string,
  payload: WalletMoveToSalaryPayload
): Promise<WalletMoveToSalaryResponse> {
  return apiRequest<WalletMoveToSalaryResponse>(
    `/wallets/${encodeURIComponent(walletId)}/move-to-salary`,
    {
      method: "POST",
      token,
      headers: {
        "Idempotency-Key": payload.idempotency_key,
      },
      body: JSON.stringify(payload),
    }
  );
}
