import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { registerUser, savePendingMockOtp, savePendingVerifyEmail } from "../api/auth";
import { ApiError } from "../api/client";
import { AuthModalLayout } from "../components/AuthModalLayout";
import { EyeIcon } from "../components/EyeIcon";

interface PasswordRule {
  label: string;
  met: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function RegisterPage() {
  const navigate = useNavigate();

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [emailInput, setEmailInput] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const passwordRules: PasswordRule[] = useMemo(
    () => [
      { label: "8+ characters", met: password.length >= 8 && password.length <= 128 },
      { label: "Uppercase letter", met: /[A-Z]/.test(password) },
      { label: "Lowercase letter", met: /[a-z]/.test(password) },
      { label: "Number", met: /\d/.test(password) },
      { label: "Special character", met: /[^A-Za-z0-9\s]/.test(password) },
    ],
    [password]
  );

  const allRulesMet = passwordRules.every((r) => r.met);
  const passwordsMatch = password.length > 0 && password === confirmPassword;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (!firstName.trim() || !lastName.trim() || !emailInput.trim()) {
      setError("Please fill in your first name, last name, and email.");
      return;
    }

    const normalizedEmail = emailInput.trim().toLowerCase();
    if (!EMAIL_RE.test(normalizedEmail)) {
      setError("Please enter a valid email address to continue.");
      return;
    }

    if (!allRulesMet) {
      setError("Please meet all password requirements before continuing.");
      return;
    }
    if (!passwordsMatch) {
      setError("Password and confirm password must match.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await registerUser({
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        email: normalizedEmail,
        password,
        confirm_password: confirmPassword,
      });
      savePendingVerifyEmail(normalizedEmail);
      savePendingMockOtp(normalizedEmail, response.dev_verification_code);
      navigate(`/verify-email?email=${encodeURIComponent(normalizedEmail)}`, {
        state: {
          email: normalizedEmail,
          notice: response.message,
          devVerificationCode: response.dev_verification_code ?? null,
        },
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Unable to complete registration. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthModalLayout
      title="Create an account"
      subtitle="Enter your details to create account"
    >
      {error && (
        <div
          className="mt-4 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] text-[#991B1B] sm:mt-5"
          role="alert"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="mt-5 sm:mt-6">
        <div className="space-y-3.5 sm:space-y-4">
          <div className="grid grid-cols-1 gap-3.5 min-[420px]:grid-cols-2">
            <div>
              <label
                htmlFor="first_name"
                className="mb-1.5 block text-[13px] font-medium text-[#344054]"
              >
                First Name
              </label>
              <input
                id="first_name"
                name="first_name"
                type="text"
                autoComplete="given-name"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="Enter first name"
                className="h-[44px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#667085] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20 transition sm:h-[46px]"
              />
            </div>

            <div>
              <label
                htmlFor="last_name"
                className="mb-1.5 block text-[13px] font-medium text-[#344054]"
              >
                Last Name
              </label>
              <input
                id="last_name"
                name="last_name"
                type="text"
                autoComplete="family-name"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Enter last name"
                className="h-[44px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#667085] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20 transition sm:h-[46px]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="email"
              className="mb-1.5 block text-[13px] font-medium text-[#344054]"
            >
              Email or phone number
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              placeholder="Enter your email/phone number"
              className="h-[44px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#667085] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20 transition sm:h-[46px]"
            />
          </div>

          <div>
            <label
              htmlFor="password"
              className="mb-1.5 block text-[13px] font-medium text-[#344054]"
            >
              Create Password
            </label>
            <div className="relative">
              <input
                id="password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="******"
                aria-describedby="password-rules"
                className="h-[44px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] pl-3.5 pr-11 text-[14px] text-[#101828] placeholder:text-[#667085] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20 transition sm:h-[46px]"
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

            <ul
              id="password-rules"
              aria-label="Password requirements"
              className="mt-2 grid grid-cols-1 gap-x-3 gap-y-1 rounded-[10px] border border-[#EAECF0] bg-[#F9FAFB] px-3 py-2 text-[12px] sm:grid-cols-2"
            >
              {passwordRules.map((rule) => (
                <li
                  key={rule.label}
                  className={
                    rule.met ? "font-medium text-[#027A48]" : "text-[#667085]"
                  }
                >
                  <span aria-hidden="true">{rule.met ? "✓" : "•"}</span>{" "}
                  {rule.label}
                </li>
              ))}
            </ul>
          </div>

          <div>
            <label
              htmlFor="confirm_password"
              className="mb-1.5 block text-[13px] font-medium text-[#344054]"
            >
              Confirm Password
            </label>
            <div className="relative">
              <input
                id="confirm_password"
                name="confirm_password"
                type={showConfirmPassword ? "text" : "password"}
                autoComplete="new-password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="******"
                className="h-[44px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] pl-3.5 pr-11 text-[14px] text-[#101828] placeholder:text-[#667085] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20 transition sm:h-[46px]"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                aria-label={
                  showConfirmPassword
                    ? "Hide confirm password"
                    : "Show confirm password"
                }
                className="absolute right-3 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-md text-[#475467] hover:text-[#101828] transition-colors"
              >
                <EyeIcon visible={showConfirmPassword} />
              </button>
            </div>
            {confirmPassword.length > 0 && !passwordsMatch && (
              <p className="mt-1.5 mb-0 text-[12px] text-[#B42318]">
                Passwords do not match.
              </p>
            )}
          </div>
        </div>

        <div className="-mx-5 mt-5 border-t border-[#EAECF0] px-5 pt-4 sm:-mx-9 sm:mt-6 sm:px-9 sm:pt-5">
          <button
            type="submit"
            disabled={submitting}
            className="h-[46px] w-full cursor-pointer rounded-[12px] bg-[#249AF3] text-[15px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3] transition-colors disabled:cursor-not-allowed disabled:opacity-60 sm:h-[48px]"
          >
            {submitting ? "Creating account..." : "Confirm"}
          </button>

          <p className="mt-3.5 mb-0 text-center text-[14px] text-[#475467] sm:mt-4">
            Already have an account?{" "}
            <Link
              to="/login"
              className="font-semibold text-[#249AF3] underline underline-offset-4 hover:text-[#1A8CE3]"
            >
              Sign in
            </Link>
          </p>
        </div>
      </form>
    </AuthModalLayout>
  );
}
