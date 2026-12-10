import { apiRequest } from "./client";
import type { SplitExecutionRead } from "./splitExecutions";

export interface AdminPublic {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone_number: string | null;
  role: string;
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface AdminLoginResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  admin: AdminPublic;
}

export interface AdminMessageResponse {
  message: string;
}

export interface AdminAuditLogRead {
  id: string;
  admin_id: string | null;
  admin_email: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  summary: string;
  metadata_json: Record<string, unknown> | null;
  ip_address: string | null;
  created_at: string;
}

export interface AdminAuditLogListResponse {
  logs: AdminAuditLogRead[];
  total_count: number;
}

export interface AdminOverviewResponse {
  total_users: number;
  verified_users: number;
  unverified_users: number;
  payin_eligible_users: number;
  total_confirmed_salary_paid_kobo: number;
  formatted_total_confirmed_salary_paid: string;
  admin_test_payin_total_kobo: number;
  formatted_admin_test_payin_total: string;
  total_payin_runs: number;
  provider_env: string;
  recent_audit_logs: AdminAuditLogRead[];
}

export interface AdminCustomerSummary {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  country?: string | null;
  email_verified: boolean;
  profile_completed: boolean;
  kyc_status: string;
  kyc_id_type?: string | null;
  is_verified: boolean;
  is_active: boolean;
  has_active_salary_account: boolean;
  salary_account_bank_name?: string | null;
  salary_account_number_masked?: string | null;
  salary_account_currency?: string;
  expected_salary_day?: number | null;
  monthly_salary_baseline_kobo?: number | null;
  formatted_monthly_salary_baseline?: string | null;
  paid_this_month?: boolean;
  payin_eligible: boolean;
  payin_ineligible_reason: string | null;
  confirmed_salary_total_kobo: number;
  formatted_confirmed_salary_total: string;
  created_at: string;
}

export interface AdminCustomerListResponse {
  users: AdminCustomerSummary[];
  total_count: number;
  filtered_count: number;
}

export interface AdminSalaryAccountRead {
  id: string;
  account_name: string | null;
  account_number: string | null;
  bank_name: string | null;
  bank_code: string | null;
  currency: string;
  status: "pending" | "active" | "failed";
  provider: string;
  provider_ref: string | null;
  failure_reason: string | null;
  provisioned_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdminSalaryAccountBalanceSummary {
  account_id: string;
  currency: string;
  available_balance_kobo: number;
  settled_balance_kobo: number;
  pending_inflow_kobo: number;
  pending_outflow_kobo: number;
  formatted_available_balance: string;
  formatted_pending_inflow: string;
}

export interface AdminWalletSummary {
  id: string;
  name: string;
  category: string;
  accent_color?: string | null;
  currency: string;
  target_amount_kobo?: number | null;
  formatted_target_amount?: string | null;
  target_progress_pct?: number | null;
  available_balance_kobo: number;
  formatted_available_balance: string;
  linked_rule_name: string | null;
  linked_rule_status: string | null;
  created_at: string;
}

export interface AdminWalletActivityItem {
  transaction_id: string;
  reference: string;
  wallet_id: string;
  wallet_name: string;
  category: string;
  transaction_type: string;
  direction: "credit" | "debit";
  status: string;
  amount_kobo: number;
  formatted_amount: string;
  occurred_at: string;
}

export interface AdminBeneficiarySummary {
  id: string;
  name: string;
  category: string;
  bank_name: string;
  account_number_masked: string;
  account_name: string;
  linked_rule_name: string | null;
  linked_rule_status: string | null;
  created_at: string;
}

export interface AdminSplitRuleSummary {
  id: string;
  name: string;
  destination_type: string;
  destination_name: string;
  method: string;
  formatted_allocation: string;
  priority: number;
  status: string;
  is_deleted: boolean;
  created_at: string;
}

export interface AdminSalaryTransactionSummary {
  id: string;
  user_id: string;
  user_email: string;
  user_full_name: string;
  salary_account_number_masked: string | null;
  provider: string;
  provider_env: string;
  provider_ref: string;
  amount_kobo: number;
  formatted_amount: string;
  currency: string;
  status: string;
  is_admin_test: boolean;
  sender_name: string | null;
  sender_bank: string | null;
  narration: string | null;
  ledger_transaction_id: string | null;
  split_execution_id: string | null;
  split_execution_status: string | null;
  occurred_at: string;
  confirmed_at: string | null;
  created_at: string;
}

export interface AdminSalaryTransactionListResponse {
  transactions: AdminSalaryTransactionSummary[];
  total_count: number;
  filtered_count: number;
}

export interface AdminSalaryTransactionDetailResponse {
  transaction: AdminSalaryTransactionSummary;
  linked_execution: SplitExecutionRead | null;
}

export interface AdminCustomerDetailResponse {
  user: AdminCustomerSummary;
  country: string | null;
  phone_number: string | null;
  profile_photo_data_url?: string | null;
  kyc_id_type: string | null;
  kyc_masked_id_number: string | null;
  kyc_provider?: string | null;
  kyc_identity_status?: string | null;
  kyc_liveness_status?: string | null;
  kyc_identity_verified_at?: string | null;
  kyc_liveness_submitted_at?: string | null;
  kyc_failure_reason: string | null;
  kyc_approved_at: string | null;
  salary_account: AdminSalaryAccountRead | null;
  salary_balance: AdminSalaryAccountBalanceSummary | null;
  wallets: AdminWalletSummary[];
  wallet_activity?: AdminWalletActivityItem[];
  beneficiaries: AdminBeneficiarySummary[];
  split_rules: AdminSplitRuleSummary[];
  salary_transactions: AdminSalaryTransactionSummary[];
  split_executions: SplitExecutionRead[];
}

export interface AdminPayinPreviewRule {
  id: string;
  name: string;
  destination_type: string;
  destination_name: string;
  method: string;
  formatted_allocation: string;
  priority: number;
  status: string;
}

export interface AdminPayinPreviewResponse {
  user: AdminCustomerSummary;
  salary_account: AdminSalaryAccountRead;
  current_balance_kobo: number;
  formatted_current_balance: string;
  provider_env: string;
  active_rules: AdminPayinPreviewRule[];
}

export interface AdminPayinRuleBreakdownItem {
  split_rule_id: string | null;
  rule_name: string;
  destination_type: string;
  destination_name: string;
  method: string;
  priority: number;
  requested_amount_kobo: number;
  formatted_requested_amount: string;
  allocated_amount_kobo: number;
  formatted_allocated_amount: string;
  status: string;
  reason: string | null;
}

export interface AdminPayinRunRead {
  id: string;
  admin_id: string | null;
  admin_email: string | null;
  user_id: string;
  user_email: string;
  user_full_name: string;
  incoming_payment_id: string | null;
  split_execution_id: string | null;
  provider_env: string;
  provider_ref: string;
  submitted_status: string;
  submitted_amount_kobo: number;
  formatted_submitted_amount: string;
  confirmed_amount_kobo: number;
  formatted_confirmed_amount: string;
  remaining_salary_kobo: number;
  formatted_remaining_salary: string;
  overall_result: string;
  is_confirmed: boolean;
  rule_breakdown: AdminPayinRuleBreakdownItem[];
  created_at: string;
}

export interface AdminPayinRunListResponse {
  runs: AdminPayinRunRead[];
  total_count: number;
}

export function adminLogin(payload: {
  email: string;
  password: string;
}): Promise<AdminLoginResponse> {
  return apiRequest<AdminLoginResponse>("/admin/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function adminForgotPassword(email: string): Promise<AdminMessageResponse> {
  return apiRequest<AdminMessageResponse>("/admin/auth/forgot-password", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export function adminResetPassword(payload: {
  email: string;
  code: string;
  new_password: string;
  confirm_password: string;
}): Promise<AdminMessageResponse> {
  return apiRequest<AdminMessageResponse>("/admin/auth/reset-password", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchAdminMe(
  token: string,
  signal?: AbortSignal
): Promise<AdminPublic> {
  return apiRequest<AdminPublic>("/admin/auth/me", { token, signal });
}

export function fetchAdminOverview(
  token: string,
  signal?: AbortSignal
): Promise<AdminOverviewResponse> {
  return apiRequest<AdminOverviewResponse>("/admin/overview", { token, signal });
}

export function fetchAdminUsers(
  token: string,
  options?: {
    search?: string;
    verification_status?: "all" | "verified" | "unverified";
    eligible_only?: boolean;
  },
  signal?: AbortSignal
): Promise<AdminCustomerListResponse> {
  const params = new URLSearchParams();
  if (options?.search?.trim()) params.set("search", options.search.trim());
  if (options?.verification_status && options.verification_status !== "all") {
    params.set("verification_status", options.verification_status);
  }
  if (options?.eligible_only) {
    params.set("eligible_only", "true");
  }
  const qs = params.toString();
  return apiRequest<AdminCustomerListResponse>(`/admin/users${qs ? `?${qs}` : ""}`, {
    token,
    signal,
  });
}

export function fetchAdminUserDetail(
  token: string,
  userId: string,
  signal?: AbortSignal
): Promise<AdminCustomerDetailResponse> {
  return apiRequest<AdminCustomerDetailResponse>(
    `/admin/users/${encodeURIComponent(userId)}`,
    { token, signal }
  );
}

export function fetchAdminSalaryTransactions(
  token: string,
  options?: {
    user_id?: string;
    status?: string;
    search?: string;
    start_date?: string;
    end_date?: string;
    include_admin_tests?: boolean;
    limit?: number;
  },
  signal?: AbortSignal
): Promise<AdminSalaryTransactionListResponse> {
  const params = new URLSearchParams();
  if (options?.user_id) params.set("user_id", options.user_id);
  if (options?.status && options.status !== "all") params.set("status", options.status);
  if (options?.search?.trim()) params.set("search", options.search.trim());
  if (options?.start_date) params.set("start_date", options.start_date);
  if (options?.end_date) params.set("end_date", options.end_date);
  if (typeof options?.include_admin_tests === "boolean") {
    params.set("include_admin_tests", String(options.include_admin_tests));
  }
  if (options?.limit) params.set("limit", String(options.limit));
  const qs = params.toString();
  return apiRequest<AdminSalaryTransactionListResponse>(
    `/admin/transactions${qs ? `?${qs}` : ""}`,
    { token, signal }
  );
}

export function fetchAdminSalaryTransactionDetail(
  token: string,
  paymentId: string,
  signal?: AbortSignal
): Promise<AdminSalaryTransactionDetailResponse> {
  return apiRequest<AdminSalaryTransactionDetailResponse>(
    `/admin/transactions/${encodeURIComponent(paymentId)}`,
    { token, signal }
  );
}

export function previewAdminPayin(
  token: string,
  userId: string,
  signal?: AbortSignal
): Promise<AdminPayinPreviewResponse> {
  return apiRequest<AdminPayinPreviewResponse>(
    `/admin/pay-in/eligible-users/${encodeURIComponent(userId)}/preview`,
    { token, signal }
  );
}

export function executeAdminPayin(
  token: string,
  payload: {
    user_id: string;
    amount_kobo: number;
    simulated_status: "confirmed" | "received";
    sender_name: string;
    narration?: string;
  }
): Promise<AdminPayinRunRead> {
  return apiRequest<AdminPayinRunRead>("/admin/pay-in/execute", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function fetchAdminPayinRuns(
  token: string,
  options?: { user_id?: string; limit?: number },
  signal?: AbortSignal
): Promise<AdminPayinRunListResponse> {
  const params = new URLSearchParams();
  if (options?.user_id) params.set("user_id", options.user_id);
  if (options?.limit) params.set("limit", String(options.limit));
  const qs = params.toString();
  return apiRequest<AdminPayinRunListResponse>(
    `/admin/pay-in/runs${qs ? `?${qs}` : ""}`,
    { token, signal }
  );
}

export function fetchAdminPayinRunDetail(
  token: string,
  runId: string,
  signal?: AbortSignal
): Promise<AdminPayinRunRead> {
  return apiRequest<AdminPayinRunRead>(
    `/admin/pay-in/runs/${encodeURIComponent(runId)}`,
    { token, signal }
  );
}

export function fetchAdminAuditLogs(
  token: string,
  options?: { action?: string; limit?: number },
  signal?: AbortSignal
): Promise<AdminAuditLogListResponse> {
  const params = new URLSearchParams();
  if (options?.action && options.action !== "all") {
    params.set("action", options.action);
  }
  if (options?.limit) params.set("limit", String(options.limit));
  const qs = params.toString();
  return apiRequest<AdminAuditLogListResponse>(
    `/admin/audit-logs${qs ? `?${qs}` : ""}`,
    { token, signal }
  );
}

export function updateAdminProfile(
  token: string,
  payload: {
    first_name: string;
    last_name: string;
    phone_number: string | null;
    current_password?: string;
  }
): Promise<AdminPublic> {
  return apiRequest<AdminPublic>("/admin/settings/profile", {
    method: "PUT",
    token,
    body: JSON.stringify(payload),
  });
}

export function changeAdminPassword(
  token: string,
  payload: {
    current_password: string;
    new_password: string;
    confirm_password: string;
  }
): Promise<AdminMessageResponse> {
  return apiRequest<AdminMessageResponse>("/admin/settings/change-password", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}
