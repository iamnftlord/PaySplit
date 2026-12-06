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
}

export interface WalletDetailResponse {
  wallet: WalletRead;
  linked_rule: WalletLinkedRuleSummary | null;
  recent_activity: WalletActivityItem[];
  activity_count: number;
}

export interface WalletDeleteResponse {
  deleted: boolean;
  wallet_id: string;
  message: string;
}

export interface WalletCreatePayload {
  name: string;
  category: WalletCategory;
  target_amount_kobo: number | null;
  description: string | null;
}

export interface WalletUpdatePayload {
  name?: string;
  category?: WalletCategory;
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
