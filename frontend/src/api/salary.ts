import { apiRequest } from "./client";

export type SalaryAccountStatus = "pending" | "active" | "failed";
export type IncomingPaymentStatus = "received" | "confirmed" | "failed";

export interface SalaryAccountRead {
  id: string;
  account_name: string | null;
  account_number: string | null;
  bank_name: string | null;
  bank_code: string | null;
  currency: string;
  status: SalaryAccountStatus;
  provider: string;
  provider_ref: string | null;
  failure_reason: string | null;
  provisioned_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SalaryAccountBalanceSummary {
  account_id: string;
  currency: string;
  available_balance_kobo: number;
  settled_balance_kobo: number;
  pending_inflow_kobo: number;
  pending_outflow_kobo: number;
  formatted_available_balance: string;
  formatted_pending_inflow: string;
}

export interface ExpectedSalaryScheduleResponse {
  expected_salary_day: number | null;
  next_expected_date: string | null;
  is_estimate: boolean;
  triggers_split: boolean;
  has_confirmed_salary_this_cycle: boolean;
  salary_awaited: boolean;
  status_label: string;
  awaited_notice: string;
}

export interface IncomingPaymentRead {
  id: string;
  provider: string;
  provider_ref: string;
  ledger_transaction_id: string | null;
  amount_kobo: number;
  formatted_amount: string;
  currency: string;
  status: IncomingPaymentStatus;
  narration: string | null;
  sender_name: string | null;
  sender_bank: string | null;
  occurred_at: string;
  confirmed_at: string | null;
  created_at: string;
}

export interface SalaryAccountDetailResponse {
  account: SalaryAccountRead | null;
  balance: SalaryAccountBalanceSummary | null;
  expected_salary: ExpectedSalaryScheduleResponse;
  recent_incoming_payments: IncomingPaymentRead[];
  next_step: string | null;
}

export function fetchSalaryAccount(
  token: string,
  signal?: AbortSignal
): Promise<SalaryAccountDetailResponse> {
  return apiRequest<SalaryAccountDetailResponse>("/salary-account", {
    token,
    signal,
  });
}

export function provisionSalaryAccount(
  token: string
): Promise<SalaryAccountDetailResponse> {
  return apiRequest<SalaryAccountDetailResponse>("/salary-account/provision", {
    method: "POST",
    token,
  });
}

export function retrySalaryAccountProvisioning(
  token: string
): Promise<SalaryAccountDetailResponse> {
  return apiRequest<SalaryAccountDetailResponse>("/salary-account/retry", {
    method: "POST",
    token,
  });
}

export function fetchExpectedSalaryDate(
  token: string,
  signal?: AbortSignal
): Promise<ExpectedSalaryScheduleResponse> {
  return apiRequest<ExpectedSalaryScheduleResponse>(
    "/salary-account/expected-date",
    { token, signal }
  );
}

export interface SalaryFundingInitResponse {
  provider: string;
  reference: string;
  authorization_url: string;
  access_code?: string | null;
  amount_kobo: number;
  formatted_amount: string;
}

export interface IncomingPaymentWebhookResponse {
  received: boolean;
  duplicate: boolean;
  status_changed: boolean;
  message: string;
  payment?: IncomingPaymentRead | null;
  salary_account_balance_kobo?: number | null;
  formatted_available_balance?: string | null;
}

export function updateExpectedSalaryDate(
  token: string,
  expected_salary_day: number | null
): Promise<ExpectedSalaryScheduleResponse> {
  return apiRequest<ExpectedSalaryScheduleResponse>(
    "/salary-account/expected-date",
    {
      method: "PUT",
      token,
      body: JSON.stringify({ expected_salary_day }),
    }
  );
}

export function initializeSalaryFunding(
  token: string,
  payload: { amount_kobo: number; callback_url?: string | null }
): Promise<SalaryFundingInitResponse> {
  return apiRequest<SalaryFundingInitResponse>("/salary-account/fund/initialize", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function verifySalaryFunding(
  token: string,
  payload: { reference: string; amount_kobo?: number | null }
): Promise<IncomingPaymentWebhookResponse> {
  return apiRequest<IncomingPaymentWebhookResponse>("/salary-account/fund/verify", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}
