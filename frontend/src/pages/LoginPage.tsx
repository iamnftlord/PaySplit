import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  loadPendingMockOtp,
  loginUser,
  savePendingMockOtp,
  savePendingVerifyEmail,
} from "../api/auth";
import { ApiError } from "../api/client";
import { AuthModalLayout } from "../components/AuthModalLayout";
import { EyeIcon } from "../components/EyeIcon";
import { useAuth } from "../context/AuthContext";

interface LoginLocationState {
  email?: string;
  notice?: string;
}

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { setSession } = useAuth();
  const state = (location.state as LoginLocationState | null) ?? null;

  const [email, setEmail] = useState(state?.email ?? "");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [infoNotice, setInfoNotice] = useState<string | null>(
    state?.notice ?? null
  );
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) {
      setError("Email and password are required.");
      return;
    }

    setSubmitting(true);
    try {
      const session = await loginUser({
        email: normalizedEmail,
        password,
      });
      setSession(session);

      if (!session.user.email_verified) {
        savePendingVerifyEmail(session.user.email);
        if (!loadPendingMockOtp(session.user.email)) {
          savePendingMockOtp(session.user.email, null);
        }
        navigate(`/verify-email?email=${encodeURIComponent(session.user.email)}`, {
          state: {
            email: session.user.email,
            notice: "Please verify your email address before continuing onboarding.",
          },
        });
        return;
      }

      navigate("/dashboard", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sign in failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthModalLayout
      title="Welcome back!"
      subtitle="Please enter your details, to log in to your account"
    >
      {infoNotice && (
        <div
          className="mt-4 rounded-[12px] border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 text-[13px] text-[#166534] sm:mt-5"
          role="status"
        >
          {infoNotice}
        </div>
      )}

      {error && (
        <div
          className="mt-4 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] text-[#991B1B] sm:mt-5"
          role="alert"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="mt-6">
        <div className="space-y-4">
          <div>
            <label
              htmlFor="login_email"
              className="mb-1.5 block text-[13px] font-medium text-[#344054]"
            >
              Email
            </label>
            <input
              id="login_email"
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

          <div>
            <label
              htmlFor="login_password"
              className="mb-1.5 block text-[13px] font-medium text-[#344054]"
            >
              Password
            </label>
            <div className="relative">
              <input
                id="login_password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="******"
                className="h-[46px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] pl-3.5 pr-11 text-[14px] text-[#101828] placeholder:text-[#667085] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20 transition sm:h-[48px]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-3 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-md text-[#475467] hover:text-[#101828] transition-colors"
              >
                <EyeIcon visible={showPassword} />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <label
              htmlFor="remember_me"
              className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium text-[#344054] select-none"
            >
              <input
                id="remember_me"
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
                setInfoNotice(
                  "Self-service password reset will be added in a later phase."
                );
              }}
              className="cursor-pointer text-[13px] font-medium text-[#249AF3] hover:text-[#1A8CE3] transition-colors"
            >
              Forgot password
            </button>
          </div>
        </div>

        <div className="-mx-5 mt-6 border-t border-[#EAECF0] px-5 pt-5 sm:-mx-9 sm:px-9">
          <button
            type="submit"
            disabled={submitting}
            className="h-[48px] w-full cursor-pointer rounded-[12px] bg-[#249AF3] text-[15px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3] transition-colors disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? "Signing in..." : "Confirm"}
          </button>

          <p className="mt-4 mb-0 text-center text-[14px] text-[#475467]">
            Don&rsquo;t have an account?{" "}
            <Link
              to="/register"
              className="font-semibold text-[#249AF3] underline underline-offset-4 hover:text-[#1A8CE3]"
            >
              Create One
            </Link>
          </p>
        </div>
      </form>
    </AuthModalLayout>
  );
}
