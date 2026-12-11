export class ApiError extends Error {
  readonly status: number;
  readonly requestId: string | null;
  readonly retryAfterSeconds: number | null;

  constructor(
    message: string,
    status: number,
    requestId: string | null = null,
    retryAfterSeconds: number | null = null
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.requestId = requestId;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, "") ?? "";

const DEFAULT_TIMEOUT_MS = 15000;

export interface RequestOptions extends Omit<RequestInit, "signal"> {
  signal?: AbortSignal;
  timeoutMs?: number;
  token?: string | null;
}

interface ValidationIssue {
  msg?: string;
}

function extractErrorMessage(body: unknown, fallback: string): string {
  if (!body || typeof body !== "object") return fallback;
  const record = body as { detail?: unknown };
  if (typeof record.detail === "string" && record.detail.trim()) {
    return record.detail;
  }
  if (Array.isArray(record.detail) && record.detail.length > 0) {
    const messages = (record.detail as ValidationIssue[])
      .map((item) => (typeof item?.msg === "string" ? item.msg.replace(/^Value error,\s*/i, "") : ""))
      .filter(Boolean);
    if (messages.length > 0) {
      return messages.join(" ");
    }
  }
  return fallback;
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { signal, timeoutMs = DEFAULT_TIMEOUT_MS, headers, token, ...rest } = options;

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const mergedHeaders: Record<string, string> = {
      Accept: "application/json",
      ...(rest.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers as Record<string, string> | undefined),
    };

    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...rest,
      headers: mergedHeaders,
      signal: controller.signal,
    });

    const requestId = response.headers.get("X-Request-ID");
    const retryAfterRaw = response.headers.get("Retry-After");
    const retryAfterSeconds = retryAfterRaw ? Number.parseInt(retryAfterRaw, 10) : null;

    if (!response.ok) {
      let detail =
        response.status >= 500
          ? `Server error (HTTP ${response.status}). Make sure the backend API is running.`
          : `Request failed with HTTP ${response.status}`;
      try {
        const body: unknown = await response.json();
        detail = extractErrorMessage(body, detail);
      } catch {
        // Ignore non-JSON error bodies and keep HTTP status fallback.
      }
      throw new ApiError(
        detail,
        response.status,
        requestId,
        Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : null
      );
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      throw new ApiError(
        import.meta.env.PROD && !API_BASE_URL
          ? "Backend API URL is not configured for this deployment (set VITE_API_BASE_URL)."
          : `Expected JSON response from API but received ${contentType || "unknown content type"}.`,
        502,
        requestId
      );
    }

    return (await response.json()) as T;
  } catch (err) {
    if (timedOut) {
      throw new ApiError(
        `Request timed out after ${timeoutMs}ms. Make sure the PaySplit backend API is running and responsive.`,
        408
      );
    }
    if (err instanceof TypeError) {
      throw new ApiError(
        "Unable to reach the PaySplit backend API. Make sure the backend server is running.",
        503
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener("abort", onExternalAbort);
  }
}

export async function downloadApiFile(
  path: string,
  options: { token: string; fallbackFilename: string; timeoutMs?: number }
): Promise<void> {
  const { token, fallbackFilename, timeoutMs = 25000 } = options;
  const controller = new AbortController();
  let timedOut = false;

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal: controller.signal,
    });

    const requestId = response.headers.get("X-Request-ID");
    if (!response.ok) {
      let detail = `Download failed with HTTP ${response.status}`;
      try {
        const body: unknown = await response.json();
        detail = extractErrorMessage(body, detail);
      } catch {
        // Ignore non-JSON bodies
      }
      throw new ApiError(detail, response.status, requestId);
    }

    const blob = await response.blob();
    const disposition = response.headers.get("Content-Disposition") ?? "";
    const match = disposition.match(/filename="?([^";]+)"?/i);
    const filename = match?.[1]?.trim() || fallbackFilename;

    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
  } catch (err) {
    if (timedOut) {
      throw new ApiError(`Download timed out after ${timeoutMs}ms.`, 408);
    }
    if (err instanceof TypeError) {
      throw new ApiError(
        "Unable to reach the PaySplit backend API. Make sure the backend server is running.",
        503
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}
