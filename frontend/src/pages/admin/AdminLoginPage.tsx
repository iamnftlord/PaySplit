import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import {
  adminForgotPassword,
  adminLogin,
  adminResetPassword,
} from "../../api/admin";
import { ApiError } from "../../api/client";
import { EyeIcon } from "../../components/EyeIcon";
import { useAdminAuth } from "../../context/AdminAuthContext";

type AuthMode = "login" | "forgot" | "reset";
type LegalTopic = "terms" | "privacy" | null;

function PaySplitAdminBrand() {
  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <svg
        width="26"
        height="26"
        viewBox="0 0 30 30"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <path
          d="M21.275 3.6C20.675 3 19.475 2.5 18.625 2.5H11.375C10.525 2.5 9.325 3 8.725 3.6L3.6 8.725C3 9.325 2.5 10.525 2.5 11.375V18.625C2.5 19.475 3 20.675 3.6 21.275L5.5125 23.1875L23.1875 5.5125L21.275 3.6Z"
          fill="#249AF3"
        />
        <path
          d="M26.4 8.725L24.5125 6.8375L6.8375 24.5125L8.725 26.4C9.325 27 10.525 27.5 11.375 27.5H18.625C19.475 27.5 20.675 27 21.275 26.4L26.4 21.275C27 20.675 27.5 19.475 27.5 18.625V11.375C27.5 10.525 27 9.325 26.4 8.725Z"
          fill="#249AF3"
        />
        <path
          d="M3.1125 25.5875C2.75 25.95 2.75 26.55 3.1125 26.9125C3.3 27.1 3.5375 27.1875 3.775 27.1875C4.0125 27.1875 4.25 27.1 4.4375 26.9125L6.8375 24.5125L5.5125 23.1875L3.1125 25.5875Z"
          fill="#249AF3"
        />
        <path
          d="M26.9125 4.4375C27.275 4.075 27.275 3.475 26.9125 3.1125C26.55 2.75 25.95 2.75 25.5875 3.1125L23.1875 5.5125L24.5125 6.8375L26.9125 4.4375Z"
          fill="#249AF3"
        />
      </svg>
      <span className="text-[16px] font-semibold tracking-[-0.02em] text-[#101828]">
        Paysplit
      </span>
    </div>
  );
}

function GlobeIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="text-[#667085]"
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="2" y1="12" x2="22" y2="12" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  );
}

export function AdminLoginPage() {
  const { token, admin, initializing, setAdminSession } = useAdminAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);

  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [legalTopic, setLegalTopic] = useState<LegalTopic>(null);

  if (!initializing && token && admin) {
    return <Navigate to="/admin" replace />;
  }

  async function handleLoginSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) {
      setError("Please enter both your email and password.");
      return;
    }

    setBusy(true);
    try {
      const res = await adminLogin({ email: normalizedEmail, password });
      setAdminSession(res, rememberMe);
      navigate("/admin", { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to sign in to admin console."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleForgotSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setError("Please enter your administrator email address.");
      return;
    }

    setBusy(true);
    try {
      const res = await adminForgotPassword(normalizedEmail);
      setNotice(res.message);
      setMode("reset");
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to request reset code."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleResetSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !resetCode.trim() || !newPassword || !confirmPassword) {
      setError("Complete all password reset fields before confirming.");
      return;
    }

    setBusy(true);
    try {
      const res = await adminResetPassword({
        email: normalizedEmail,
        code: resetCode.trim(),
        new_password: newPassword,
        confirm_password: confirmPassword,
      });
      setNotice(res.message);
      setPassword("");
      setResetCode("");
      setNewPassword("");
      setConfirmPassword("");
      setMode("login");
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to reset admin password."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#FFFFFF] text-[#101828]">
      {/* Minimal Top Header */}
      <header className="flex h-[60px] shrink-0 items-center border-b border-[#EAECF0] px-5 sm:h-[64px] sm:px-8">
        <PaySplitAdminBrand />
      </header>

      {/* Centered Login Form */}
      <main className="flex flex-1 items-center justify-center px-4 py-10 sm:px-6 sm:py-12">
        <section
          aria-labelledby="admin-auth-heading"
          className="w-full max-w-[392px]"
        >
          <div className="text-center">
            <h1
              id="admin-auth-heading"
              className="m-0 text-[24px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[26px]"
            >
              {mode === "login"
                ? "Welcome back!"
                : mode === "forgot"
                  ? "Forgot password"
                  : "Reset password"}
            </h1>
            <p className="mt-1.5 mb-0 text-[13.5px] leading-[1.5] text-[#667085]">
              {mode === "login"
                ? "Please enter your details, to log in to your account"
                : mode === "forgot"
                  ? "Enter your administrator email to receive a reset code"
                  : "Enter the 6-digit verification code and your new password"}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-5 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] font-medium text-[#B91C1C]"
            >
              {error}
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="mt-5 rounded-[10px] border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 text-[13px] font-medium text-[#15803D]"
            >
              {notice}
            </div>
          )}

          {mode === "login" ? (
            <form onSubmit={handleLoginSubmit} noValidate className="mt-7">
              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="admin_login_email"
                    className="mb-1.5 block text-[13px] font-medium text-[#344054]"
                  >
                    Email
                  </label>
                  <input
                    id="admin_login_email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Enter your email"
                    className="h-[46px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] transition focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="admin_login_password"
                    className="mb-1.5 block text-[13px] font-medium text-[#344054]"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="admin_login_password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="*******"
                      className="h-[46px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] pr-11 pl-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] transition focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute top-1/2 right-2.5 inline-flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-[#475467] transition-colors hover:text-[#101828]"
                    >
                      <EyeIcon visible={showPassword} />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <label
                    htmlFor="admin_remember_me"
                    className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium text-[#344054] select-none"
                  >
                    <input
                      id="admin_remember_me"
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="h-4 w-4 cursor-pointer rounded-[4px] border border-[#D0D5DD] accent-[#249AF3]"
                    />
                    <span>Remember for 30 days</span>
                  </label>

                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setNotice(null);
                      setMode("forgot");
                    }}
                    className="cursor-pointer border-0 bg-transparent p-0 text-[13px] font-medium text-[#249AF3] transition-colors hover:text-[#1A8CE3]"
                  >
                    Forgot password
                  </button>
                </div>
              </div>

              <div className="mt-6 border-t border-[#EAECF0] pt-5">
                <button
                  type="submit"
                  disabled={busy}
                  className="h-[46px] w-full cursor-pointer rounded-[10px] bg-[#249AF3] text-[14.5px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {busy ? "Signing in..." : "Confirm"}
                </button>
              </div>
            </form>
          ) : mode === "forgot" ? (
            <form onSubmit={handleForgotSubmit} noValidate className="mt-7">
              <div>
                <label
                  htmlFor="admin_forgot_email"
                  className="mb-1.5 block text-[13px] font-medium text-[#344054]"
                >
                  Email
                </label>
                <input
                  id="admin_forgot_email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your email"
                  className="h-[46px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] transition focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                />
              </div>

              <div className="mt-6 border-t border-[#EAECF0] pt-5">
                <button
                  type="submit"
                  disabled={busy}
                  className="h-[46px] w-full cursor-pointer rounded-[10px] bg-[#249AF3] text-[14.5px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {busy ? "Sending code..." : "Send 6-Digit Reset Code"}
                </button>

                <div className="mt-4 flex items-center justify-between text-[13px]">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setNotice(null);
                      setMode("login");
                    }}
                    className="cursor-pointer border-0 bg-transparent p-0 font-medium text-[#667085] hover:text-[#101828]"
                  >
                    Back to Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setNotice(null);
                      setMode("reset");
                    }}
                    className="cursor-pointer border-0 bg-transparent p-0 font-medium text-[#249AF3] hover:text-[#1A8CE3]"
                  >
                    Already have a code?
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <form onSubmit={handleResetSubmit} noValidate className="mt-7">
              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="admin_reset_email"
                    className="mb-1.5 block text-[13px] font-medium text-[#344054]"
                  >
                    Email
                  </label>
                  <input
                    id="admin_reset_email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Enter your email"
                    className="h-[46px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] transition focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="admin_reset_code"
                    className="mb-1.5 block text-[13px] font-medium text-[#344054]"
                  >
                    6-Digit Reset Code
                  </label>
                  <input
                    id="admin_reset_code"
                    type="text"
                    inputMode="numeric"
                    required
                    maxLength={6}
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                    placeholder="123456"
                    className="h-[46px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] tracking-widest text-[#101828] placeholder:text-[#98A2B3] transition focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="admin_new_password"
                    className="mb-1.5 block text-[13px] font-medium text-[#344054]"
                  >
                    New Password
                  </label>
                  <div className="relative">
                    <input
                      id="admin_new_password"
                      type={showNewPassword ? "text" : "password"}
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="*******"
                      className="h-[46px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] pr-11 pl-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] transition focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((prev) => !prev)}
                      aria-label={
                        showNewPassword ? "Hide password" : "Show password"
                      }
                      className="absolute top-1/2 right-2.5 inline-flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-[#475467] transition-colors hover:text-[#101828]"
                    >
                      <EyeIcon visible={showNewPassword} />
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="admin_confirm_password"
                    className="mb-1.5 block text-[13px] font-medium text-[#344054]"
                  >
                    Confirm New Password
                  </label>
                  <input
                    id="admin_confirm_password"
                    type={showNewPassword ? "text" : "password"}
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="*******"
                    className="h-[46px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] transition focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                  />
                </div>
              </div>

              <div className="mt-6 border-t border-[#EAECF0] pt-5">
                <button
                  type="submit"
                  disabled={busy}
                  className="h-[46px] w-full cursor-pointer rounded-[10px] bg-[#249AF3] text-[14.5px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {busy ? "Resetting..." : "Confirm"}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setNotice(null);
                    setMode("login");
                  }}
                  className="mt-4 cursor-pointer border-0 bg-transparent p-0 text-[13px] font-medium text-[#667085] hover:text-[#101828]"
                >
                  Back to Sign In
                </button>
              </div>
            </form>
          )}
        </section>
      </main>

      {/* Minimal Footer Bar */}
      <footer className="shrink-0 border-t border-[#EAECF0] px-5 py-4 text-[12.5px] sm:px-8">
        <div className="flex flex-col items-center justify-between gap-3 sm:flex-row">
          <div className="flex flex-wrap items-center justify-center gap-4 sm:justify-start">
            <span className="font-medium text-[#101828]">Paysplit 2026</span>
            <button
              type="button"
              onClick={() => setLegalTopic("terms")}
              className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] text-[#98A2B3] underline underline-offset-2 hover:text-[#475467]"
            >
              Terms of Use
            </button>
            <button
              type="button"
              onClick={() => setLegalTopic("privacy")}
              className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] text-[#98A2B3] underline underline-offset-2 hover:text-[#475467]"
            >
              Privacy Policy
            </button>
          </div>

          <div className="inline-flex items-center gap-2">
            <GlobeIcon />
            <span className="font-medium text-[#101828]">English</span>
            <span className="text-[#98A2B3] underline underline-offset-2">
              United States
            </span>
          </div>
        </div>
      </footer>

      {legalTopic && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-legal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/40 px-4 backdrop-blur-[2px]"
          onClick={() => setLegalTopic(null)}
        >
          <div
            className="w-full max-w-[440px] rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <h2
                id="admin-legal-title"
                className="m-0 text-[18px] font-semibold text-[#101828]"
              >
                {legalTopic === "terms" ? "Terms of Use" : "Privacy Policy"}
              </h2>
              <button
                type="button"
                onClick={() => setLegalTopic(null)}
                aria-label="Close dialog"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-[#EAECF0] bg-[#FFFFFF] text-[15px] text-[#475467] hover:bg-[#F9FAFB]"
              >
                ×
              </button>
            </div>
            <p className="mt-3 mb-0 text-[13.5px] leading-[1.6] text-[#475467]">
              {legalTopic === "terms"
                ? "PaySplit Admin Console access is restricted to authorized operations personnel. All administrative inspections, pay-in simulations, and status reviews are logged with audit trails."
                : "Administrator credentials and audit events are stored securely using Argon2 password hashing and TLS-protected session tokens."}
            </p>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setLegalTopic(null)}
                className="h-[38px] cursor-pointer rounded-[10px] bg-[#249AF3] px-4 text-[13.5px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
