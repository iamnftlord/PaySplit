import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import {
  adminForgotPassword,
  adminLogin,
  adminResetPassword,
} from "../../api/admin";
import { ApiError } from "../../api/client";
import { useAdminAuth } from "../../context/AdminAuthContext";

type AuthMode = "login" | "forgot" | "reset";

export function AdminLoginPage() {
  const { token, admin, initializing, setAdminSession } = useAdminAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!initializing && token && admin) {
    return <Navigate to="/admin" replace />;
  }

  async function handleLoginSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await adminLogin({ email: email.trim(), password });
      setAdminSession(res);
      navigate("/admin", { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to sign in to admin console."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleForgotSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await adminForgotPassword(email.trim());
      setNotice(res.message);
      setMode("reset");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to request reset code.");
    } finally {
      setBusy(false);
    }
  }

  async function handleResetSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await adminResetPassword({
        email: email.trim(),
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
      setError(err instanceof ApiError ? err.message : "Unable to reset admin password.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#0B1120] px-4 py-10 font-sans">
      <section className="w-full max-w-[440px] rounded-[20px] border border-[#1E293B] bg-[#FFFFFF] p-7 shadow-xl">
        <div className="mb-6">
          <div className="mb-3 flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-[10px] bg-[#16A34A] text-[14px] font-bold text-white">
              PS
            </span>
            <span className="text-[18px] font-bold text-[#0F172A]">
              PaySplit Admin Console
            </span>
          </div>
          <h1 className="m-0 text-[22px] font-bold text-[#0F172A]">
            {mode === "login"
              ? "Administrator Sign In"
              : mode === "forgot"
                ? "Reset Admin Password"
                : "Enter Verification Code"}
          </h1>
          <p className="mt-1 mb-0 text-[13px] text-[#475469]">
            Isolated operations portal. Customer credentials are not accepted here.
          </p>
        </div>

        {error ? (
          <div
            role="alert"
            className="mb-4 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] font-medium text-[#B91C1C]"
          >
            {error}
          </div>
        ) : null}

        {notice ? (
          <div className="mb-4 rounded-[12px] border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 text-[13px] font-medium text-[#15803D]">
            {notice}
          </div>
        ) : null}

        {mode === "login" ? (
          <form onSubmit={handleLoginSubmit} className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#334155]">
              Admin Email
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ops-admin@paysplit.app"
                className="rounded-[10px] border border-[#CBD5E1] px-3.5 py-2.5 text-[14px] text-[#0F172A] outline-none focus:border-[#16A34A]"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#334155]">
              Password
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter administrator password"
                className="rounded-[10px] border border-[#CBD5E1] px-3.5 py-2.5 text-[14px] text-[#0F172A] outline-none focus:border-[#16A34A]"
              />
            </label>

            <button
              type="submit"
              disabled={busy}
              className="mt-1 rounded-[10px] bg-[#0F172A] px-4 py-2.5 text-[14px] font-semibold text-white transition hover:bg-[#1E293B] disabled:opacity-60 cursor-pointer"
            >
              {busy ? "Signing in..." : "Sign In to Admin Console"}
            </button>

            <button
              type="button"
              onClick={() => {
                setError(null);
                setNotice(null);
                setMode("forgot");
              }}
              className="self-start border-none bg-transparent p-0 text-[13px] font-semibold text-[#16A34A] hover:underline cursor-pointer"
            >
              Forgot admin password?
            </button>
          </form>
        ) : mode === "forgot" ? (
          <form onSubmit={handleForgotSubmit} className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#334155]">
              Admin Email
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ops-admin@paysplit.app"
                className="rounded-[10px] border border-[#CBD5E1] px-3.5 py-2.5 text-[14px] text-[#0F172A] outline-none focus:border-[#16A34A]"
              />
            </label>

            <button
              type="submit"
              disabled={busy}
              className="rounded-[10px] bg-[#0F172A] px-4 py-2.5 text-[14px] font-semibold text-white transition hover:bg-[#1E293B] disabled:opacity-60 cursor-pointer"
            >
              {busy ? "Sending code..." : "Send 6-Digit Reset Code"}
            </button>

            <div className="flex items-center justify-between text-[13px]">
              <button
                type="button"
                onClick={() => setMode("login")}
                className="border-none bg-transparent p-0 font-semibold text-[#475569] hover:underline cursor-pointer"
              >
                Back to Sign In
              </button>
              <button
                type="button"
                onClick={() => setMode("reset")}
                className="border-none bg-transparent p-0 font-semibold text-[#16A34A] hover:underline cursor-pointer"
              >
                Already have a code?
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleResetSubmit} className="flex flex-col gap-3.5">
            <label className="flex flex-col gap-1 text-[13px] font-semibold text-[#334155]">
              Admin Email
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="rounded-[10px] border border-[#CBD5E1] px-3.5 py-2 text-[14px] text-[#0F172A] outline-none focus:border-[#16A34A]"
              />
            </label>

            <label className="flex flex-col gap-1 text-[13px] font-semibold text-[#334155]">
              6-Digit Reset Code
              <input
                type="text"
                required
                maxLength={6}
                value={resetCode}
                onChange={(e) => setResetCode(e.target.value)}
                placeholder="123456"
                className="rounded-[10px] border border-[#CBD5E1] px-3.5 py-2 text-[14px] tracking-widest text-[#0F172A] outline-none focus:border-[#16A34A]"
              />
            </label>

            <label className="flex flex-col gap-1 text-[13px] font-semibold text-[#334155]">
              New Password
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="rounded-[10px] border border-[#CBD5E1] px-3.5 py-2 text-[14px] text-[#0F172A] outline-none focus:border-[#16A34A]"
              />
            </label>

            <label className="flex flex-col gap-1 text-[13px] font-semibold text-[#334155]">
              Confirm New Password
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="rounded-[10px] border border-[#CBD5E1] px-3.5 py-2 text-[14px] text-[#0F172A] outline-none focus:border-[#16A34A]"
              />
            </label>

            <button
              type="submit"
              disabled={busy}
              className="mt-1 rounded-[10px] bg-[#16A34A] px-4 py-2.5 text-[14px] font-semibold text-white transition hover:bg-[#15803D] disabled:opacity-60 cursor-pointer"
            >
              {busy ? "Resetting..." : "Set New Admin Password"}
            </button>

            <button
              type="button"
              onClick={() => setMode("login")}
              className="self-start border-none bg-transparent p-0 text-[13px] font-semibold text-[#475569] hover:underline cursor-pointer"
            >
              Back to Sign In
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
