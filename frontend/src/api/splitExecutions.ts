import { apiRequest } from "./client";

export type SplitTriggerType = "automatic" | "manual";
export type SplitExecutionStatus =
  | "processing"
  | "successful"
  | "partially_completed"
  | "failed"
  | "pending";
export type SplitExecutionItemStatus =
  | "successful"
  | "pending"
  | "failed"
  | "skipped";

export interface SplitExecutionItemRead {
  id: string;
  split_rule_id: string | null;
  rule_name: string;
  destination_type: "wallet" | "beneficiary";
  wallet_id: string | null;
  beneficiary_id: string | null;
  destination_name: string;
  destination_detail: string | null;
  method: "fixed" | "percentage";
  priority: number;
  requested_amount_kobo: number;
  formatted_requested_amount: string;
  actual_amount_kobo: number;
  formatted_actual_amount: string;
  available_at_evaluation_kobo: number;
  status: SplitExecutionItemStatus;
  reason: string | null;
  ledger_transaction_id: string | null;
  provider_ref: string | null;
  retry_count: number;
  last_attempt_at: string | null;
  attempt_history: Array<Record<string, unknown>>;
  created_at: string;
}

export interface SplitExecutionRead {
  id: string;
  execution_ref: string;
  source_payment_id: string | null;
  trigger_type: SplitTriggerType;
  status: SplitExecutionStatus;
  currency: string;
  salary_amount_kobo: number;
  formatted_salary_amount: string;
  available_before_kobo: number;
  formatted_available_before: string;
  total_wallet_allocated_kobo: number;
  formatted_total_wallet_allocated: string;
  total_beneficiary_allocated_kobo: number;
  formatted_total_beneficiary_allocated: string;
  total_pending_kobo: number;
  formatted_total_pending: string;
  remaining_salary_kobo: number;
  formatted_remaining_salary: string;
  started_at: string;
  completed_at: string | null;
  created_at: string;
  items: SplitExecutionItemRead[];
}

export interface SplitExecutionListResponse {
  executions: SplitExecutionRead[];
  execution_count: number;
}

export interface RunNowPreviewItem {
  split_rule_id: string;
  rule_name: string;
  destination_type: "wallet" | "beneficiary";
  destination_id: string;
  destination_name: string;
  destination_detail: string | null;
  method: "fixed" | "percentage";
  priority: number;
  action: "execute" | "skipped";
  requested_amount_kobo: number;
  formatted_requested_amount: string;
  expected_actual_amount_kobo: number;
  formatted_expected_actual_amount: string;
  skip_reason: string | null;
}

export interface RunNowPreviewResponse {
  eligible: boolean;
  reason: string | null;
  kyc_approved: boolean;
  currency: string;
  available_funds_kobo: number;
  formatted_available_funds: string;
  pending_hold_kobo: number;
  formatted_pending_hold: string;
  salary_base_kobo: number;
  formatted_salary_base: string;
  planned_total_kobo: number;
  formatted_planned_total: string;
  remaining_after_kobo: number;
  formatted_remaining_after: string;
  items: RunNowPreviewItem[];
}

export interface RunNowConfirmResponse {
  idempotent_replay: boolean;
  execution: SplitExecutionRead;
}

export function fetchSplitExecutions(
  token: string,
  limit = 25,
  signal?: AbortSignal
): Promise<SplitExecutionListResponse> {
  return apiRequest<SplitExecutionListResponse>(
    `/split-executions?limit=${limit}`,
    { token, signal }
  );
}

export function fetchSplitExecutionDetail(
  token: string,
  executionId: string,
  signal?: AbortSignal
): Promise<SplitExecutionRead> {
  return apiRequest<SplitExecutionRead>(
    `/split-executions/${encodeURIComponent(executionId)}`,
    { token, signal }
  );
}

export function previewRunNow(
  token: string,
  signal?: AbortSignal
): Promise<RunNowPreviewResponse> {
  return apiRequest<RunNowPreviewResponse>("/split-executions/run-now/preview", {
    token,
    signal,
  });
}

export function confirmRunNow(
  token: string,
  idempotencyKey: string
): Promise<RunNowConfirmResponse> {
  return apiRequest<RunNowConfirmResponse>("/split-executions/run-now/confirm", {
    method: "POST",
    token,
    body: JSON.stringify({ idempotency_key: idempotencyKey }),
  });
}

export function reconcileSplitExecution(
  token: string,
  executionId: string
): Promise<SplitExecutionRead> {
  return apiRequest<SplitExecutionRead>(
    `/split-executions/${encodeURIComponent(executionId)}/reconcile`,
    { method: "POST", token }
  );
}

export function retrySplitExecutionItem(
  token: string,
  itemId: string
): Promise<SplitExecutionRead> {
  return apiRequest<SplitExecutionRead>(
    `/split-executions/items/${encodeURIComponent(itemId)}/retry`,
    { method: "POST", token }
  );
}
