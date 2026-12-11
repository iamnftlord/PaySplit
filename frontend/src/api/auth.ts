import { apiRequest } from "./client";

export interface UserPublic {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  email_verified: boolean;
  country: string | null;
  phone_number: string | null;
  profile_completed: boolean;
  profile_completed_at: string | null;
  created_at: string;
}

export interface RegisterPayload {
  first_name: string;
  last_name: string;
  email: string;
  password: string;
  confirm_password: string;
}

export interface VerifyEmailPayload {
  email: string;
  code: string;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface MessageResponse {
  message: string;
}

export interface LoginResponse {
  access_token: string;
  token_type: "bearer";
  expires_in: number;
  user: UserPublic;
}

export interface VerifyEmailResponse extends LoginResponse {
  message: string;
}

export function registerUser(payload: RegisterPayload): Promise<MessageResponse> {
  return apiRequest<MessageResponse>("/auth/register", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function verifyEmail(payload: VerifyEmailPayload): Promise<VerifyEmailResponse> {
  return apiRequest<VerifyEmailResponse>("/auth/verify-email", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function resendVerification(email: string): Promise<MessageResponse> {
  return apiRequest<MessageResponse>("/auth/resend-verification", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export function loginUser(payload: LoginPayload): Promise<LoginResponse> {
  return apiRequest<LoginResponse>("/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchCurrentUser(
  token: string,
  signal?: AbortSignal
): Promise<UserPublic> {
  return apiRequest<UserPublic>("/auth/me", { token, signal });
}

export interface MockTermiiOutboxItem {
  channel: "email" | "sms" | "whatsapp";
  recipient: string;
  code: string;
  reference_id: string;
  message: string;
  created_at: string;
}

export interface MockTermiiEmailCode {
  recipient: string;
  code: string;
}

export async function fetchMockTermiiEmailCode(
  email?: string,
  signal?: AbortSignal
): Promise<MockTermiiEmailCode | null> {
  const normalized = email?.trim().toLowerCase() ?? "";
  const params = new URLSearchParams({
    channel: "email",
    limit: "1",
  });
  if (normalized) {
    params.set("recipient", normalized);
  }

  try {
    const items = await apiRequest<MockTermiiOutboxItem[]>(
      `/mock/termii/outbox?${params.toString()}`,
      { signal }
    );
    const first = items[0];
    const code = first?.code?.trim();
    if (!code || !/^\d{6}$/.test(code)) {
      return null;
    }
    return {
      recipient: first.recipient.trim().toLowerCase(),
      code,
    };
  } catch {
    return null;
  }
}
