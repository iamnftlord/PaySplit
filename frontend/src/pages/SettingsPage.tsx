import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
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
import type { WalletCategory, WalletRead } from "../api/wallets";
import { AppTopNav } from "../components/AppTopNav";
import { DestinationModalShell } from "../components/DestinationModalShell";
import { useAuth } from "../context/AuthContext";
import { formatKoboForInput, parseOptionalNairaToKobo } from "../utils/wallet";

type NotificationChannelTab = "push" | "sms" | "email";

const CURRENCY_OPTIONS = ["NGN", "USD", "GBP", "EUR"] as const;

interface SidebarWalletTheme {
  gradientBg: string;
  borderClass: string;
  iconBgClass: string;
}

const GREEN_WALLET_THEME: SidebarWalletTheme = {
  gradientBg: "linear-gradient(90deg, #E8FAEE 0%, #FFFFFF 100%)",
  borderClass: "border-[#D1FADF]",
  iconBgClass: "bg-[#16A34A]",
};

const CORAL_WALLET_THEME: SidebarWalletTheme = {
  gradientBg: "linear-gradient(90deg, #FFF0EC 0%, #FFFFFF 100%)",
  borderClass: "border-[#FEE4E2]",
  iconBgClass: "bg-[#F94D2F]",
};

const VIOLET_WALLET_THEME: SidebarWalletTheme = {
  gradientBg: "linear-gradient(90deg, #F3EEFF 0%, #FFFFFF 100%)",
  borderClass: "border-[#E9D7FE]",
  iconBgClass: "bg-[#7F1DFF]",
};

const BLUE_WALLET_THEME: SidebarWalletTheme = {
  gradientBg: "linear-gradient(90deg, #EFF8FF 0%, #FFFFFF 100%)",
  borderClass: "border-[#D1E9FF]",
  iconBgClass: "bg-[#249AF3]",
};

const SIDEBAR_ROTATING = [
  GREEN_WALLET_THEME,
  CORAL_WALLET_THEME,
  VIOLET_WALLET_THEME,
] as const;

function resolveSidebarWalletTheme(
  wallet: WalletRead,
  index: number
): SidebarWalletTheme {
  if (wallet.accent_color === "green") return GREEN_WALLET_THEME;
  if (wallet.accent_color === "coral") return CORAL_WALLET_THEME;
  if (wallet.accent_color === "violet") return VIOLET_WALLET_THEME;
  if (wallet.accent_color === "blue") return BLUE_WALLET_THEME;
  if (wallet.category === "Travel" || wallet.category === "Savings") {
    return GREEN_WALLET_THEME;
  }
  if (wallet.category === "Emergency" || wallet.category === "Rent") {
    return CORAL_WALLET_THEME;
  }
  if (wallet.category === "Investment" || wallet.category === "Education") {
    return VIOLET_WALLET_THEME;
  }
  return SIDEBAR_ROTATING[index % SIDEBAR_ROTATING.length];
}

function WalletMiniGlyph({ category }: { category: WalletCategory }) {
  if (category === "Travel") {
    return (
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z" />
      </svg>
    );
  }
  if (category === "Emergency" || category === "Rent") {
    return (
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="4" width="18" height="16" rx="4" />
        <path d="M7 12h2.5l1.5-3 2 6 1.5-3H17" />
      </svg>
    );
  }
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" />
      <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
    </svg>
  );
}

function formatOrdinalDay(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

function formatMemberSince(iso: string | undefined): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
}

function formatDotDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  const dd = String(parsed.getDate()).padStart(2, "0");
  const mm = String(parsed.getMonth() + 1).padStart(2, "0");
  const yyyy = parsed.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

function formatWholeOrKoboNaira(amountKobo: number, fallbackFormatted?: string): string {
  if (!Number.isFinite(amountKobo)) return fallbackFormatted ?? "₦0";
  if (amountKobo % 100 === 0) {
    return `₦${Math.abs(amountKobo / 100).toLocaleString("en-NG", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    })}`;
  }
  return fallbackFormatted ?? `₦${(amountKobo / 100).toLocaleString("en-NG")}`;
}

function stripCountryDialPrefix(
  rawPhone: string | null | undefined,
  countryCode: string,
  countries: CountryOption[]
): string {
  if (!rawPhone) return "";
  const trimmed = rawPhone.trim();
  const match = countries.find(
    (c) => c.code.toUpperCase() === countryCode.toUpperCase()
  );
  if (match && trimmed.startsWith(match.dial_code)) {
    return trimmed.slice(match.dial_code.length).trim();
  }
  return trimmed.replace(/^\+\d{1,3}\s*/, "");
}

function CopyIcon({ copied }: { copied: boolean }) {
  if (copied) {
    return (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="#16A34A"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <polyline points="20 6 9 17 4 12" />
      </svg>
    );
  }
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="11" height="11" rx="2" fill="currentColor" fillOpacity="0.12" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function BlueSwitch({
  id,
  label,
  checked,
  disabled = false,
  onToggle,
}: {
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: (next: boolean) => void;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onToggle(!checked)}
      className={[
        "relative inline-flex h-[24px] w-[42px] shrink-0 cursor-pointer items-center rounded-full border-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#249AF3]",
        checked ? "bg-[#249AF3]" : "bg-[#E4E7EC]",
        disabled ? "cursor-not-allowed opacity-60" : "",
      ].join(" ")}
    >
      <span
        className={[
          "inline-block h-[18px] w-[18px] rounded-full bg-[#FFFFFF] shadow-xs transition-transform",
          checked ? "translate-x-[21px]" : "translate-x-[3px]",
        ].join(" ")}
      />
    </button>
  );
}

async function compressPhotoToDataUrl(file: File): Promise<string> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read selected image."));
      el.src = bitmapUrl;
    });

    const maxEdge = 256;
    const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas image processing is unavailable in this browser.");
    }
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export function SettingsPage() {
  const navigate = useNavigate();
  const { token, user: authUser, updateUser, clearSession } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const notificationsSectionRef = useRef<HTMLElement | null>(null);

  const [overview, setOverview] = useState<AccountSettingsOverviewResponse | null>(
    null
  );
  const [prefs, setPrefs] = useState<NotificationPreferencesRead | null>(null);
  const [feed, setFeed] = useState<NotificationFeedResponse | null>(null);
  const [countries, setCountries] = useState<CountryOption[]>(FALLBACK_COUNTRIES);
  const [loading, setLoading] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);

  // Copy states
  const [copiedId, setCopiedId] = useState(false);
  const [copiedAcct, setCopiedAcct] = useState(false);

  // Personal details form state
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [country, setCountry] = useState("NG");
  const [localPhone, setLocalPhone] = useState("");
  const [profileReauthPassword, setProfileReauthPassword] = useState("");
  const [savingPersonal, setSavingPersonal] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // Salary income source state
  const [employerName, setEmployerName] = useState("");
  const [salaryCurrency, setSalaryCurrency] = useState("NGN");
  const [monthlySalaryInput, setMonthlySalaryInput] = useState("");
  const [expectedSalaryDay, setExpectedSalaryDay] = useState("");
  const [savingSalary, setSavingSalary] = useState(false);

  // Notifications UI state
  const [notifChannelTab, setNotifChannelTab] =
    useState<NotificationChannelTab>("push");
  const [savingPrefKey, setSavingPrefKey] = useState<string | null>(null);
  const [inboxModalOpen, setInboxModalOpen] = useState(false);
  const [sendingMonthly, setSendingMonthly] = useState(false);
  const [monthlyResult, setMonthlyResult] =
    useState<MonthlySummaryDispatchResponse | null>(null);

  // Security & closure modals
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [closePassword, setClosePassword] = useState("");
  const [closeConfirmText, setCloseConfirmText] = useState("");
  const [closingAccount, setClosingAccount] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);

  const [supportModalOpen, setSupportModalOpen] = useState(false);

  const hydrateOverview = useCallback(
    (ov: AccountSettingsOverviewResponse, countryList: CountryOption[]) => {
      setOverview(ov);
      setFirstName(ov.user.first_name);
      setLastName(ov.user.last_name);
      const userCountry = ov.user.country ?? "NG";
      setCountry(userCountry);
      setLocalPhone(
        stripCountryDialPrefix(ov.user.phone_number, userCountry, countryList)
      );
      setEmployerName(ov.user.employer_name ?? "");
      setSalaryCurrency(ov.user.salary_currency || "NGN");
      setMonthlySalaryInput(
        ov.user.monthly_salary_baseline_kobo != null &&
          ov.user.monthly_salary_baseline_kobo > 0
          ? formatKoboForInput(ov.user.monthly_salary_baseline_kobo)
          : ""
      );
      setExpectedSalaryDay(
        ov.user.expected_salary_day !== null &&
          ov.user.expected_salary_day !== undefined
          ? String(ov.user.expected_salary_day)
          : ""
      );
    },
    []
  );

  const loadAll = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      setLoading(true);
      setGlobalError(null);
      try {
        const [ov, pr, fd, fetchedCountries] = await Promise.all([
          fetchSettingsOverview(token, signal),
          fetchNotificationPreferences(token, signal),
          fetchNotificationFeed(token, 40, signal),
          fetchSupportedCountries(signal).catch(() => FALLBACK_COUNTRIES),
        ]);
        if (signal?.aborted) return;
        const resolvedCountries =
          fetchedCountries.length > 0 ? fetchedCountries : FALLBACK_COUNTRIES;
        setCountries(resolvedCountries);
        hydrateOverview(ov, resolvedCountries);
        setPrefs(pr);
        setFeed(fd);
      } catch (err) {
        if (signal?.aborted) return;
        setGlobalError(
          err instanceof ApiError
            ? err.message
            : "Could not load account settings."
        );
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [token, hydrateOverview]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadAll(controller.signal);
    return () => controller.abort();
  }, [loadAll]);

  // If navigated via TopNav bell (?tab=notifications), focus Email Notifications & scroll to section
  useEffect(() => {
    if (searchParams.get("tab") !== "notifications") return;
    setNotifChannelTab("email");
    const timer = window.setTimeout(() => {
      notificationsSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      const next = new URLSearchParams(searchParams);
      next.delete("tab");
      setSearchParams(next, { replace: true });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [searchParams, setSearchParams]);

  const initialLocalPhone = useMemo(
    () =>
      stripCountryDialPrefix(
        overview?.user.phone_number,
        overview?.user.country ?? "NG",
        countries
      ),
    [overview, countries]
  );

  const contactChanged = useMemo(() => {
    if (!overview?.user.profile_completed) return false;
    return (
      country.trim().toUpperCase() !== (overview.user.country ?? "NG") ||
      localPhone.trim() !== initialLocalPhone.trim()
    );
  }, [overview, country, localPhone, initialLocalPhone]);

  const personalDirty = useMemo(() => {
    if (!overview) return false;
    return (
      firstName.trim() !== overview.user.first_name ||
      lastName.trim() !== overview.user.last_name ||
      country.trim().toUpperCase() !== (overview.user.country ?? "NG") ||
      localPhone.trim() !== initialLocalPhone.trim()
    );
  }, [overview, firstName, lastName, country, localPhone, initialLocalPhone]);

  const salaryDirty = useMemo(() => {
    if (!overview) return false;
    const savedSalary =
      overview.user.monthly_salary_baseline_kobo != null &&
      overview.user.monthly_salary_baseline_kobo > 0
        ? formatKoboForInput(overview.user.monthly_salary_baseline_kobo)
        : "";
    const savedDay =
      overview.user.expected_salary_day !== null &&
      overview.user.expected_salary_day !== undefined
        ? String(overview.user.expected_salary_day)
        : "";

    return (
      employerName.trim() !== (overview.user.employer_name ?? "") ||
      salaryCurrency !== (overview.user.salary_currency || "NGN") ||
      monthlySalaryInput.replace(/[₦,\s]/g, "").trim() !== savedSalary ||
      expectedSalaryDay !== savedDay
    );
  }, [
    overview,
    employerName,
    salaryCurrency,
    monthlySalaryInput,
    expectedSalaryDay,
  ]);

  function syncUpdatedOverview(updated: AccountSettingsOverviewResponse) {
    hydrateOverview(updated, countries);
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
  }

  async function handlePhotoSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !token) return;

    setUploadingPhoto(true);
    setGlobalError(null);
    setBannerMessage(null);
    try {
      const dataUrl = await compressPhotoToDataUrl(file);
      const updated = await updateProfileSettings(token, {
        profile_photo_data_url: dataUrl,
      });
      syncUpdatedOverview(updated);
      setBannerMessage("Profile photo updated.");
    } catch (err) {
      setGlobalError(
        err instanceof ApiError
          ? err.message
          : "Could not upload profile photo. Choose a PNG or JPEG image."
      );
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleSavePersonal(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    if (!firstName.trim() || !lastName.trim()) {
      setGlobalError("First name and last name are required.");
      return;
    }
    if (contactChanged && !profileReauthPassword.trim()) {
      setGlobalError(
        "Enter your current password to confirm changing your country or mobile number."
      );
      return;
    }

    setSavingPersonal(true);
    setGlobalError(null);
    setBannerMessage(null);
    try {
      const updated = await updateProfileSettings(token, {
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        country: country.trim().toUpperCase(),
        phone_number: localPhone.trim() || null,
        current_password: contactChanged ? profileReauthPassword : null,
      });
      syncUpdatedOverview(updated);
      setProfileReauthPassword("");
      setBannerMessage("Personal details updated.");
    } catch (err) {
      setGlobalError(
        err instanceof ApiError
          ? err.message
          : "Could not save personal details."
      );
    } finally {
      setSavingPersonal(false);
    }
  }

  async function handleSaveSalarySource(e: FormEvent) {
    e.preventDefault();
    if (!token) return;

    const { kobo: parsedSalaryKobo, error: amountError } =
      parseOptionalNairaToKobo(monthlySalaryInput);
    if (amountError) {
      setGlobalError(amountError);
      return;
    }

    const parsedPayDay = expectedSalaryDay.trim()
      ? Number.parseInt(expectedSalaryDay.trim(), 10)
      : null;

    setSavingSalary(true);
    setGlobalError(null);
    setBannerMessage(null);
    try {
      const updated = await updateProfileSettings(token, {
        employer_name: employerName.trim() || null,
        monthly_salary_baseline_kobo: parsedSalaryKobo,
        salary_currency: salaryCurrency,
        expected_salary_day: parsedPayDay,
      });
      syncUpdatedOverview(updated);
      setBannerMessage("Salary income source saved.");
    } catch (err) {
      setGlobalError(
        err instanceof ApiError
          ? err.message
          : "Could not save salary income source."
      );
    } finally {
      setSavingSalary(false);
    }
  }

  async function handleCopyText(
    value: string | null | undefined,
    kind: "id" | "acct"
  ) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      if (kind === "id") {
        setCopiedId(true);
        window.setTimeout(() => setCopiedId(false), 1800);
      } else {
        setCopiedAcct(true);
        window.setTimeout(() => setCopiedAcct(false), 1800);
      }
    } catch {
      // Ignore clipboard failures
    }
  }

  async function handleToggleEmailPref(
    key: keyof Pick<
      NotificationPreferencesRead,
      | "email_salary_received"
      | "email_disbursement_receipt"
      | "email_failed_transfer_alert"
      | "email_monthly_split_summary"
    >,
    nextValue: boolean
  ) {
    if (!token || !prefs) return;
    const optimistic = { ...prefs, [key]: nextValue };
    setPrefs(optimistic);
    setSavingPrefKey(key);
    setGlobalError(null);
    try {
      const updated = await updateNotificationPreferences(token, {
        email_salary_received: optimistic.email_salary_received,
        email_disbursement_receipt: optimistic.email_disbursement_receipt,
        email_failed_transfer_alert: optimistic.email_failed_transfer_alert,
        email_monthly_split_summary: optimistic.email_monthly_split_summary,
      });
      setPrefs(updated);
      setBannerMessage("Notification preference saved.");
    } catch (err) {
      setPrefs(prefs);
      setGlobalError(
        err instanceof ApiError
          ? err.message
          : "Could not update notification preference."
      );
    } finally {
      setSavingPrefKey(null);
    }
  }

  async function handleSendMonthlySummary() {
    if (!token) return;
    setSendingMonthly(true);
    setGlobalError(null);
    try {
      const res = await sendMonthlySummaryNotification(token);
      setMonthlyResult(res);
      const fd = await fetchNotificationFeed(token, 40);
      setFeed(fd);
    } catch (err) {
      setGlobalError(
        err instanceof ApiError
          ? err.message
          : "Could not send monthly split summary."
      );
    } finally {
      setSendingMonthly(false);
    }
  }

  async function handleMarkAllRead() {
    if (!token) return;
    try {
      await markNotificationsAsRead(token);
      const fd = await fetchNotificationFeed(token, 40);
      setFeed(fd);
    } catch {
      // Ignore read errors
    }
  }

  async function handleChangePasswordSubmit(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setPasswordError(null);
    setChangingPassword(true);
    try {
      const res = await changeAccountPassword(token, {
        current_password: currentPassword,
        new_password: newPassword,
        confirm_password: confirmPassword,
      });
      setPasswordModalOpen(false);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setBannerMessage(res.message);
      await loadAll();
    } catch (err) {
      setPasswordError(
        err instanceof ApiError ? err.message : "Could not rotate password."
      );
    } finally {
      setChangingPassword(false);
    }
  }

  async function handleCloseAccountSubmit(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setCloseError(null);
    setClosingAccount(true);
    try {
      const res = await closeCustomerAccount(token, {
        current_password: closePassword,
        confirmation_text: closeConfirmText,
      });
      clearSession();
      navigate("/login", { replace: true, state: { notice: res.message } });
    } catch (err) {
      setCloseError(
        err instanceof ApiError ? err.message : "Unable to close account."
      );
      setClosingAccount(false);
    }
  }

  const userProfile = overview?.user;
  const fullName = userProfile
    ? `${userProfile.first_name} ${userProfile.last_name}`.trim()
    : authUser
      ? `${authUser.first_name} ${authUser.last_name}`.trim()
      : "PaySplit User";
  const initials =
    fullName
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s.charAt(0).toUpperCase())
      .join("") || "U";
  const friendlyAccountId = userProfile
    ? `USER${userProfile.id.replace(/-/g, "").slice(0, 8).toUpperCase()}`
    : "—";
  const kycTierLabel =
    overview?.kyc.status === "approved"
      ? "Tier 2"
      : userProfile?.profile_completed
        ? "Tier 1"
        : "Unverified";
  const salaryAcct = overview?.salary_account;
  const sidebarWallets = overview?.wallets ?? [];
  const unreadCount = feed?.unread_count ?? 0;

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#101828] font-sans">
      <AppTopNav
        profileAccount={salaryAcct ?? undefined}
        kycUnlocked={overview?.onboarding.restricted_actions_unlocked}
      />

      <main className="mx-auto max-w-[1200px] px-4 py-6 sm:px-8 sm:py-7">
        {/* Page Header */}
        <header>
          <h1 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[24px]">
            Profile &amp; Setting
          </h1>
          <nav
            aria-label="Breadcrumb"
            className="mt-1 flex items-center gap-1.5 text-[12.5px]"
          >
            <Link
              to="/dashboard"
              className="font-medium text-[#249AF3] no-underline hover:underline"
            >
              Dashboard
            </Link>
            <span className="text-[#98A2B3]">/</span>
            <span className="text-[#667085]">Profile &amp; Setting</span>
          </nav>
        </header>

        {bannerMessage && (
          <div
            role="status"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#ABEFC6] bg-[#ECFDF3] px-4 py-3 text-[13px] text-[#067647]"
          >
            <span>{bannerMessage}</span>
            <button
              type="button"
              onClick={() => setBannerMessage(null)}
              className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-semibold text-[#067647] hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {globalError && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#FECDCA] bg-[#FEF3F2] px-4 py-3 text-[13px] text-[#B42318]"
          >
            <span>{globalError}</span>
            <button
              type="button"
              onClick={() => setGlobalError(null)}
              className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-semibold text-[#B42318] hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Outer Container Card */}
        <div className="mt-5 rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.03)] sm:p-5">
          {loading ? (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-[310px_minmax(0,1fr)] xl:grid-cols-[330px_minmax(0,1fr)]">
              <div className="space-y-4">
                <div className="h-[210px] animate-pulse rounded-[16px] bg-[#F2F4F7]" />
                <div className="h-[220px] animate-pulse rounded-[16px] bg-[#F2F4F7]" />
              </div>
              <div className="h-[580px] animate-pulse rounded-[16px] bg-[#F2F4F7]" />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-[310px_minmax(0,1fr)] xl:grid-cols-[330px_minmax(0,1fr)]">
              {/* LEFT SIDEBAR */}
              <aside className="space-y-4">
                {/* 1. Profile Summary Card */}
                <section
                  aria-label="Profile identity summary"
                  style={{
                    background:
                      "linear-gradient(180deg, #EAF4FF 0%, #FFFFFF 52%)",
                  }}
                  className="rounded-[16px] border border-[#EAECF0] p-4"
                >
                  <div className="flex items-center gap-3.5">
                    {userProfile?.profile_photo_data_url ? (
                      <img
                        src={userProfile.profile_photo_data_url}
                        alt={fullName}
                        className="h-14 w-14 shrink-0 rounded-full border border-[#FFFFFF] object-cover shadow-xs"
                      />
                    ) : (
                      <span className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full border-2 border-[#FFFFFF] bg-[#0D283A] text-[18px] font-semibold text-[#FFFFFF] shadow-xs">
                        {initials}
                      </span>
                    )}

                    <div className="min-w-0">
                      <h2 className="m-0 truncate text-[16px] font-semibold text-[#101828]">
                        {fullName}
                      </h2>
                      <p className="m-0 mt-0.5 text-[12.5px] text-[#667085]">
                        {kycTierLabel}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 space-y-2 text-[12.5px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#667085]">Account ID:</span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-[#101828]">
                          {friendlyAccountId}
                        </span>
                        <button
                          type="button"
                          aria-label="Copy Account ID"
                          onClick={() => void handleCopyText(friendlyAccountId, "id")}
                          className="inline-flex cursor-pointer items-center justify-center border-0 bg-transparent p-0.5 text-[#101828] hover:text-[#249AF3]"
                        >
                          <CopyIcon copied={copiedId} />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#667085]">Member since:</span>
                      <span className="font-medium text-[#101828]">
                        {formatMemberSince(userProfile?.created_at)}
                      </span>
                    </div>
                  </div>

                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => void handlePhotoSelected(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploadingPhoto}
                    onClick={() => photoInputRef.current?.click()}
                    className="mt-4 inline-flex h-[40px] w-full cursor-pointer items-center justify-center rounded-[10px] border border-[#249AF3]/60 bg-[#FFFFFF]/80 px-4 text-[13px] font-medium text-[#249AF3] transition-colors hover:bg-[#F0F9FF] disabled:opacity-60"
                  >
                    {uploadingPhoto ? "Uploading photo..." : "Change profile photo"}
                  </button>
                </section>

                {/* 2. Account Details + Wallets + Help Container */}
                <div className="space-y-5 rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4">
                  {/* Account Details */}
                  <section aria-label="Salary account details">
                    <h2 className="m-0 text-[14px] font-medium text-[#101828]">
                      Account Details
                    </h2>

                    {salaryAcct ? (
                      <div className="mt-3 rounded-[12px] border border-[#EAECF0] bg-[#FAFAFB] p-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11.5px] text-[#667085]">
                            Account Number:
                          </span>
                          <button
                            type="button"
                            aria-label="Copy salary account number"
                            onClick={() =>
                              void handleCopyText(salaryAcct.account_number, "acct")
                            }
                            className="inline-flex cursor-pointer items-center justify-center border-0 bg-transparent p-0.5 text-[#101828] hover:text-[#249AF3]"
                          >
                            <CopyIcon copied={copiedAcct} />
                          </button>
                        </div>

                        <p className="m-0 mt-1 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums sm:text-[24px]">
                          {salaryAcct.account_number}
                        </p>

                        <div className="mt-3 space-y-2 text-[12px]">
                          <div>
                            <p className="m-0 text-[#667085]">Account Name</p>
                            <p className="m-0 mt-0.5 font-medium text-[#101828]">
                              {salaryAcct.account_name}
                            </p>
                          </div>
                          <div>
                            <p className="m-0 text-[#667085]">Bank Name</p>
                            <p className="m-0 mt-0.5 font-medium text-[#101828]">
                              {salaryAcct.bank_name} / PaySplit
                            </p>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3 rounded-[12px] border border-dashed border-[#D0D5DD] bg-[#FAFAFB] p-3.5 text-[12.5px] text-[#667085]">
                        <p className="m-0">
                          Your dedicated salary collection account is not
                          provisioned yet.
                        </p>
                        <Link
                          to="/salary-account"
                          className="mt-2 inline-block font-medium text-[#249AF3] no-underline hover:underline"
                        >
                          Open Salary Account →
                        </Link>
                      </div>
                    )}
                  </section>

                  {/* Wallets Mini List */}
                  <section aria-label="Purpose wallets">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="m-0 text-[14px] font-medium text-[#101828]">
                        Wallets
                      </h2>
                      {sidebarWallets.length > 0 && (
                        <Link
                          to="/destinations"
                          className="text-[12px] font-medium text-[#249AF3] no-underline hover:underline"
                        >
                          View all
                        </Link>
                      )}
                    </div>

                    {sidebarWallets.length === 0 ? (
                      <div className="mt-3 rounded-[12px] border border-dashed border-[#D0D5DD] bg-[#FAFAFB] p-3.5 text-center text-[12.5px] text-[#667085]">
                        <p className="m-0">No wallets created yet.</p>
                        <Link
                          to="/wallets/new"
                          className="mt-1.5 inline-block font-medium text-[#249AF3] no-underline hover:underline"
                        >
                          + Create Wallet
                        </Link>
                      </div>
                    ) : (
                      <div className="mt-3 space-y-2.5">
                        {sidebarWallets.slice(0, 4).map((wallet, idx) => {
                          const theme = resolveSidebarWalletTheme(wallet, idx);
                          return (
                            <Link
                              key={wallet.id}
                              to={`/wallets/${wallet.id}`}
                              style={{ background: theme.gradientBg }}
                              className={`flex items-center justify-between gap-2.5 rounded-[14px] border p-3 no-underline transition hover:shadow-xs ${theme.borderClass}`}
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <span
                                  className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] text-[#FFFFFF] ${theme.iconBgClass}`}
                                >
                                  <WalletMiniGlyph category={wallet.category} />
                                </span>
                                <div className="min-w-0">
                                  <p className="m-0 truncate text-[13px] font-semibold text-[#101828]">
                                    {wallet.name}
                                  </p>
                                  <p className="m-0 mt-0.5 text-[11px] text-[#667085]">
                                    {wallet.category === "Travel"
                                      ? "Vacation"
                                      : wallet.category}
                                  </p>
                                </div>
                              </div>

                              <div className="flex shrink-0 items-center gap-1.5 text-[13.5px] font-semibold text-[#101828] tabular-nums">
                                <span>
                                  {formatWholeOrKoboNaira(
                                    wallet.available_balance_kobo,
                                    wallet.formatted_available_balance
                                  )}
                                </span>
                                <svg
                                  width="14"
                                  height="14"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="#667085"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  aria-hidden="true"
                                >
                                  <polyline points="9 18 15 12 9 6" />
                                </svg>
                              </div>
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {/* Here to help */}
                  <section aria-label="Customer support">
                    <h2 className="m-0 text-[14px] font-medium text-[#101828]">
                      Here to help
                    </h2>
                    <div className="mt-3 rounded-[14px] border border-[#EAECF0] bg-[#FAFAFB]/70 p-3.5">
                      <p className="m-0 text-[12.5px] leading-relaxed text-[#667085]">
                        Questions about your account? Our support team is
                        available around the clock.
                      </p>
                      <button
                        type="button"
                        onClick={() => setSupportModalOpen(true)}
                        className="mt-2.5 inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[12.5px] font-medium text-[#249AF3] hover:underline"
                      >
                        <span>Contact support</span>
                        <span aria-hidden="true">→</span>
                      </button>
                    </div>
                  </section>
                </div>
              </aside>

              {/* RIGHT MAIN COLUMN */}
              <div className="min-w-0 space-y-6 rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 sm:p-6">
                {/* 1. Personal details */}
                <section aria-labelledby="personal-details-heading">
                  <h2
                    id="personal-details-heading"
                    className="m-0 mb-3 text-[15.5px] font-medium text-[#101828]"
                  >
                    Personal details
                  </h2>

                  <form
                    onSubmit={(e) => void handleSavePersonal(e)}
                    className="rounded-[14px] border border-[#EAECF0] bg-[#FFFFFF] p-4 sm:p-5"
                  >
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="set-first-name"
                          className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                        >
                          First name
                        </label>
                        <input
                          id="set-first-name"
                          type="text"
                          required
                          maxLength={100}
                          value={firstName}
                          onChange={(e) => setFirstName(e.target.value)}
                          className="h-[44px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 text-[13.5px] text-[#344054] transition-colors focus:border-[#249AF3] focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="set-last-name"
                          className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                        >
                          Last name
                        </label>
                        <input
                          id="set-last-name"
                          type="text"
                          required
                          maxLength={100}
                          value={lastName}
                          onChange={(e) => setLastName(e.target.value)}
                          className="h-[44px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 text-[13.5px] text-[#344054] transition-colors focus:border-[#249AF3] focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="set-email"
                          className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                        >
                          Email address
                        </label>
                        <input
                          id="set-email"
                          type="email"
                          readOnly
                          value={userProfile?.email ?? ""}
                          className="h-[44px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FAFAFB]/70 px-3.5 text-[13.5px] text-[#667085] focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="set-phone"
                          className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                        >
                          Phone Number
                        </label>
                        <div className="flex h-[44px] w-full items-center overflow-hidden rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] focus-within:border-[#249AF3]">
                          <div className="relative flex h-full shrink-0 items-center border-r border-[#EAECF0]">
                            <select
                              aria-label="Country dial code"
                              value={country}
                              onChange={(e) => setCountry(e.target.value)}
                              className="h-full cursor-pointer appearance-none bg-transparent pl-3 pr-7 text-[13px] font-medium text-[#344054] focus:outline-none"
                            >
                              {countries.map((c) => (
                                <option key={c.code} value={c.code}>
                                  {c.dial_code}
                                </option>
                              ))}
                            </select>
                            <svg
                              width="13"
                              height="13"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="#667085"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                              className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"
                            >
                              <polyline points="6 9 12 15 18 9" />
                            </svg>
                          </div>
                          <input
                            id="set-phone"
                            type="tel"
                            maxLength={24}
                            value={localPhone}
                            onChange={(e) => setLocalPhone(e.target.value)}
                            placeholder="803 123 4567"
                            className="h-full min-w-0 flex-1 border-0 bg-transparent px-3.5 text-[13.5px] text-[#344054] placeholder:text-[#98A2B3] focus:outline-none"
                          />
                        </div>
                      </div>
                    </div>

                    {personalDirty && (
                      <div className="mt-4 flex flex-col gap-3 border-t border-[#F2F4F7] pt-4 sm:flex-row sm:items-end sm:justify-between">
                        {contactChanged ? (
                          <div className="flex-1 max-w-[320px]">
                            <label
                              htmlFor="set-reauth-pw"
                              className="mb-1 block text-[12px] font-medium text-[#B54708]"
                            >
                              Current password required to update phone/country
                            </label>
                            <input
                              id="set-reauth-pw"
                              type="password"
                              value={profileReauthPassword}
                              onChange={(e) =>
                                setProfileReauthPassword(e.target.value)
                              }
                              placeholder="Enter current password"
                              className="h-[38px] w-full rounded-[9px] border border-[#FEDF89] bg-[#FFFAEB] px-3 text-[13px] text-[#101828] focus:border-[#249AF3] focus:outline-none"
                            />
                          </div>
                        ) : (
                          <span className="text-[12px] text-[#667085]">
                            Unsaved personal changes
                          </span>
                        )}

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={savingPersonal}
                            onClick={() => {
                              if (overview) {
                                hydrateOverview(overview, countries);
                              }
                              setProfileReauthPassword("");
                            }}
                            className="inline-flex h-[38px] cursor-pointer items-center rounded-[9px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 text-[13px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
                          >
                            Reset
                          </button>
                          <button
                            type="submit"
                            disabled={savingPersonal}
                            className="inline-flex h-[38px] cursor-pointer items-center rounded-[9px] border-0 bg-[#249AF3] px-4 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#198CE6] disabled:opacity-60"
                          >
                            {savingPersonal ? "Saving..." : "Save changes"}
                          </button>
                        </div>
                      </div>
                    )}
                  </form>
                </section>

                {/* 2. Salary Income Source */}
                <section aria-labelledby="salary-source-heading">
                  <h2
                    id="salary-source-heading"
                    className="m-0 mb-3 text-[15.5px] font-medium text-[#101828]"
                  >
                    Salary Income Source
                  </h2>

                  <form
                    onSubmit={(e) => void handleSaveSalarySource(e)}
                    className="space-y-4 rounded-[14px] border border-[#EAECF0] bg-[#FFFFFF] p-4 sm:p-5"
                  >
                    <div>
                      <label
                        htmlFor="set-employer"
                        className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                      >
                        Employer
                      </label>
                      <input
                        id="set-employer"
                        type="text"
                        maxLength={120}
                        value={employerName}
                        onChange={(e) => setEmployerName(e.target.value)}
                        placeholder="e.g Talent Nation"
                        className="h-[44px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 text-[13.5px] text-[#344054] placeholder:text-[#98A2B3] transition-colors focus:border-[#249AF3] focus:outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="set-monthly-salary"
                          className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                        >
                          Monthly Salary Amount
                        </label>
                        <div className="flex h-[44px] w-full items-center overflow-hidden rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] focus-within:border-[#249AF3]">
                          <div className="relative flex h-full shrink-0 items-center border-r border-[#EAECF0]">
                            <select
                              aria-label="Salary currency"
                              value={salaryCurrency}
                              onChange={(e) => setSalaryCurrency(e.target.value)}
                              className="h-full cursor-pointer appearance-none bg-transparent pl-3 pr-7 text-[13px] font-medium text-[#344054] focus:outline-none"
                            >
                              {CURRENCY_OPTIONS.map((curr) => (
                                <option key={curr} value={curr}>
                                  {curr}
                                </option>
                              ))}
                            </select>
                            <svg
                              width="13"
                              height="13"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="#667085"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                              className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"
                            >
                              <polyline points="6 9 12 15 18 9" />
                            </svg>
                          </div>

                          <input
                            id="set-monthly-salary"
                            type="text"
                            inputMode="decimal"
                            value={monthlySalaryInput}
                            onChange={(e) => setMonthlySalaryInput(e.target.value)}
                            placeholder="e.g ₦850,000"
                            className="h-full min-w-0 flex-1 border-0 bg-transparent px-3.5 text-[13.5px] text-[#344054] placeholder:text-[#98A2B3] focus:outline-none tabular-nums"
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="set-payday"
                          className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                        >
                          Expected Payday Day of Month
                        </label>
                        <div className="relative">
                          <select
                            id="set-payday"
                            value={expectedSalaryDay}
                            onChange={(e) =>
                              setExpectedSalaryDay(e.target.value)
                            }
                            className="h-[44px] w-full cursor-pointer appearance-none rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] pl-3.5 pr-10 text-[13.5px] text-[#344054] transition-colors focus:border-[#249AF3] focus:outline-none"
                          >
                            <option value="">Not configured</option>
                            {Array.from({ length: 31 }, (_, i) => i + 1).map(
                              (day) => (
                                <option key={day} value={String(day)}>
                                  {formatOrdinalDay(day)}
                                </option>
                              )
                            )}
                          </select>
                          <svg
                            width="15"
                            height="15"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="#667085"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                            className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2"
                          >
                            <polyline points="6 9 12 15 18 9" />
                          </svg>
                        </div>
                      </div>
                    </div>

                    {salaryDirty && (
                      <div className="flex items-center justify-end gap-2 border-t border-[#F2F4F7] pt-3.5">
                        <button
                          type="submit"
                          disabled={savingSalary}
                          className="inline-flex h-[38px] cursor-pointer items-center rounded-[9px] border-0 bg-[#249AF3] px-4 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#198CE6] disabled:opacity-60"
                        >
                          {savingSalary ? "Saving..." : "Save salary source"}
                        </button>
                      </div>
                    )}
                  </form>
                </section>

                {/* 3. Notifications */}
                <section
                  ref={notificationsSectionRef}
                  aria-labelledby="notifications-heading"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h2
                      id="notifications-heading"
                      className="m-0 text-[15.5px] font-medium text-[#101828]"
                    >
                      Notifications
                    </h2>
                    <button
                      type="button"
                      onClick={() => setInboxModalOpen(true)}
                      className="inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-[12.5px] font-medium text-[#249AF3] hover:underline"
                    >
                      <span>Notification inbox</span>
                      {unreadCount > 0 && (
                        <span className="inline-flex rounded-full bg-[#EFF8FF] px-2 py-0.5 text-[11px] font-semibold text-[#249AF3]">
                          {unreadCount}
                        </span>
                      )}
                    </button>
                  </div>

                  <div className="rounded-[14px] border border-[#EAECF0] bg-[#FFFFFF] p-4 sm:p-5">
                    <div
                      role="tablist"
                      aria-label="Notification channel tabs"
                      className="inline-flex max-w-full flex-wrap items-center rounded-[10px] border border-[#EAECF0] bg-[#FAFAFB] p-[3px]"
                    >
                      {(
                        [
                          { key: "push", label: "Push Notifications" },
                          { key: "sms", label: "SMS Alerts" },
                          { key: "email", label: "Email Notifications" },
                        ] as const
                      ).map((tab) => {
                        const isActive = notifChannelTab === tab.key;
                        return (
                          <button
                            key={tab.key}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            onClick={() => setNotifChannelTab(tab.key)}
                            className={[
                              "cursor-pointer rounded-[7px] px-3 py-1.5 text-[12.5px] whitespace-nowrap transition-all",
                              isActive
                                ? "border border-[#EAECF0] bg-[#FFFFFF] font-medium text-[#249AF3] shadow-[0_1px_2px_rgba(16,24,40,0.06)]"
                                : "border border-transparent bg-transparent text-[#667085] hover:text-[#101828]",
                            ].join(" ")}
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>

                    {notifChannelTab === "email" && prefs ? (
                      <div className="mt-4 divide-y divide-[#F2F4F7]">
                        <div className="flex items-center justify-between gap-4 py-3 first:pt-1 last:pb-1">
                          <label
                            htmlFor="pref-email-salary"
                            className="text-[13.5px] text-[#344054]"
                          >
                            Notify me when salary hits my collection account
                          </label>
                          <BlueSwitch
                            id="pref-email-salary"
                            label="Salary deposit email notifications"
                            checked={prefs.email_salary_received}
                            disabled={savingPrefKey === "email_salary_received"}
                            onToggle={(next) =>
                              void handleToggleEmailPref(
                                "email_salary_received",
                                next
                              )
                            }
                          />
                        </div>

                        <div className="flex items-center justify-between gap-4 py-3">
                          <label
                            htmlFor="pref-email-receipt"
                            className="text-[13.5px] text-[#344054]"
                          >
                            Send disbursement receipts for wallet &amp;
                            beneficiary splits
                          </label>
                          <BlueSwitch
                            id="pref-email-receipt"
                            label="Disbursement receipt email notifications"
                            checked={prefs.email_disbursement_receipt}
                            disabled={
                              savingPrefKey === "email_disbursement_receipt"
                            }
                            onToggle={(next) =>
                              void handleToggleEmailPref(
                                "email_disbursement_receipt",
                                next
                              )
                            }
                          />
                        </div>

                        <div className="flex items-center justify-between gap-4 py-3">
                          <label
                            htmlFor="pref-email-failed"
                            className="text-[13.5px] text-[#344054]"
                          >
                            Alert me immediately if an outbound transfer fails
                          </label>
                          <BlueSwitch
                            id="pref-email-failed"
                            label="Failed transfer email alerts"
                            checked={prefs.email_failed_transfer_alert}
                            disabled={
                              savingPrefKey === "email_failed_transfer_alert"
                            }
                            onToggle={(next) =>
                              void handleToggleEmailPref(
                                "email_failed_transfer_alert",
                                next
                              )
                            }
                          />
                        </div>

                        <div className="flex items-center justify-between gap-4 py-3 last:pb-1">
                          <label
                            htmlFor="pref-email-monthly"
                            className="text-[13.5px] text-[#344054]"
                          >
                            Send monthly consolidated salary &amp; split summary
                          </label>
                          <BlueSwitch
                            id="pref-email-monthly"
                            label="Monthly split summary emails"
                            checked={prefs.email_monthly_split_summary}
                            disabled={
                              savingPrefKey === "email_monthly_split_summary"
                            }
                            onToggle={(next) =>
                              void handleToggleEmailPref(
                                "email_monthly_split_summary",
                                next
                              )
                            }
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="mt-4 divide-y divide-[#F2F4F7]">
                        {(
                          [
                            {
                              id: `${notifChannelTab}-salary`,
                              label:
                                "Notify me when salary arrives and split rules execute",
                              checked: prefs?.email_salary_received ?? true,
                              prefKey: "email_salary_received" as const,
                            },
                            {
                              id: `${notifChannelTab}-disburse`,
                              label:
                                "Wallet allocations and beneficiary transfer confirmations",
                              checked: prefs?.email_disbursement_receipt ?? true,
                              prefKey: "email_disbursement_receipt" as const,
                            },
                            {
                              id: `${notifChannelTab}-failed`,
                              label:
                                "Failed payout retries and account hold updates",
                              checked: prefs?.email_failed_transfer_alert ?? true,
                              prefKey: "email_failed_transfer_alert" as const,
                            },
                            {
                              id: `${notifChannelTab}-security`,
                              label:
                                "Security alerts & mandatory KYC verification updates",
                              checked: false,
                              prefKey: null,
                            },
                          ] as const
                        ).map((row) => (
                          <div
                            key={row.id}
                            className="flex items-center justify-between gap-4 py-3 first:pt-1 last:pb-1"
                          >
                            <label
                              htmlFor={row.id}
                              className="text-[13.5px] text-[#344054]"
                            >
                              {row.label}
                            </label>
                            <BlueSwitch
                              id={row.id}
                              label={row.label}
                              checked={
                                row.prefKey ? row.checked : Boolean(prefs?.in_app_enabled)
                              }
                              disabled={
                                !row.prefKey || savingPrefKey === row.prefKey
                              }
                              onToggle={(next) => {
                                if (row.prefKey) {
                                  void handleToggleEmailPref(row.prefKey, next);
                                }
                              }}
                            />
                          </div>
                        ))}
                        <p className="m-0 pt-3 text-[12px] text-[#667085]">
                          {notifChannelTab === "push"
                            ? "In-app & email delivery are active; mobile push syncs with your email alert settings."
                            : "Carrier SMS alerts require a verified mobile gateway; email & in-app alerts remain active."}
                        </p>
                      </div>
                    )}
                  </div>
                </section>

                {/* 4. Security */}
                <section aria-labelledby="security-heading">
                  <h2
                    id="security-heading"
                    className="m-0 mb-3 text-[15.5px] font-medium text-[#101828]"
                  >
                    Security
                  </h2>

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#EAECF0] bg-[#FFFFFF] px-4 py-4 sm:px-5">
                    <div>
                      <p className="m-0 text-[14px] font-medium text-[#101828]">
                        Password
                      </p>
                      <p className="m-0 mt-0.5 text-[12.5px] text-[#667085]">
                        Last updated{" "}
                        {formatDotDate(
                          userProfile?.password_updated_at ??
                            userProfile?.created_at
                        )}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setPasswordError(null);
                        setPasswordModalOpen(true);
                      }}
                      className="inline-flex h-[38px] cursor-pointer items-center justify-center rounded-[10px] border border-[#249AF3]/60 bg-[#FFFFFF] px-4 text-[13px] font-medium text-[#249AF3] transition-colors hover:bg-[#F0F9FF]"
                    >
                      Change password
                    </button>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 px-1 text-[12px] text-[#667085]">
                    <span>
                      Need to deactivate your PaySplit profile permanently?
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setCloseError(null);
                        setCloseModalOpen(true);
                      }}
                      className="cursor-pointer border-0 bg-transparent p-0 text-[12px] font-medium text-[#B42318] hover:underline"
                    >
                      Close account →
                    </button>
                  </div>
                </section>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Change Password Modal */}
      <DestinationModalShell
        open={passwordModalOpen}
        title="Change Password"
        subtitle="Enter your current password to set a new strong password"
        closeLabel="Close change password modal"
        busy={changingPassword}
        onClose={() => setPasswordModalOpen(false)}
      >
        <form onSubmit={(e) => void handleChangePasswordSubmit(e)} className="space-y-4">
          {passwordError && (
            <div
              role="alert"
              className="rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-[13px] text-[#991B1B]"
            >
              {passwordError}
            </div>
          )}

          <div>
            <label
              htmlFor="modal-curr-pw"
              className="mb-1.5 block text-[13px] font-medium text-[#344054]"
            >
              Current Password *
            </label>
            <input
              id="modal-curr-pw"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="h-[44px] w-full rounded-[12px] border border-[#EAECF0] px-3.5 text-[14px] text-[#101828] focus:border-[#249AF3] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="modal-new-pw"
              className="mb-1.5 block text-[13px] font-medium text-[#344054]"
            >
              New Password *
            </label>
            <input
              id="modal-new-pw"
              type="password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="h-[44px] w-full rounded-[12px] border border-[#EAECF0] px-3.5 text-[14px] text-[#101828] focus:border-[#249AF3] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="modal-confirm-pw"
              className="mb-1.5 block text-[13px] font-medium text-[#344054]"
            >
              Confirm New Password *
            </label>
            <input
              id="modal-confirm-pw"
              type="password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="h-[44px] w-full rounded-[12px] border border-[#EAECF0] px-3.5 text-[14px] text-[#101828] focus:border-[#249AF3] focus:outline-none"
            />
          </div>

          <div className="mt-5 grid grid-cols-1 gap-3 border-t border-[#F2F4F7] pt-5 sm:grid-cols-2">
            <button
              type="button"
              disabled={changingPassword}
              onClick={() => setPasswordModalOpen(false)}
              className="inline-flex h-[44px] w-full cursor-pointer items-center justify-center rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] text-[14px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={changingPassword}
              className="inline-flex h-[44px] w-full cursor-pointer items-center justify-center rounded-[12px] border-0 bg-[#249AF3] text-[14px] font-medium text-[#FFFFFF] hover:bg-[#198CE6] disabled:opacity-60"
            >
              {changingPassword ? "Updating..." : "Update Password"}
            </button>
          </div>
        </form>
      </DestinationModalShell>

      {/* Notification Inbox Modal */}
      <DestinationModalShell
        open={inboxModalOpen}
        title="Notification Inbox"
        subtitle="Audit trail of salary deposits, payouts, and security alerts"
        closeLabel="Close notification inbox modal"
        onClose={() => setInboxModalOpen(false)}
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={sendingMonthly}
              onClick={() => void handleSendMonthlySummary()}
              className="inline-flex h-[36px] cursor-pointer items-center rounded-[9px] border border-[#EAECF0] bg-[#FFFFFF] px-3 text-[12.5px] font-medium text-[#344054] hover:bg-[#F9FAFB] disabled:opacity-60"
            >
              {sendingMonthly
                ? "Generating..."
                : "Send Monthly Summary Now"}
            </button>

            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-medium text-[#249AF3] hover:underline"
              >
                Mark all read ({unreadCount})
              </button>
            )}
          </div>

          {monthlyResult && (
            <div className="rounded-[12px] border border-[#BAE6FD] bg-[#F0F9FF] px-3.5 py-2.5 text-[12.5px] text-[#075985]">
              Dispatched {monthlyResult.period_label} summary (
              {monthlyResult.formatted_salary_received} salary,{" "}
              {monthlyResult.successful_split_runs} split run(s)).
            </div>
          )}

          {!feed || feed.notifications.length === 0 ? (
            <div className="rounded-[12px] border border-dashed border-[#D0D5DD] px-4 py-8 text-center text-[13px] text-[#667085]">
              No notifications recorded yet.
            </div>
          ) : (
            <div className="max-h-[340px] space-y-2.5 overflow-y-auto pr-1">
              {feed.notifications.map((ev) => (
                <div
                  key={ev.id}
                  className={[
                    "rounded-[12px] border p-3.5",
                    ev.is_read
                      ? "border-[#EAECF0] bg-[#FFFFFF]"
                      : "border-[#BAE6FD] bg-[#F0F9FF]/50",
                  ].join(" ")}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="m-0 text-[13.5px] font-semibold text-[#101828]">
                      {ev.title}
                    </p>
                    <span className="shrink-0 text-[11px] text-[#667085]">
                      {formatDotDate(ev.created_at)}
                    </span>
                  </div>
                  <p className="m-0 mt-1 text-[12.5px] leading-relaxed text-[#475467]">
                    {ev.summary}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </DestinationModalShell>

      {/* Account Closure Modal (FR-25) */}
      <DestinationModalShell
        open={closeModalOpen}
        title="Close PaySplit Account"
        subtitle="Balances must be ₦0.00 before closing; historical statements remain preserved"
        closeLabel="Close account closure modal"
        busy={closingAccount}
        onClose={() => setCloseModalOpen(false)}
      >
        <form onSubmit={(e) => void handleCloseAccountSubmit(e)} className="space-y-4">
          {overview && !overview.can_close_account && (
            <div className="rounded-[12px] border border-[#FEDF89] bg-[#FFFAEB] px-4 py-3 text-[13px] text-[#B54708]">
              {overview.close_account_blocked_reason}
            </div>
          )}

          {closeError && (
            <div
              role="alert"
              className="rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-[13px] text-[#991B1B]"
            >
              {closeError}
            </div>
          )}

          <ul className="m-0 list-disc space-y-1 pl-5 text-[12.5px] text-[#475467]">
            {(overview?.closure_policy_notes ?? []).map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>

          <div>
            <label
              htmlFor="modal-close-pw"
              className="mb-1.5 block text-[13px] font-medium text-[#344054]"
            >
              Current Password *
            </label>
            <input
              id="modal-close-pw"
              type="password"
              required
              value={closePassword}
              onChange={(e) => setClosePassword(e.target.value)}
              className="h-[44px] w-full rounded-[12px] border border-[#EAECF0] px-3.5 text-[14px] text-[#101828] focus:border-[#249AF3] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="modal-close-confirm"
              className="mb-1.5 block text-[13px] font-medium text-[#344054]"
            >
              Type &quot;CLOSE ACCOUNT&quot; to confirm *
            </label>
            <input
              id="modal-close-confirm"
              type="text"
              required
              placeholder="CLOSE ACCOUNT"
              value={closeConfirmText}
              onChange={(e) => setCloseConfirmText(e.target.value)}
              className="h-[44px] w-full rounded-[12px] border border-[#EAECF0] px-3.5 text-[14px] text-[#101828] focus:border-[#249AF3] focus:outline-none"
            />
          </div>

          <div className="mt-5 grid grid-cols-1 gap-3 border-t border-[#F2F4F7] pt-5 sm:grid-cols-2">
            <button
              type="button"
              disabled={closingAccount}
              onClick={() => setCloseModalOpen(false)}
              className="inline-flex h-[44px] w-full cursor-pointer items-center justify-center rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] text-[14px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={closingAccount}
              className="inline-flex h-[44px] w-full cursor-pointer items-center justify-center rounded-[12px] border-0 bg-[#F04438] text-[14px] font-medium text-[#FFFFFF] hover:bg-[#D92D20] disabled:opacity-60"
            >
              {closingAccount ? "Closing..." : "Confirm Close Account"}
            </button>
          </div>
        </form>
      </DestinationModalShell>

      {/* Support Modal */}
      <DestinationModalShell
        open={supportModalOpen}
        title="Contact PaySplit Support"
        subtitle="24/7 customer operations desk for salary routing & security inquiries"
        closeLabel="Close support modal"
        onClose={() => setSupportModalOpen(false)}
      >
        <div className="space-y-3 text-center text-[13.5px] text-[#475467]">
          <p className="m-0">
            Include your Account ID{" "}
            <strong className="font-semibold text-[#101828]">
              {friendlyAccountId}
            </strong>{" "}
            when reaching out so we can assist immediately:
          </p>
          <div className="rounded-[12px] border border-[#EAECF0] bg-[#FAFAFB] p-4 font-medium text-[#101828]">
            support@paysplit.ng • +234 800 729 7754
          </div>
          <button
            type="button"
            onClick={() => setSupportModalOpen(false)}
            className="mt-2 inline-flex h-[42px] w-full cursor-pointer items-center justify-center rounded-[12px] border-0 bg-[#249AF3] text-[14px] font-medium text-[#FFFFFF] hover:bg-[#198CE6]"
          >
            Done
          </button>
        </div>
      </DestinationModalShell>
    </div>
  );
}
