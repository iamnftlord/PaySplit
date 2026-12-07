import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  FALLBACK_COUNTRIES,
  fetchSupportedCountries,
  type CountryOption,
} from "../api/profile";
import {
  changeAccountPassword,
  closeCustomerAccount,
  fetchNotificationFeed,
  fetchNotificationPreferences,
  fetchSettingsOverview,
  markNotificationsAsRead,
  sendMonthlySummaryNotification,
  updateNotificationPreferences,
  updateProfileSettings,
  type AccountSettingsOverviewResponse,
  type MonthlySummaryDispatchResponse,
  type NotificationFeedResponse,
  type NotificationPreferencesRead,
} from "../api/settings";
import { AppTopNav } from "../components/AppTopNav";
import { useAuth } from "../context/AuthContext";

type SettingsTab = "profile" | "preferences" | "security" | "notifications";

function normalizeTab(raw: string | null): SettingsTab {
  if (raw === "preferences" || raw === "security" || raw === "notifications") {
    return raw;
  }
  return "profile";
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString("en-NG", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ToggleRow({
  id,
  label,
  description,
  checked,
  onChange,
  disabled = false,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-[#F2F4F7] py-4 last:border-b-0">
      <div>
        <label htmlFor={id} className="block text-[14px] font-medium text-[#14233C]">
          {label}
        </label>
        <p className="mt-0.5 mb-0 text-[12.5px] text-[#667085]">{description}</p>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0076F5] ${
          checked ? "bg-[#0076F5]" : "bg-[#D0D5DD]"
        } ${disabled ? "cursor-not-allowed opacity-60" : ""}`}
      >
        <span
          className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow-xs transition-transform ${
            checked ? "translate-x-5.5" : "translate-x-1"
          }`}
        />
      </button>
    </div>
  );
}

export function SettingsPage() {
  const navigate = useNavigate();
  const { token, user: authUser, updateUser, clearSession } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = normalizeTab(searchParams.get("tab"));

  const [overview, setOverview] = useState<AccountSettingsOverviewResponse | null>(null);
  const [prefs, setPrefs] = useState<NotificationPreferencesRead | null>(null);
  const [feed, setFeed] = useState<NotificationFeedResponse | null>(null);
  const [countries, setCountries] = useState<CountryOption[]>(FALLBACK_COUNTRIES);
  const [loading, setLoading] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);

  // Profile form state
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [country, setCountry] = useState("NG");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [expectedSalaryDay, setExpectedSalaryDay] = useState<string>("");
  const [profileReauthPassword, setProfileReauthPassword] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [copiedSalaryAcct, setCopiedSalaryAcct] = useState(false);

  // Preferences draft state
  const [prefSalary, setPrefSalary] = useState(true);
  const [prefReceipt, setPrefReceipt] = useState(true);
  const [prefFailed, setPrefFailed] = useState(true);
  const [prefMonthly, setPrefMonthly] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [sendingMonthly, setSendingMonthly] = useState(false);
  const [monthlyResult, setMonthlyResult] =
    useState<MonthlySummaryDispatchResponse | null>(null);

  // Security password form state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);

  // Closure form state
  const [closePassword, setClosePassword] = useState("");
  const [closeConfirmText, setCloseConfirmText] = useState("");
  const [closingAccount, setClosingAccount] = useState(false);

  const hydrateOverview = useCallback((ov: AccountSettingsOverviewResponse) => {
    setOverview(ov);
    setFirstName(ov.user.first_name);
    setLastName(ov.user.last_name);
    setCountry(ov.user.country ?? "NG");
    setPhoneNumber(ov.user.phone_number ?? "");
    setExpectedSalaryDay(
      ov.user.expected_salary_day !== null && ov.user.expected_salary_day !== undefined
        ? String(ov.user.expected_salary_day)
        : ""
    );
  }, []);

  const hydratePrefs = useCallback((p: NotificationPreferencesRead) => {
    setPrefs(p);
    setPrefSalary(p.email_salary_received);
    setPrefReceipt(p.email_disbursement_receipt);
    setPrefFailed(p.email_failed_transfer_alert);
    setPrefMonthly(p.email_monthly_split_summary);
  }, []);

  const loadAll = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      setLoading(true);
      setGlobalError(null);
      try {
        const [ov, pr, fd] = await Promise.all([
          fetchSettingsOverview(token, signal),
          fetchNotificationPreferences(token, signal),
          fetchNotificationFeed(token, 40, signal),
        ]);
        if (signal?.aborted) return;
        hydrateOverview(ov);
        hydratePrefs(pr);
        setFeed(fd);
      } catch (err) {
        if (signal?.aborted) return;
        setGlobalError(
          err instanceof ApiError ? err.message : "Could not load account settings."
        );
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [token, hydrateOverview, hydratePrefs]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadAll(controller.signal);
    fetchSupportedCountries(controller.signal)
      .then((list) => {
        if (!controller.signal.aborted && list.length > 0) setCountries(list);
      })
      .catch(() => {
        // Keep DEFAULT_SUPPORTED_COUNTRIES fallback cleanly
      });
    return () => controller.abort();
  }, [loadAll]);

  const setTab = (tab: SettingsTab) => {
    setBannerMessage(null);
    setGlobalError(null);
    setSearchParams({ tab }, { replace: true });
  };

  const contactChanged = useMemo(() => {
    if (!overview?.user.profile_completed) return false;
    return (
      country.trim().toUpperCase() !== (overview.user.country ?? "") ||
      phoneNumber.trim() !== (overview.user.phone_number ?? "")
    );
  }, [overview, country, phoneNumber]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;

    const parsedPayDay = expectedSalaryDay.trim()
      ? Number.parseInt(expectedSalaryDay.trim(), 10)
      : null;
    if (
      parsedPayDay !== null &&
      (!Number.isFinite(parsedPayDay) || parsedPayDay < 1 || parsedPayDay > 31)
    ) {
      setGlobalError("Expected salary day must be between 1 and 31.");
      return;
    }

    if (contactChanged && !profileReauthPassword.trim()) {
      setGlobalError(
        "Enter your current password to confirm changing your country or mobile number."
      );
      return;
    }

    setSavingProfile(true);
    setGlobalError(null);
    setBannerMessage(null);
    try {
      const updated = await updateProfileSettings(token, {
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        country: country.trim().toUpperCase() || null,
        phone_number: phoneNumber.trim() || null,
        expected_salary_day: parsedPayDay,
        current_password: contactChanged ? profileReauthPassword : null,
      });
      hydrateOverview(updated);
      setProfileReauthPassword("");
      if (authUser) {
        updateUser({
          ...authUser,
          first_name: updated.user.first_name,
          last_name: updated.user.last_name,
          country: updated.user.country,
          phone_number: updated.user.phone_number,
          profile_completed: updated.user.profile_completed,
        });
      }
      setBannerMessage("Profile and salary schedule settings saved.");
    } catch (err) {
      setGlobalError(err instanceof ApiError ? err.message : "Could not save profile.");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCopyAccount = async () => {
    const acct = overview?.salary_account?.account_number;
    if (!acct) return;
    try {
      await navigator.clipboard.writeText(acct);
      setCopiedSalaryAcct(true);
      window.setTimeout(() => setCopiedSalaryAcct(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSavePreferences = async () => {
    if (!token) return;
    setSavingPrefs(true);
    setGlobalError(null);
    setBannerMessage(null);
    try {
      const updated = await updateNotificationPreferences(token, {
        email_salary_received: prefSalary,
        email_disbursement_receipt: prefReceipt,
        email_failed_transfer_alert: prefFailed,
        email_monthly_split_summary: prefMonthly,
      });
      hydratePrefs(updated);
      setBannerMessage("Notification preferences updated.");
    } catch (err) {
      setGlobalError(
        err instanceof ApiError ? err.message : "Could not save preferences."
      );
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleSendMonthlySummary = async () => {
    if (!token) return;
    setSendingMonthly(true);
    setGlobalError(null);
    setBannerMessage(null);
    try {
      const res = await sendMonthlySummaryNotification(token);
      setMonthlyResult(res);
      const refreshedFeed = await fetchNotificationFeed(token, 40);
      setFeed(refreshedFeed);
      setBannerMessage(
        res.deduplicated
          ? `Monthly summary for ${res.period_label} was already generated (deduplicated).`
          : `Monthly summary for ${res.period_label} processed (${res.email_status.replace(/_/g, " ")}).`
      );
    } catch (err) {
      setGlobalError(
        err instanceof ApiError ? err.message : "Could not generate monthly summary."
      );
    } finally {
      setSendingMonthly(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (newPassword !== confirmPassword) {
      setGlobalError("New password and confirm password must match.");
      return;
    }

    setChangingPassword(true);
    setGlobalError(null);
    setBannerMessage(null);
    try {
      const res = await changeAccountPassword(token, {
        current_password: currentPassword,
        new_password: newPassword,
        confirm_password: confirmPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setBannerMessage(res.message);
    } catch (err) {
      setGlobalError(err instanceof ApiError ? err.message : "Could not change password.");
    } finally {
      setChangingPassword(false);
    }
  };

  const handleCloseAccount = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;

    setClosingAccount(true);
    setGlobalError(null);
    setBannerMessage(null);
    try {
      await closeCustomerAccount(token, {
        current_password: closePassword,
        confirmation_text: closeConfirmText,
      });
      clearSession();
      navigate("/login", {
        replace: true,
        state: {
          notice:
            "Your PaySplit account has been closed. Financial statements remain preserved.",
        },
      });
    } catch (err) {
      setGlobalError(
        err instanceof ApiError ? err.message : "Could not close account."
      );
    } finally {
      setClosingAccount(false);
    }
  };

  const handleMarkAllRead = async () => {
    if (!token) return;
    try {
      await markNotificationsAsRead(token);
      const refreshed = await fetchNotificationFeed(token, 40);
      setFeed(refreshed);
    } catch (err) {
      setGlobalError(
        err instanceof ApiError ? err.message : "Could not mark notifications read."
      );
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F6F8] text-[#14233C]">
      <AppTopNav
        profileAccount={overview?.salary_account}
        kycUnlocked={overview?.onboarding.restricted_actions_unlocked}
      />

      <main className="mx-auto max-w-[1200px] px-4 py-6 sm:px-8 sm:py-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-[12px] text-[#667085]">
              <Link to="/dashboard" className="hover:text-[#0076F5]">
                Dashboard
              </Link>
              <span>/</span>
              <span className="font-medium text-[#14233C]">Settings</span>
            </div>
            <h1 className="mt-1 text-[24px] font-semibold tracking-[-0.02em] text-[#14233C] sm:text-[28px]">
              Account Settings &amp; Notifications
            </h1>
            <p className="mt-1 text-[13.5px] text-[#667085]">
              Manage your profile details, expected pay day, notification preferences, and account security.
            </p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="mt-5 flex flex-wrap gap-2 border-b border-[#EAECF0] pb-3">
          {(
            [
              { key: "profile", label: "Profile & Salary Account" },
              { key: "preferences", label: "Notification Preferences" },
              { key: "security", label: "Security & Closure" },
              {
                key: "notifications",
                label: `Notifications${
                  feed && feed.unread_count > 0 ? ` (${feed.unread_count})` : ""
                }`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setTab(tab.key)}
              className={`cursor-pointer rounded-[10px] px-4 py-2 text-[13.5px] font-medium transition ${
                activeTab === tab.key
                  ? "bg-[#14233C] text-white shadow-xs"
                  : "bg-white text-[#475467] border border-[#EAECF0] hover:bg-[#F9FAFB]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {globalError && (
          <div
            role="alert"
            className="mt-4 rounded-[12px] border border-[#FECDCA] bg-[#FEF3F2] px-4 py-3 text-[13.5px] text-[#B42318]"
          >
            {globalError}
          </div>
        )}
        {bannerMessage && (
          <div
            role="status"
            className="mt-4 rounded-[12px] border border-[#ABEFC6] bg-[#ECFDF3] px-4 py-3 text-[13.5px] text-[#067647]"
          >
            {bannerMessage}
          </div>
        )}

        {loading || !overview ? (
          <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="h-[360px] animate-pulse rounded-[16px] bg-white border border-[#EAECF0] lg:col-span-7" />
            <div className="h-[360px] animate-pulse rounded-[16px] bg-white border border-[#EAECF0] lg:col-span-5" />
          </div>
        ) : (
          <div className="mt-6">
            {/* TAB 1: PROFILE & SALARY ACCOUNT */}
            {activeTab === "profile" && (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <section className="rounded-[16px] border border-[#EAECF0] bg-white p-6 lg:col-span-7">
                  <h2 className="m-0 text-[17px] font-semibold text-[#14233C]">
                    Personal Information &amp; Salary Schedule
                  </h2>
                  <p className="mt-1 text-[13px] text-[#667085]">
                    Changing your verified country or phone number requires re-authenticating your password.
                  </p>

                  <form onSubmit={handleSaveProfile} className="mt-5 space-y-4">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label className="block text-[12.5px] font-medium text-[#344054]">
                          First Name
                        </label>
                        <input
                          type="text"
                          required
                          value={firstName}
                          onChange={(e) => setFirstName(e.target.value)}
                          className="mt-1 h-[42px] w-full rounded-[10px] border border-[#D0D5DD] px-3 text-[13.5px] focus:border-[#0076F5] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[12.5px] font-medium text-[#344054]">
                          Last Name
                        </label>
                        <input
                          type="text"
                          required
                          value={lastName}
                          onChange={(e) => setLastName(e.target.value)}
                          className="mt-1 h-[42px] w-full rounded-[10px] border border-[#D0D5DD] px-3 text-[13.5px] focus:border-[#0076F5] focus:outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[12.5px] font-medium text-[#344054]">
                        Email Address (Verified)
                      </label>
                      <input
                        type="email"
                        disabled
                        value={overview.user.email}
                        className="mt-1 h-[42px] w-full rounded-[10px] border border-[#EAECF0] bg-[#F9FAFB] px-3 text-[13.5px] text-[#667085]"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label className="block text-[12.5px] font-medium text-[#344054]">
                          Country
                        </label>
                        <select
                          value={country}
                          onChange={(e) => setCountry(e.target.value)}
                          className="mt-1 h-[42px] w-full rounded-[10px] border border-[#D0D5DD] bg-white px-3 text-[13.5px] focus:border-[#0076F5] focus:outline-none"
                        >
                          {countries.map((c) => (
                            <option key={c.code} value={c.code}>
                              {c.name} ({c.dial_code})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[12.5px] font-medium text-[#344054]">
                          Phone Number
                        </label>
                        <input
                          type="tel"
                          value={phoneNumber}
                          onChange={(e) => setPhoneNumber(e.target.value)}
                          placeholder="+2348031234567"
                          className="mt-1 h-[42px] w-full rounded-[10px] border border-[#D0D5DD] px-3 text-[13.5px] focus:border-[#0076F5] focus:outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[12.5px] font-medium text-[#344054]">
                        Expected Monthly Salary Day (1–31, Optional)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={31}
                        value={expectedSalaryDay}
                        onChange={(e) => setExpectedSalaryDay(e.target.value)}
                        placeholder="e.g. 25"
                        className="mt-1 h-[42px] w-full rounded-[10px] border border-[#D0D5DD] px-3 text-[13.5px] focus:border-[#0076F5] focus:outline-none sm:max-w-[200px]"
                      />
                      <p className="mt-1 mb-0 text-[12px] text-[#667085]">
                        {overview.expected_salary.awaited_notice}
                      </p>
                    </div>

                    {contactChanged && (
                      <div className="rounded-[12px] border border-[#FEDF89] bg-[#FFFAEB] p-4">
                        <p className="m-0 text-[13px] font-semibold text-[#B54708]">
                          Password Re-Authentication Required
                        </p>
                        <p className="mt-0.5 mb-2 text-[12px] text-[#B54708]">
                          Because you modified your registered country or phone number, enter your current password to confirm.
                        </p>
                        <input
                          type="password"
                          required
                          value={profileReauthPassword}
                          onChange={(e) => setProfileReauthPassword(e.target.value)}
                          placeholder="Enter current password"
                          className="h-[40px] w-full rounded-[8px] border border-[#F59E0B] bg-white px-3 text-[13px]"
                        />
                      </div>
                    )}

                    <div className="pt-2">
                      <button
                        type="submit"
                        disabled={savingProfile}
                        className="h-[42px] cursor-pointer rounded-[10px] border-0 bg-[#0076F5] px-5 text-[13.5px] font-medium text-white hover:bg-[#0066D6] disabled:opacity-60"
                      >
                        {savingProfile ? "Saving..." : "Save Profile Changes"}
                      </button>
                    </div>
                  </form>
                </section>

                {/* Right summary column: KYC & Salary Account */}
                <div className="space-y-5 lg:col-span-5">
                  <section className="rounded-[16px] border border-[#EAECF0] bg-white p-6">
                    <div className="flex items-center justify-between">
                      <h2 className="m-0 text-[16px] font-semibold text-[#14233C]">
                        Verification &amp; Tier
                      </h2>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[12px] font-medium capitalize ${
                          overview.onboarding.restricted_actions_unlocked
                            ? "bg-[#ECFDF3] text-[#067647]"
                            : "bg-[#FFFAEB] text-[#B54708]"
                        }`}
                      >
                        {overview.kyc.status.replace(/_/g, " ")}
                      </span>
                    </div>
                    <dl className="mt-4 space-y-2.5 text-[13px]">
                      <div className="flex justify-between">
                        <dt className="text-[#667085]">Onboarding Progress</dt>
                        <dd className="font-medium text-[#14233C]">
                          {overview.onboarding.completed_steps_count} of{" "}
                          {overview.onboarding.total_steps_count} complete
                        </dd>
                      </div>
                      {overview.kyc.masked_id_number && (
                        <div className="flex justify-between">
                          <dt className="text-[#667085]">Verified Identity</dt>
                          <dd className="font-mono text-[#14233C]">
                            {overview.kyc.id_type?.toUpperCase()} ·{" "}
                            {overview.kyc.masked_id_number}
                          </dd>
                        </div>
                      )}
                    </dl>
                    {!overview.onboarding.restricted_actions_unlocked && (
                      <Link
                        to="/kyc"
                        className="mt-4 inline-flex h-[38px] items-center rounded-[10px] bg-[#0076F5] px-4 text-[13px] font-medium text-white hover:bg-[#0066D6]"
                      >
                        Complete KYC Verification
                      </Link>
                    )}
                  </section>

                  <section className="rounded-[16px] border border-[#EAECF0] bg-white p-6">
                    <h2 className="m-0 text-[16px] font-semibold text-[#14233C]">
                      Dedicated Salary Account
                    </h2>
                    {overview.salary_account ? (
                      <div className="mt-4 space-y-3 text-[13px]">
                        <div className="flex items-center justify-between rounded-[12px] border border-[#EAECF0] bg-[#F8FAFC] p-3.5">
                          <div>
                            <div className="text-[11.5px] text-[#667085]">
                              {overview.salary_account.bank_name}
                            </div>
                            <div className="mt-0.5 font-mono text-[17px] font-semibold text-[#14233C]">
                              {overview.salary_account.account_number}
                            </div>
                            <div className="text-[12px] text-[#475467]">
                              {overview.salary_account.account_name}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={handleCopyAccount}
                            className="cursor-pointer rounded-[8px] border border-[#D0D5DD] bg-white px-3 py-1.5 text-[12px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
                          >
                            {copiedSalaryAcct ? "Copied" : "Copy"}
                          </button>
                        </div>
                        <Link
                          to="/salary-account"
                          className="inline-block text-[13px] font-medium text-[#0076F5] hover:underline"
                        >
                          Manage Salary Account &amp; Deposits →
                        </Link>
                      </div>
                    ) : (
                      <p className="mt-3 mb-0 text-[13px] text-[#667085]">
                        Your dedicated collection account provisions once identity verification is approved.
                      </p>
                    )}
                  </section>
                </div>
              </div>
            )}

            {/* TAB 2: NOTIFICATION PREFERENCES */}
            {activeTab === "preferences" && prefs && (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <section className="rounded-[16px] border border-[#EAECF0] bg-white p-6 lg:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="m-0 text-[17px] font-semibold text-[#14233C]">
                        Optional Transactional Emails
                      </h2>
                      <p className="mt-1 mb-0 text-[12.5px] text-[#667085]">
                        Preferences apply cleanly to email delivery and never alter split execution or ledger records.
                      </p>
                    </div>
                  </div>

                  {/* Supported Channels Pill Strip */}
                  <div className="mt-4 flex flex-wrap gap-2">
                    <span className="rounded-full bg-[#ECFDF3] px-3 py-1 text-[11.5px] font-medium text-[#067647]">
                      Email: Active
                    </span>
                    <span className="rounded-full bg-[#ECFDF3] px-3 py-1 text-[11.5px] font-medium text-[#067647]">
                      In-App Feed: Active
                    </span>
                    <span className="rounded-full bg-[#F2F4F7] px-3 py-1 text-[11.5px] font-medium text-[#667085]">
                      Push: Coming Soon
                    </span>
                    <span className="rounded-full bg-[#F2F4F7] px-3 py-1 text-[11.5px] font-medium text-[#667085]">
                      SMS: Coming Soon
                    </span>
                  </div>

                  <div className="mt-4">
                    <ToggleRow
                      id="pref-salary"
                      label="Salary Received Confirmation"
                      description="Receive an email when a confirmed salary deposit settles into your collection account."
                      checked={prefSalary}
                      onChange={setPrefSalary}
                    />
                    <ToggleRow
                      id="pref-receipt"
                      label="Disbursement Receipt per Successful Split"
                      description="Receive an email receipt summary each time a Wallet allocation or Beneficiary transfer settles."
                      checked={prefReceipt}
                      onChange={setPrefReceipt}
                    />
                    <ToggleRow
                      id="pref-failed"
                      label="Failed Transfer Alert"
                      description="Immediate alert if an automated or manual beneficiary payout fails."
                      checked={prefFailed}
                      onChange={setPrefFailed}
                    />
                    <ToggleRow
                      id="pref-monthly"
                      label="Monthly Split Summary"
                      description="Receive a monthly digest summarizing salary inflows, wallet allocations, and payouts."
                      checked={prefMonthly}
                      onChange={setPrefMonthly}
                    />
                  </div>

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      disabled={savingPrefs}
                      onClick={handleSavePreferences}
                      className="h-[42px] cursor-pointer rounded-[10px] border-0 bg-[#0076F5] px-5 text-[13.5px] font-medium text-white hover:bg-[#0066D6] disabled:opacity-60"
                    >
                      {savingPrefs ? "Saving Preferences..." : "Save Preferences"}
                    </button>
                  </div>
                </section>

                <div className="space-y-5 lg:col-span-5">
                  <section className="rounded-[16px] border border-[#EAECF0] bg-white p-6">
                    <h2 className="m-0 text-[16px] font-semibold text-[#14233C]">
                      Mandatory Security &amp; Compliance Notices
                    </h2>
                    <p className="mt-1 text-[12.5px] text-[#667085]">
                      These essential notices remain enabled to protect your account and meet compliance obligations.
                    </p>
                    <div className="mt-4 space-y-3">
                      {prefs.mandatory_notices.map((notice) => (
                        <div
                          key={notice.key}
                          className="rounded-[12px] border border-[#EAECF0] bg-[#F8FAFC] p-3.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13.5px] font-semibold text-[#14233C]">
                              {notice.title}
                            </span>
                            <span className="rounded-full bg-[#EFF8FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#175CD3]">
                              Always On
                            </span>
                          </div>
                          <p className="mt-1 mb-0 text-[12px] text-[#667085]">
                            {notice.description}
                          </p>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="rounded-[16px] border border-[#EAECF0] bg-white p-6">
                    <h2 className="m-0 text-[16px] font-semibold text-[#14233C]">
                      Monthly Split Summary Dispatch
                    </h2>
                    <p className="mt-1 text-[12.5px] text-[#667085]">
                      Send your current month&apos;s summary email cleanly (automatically deduplicated once per cycle).
                    </p>
                    <button
                      type="button"
                      disabled={sendingMonthly}
                      onClick={handleSendMonthlySummary}
                      className="mt-3 h-[40px] cursor-pointer rounded-[10px] border border-[#D0D5DD] bg-white px-4 text-[13px] font-medium text-[#14233C] hover:bg-[#F9FAFB] disabled:opacity-60"
                    >
                      {sendingMonthly ? "Generating..." : "Send Current Month Summary"}
                    </button>

                    {monthlyResult && (
                      <div className="mt-4 rounded-[12px] border border-[#EAECF0] bg-[#F8FAFC] p-3.5 text-[12.5px] space-y-1">
                        <div className="font-semibold text-[#14233C]">
                          {monthlyResult.period_label}
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#667085]">Salary Received</span>
                          <span className="font-medium">
                            {monthlyResult.formatted_salary_received}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#667085]">Allocated to Wallets</span>
                          <span className="font-medium">
                            {monthlyResult.formatted_wallets_allocated}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#667085]">Beneficiary Transfers</span>
                          <span className="font-medium">
                            {monthlyResult.formatted_beneficiaries_transferred}
                          </span>
                        </div>
                      </div>
                    )}
                  </section>
                </div>
              </div>
            )}

            {/* TAB 3: SECURITY & ACCOUNT CLOSURE */}
            {activeTab === "security" && (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <section className="rounded-[16px] border border-[#EAECF0] bg-white p-6 lg:col-span-6">
                  <h2 className="m-0 text-[17px] font-semibold text-[#14233C]">
                    Change Password
                  </h2>
                  <p className="mt-1 text-[12.5px] text-[#667085]">
                    Re-enter your current password to rotate credentials safely.
                  </p>
                  <form onSubmit={handleChangePassword} className="mt-4 space-y-4">
                    <div>
                      <label className="block text-[12.5px] font-medium text-[#344054]">
                        Current Password
                      </label>
                      <input
                        type="password"
                        required
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        className="mt-1 h-[42px] w-full rounded-[10px] border border-[#D0D5DD] px-3 text-[13.5px]"
                      />
                    </div>
                    <div>
                      <label className="block text-[12.5px] font-medium text-[#344054]">
                        New Password
                      </label>
                      <input
                        type="password"
                        required
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="mt-1 h-[42px] w-full rounded-[10px] border border-[#D0D5DD] px-3 text-[13.5px]"
                      />
                      <p className="mt-1 mb-0 text-[11.5px] text-[#667085]">
                        At least 8 characters with uppercase, lowercase, number, and special character.
                      </p>
                    </div>
                    <div>
                      <label className="block text-[12.5px] font-medium text-[#344054]">
                        Confirm New Password
                      </label>
                      <input
                        type="password"
                        required
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="mt-1 h-[42px] w-full rounded-[10px] border border-[#D0D5DD] px-3 text-[13.5px]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={changingPassword}
                      className="h-[42px] cursor-pointer rounded-[10px] border-0 bg-[#14233C] px-5 text-[13.5px] font-medium text-white hover:bg-[#1E3356] disabled:opacity-60"
                    >
                      {changingPassword ? "Updating Password..." : "Update Password"}
                    </button>
                  </form>
                </section>

                <section className="rounded-[16px] border border-[#FECDCA] bg-white p-6 lg:col-span-6">
                  <h2 className="m-0 text-[17px] font-semibold text-[#B42318]">
                    Close PaySplit Account
                  </h2>
                  <p className="mt-1 text-[13px] text-[#475467]">
                    Review the closure impact and compliance retention policy before closing your account:
                  </p>
                  <ul className="mt-3 space-y-1.5 pl-5 text-[12.5px] text-[#475467]">
                    {overview.closure_policy_notes.map((note, idx) => (
                      <li key={idx}>{note}</li>
                    ))}
                  </ul>

                  {!overview.can_close_account ? (
                    <div className="mt-4 rounded-[12px] border border-[#FEDF89] bg-[#FFFAEB] p-4 text-[13px] text-[#B54708]">
                      <div className="font-semibold">Closure Currently Blocked</div>
                      <p className="mt-1 mb-0">{overview.close_account_blocked_reason}</p>
                    </div>
                  ) : (
                    <form onSubmit={handleCloseAccount} className="mt-4 space-y-3.5">
                      <div>
                        <label className="block text-[12.5px] font-medium text-[#344054]">
                          Current Password
                        </label>
                        <input
                          type="password"
                          required
                          value={closePassword}
                          onChange={(e) => setClosePassword(e.target.value)}
                          className="mt-1 h-[40px] w-full rounded-[10px] border border-[#D0D5DD] px-3 text-[13.5px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[12.5px] font-medium text-[#344054]">
                          Type <span className="font-mono font-bold">CLOSE ACCOUNT</span> to confirm
                        </label>
                        <input
                          type="text"
                          required
                          value={closeConfirmText}
                          onChange={(e) => setCloseConfirmText(e.target.value)}
                          placeholder="CLOSE ACCOUNT"
                          className="mt-1 h-[40px] w-full rounded-[10px] border border-[#D0D5DD] px-3 font-mono text-[13px]"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={closingAccount}
                        className="h-[42px] cursor-pointer rounded-[10px] border-0 bg-[#D92D20] px-5 text-[13.5px] font-medium text-white hover:bg-[#B42318] disabled:opacity-60"
                      >
                        {closingAccount ? "Closing Account..." : "Permanently Close Account"}
                      </button>
                    </form>
                  )}
                </section>
              </div>
            )}

            {/* TAB 4: NOTIFICATION FEED */}
            {activeTab === "notifications" && feed && (
              <section className="rounded-[16px] border border-[#EAECF0] bg-white overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAECF0] px-6 py-4">
                  <div>
                    <h2 className="m-0 text-[16px] font-semibold text-[#14233C]">
                      Notification History
                    </h2>
                    <p className="mt-0.5 mb-0 text-[12.5px] text-[#667085]">
                      Deduplicated security, KYC, salary, disbursement, and summary notifications.
                    </p>
                  </div>
                  {feed.unread_count > 0 && (
                    <button
                      type="button"
                      onClick={handleMarkAllRead}
                      className="cursor-pointer rounded-[8px] border border-[#D0D5DD] bg-white px-3.5 py-1.5 text-[12.5px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
                    >
                      Mark All as Read ({feed.unread_count})
                    </button>
                  )}
                </div>

                {feed.notifications.length === 0 ? (
                  <div className="px-6 py-12 text-center text-[13.5px] text-[#667085]">
                    No notifications recorded yet.
                  </div>
                ) : (
                  <div className="divide-y divide-[#F2F4F7]">
                    {feed.notifications.map((ev) => (
                      <div
                        key={ev.id}
                        className={`flex flex-col gap-2 px-6 py-4 sm:flex-row sm:items-center sm:justify-between ${
                          ev.is_read ? "bg-white" : "bg-[#F8FBFF]"
                        }`}
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            {!ev.is_read && (
                              <span
                                className="inline-block h-2 w-2 rounded-full bg-[#0076F5]"
                                aria-label="Unread"
                              />
                            )}
                            <span className="text-[14px] font-semibold text-[#14233C]">
                              {ev.title}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${
                                ev.category === "mandatory"
                                  ? "bg-[#EFF8FF] text-[#175CD3]"
                                  : "bg-[#F2F4F7] text-[#475467]"
                              }`}
                            >
                              {ev.category}
                            </span>
                            <span className="rounded-full bg-[#F9FAFB] border border-[#EAECF0] px-2 py-0.5 text-[11px] text-[#667085]">
                              Email: {ev.email_status.replace(/_/g, " ")}
                            </span>
                          </div>
                          <p className="mt-1 mb-0 text-[13px] text-[#475467]">{ev.summary}</p>
                        </div>
                        <div className="shrink-0 text-[12px] text-[#667085]">
                          {formatDateTime(ev.created_at)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
