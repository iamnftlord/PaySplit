import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  clearPendingVerificationState,
  fetchMockTermiiEmailCode,
  loadPendingMockOtp,
  loadPendingVerifyEmail,
  resendVerification,
  savePendingMockOtp,
  verifyEmail,
  type MockTermiiEmailCode,
} from "../api/auth";
import { ApiError } from "../api/client";
import { AuthModalLayout } from "../components/AuthModalLayout";
import { useAuth } from "../context/AuthContext";

interface VerifyLocationState {
  email?: string;
  notice?: string;
  devVerificationCode?: string | null;
}

const CODE_LENGTH = 6;

export function VerifyEmailPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { setSession } = useAuth();
  const [searchParams] = useSearchParams();
  const state = (location.state as VerifyLocationState | null) ?? null;

  const storedEmail = loadPendingVerifyEmail();

  const prefilledEmail = (
    state?.email ??
    searchParams.get("email") ??
    storedEmail
  )
    .trim()
    .toLowerCase();

  const initialOtp: MockTermiiEmailCode | null = (() => {
    const stateCode = state?.devVerificationCode?.trim() ?? "";
    if (prefilledEmail && /^\d{6}$/.test(stateCode)) {
      return { recipient: prefilledEmail, code: stateCode };
    }
    return loadPendingMockOtp(prefilledEmail || undefined);
  })();

  const [email, setEmail] = useState(prefilledEmail);
  const [digits, setDigits] = useState<string[]>(Array(CODE_LENGTH).fill(""));
  const [termiiOtp, setTermiiOtp] = useState<MockTermiiEmailCode | null>(initialOtp);
  const [notice, setNotice] = useState<string | null>(state?.notice ?? null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    const normalized = email.trim().toLowerCase();
    const isCompleteEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized);
    if (normalized && !isCompleteEmail) {
      setTermiiOtp(null);
      return;
    }

    const controller = new AbortController();
    const delayMs = !normalized || normalized === prefilledEmail ? 0 : 250;
    const timer = window.setTimeout(() => {
      void fetchMockTermiiEmailCode(
        isCompleteEmail ? normalized : undefined,
        controller.signal
      ).then((found) => {
        if (controller.signal.aborted) return;
        if (found) {
          savePendingMockOtp(found.recipient, found.code);
          setTermiiOtp(found);
          return;
        }
        const cached = loadPendingMockOtp(isCompleteEmail ? normalized : undefined);
        setTermiiOtp(cached);
      });
    }, delayMs);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [email, prefilledEmail]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const code = digits.join("");

  function handleDigitChange(index: number, rawValue: string) {
    const cleaned = rawValue.replace(/\D/g, "");
    if (!cleaned) {
      setDigits((prev) => {
        const next = [...prev];
        next[index] = "";
        return next;
      });
      return;
    }

    if (cleaned.length > 1) {
      const nextDigits = [...digits];
      for (let offset = 0; offset < cleaned.length && index + offset < CODE_LENGTH; offset++) {
        nextDigits[index + offset] = cleaned[offset];
      }
      setDigits(nextDigits);
      const focusTarget = Math.min(index + cleaned.length, CODE_LENGTH - 1);
      inputRefs.current[focusTarget]?.focus();
      return;
    }

    setDigits((prev) => {
      const next = [...prev];
      next[index] = cleaned;
      return next;
    });

    if (index < CODE_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  }

  function handleKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace") {
      if (digits[index]) {
        setDigits((prev) => {
          const next = [...prev];
          next[index] = "";
          return next;
        });
      } else if (index > 0) {
        setDigits((prev) => {
          const next = [...prev];
          next[index - 1] = "";
          return next;
        });
        inputRefs.current[index - 1]?.focus();
      }
      event.preventDefault();
      return;
    }

    if (event.key === "ArrowLeft" && index > 0) {
      inputRefs.current[index - 1]?.focus();
      event.preventDefault();
    } else if (event.key === "ArrowRight" && index < CODE_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
      event.preventDefault();
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData("text").replace(/\D/g, "");
    if (!pasted) return;
    event.preventDefault();

    const nextDigits = Array(CODE_LENGTH).fill("");
    for (let i = 0; i < Math.min(pasted.length, CODE_LENGTH); i++) {
      nextDigits[i] = pasted[i];
    }
    setDigits(nextDigits);
    const focusIndex = Math.min(pasted.length, CODE_LENGTH) - 1;
    if (focusIndex >= 0) {
      inputRefs.current[focusIndex]?.focus();
    }
  }

  async function handleVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setError("Email address is required.");
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      setError("Please enter the 6-digit verification code.");
      return;
    }

    setSubmitting(true);
    try {
      const result = await verifyEmail({
        email: normalizedEmail,
        code,
      });
      clearPendingVerificationState();
      setSession(result);
      navigate("/welcome", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Verification failed.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResend() {
    setError(null);
    setNotice(null);
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setError("Enter your email address before requesting a new code.");
      return;
    }

    setResending(true);
    try {
      const result = await resendVerification(normalizedEmail);
      setNotice(result.message);
      setCooldownSeconds(60);
      const directCode = result.dev_verification_code?.trim();
      if (directCode && /^\d{6}$/.test(directCode)) {
        savePendingMockOtp(normalizedEmail, directCode);
        setTermiiOtp({ recipient: normalizedEmail, code: directCode });
      } else {
        const freshOtp = await fetchMockTermiiEmailCode(normalizedEmail);
        if (freshOtp) {
          savePendingMockOtp(freshOtp.recipient, freshOtp.code);
          setTermiiOtp(freshOtp);
        }
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        if (err.status === 429 && err.retryAfterSeconds) {
          setCooldownSeconds(err.retryAfterSeconds);
        }
      } else {
        setError("Could not resend verification code.");
      }
    } finally {
      setResending(false);
    }
  }

  const subtitle = prefilledEmail
    ? `We've sent a code to ${prefilledEmail}`
    : "Enter your email and the 6-digit code sent to you";

  return (
    <AuthModalLayout title="Please check your email" subtitle={subtitle}>
      {notice && (
        <div
          className="mt-4 rounded-[12px] border border-[#BAE6FD] bg-[#F0F9FF] px-3.5 py-2.5 text-center text-[13px] text-[#075985] sm:mt-5"
          role="status"
        >
          {notice}
        </div>
      )}

      {termiiOtp && (
        <div
          className="mt-4 flex flex-wrap items-center justify-between gap-2.5 rounded-[12px] border border-[#7DD3FC] bg-[#E0F2FE] px-3.5 py-2.5 text-[13px] text-[#0C4A6E] sm:mt-5"
          role="status"
          data-testid="termii-otp-banner"
        >
          <div className="min-w-0">
            <span className="block text-[12px] font-medium text-[#0369A1]">
              Termii OTP{!email.trim() ? ` (${termiiOtp.recipient})` : ""}:
            </span>
            <strong className="font-mono text-[17px] font-semibold tracking-[0.22em] text-[#0C4A6E]">
              {termiiOtp.code}
            </strong>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!email.trim()) {
                setEmail(termiiOtp.recipient);
              }
              setDigits(termiiOtp.code.slice(0, CODE_LENGTH).split(""));
              inputRefs.current[CODE_LENGTH - 1]?.focus();
            }}
            className="shrink-0 cursor-pointer rounded-[8px] border border-[#0284C7] bg-[#FFFFFF] px-3 py-1.5 text-[12px] font-semibold text-[#0369A1] hover:bg-[#F0F9FF] transition-colors"
          >
            Fill code
          </button>
        </div>
      )}

      {error && (
        <div
          className="mt-4 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-center text-[13px] text-[#991B1B] sm:mt-5"
          role="alert"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleVerify} noValidate className="mt-6">
        {!prefilledEmail && (
          <div className="mb-4">
            <label
              htmlFor="verify_email"
              className="mb-1.5 block text-[13px] font-medium text-[#344054]"
            >
              Email
            </label>
            <input
              id="verify_email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Enter your email"
              className="h-[46px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#667085] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20 transition sm:h-[48px]"
            />
          </div>
        )}

        <fieldset className="m-0 border-0 p-0">
          <legend className="sr-only">6-digit verification code</legend>
          <div className="mx-auto grid max-w-[368px] grid-cols-6 gap-2 sm:gap-3">
            {digits.map((digit, index) => (
              <input
                key={index}
                ref={(el) => {
                  inputRefs.current[index] = el;
                }}
                type="text"
                inputMode="numeric"
                autoComplete={index === 0 ? "one-time-code" : "off"}
                aria-label={`Verification digit ${index + 1}`}
                maxLength={6}
                value={digit}
                onChange={(e) => handleDigitChange(index, e.target.value)}
                onKeyDown={(e) => handleKeyDown(index, e)}
                onPaste={handlePaste}
                className="aspect-square w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] text-center text-[20px] font-medium text-[#101828] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20 transition sm:text-[24px]"
              />
            ))}
          </div>
        </fieldset>

        <p className="mt-5 mb-5 text-center text-[13px] text-[#475467] sm:text-[14px]">
          Didn&rsquo;t get a code?{" "}
          <button
            type="button"
            onClick={() => void handleResend()}
            disabled={resending || cooldownSeconds > 0}
            className="cursor-pointer font-medium text-[#475467] underline underline-offset-4 hover:text-[#101828] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {resending
              ? "Sending..."
              : cooldownSeconds > 0
                ? `Click to resend (${cooldownSeconds}s)`
                : "Click to resend"}
          </button>
          .
        </p>

        <button
          type="submit"
          disabled={submitting}
          className="h-[48px] w-full cursor-pointer rounded-[12px] bg-[#249AF3] text-[15px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3] transition-colors disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? "Verifying..." : "Verify email"}
        </button>
      </form>
    </AuthModalLayout>
  );
}
