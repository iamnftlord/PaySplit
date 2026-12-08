import { apiRequest } from "./client";

export type SplitDestinationType = "wallet" | "beneficiary";
export type SplitAllocationMethod = "fixed" | "percentage";
export type SplitRuleStatus = "draft" | "active" | "paused";
export type SplitRuleFilter = "all" | "active" | "paused" | "draft";

export interface SplitRuleDestinationSummary {
  destination_type: SplitDestinationType;
  destination_id: string;
  name: string;
  category: string | null;
  bank_name: string | null;
  account_number_masked: string | null;
  account_name: string | null;
  available: boolean;
  unavailable_reason: string | null;
}

export interface SplitRuleRead {
  id: string;
  user_id: string;
  name: string;
  destination_type: SplitDestinationType;
  destination_id: string;
  method: SplitAllocationMethod;
  value: number;
  value_kobo: number | null;
  percentage_bps: number | null;
  formatted_allocation: string;
  priority: number;
  status: SplitRuleStatus;
  operational_ready: boolean;
  operational_notice: string | null;
  destination: SplitRuleDestinationSummary;
  allocated_this_month_kobo?: number;
  formatted_allocated_this_month?: string;
  created_at: string;
  updated_at: string;
}

export interface SplitRuleAllocationSegment {
  rule_id: string;
  rule_name: string;
  destination_name: string;
  destination_type: SplitDestinationType;
  allocated_kobo: number;
  formatted_allocated: string;
  share_pct: number;
}

export interface SplitRuleOverviewSummary {
  monthly_salary_baseline_kobo: number;
  formatted_monthly_salary_baseline: string;
  total_allocated_kobo: number;
  formatted_total_allocated: string;
  spend_remainder_kobo: number;
  formatted_spend_remainder: string;
  allocation_pct: number;
  segments: SplitRuleAllocationSegment[];
}

export interface SplitRuleCounts {
  all: number;
  active: number;
  paused: number;
  draft: number;
}

export interface SplitRuleListResponse {
  rules: SplitRuleRead[];
  counts: SplitRuleCounts;
  kyc_approved: boolean;
  execution_blocked_reason: string | null;
  summary?: SplitRuleOverviewSummary | null;
}

export interface SplitRuleExecutionHistoryItem {
  execution_id: string;
  execution_ref: string;
  status: string;
  requested_amount_kobo: number;
  actual_amount_kobo: number;
  executed_at: string;
}

export interface SplitRuleDetailResponse {
  rule: SplitRuleRead;
  can_activate: boolean;
  activation_blocked_reason: string | null;
  execution_history: SplitRuleExecutionHistoryItem[];
}

export interface SplitRuleByDestinationResponse {
  exists: boolean;
  rule: SplitRuleRead | null;
}

export interface SplitRuleDeleteResponse {
  deleted: boolean;
  rule_id: string;
  message: string;
}

export interface SplitRuleCreatePayload {
  name: string;
  destination_type: SplitDestinationType;
  destination_id: string;
  method: SplitAllocationMethod;
  value: number;
  priority: number;
}

export interface SplitRuleUpdatePayload {
  name?: string;
  destination_type?: SplitDestinationType;
  destination_id?: string;
  method?: SplitAllocationMethod;
  value?: number;
  priority?: number;
}

export function fetchSplitRules(
  token: string,
  statusFilter: SplitRuleFilter = "all",
  signal?: AbortSignal,
  search?: string
): Promise<SplitRuleListResponse> {
  const params = new URLSearchParams();
  if (statusFilter !== "all") params.set("status", statusFilter);
  if (search?.trim()) params.set("search", search.trim());
  const query = params.toString();
  return apiRequest<SplitRuleListResponse>(`/split-rules${query ? `?${query}` : ""}`, {
    token,
    signal,
  });
}

export function fetchSplitRuleDetail(
  token: string,
  ruleId: string,
  signal?: AbortSignal
): Promise<SplitRuleDetailResponse> {
  return apiRequest<SplitRuleDetailResponse>(
    `/split-rules/${encodeURIComponent(ruleId)}`,
    { token, signal }
  );
}

export function lookupRuleByDestination(
  token: string,
  destinationType: SplitDestinationType,
  destinationId: string,
  signal?: AbortSignal
): Promise<SplitRuleByDestinationResponse> {
  const params = new URLSearchParams({
    destination_type: destinationType,
    destination_id: destinationId,
  });
  return apiRequest<SplitRuleByDestinationResponse>(
    `/split-rules/by-destination?${params.toString()}`,
    { token, signal }
  );
}

export function createSplitRule(
  token: string,
  payload: SplitRuleCreatePayload
): Promise<SplitRuleDetailResponse> {
  return apiRequest<SplitRuleDetailResponse>("/split-rules", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function updateSplitRule(
  token: string,
  ruleId: string,
  payload: SplitRuleUpdatePayload
): Promise<SplitRuleDetailResponse> {
  return apiRequest<SplitRuleDetailResponse>(
    `/split-rules/${encodeURIComponent(ruleId)}`,
    {
      method: "PUT",
      token,
      body: JSON.stringify(payload),
    }
  );
}

export function activateSplitRule(
  token: string,
  ruleId: string
): Promise<SplitRuleDetailResponse> {
  return apiRequest<SplitRuleDetailResponse>(
    `/split-rules/${encodeURIComponent(ruleId)}/activate`,
    { method: "POST", token }
  );
}

export function pauseSplitRule(
  token: string,
  ruleId: string
): Promise<SplitRuleDetailResponse> {
  return apiRequest<SplitRuleDetailResponse>(
    `/split-rules/${encodeURIComponent(ruleId)}/pause`,
    { method: "POST", token }
  );
}

export function resumeSplitRule(
  token: string,
  ruleId: string
): Promise<SplitRuleDetailResponse> {
  return apiRequest<SplitRuleDetailResponse>(
    `/split-rules/${encodeURIComponent(ruleId)}/resume`,
    { method: "POST", token }
  );
}

export function deleteSplitRule(
  token: string,
  ruleId: string
): Promise<SplitRuleDeleteResponse> {
  return apiRequest<SplitRuleDeleteResponse>(
    `/split-rules/${encodeURIComponent(ruleId)}`,
    { method: "DELETE", token }
  );
}
