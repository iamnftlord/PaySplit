import { apiRequest } from "./client";
import type { OnboardingStatusResponse } from "./profile";
import type { ExpectedSalaryScheduleResponse, SalaryAccountRead } from "./salary";
import type { WalletRead } from "./wallets";

export interface SettingsUserProfileRead {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  email_verified: boolean;
  country: string | null;
  phone_number: string | null;
  profile_completed: boolean;
  expected_salary_day: number | null;
  employer_name: string | null;
  monthly_salary_baseline_kobo: number | null;
  salary_currency: string;
  profile_photo_data_url: string | null;
  password_updated_at: string | null;
  is_active: boolean;
  created_at: string;
}

export interface KycStatusSummary {
  status: string;
  id_type: string | null;
  masked_id_number: string | null;
  failure_reason: string | null;
  next_action: string | null;
  approved_at: string | null;
}

export interface AccountSettingsOverviewResponse {
  user: SettingsUserProfileRead;
  onboarding: OnboardingStatusResponse;
  kyc: KycStatusSummary;
  salary_account: SalaryAccountRead | null;
  masked_salary_account_number: string | null;
  expected_salary: ExpectedSalaryScheduleResponse;
  wallets: WalletRead[];
  can_close_account: boolean;
  close_account_blocked_reason: string | null;
  closure_policy_notes: string[];
}

export interface ProfileSettingsUpdatePayload {
  first_name?: string;
  last_name?: string;
  country?: string | null;
  phone_number?: string | null;
  expected_salary_day?: number | null;
  employer_name?: string | null;
  monthly_salary_baseline_kobo?: number | null;
  salary_currency?: string | null;
  profile_photo_data_url?: string | null;
  current_password?: string | null;
}

export interface ChangePasswordPayload {
  current_password: string;
  new_password: string;
  confirm_password: string;
}

export interface CloseAccountPayload {
  current_password: string;
  confirmation_text: string;
}

export interface MandatoryNotificationDescriptor {
  key: string;
  title: string;
  description: string;
  locked: boolean;
  enabled: boolean;
}

export interface NotificationChannelsRead {
  email_supported: boolean;
  in_app_supported: boolean;
  push_supported: boolean;
  sms_supported: boolean;
}

export interface NotificationPreferencesRead {
  email_salary_received: boolean;
  email_disbursement_receipt: boolean;
  email_failed_transfer_alert: boolean;
  email_monthly_split_summary: boolean;
  in_app_enabled: boolean;
  channels: NotificationChannelsRead;
  mandatory_notices: MandatoryNotificationDescriptor[];
}

export interface NotificationPreferencesUpdatePayload {
  email_salary_received: boolean;
  email_disbursement_receipt: boolean;
  email_failed_transfer_alert: boolean;
  email_monthly_split_summary: boolean;
}

export interface NotificationEventRead {
  id: string;
  event_type: string;
  category: "mandatory" | "optional" | string;
  channel: string;
  title: string;
  summary: string;
  email_status: string;
  is_read: boolean;
  created_at: string;
}

export interface NotificationFeedResponse {
  notifications: NotificationEventRead[];
  unread_count: number;
}

export interface MonthlySummaryDispatchResponse {
  period_label: string;
  deduplicated: boolean;
  email_status: string;
  salary_received_kobo: number;
  formatted_salary_received: string;
  wallets_allocated_kobo: number;
  formatted_wallets_allocated: string;
  beneficiaries_transferred_kobo: number;
  formatted_beneficiaries_transferred: string;
  remaining_salary_kobo: number;
  formatted_remaining_salary: string;
  successful_split_runs: number;
  notification: NotificationEventRead;
}

export function fetchSettingsOverview(
  token: string,
  signal?: AbortSignal
): Promise<AccountSettingsOverviewResponse> {
  return apiRequest<AccountSettingsOverviewResponse>("/settings/account", {
    method: "GET",
    token,
    signal,
  });
}

export function updateProfileSettings(
  token: string,
  payload: ProfileSettingsUpdatePayload
): Promise<AccountSettingsOverviewResponse> {
  return apiRequest<AccountSettingsOverviewResponse>("/settings/profile", {
    method: "PUT",
    token,
    body: JSON.stringify(payload),
  });
}

export function changeAccountPassword(
  token: string,
  payload: ChangePasswordPayload
): Promise<{ message: string }> {
  return apiRequest<{ message: string }>("/settings/security/change-password", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function closeCustomerAccount(
  token: string,
  payload: CloseAccountPayload
): Promise<{ message: string }> {
  return apiRequest<{ message: string }>("/settings/account/close", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function fetchNotificationPreferences(
  token: string,
  signal?: AbortSignal
): Promise<NotificationPreferencesRead> {
  return apiRequest<NotificationPreferencesRead>("/notifications/preferences", {
    method: "GET",
    token,
    signal,
  });
}

export function updateNotificationPreferences(
  token: string,
  payload: NotificationPreferencesUpdatePayload
): Promise<NotificationPreferencesRead> {
  return apiRequest<NotificationPreferencesRead>("/notifications/preferences", {
    method: "PUT",
    token,
    body: JSON.stringify(payload),
  });
}

export function fetchNotificationFeed(
  token: string,
  limit = 30,
  signal?: AbortSignal
): Promise<NotificationFeedResponse> {
  return apiRequest<NotificationFeedResponse>(`/notifications?limit=${limit}`, {
    method: "GET",
    token,
    signal,
  });
}

export function markNotificationsAsRead(
  token: string,
  eventId?: string
): Promise<{ message: string }> {
  const qs = eventId ? `?event_id=${encodeURIComponent(eventId)}` : "";
  return apiRequest<{ message: string }>(`/notifications/read${qs}`, {
    method: "POST",
    token,
  });
}

export function sendMonthlySummaryNotification(
  token: string,
  payload?: { year?: number; month?: number }
): Promise<MonthlySummaryDispatchResponse> {
  return apiRequest<MonthlySummaryDispatchResponse>("/notifications/monthly-summary/send", {
    method: "POST",
    token,
    body: JSON.stringify(payload ?? {}),
  });
}
