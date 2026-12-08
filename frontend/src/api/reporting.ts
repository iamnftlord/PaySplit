import { apiRequest, downloadApiFile } from "./client";
import type { OnboardingStatusResponse } from "./profile";
import type {
  ExpectedSalaryScheduleResponse,
  SalaryAccountBalanceSummary,
  SalaryAccountRead,
} from "./salary";
import type { SplitExecutionRead } from "./splitExecutions";
import type { WalletRead } from "./wallets";

export type DashboardPeriodKey = "this_month" | "last_30_days" | "all_time";

export interface LedgerEntryLegRead {
  id: string;
  account_id: string;
  account_name: string;
  account_type: string;
  direction: "debit" | "credit";
  amount_kobo: number;
  formatted_amount: string;
  currency: string;
}

export interface LinkedExecutionRef {
  id: string;
  execution_ref: string;
  trigger_type: string;
  status: string;
}

export interface LinkedRuleRef {
  id: string | null;
  name: string;
}

export interface TransactionSummaryRead {
  id: string;
  reference: string;
  transaction_type: string;
  transaction_type_label: string;
  category_or_destination: string;
  category_label?: string;
  status: "pending" | "successful" | "failed" | "reversed" | string;
  amount_kobo: number;
  formatted_amount: string;
  fee_kobo: number;
  formatted_fee: string;
  currency: string;
  is_inflow_to_customer: boolean;
  is_internal_transfer: boolean;
  source_label: string;
  destination_label: string;
  description: string | null;
  provider_reference: string | null;
  wallet_id: string | null;
  beneficiary_id: string | null;
  split_execution_id: string | null;
  split_rule_id: string | null;
  receipt_available: boolean;
  occurred_at: string;
  created_at: string;
}

export interface TransactionDetailRead extends TransactionSummaryRead {
  linked_execution: LinkedExecutionRef | null;
  linked_rule: LinkedRuleRef | null;
  failure_reason: string | null;
  status_notice: string | null;
  entries: LedgerEntryLegRead[];
}

export interface TransactionListResponse {
  transactions: TransactionSummaryRead[];
  total_count: number;
  filtered_count: number;
}

export interface MonthlyCashFlowBucket {
  month_key: string;
  label: string;
  full_date_label: string;
  salary_received_kobo: number;
  wallets_allocated_kobo: number;
  beneficiaries_transferred_kobo: number;
}

export interface DashboardSetupPrompt {
  key: string;
  title: string;
  description: string;
  action_label: string;
  action_route: string;
}

export interface DashboardSummaryResponse {
  period_key: DashboardPeriodKey | string;
  period_label: string;
  salary_account: SalaryAccountRead | null;
  salary_balance: SalaryAccountBalanceSummary | null;
  salary_received_kobo: number;
  formatted_salary_received: string;
  total_allocated_kobo: number;
  formatted_total_allocated: string;
  wallets_allocated_kobo: number;
  formatted_wallets_allocated: string;
  beneficiaries_allocated_kobo: number;
  formatted_beneficiaries_allocated: string;
  total_wallet_balance_kobo: number;
  formatted_total_wallet_balance: string;
  remaining_salary_kobo: number;
  formatted_remaining_salary: string;
  active_rules_count: number;
  total_rules_count: number;
  allocation_pct_of_salary: number;
  expected_salary: ExpectedSalaryScheduleResponse;
  run_now_eligible: boolean;
  run_now_eligible_amount_kobo: number;
  wallets: WalletRead[];
  target_wallet_count: number;
  recent_splits: SplitExecutionRead[];
  recent_transactions: TransactionSummaryRead[];
  monthly_cashflow: MonthlyCashFlowBucket[];
  onboarding: OnboardingStatusResponse;
  setup_prompts: DashboardSetupPrompt[];
}

export interface StatementSummaryResponse {
  start_date: string;
  end_date: string;
  period_label: string;
  currency: string;
  opening_balance_kobo: number;
  formatted_opening_balance: string;
  salary_received_kobo: number;
  formatted_salary_received: string;
  internal_wallet_allocations_kobo: number;
  formatted_internal_wallet_allocations: string;
  beneficiary_payouts_kobo: number;
  formatted_beneficiary_payouts: string;
  total_fees_kobo: number;
  formatted_total_fees: string;
  net_external_change_kobo: number;
  closing_balance_kobo: number;
  formatted_closing_balance: string;
  salary_account_opening_kobo: number;
  salary_account_closing_kobo: number;
  reconciled_to_ledger: boolean;
  transaction_count: number;
}

export interface TransactionFilters {
  transaction_type?: string;
  destination_group?: "all" | "wallet" | "beneficiary";
  flow?: "all" | "money_in" | "money_out";
  status?: string;
  wallet_id?: string;
  beneficiary_id?: string;
  start_date?: string;
  end_date?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

export function fetchDashboardSummary(
  token: string,
  period: DashboardPeriodKey = "this_month",
  signal?: AbortSignal
): Promise<DashboardSummaryResponse> {
  return apiRequest<DashboardSummaryResponse>(
    `/dashboard/summary?period=${encodeURIComponent(period)}`,
    {
      method: "GET",
      token,
      signal,
    }
  );
}

export function fetchTransactions(
  token: string,
  filters: TransactionFilters = {},
  signal?: AbortSignal
): Promise<TransactionListResponse> {
  const params = new URLSearchParams();
  if (filters.transaction_type) params.set("transaction_type", filters.transaction_type);
  if (filters.destination_group && filters.destination_group !== "all") {
    params.set("destination_group", filters.destination_group);
  }
  if (filters.flow && filters.flow !== "all") {
    params.set("flow", filters.flow);
  }
  if (filters.status) params.set("status", filters.status);
  if (filters.wallet_id) params.set("wallet_id", filters.wallet_id);
  if (filters.beneficiary_id) params.set("beneficiary_id", filters.beneficiary_id);
  if (filters.start_date) params.set("start_date", filters.start_date);
  if (filters.end_date) params.set("end_date", filters.end_date);
  if (filters.search?.trim()) params.set("search", filters.search.trim());
  if (filters.limit != null) params.set("limit", String(filters.limit));
  if (filters.offset != null) params.set("offset", String(filters.offset));

  const query = params.toString();
  return apiRequest<TransactionListResponse>(
    `/transactions${query ? `?${query}` : ""}`,
    {
      method: "GET",
      token,
      signal,
    }
  );
}

export function fetchTransactionDetail(
  token: string,
  transactionId: string,
  signal?: AbortSignal
): Promise<TransactionDetailRead> {
  return apiRequest<TransactionDetailRead>(
    `/transactions/${encodeURIComponent(transactionId)}`,
    {
      method: "GET",
      token,
      signal,
    }
  );
}

export function downloadTransactionReceiptPdf(
  token: string,
  transactionId: string,
  reference?: string
): Promise<void> {
  const safeRef = (reference || transactionId).replace(/[^A-Za-z0-9_-]/g, "_");
  return downloadApiFile(`/transactions/${encodeURIComponent(transactionId)}/receipt.pdf`, {
    token,
    fallbackFilename: `paysplit-receipt-${safeRef}.pdf`,
  });
}

export function fetchStatementSummary(
  token: string,
  startDate: string,
  endDate: string,
  signal?: AbortSignal
): Promise<StatementSummaryResponse> {
  const params = new URLSearchParams({
    start_date: startDate,
    end_date: endDate,
  });
  return apiRequest<StatementSummaryResponse>(`/statements/summary?${params.toString()}`, {
    method: "GET",
    token,
    signal,
  });
}

export function downloadStatementExport(
  token: string,
  startDate: string,
  endDate: string,
  format: "csv" | "pdf"
): Promise<void> {
  const params = new URLSearchParams({
    start_date: startDate,
    end_date: endDate,
    format,
  });
  return downloadApiFile(`/statements/export?${params.toString()}`, {
    token,
    fallbackFilename: `paysplit-statement-${startDate}-to-${endDate}.${format}`,
  });
}
