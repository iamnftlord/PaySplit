import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  downloadStatementExport,
  fetchDashboardSummary,
  type DashboardSummaryResponse,
  type TransactionSummaryRead,
} from "../api/reporting";
import {
  fetchSalaryAccount,
  provisionSalaryAccount,
  type SalaryAccountDetailResponse,
} from "../api/salary";
import { AppTopNav } from "../components/AppTopNav";
import { RunNowModal } from "../components/RunNowModal";
import { CashFlowChart } from "../components/dashboard/CashFlowChart";
import { SalaryPartitionDonut } from "../components/dashboard/SalaryPartitionDonut";
import { useAuth } from "../context/AuthContext";
import { WALLET_CATEGORY_STYLE } from "../utils/wallet";

type ActivityTab = "all" | "wallets" | "beneficiaries";

interface HeroNotice {
  id: string;
  text: string;
  actionTo: string;
}

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good Morning";
  if (hour < 17) return "Good Afternoon";
  return "Good Evening";
}

function getOrdinalSuffix(day: number): string {
  if (day >= 11 && day <= 13) return "th";
  switch (day % 10) {
    case 1:
      return "st";
    case 2:
      return "nd";
    case 3:
      return "rd";
    default:
      return "th";
  }
}

function formatHeroDate(now: Date): string {
  const weekday = now.toLocaleDateString("en-NG", { weekday: "long" });
  const month = now.toLocaleDateString("en-NG", { month: "long" });
  const day = now.getDate();
  const year = now.getFullYear();
  return `${weekday}, ${month} ${day}${getOrdinalSuffix(day)}, ${year}`;
}

function formatShortDate(iso: string | null): string {
  if (!iso) return "Not configured";
  const parsed = new Date(iso.includes("T") ? iso : `${iso}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString("en-NG", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatSummaryNaira(kobo: number): string {
  const abs = Math.abs(kobo);
  const sign = kobo < 0 ? "-" : "";
  const naira = Math.floor(abs / 100);
  const rem = abs % 100;
  if (rem === 0) {
    return `${sign}₦${naira.toLocaleString("en-NG")}`;
  }
  return `${sign}₦${naira.toLocaleString("en-NG")}.${String(rem).padStart(2, "0")}`;
}

function EyeToggleIcon({ hidden }: { hidden: boolean }) {
  return hidden ? (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  ) : (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function ChevronRightIcon({ className = "text-[#667085]" }: { className?: string }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

function ActivityStatusBadge({ status }: { status: string }) {
  if (status === "confirmed" || status === "successful") {
    return (
      <span className="inline-flex items-center rounded-full bg-[#ECFDF3] px-2.5 py-0.5 text-[11.5px] font-medium text-[#067647]">
        Success
      </span>
    );
  }
  if (status === "received" || status === "pending") {
    return (
      <span className="inline-flex items-center rounded-full bg-[#FFFAEB] px-2.5 py-0.5 text-[11.5px] font-medium text-[#B54708]">
        Pending
      </span>
    );
  }
  if (status === "reversed") {
    return (
      <span className="inline-flex items-center rounded-full bg-[#F2F4F7] px-2.5 py-0.5 text-[11.5px] font-medium text-[#344054]">
        Reversed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-[#FEF2F2] px-2.5 py-0.5 text-[11.5px] font-medium text-[#B42318]">
      Failed
    </span>
  );
}

export function DashboardPage() {
  const navigate = useNavigate();
  const { token, user } = useAuth();

  const [dashboardSummary, setDashboardSummary] =
    useState<DashboardSummaryResponse | null>(null);
  const [salaryDetail, setSalaryDetail] = useState<SalaryAccountDetailResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState<boolean>(false);

  const [hideBalances, setHideBalances] = useState<boolean>(false);
  const [runNowOpen, setRunNowOpen] = useState<boolean>(false);
  const [refreshTick, setRefreshTick] = useState<number>(0);
  const [activeNoticeIdx, setActiveNoticeIdx] = useState<number>(0);
  const [activitySearch, setActivitySearch] = useState<string>("");
  const [activityTab, setActivityTab] = useState<ActivityTab>("all");

  useEffect(() => {
    const controller = new AbortController();
    if (!token) {
      setLoading(false);
      return () => controller.abort();
    }

    setLoading(true);
    fetchDashboardSummary(token, "this_month", controller.signal)
      .then(async (summary) => {
        if (controller.signal.aborted) return;
        setDashboardSummary(summary);
        setError(null);

        if (summary.onboarding.restricted_actions_unlocked) {
          try {
            let detail = await fetchSalaryAccount(token, controller.signal);
            if (!controller.signal.aborted && !detail.account) {
              detail = await provisionSalaryAccount(token);
              if (!controller.signal.aborted) {
                const refreshed = await fetchDashboardSummary(
                  token,
                  "this_month",
                  controller.signal
                );
                if (!controller.signal.aborted) setDashboardSummary(refreshed);
              }
            }
            if (!controller.signal.aborted) {
              setSalaryDetail(detail);
            }
          } catch {
            // Non-fatal: SalaryAccountPage handles full provisioning/retry UI.
          }
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Unable to load your PaySplit dashboard."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [token, user?.profile_completed, user?.country, user?.phone_number, refreshTick]);

  const onboarding = dashboardSummary?.onboarding ?? null;
  const expectedSchedule = dashboardSummary?.expected_salary ?? null;
  const kycUnlocked = onboarding?.restricted_actions_unlocked ?? false;
  const firstName = user?.first_name?.trim() || "there";
  const fullName = `${user?.first_name ?? ""} ${user?.last_name ?? ""}`.trim() || firstName;
  const heroDate = useMemo(() => formatHeroDate(new Date()), []);

  const activeAccount =
    dashboardSummary?.salary_account ?? salaryDetail?.account ?? null;
  const activeBalance =
    dashboardSummary?.salary_balance ?? salaryDetail?.balance ?? null;
  const availableBalanceKobo =
    dashboardSummary?.remaining_salary_kobo ?? activeBalance?.available_balance_kobo ?? 0;
  const pendingInflowKobo = activeBalance?.pending_inflow_kobo ?? 0;
  const recentPayments = useMemo(
    () => salaryDetail?.recent_incoming_payments ?? [],
    [salaryDetail]
  );
  const recentTransactions = useMemo(
    () => dashboardSummary?.recent_transactions ?? [],
    [dashboardSummary]
  );
  const walletsList = useMemo(
    () => dashboardSummary?.wallets ?? [],
    [dashboardSummary]
  );

  // Actionable floating notification slides inside the hero header
  const heroNotices = useMemo<HeroNotice[]>(() => {
    const list: HeroNotice[] = [];
    if (!user?.profile_completed) {
      list.push({
        id: "profile",
        text: "Complete your country and phone setup to continue unlocking your dedicated salary account.",
        actionTo: "/profile-setup",
      });
    } else if (!kycUnlocked) {
      list.push({
        id: "kyc",
        text: "Complete your BVN or NIN verification and liveness check to activate your virtual salary account.",
        actionTo: "/kyc",
      });
    }

    if (recentPayments.length > 0) {
      const latest = recentPayments[0];
      list.push({
        id: "latest-deposit",
        text: `${
          latest.status === "confirmed" ? "Confirmed salary deposit" : "Incoming deposit"
        } of ${latest.formatted_amount} recorded${
          latest.sender_name ? ` from ${latest.sender_name}` : ""
        }.`,
        actionTo: "/salary-account",
      });
    } else if (kycUnlocked) {
      list.push({
        id: "salary-ready",
        text: activeAccount?.account_number
          ? `Your dedicated account (${activeAccount.account_number}) is active. Share details or set your pay day.`
          : "Identity verified! View your dedicated salary account and configure your expected monthly pay day.",
        actionTo: "/salary-account",
      });
    }

    if (expectedSchedule?.expected_salary_day && expectedSchedule.next_expected_date) {
      list.push({
        id: "schedule",
        text: `Next expected salary run is estimated for ${formatShortDate(
          expectedSchedule.next_expected_date
        )}.`,
        actionTo: "/salary-account",
      });
    } else {
      list.push({
        id: "set-schedule",
        text: "Set your expected monthly salary day (1–31) so PaySplit can track upcoming pay cycles.",
        actionTo: "/salary-account",
      });
    }

    return list;
  }, [
    user?.profile_completed,
    kycUnlocked,
    recentPayments,
    activeAccount?.account_number,
    expectedSchedule,
  ]);

  const currentNotice =
    heroNotices[activeNoticeIdx % Math.max(1, heroNotices.length)] ?? heroNotices[0];

  const maskedSalaryAccountLabel = useMemo(() => {
    if (!kycUnlocked) return "Identity verification required";
    if (!activeAccount?.account_number) return `PaySplit Mock Bank • ${fullName}`;
    return `******${activeAccount.account_number.slice(-4)} ${fullName}`;
  }, [kycUnlocked, activeAccount?.account_number, fullName]);

  const fundStatusBadge = useMemo(() => {
    if (availableBalanceKobo > 0) {
      return {
        label: "Available",
        className: "bg-[#ECFDF3] text-[#067647]",
      };
    }
    if (pendingInflowKobo > 0) {
      return {
        label: "Pending",
        className: "bg-[#FFFAEB] text-[#B54708]",
      };
    }
    return {
      label: "Unavailable",
      className: "bg-[#FEF2F2] text-[#E11D48]",
    };
  }, [availableBalanceKobo, pendingInflowKobo]);

  const filteredActivities = useMemo<TransactionSummaryRead[]>(() => {
    const q = activitySearch.trim().toLowerCase();
    return recentTransactions.filter((item) => {
      if (
        activityTab === "wallets" &&
        item.transaction_type !== "wallet_allocation" &&
        item.transaction_type !== "wallet_to_salary"
      ) {
        return false;
      }
      if (activityTab === "beneficiaries" && item.transaction_type !== "beneficiary_transfer") {
        return false;
      }
      if (!q) return true;
      return (
        item.reference.toLowerCase().includes(q) ||
        item.category_or_destination.toLowerCase().includes(q) ||
        item.transaction_type_label.toLowerCase().includes(q) ||
        item.source_label.toLowerCase().includes(q) ||
        item.destination_label.toLowerCase().includes(q) ||
        (item.description ?? "").toLowerCase().includes(q)
      );
    });
  }, [recentTransactions, activitySearch, activityTab]);

  async function handleExportCsv() {
    if (!token || isExporting) return;
    setIsExporting(true);
    try {
      const now = new Date();
      const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
      const end = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
        now.getDate()
      ).padStart(2, "0")}`;
      await downloadStatementExport(token, start, end, "csv");
      setBannerMessage("Exported reconciled month-to-date CSV statement.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not export CSV statement.");
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] font-sans text-[#101828]">
      <AppTopNav
        activeTab="Dashboard"
        profileAccount={!loading ? activeAccount : undefined}
        kycUnlocked={onboarding ? onboarding.restricted_actions_unlocked : undefined}
      />

      {/* Dark atmospheric hero banner matching screenshot */}
      <section
        aria-label="Dashboard overview header"
        className="relative overflow-hidden text-[#FFFFFF]"
        style={{
          background:
            "radial-gradient(48% 120% at 50% 48%, #072844 0%, #041525 56%, #020810 100%)",
        }}
      >
        <div className="mx-auto flex max-w-[1200px] flex-col gap-5 px-4 pt-6 pb-6 sm:px-8 lg:flex-row lg:items-end lg:justify-between lg:pt-8 lg:pb-7">
          {/* Greeting + date */}
          <div className="shrink-0">
            <h1 className="m-0 text-[24px] font-semibold tracking-[-0.02em] text-[#FFFFFF] sm:text-[28px]">
              {getTimeGreeting()}, {firstName}!
            </h1>
            <p className="mt-1 mb-0 text-[13px] text-[#98A2B3]">{heroDate}</p>
          </div>

          {/* Floating stacked dark glass Notification card */}
          {currentNotice && (
            <div className="relative mx-auto w-full max-w-[360px] lg:mx-4">
              {/* Subtle stacked card glow behind */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-4 top-3 hidden h-[calc(100%-24px)] w-12 rounded-r-[16px] border border-white/10 bg-white/[0.03] sm:block"
              />
              <div className="relative rounded-[16px] border border-white/12 bg-gradient-to-b from-[#0C2B46]/85 to-[#051423]/90 px-4 py-3.5 shadow-[0_16px_40px_rgba(0,0,0,0.45)] backdrop-blur-md">
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#D0D5DD]">
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                    </svg>
                    Notification
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate(currentNotice.actionTo)}
                    className="inline-flex cursor-pointer items-center gap-0.5 border-0 bg-transparent p-0 text-[12px] font-medium text-[#38BDF8] hover:text-[#7DD3FC]"
                  >
                    <span>View</span>
                    <ChevronRightIcon className="text-[#38BDF8]" />
                  </button>
                </div>

                <p className="mt-2.5 mb-0 min-h-[42px] text-[13px] leading-[1.45] text-[#F2F4F7]">
                  {currentNotice.text}
                </p>

                <div className="mt-3 flex items-center justify-center gap-1.5">
                  {heroNotices.map((notice, idx) => (
                    <button
                      key={notice.id}
                      type="button"
                      aria-label={`View notification ${idx + 1}`}
                      onClick={() => setActiveNoticeIdx(idx)}
                      className={[
                        "h-1.5 cursor-pointer rounded-full border-0 p-0 transition-all",
                        idx === activeNoticeIdx % heroNotices.length
                          ? "w-4 bg-[#249AF3]"
                          : "w-1.5 bg-white/30 hover:bg-white/50",
                      ].join(" ")}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Header CTA buttons */}
          <div className="flex flex-wrap items-center gap-2.5 lg:shrink-0">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex h-[42px] cursor-pointer items-center gap-2 rounded-[12px] border border-white/20 bg-white/5 px-4 text-[13.5px] font-medium text-[#FFFFFF] transition-colors hover:bg-white/10"
            >
              <span>Export</span>
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
            </button>

            {kycUnlocked && availableBalanceKobo > 0 && (
              <button
                type="button"
                onClick={() => setRunNowOpen(true)}
                className="inline-flex h-[42px] cursor-pointer items-center gap-1.5 rounded-[12px] border border-[#38BDF8]/50 bg-[#0C2B46] px-4 text-[13.5px] font-medium text-[#7DD3FC] transition-colors hover:bg-[#12395B]"
              >
                <span>Run Now</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => navigate("/wallets/new")}
              className="inline-flex h-[42px] cursor-pointer items-center gap-1.5 rounded-[12px] bg-[#249AF3] px-4 text-[13.5px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3]"
            >
              <span>+ Create Wallet</span>
            </button>
          </div>
        </div>
      </section>

      {/* Top white summary strip matching screenshot */}
      <section
        aria-label="Financial summary"
        className="border-b border-[#EAECF0] bg-[#FFFFFF]"
      >
        <div className="mx-auto grid max-w-[1200px] grid-cols-1 gap-4 px-4 py-6 sm:grid-cols-2 sm:px-8 lg:grid-cols-12 lg:items-center lg:gap-5">
          {/* Salary Account Balance (borderless left focus column) */}
          <div className="lg:col-span-4">
            <p className="m-0 text-[13px] font-medium text-[#475467]">
              Salary Account Balance
            </p>
            <div className="mt-1.5 flex items-center gap-2.5">
              <span className="text-[30px] font-semibold tracking-[-0.025em] text-[#101828] tabular-nums sm:text-[32px]">
                {hideBalances
                  ? "••••••••"
                  : formatSummaryNaira(availableBalanceKobo)}
              </span>
              <button
                type="button"
                aria-label={hideBalances ? "Show salary balance" : "Hide salary balance"}
                onClick={() => setHideBalances((prev) => !prev)}
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[#667085] transition-colors hover:bg-[#F2F4F7] hover:text-[#101828]"
              >
                <EyeToggleIcon hidden={hideBalances} />
              </button>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12.5px]">
              <span className="text-[#475467]">{maskedSalaryAccountLabel}</span>
              <button
                type="button"
                onClick={() =>
                  navigate(kycUnlocked ? "/salary-account" : "/kyc")
                }
                className="cursor-pointer border-0 bg-transparent p-0 font-medium text-[#249AF3] hover:text-[#1A8CE3]"
              >
                {kycUnlocked ? "View Account Details" : "Complete KYC"}
              </button>
            </div>
            {dashboardSummary && (
              <p className="mt-1 mb-0 text-[12px] text-[#667085]">
                Salary received ({dashboardSummary.period_label}):{" "}
                <span className="font-semibold text-[#344054]">
                  {hideBalances ? "••••••" : dashboardSummary.formatted_salary_received}
                </span>
              </p>
            )}
          </div>

          {/* Split Allocation */}
          <button
            type="button"
            onClick={() => navigate("/split-rules")}
            className="w-full cursor-pointer rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 text-left shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-colors hover:border-[#D0D5DD] lg:col-span-3"
          >
            <div className="flex items-center justify-between text-[13px] font-medium text-[#475467]">
              <span>Split Allocation</span>
              <ChevronRightIcon />
            </div>
            <p className="mt-2.5 mb-0 text-[24px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums">
              {hideBalances
                ? "••••••"
                : (dashboardSummary?.formatted_total_allocated ?? "₦0.00")}
            </p>
            <div className="mt-2 flex items-center justify-between text-[12px]">
              <span className="text-[#667085]">
                {dashboardSummary?.active_rules_count ?? 0}{" "}
                {(dashboardSummary?.active_rules_count ?? 0) === 1
                  ? "Rule active"
                  : "Rules active"}
              </span>
              <span className="font-medium text-[#12B76A]">
                ↑ {dashboardSummary?.allocation_pct_of_salary ?? 0}% of Salary
              </span>
            </div>
          </button>

          {/* Total in Wallets */}
          <button
            type="button"
            onClick={() => navigate("/wallets")}
            className="w-full cursor-pointer rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 text-left shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-colors hover:border-[#D0D5DD] lg:col-span-3"
          >
            <div className="flex items-center justify-between text-[13px] font-medium text-[#475467]">
              <span>Total in Wallets</span>
              <ChevronRightIcon />
            </div>
            <p className="mt-2.5 mb-0 text-[24px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums">
              {hideBalances
                ? "••••••"
                : (dashboardSummary?.formatted_total_wallet_balance ?? "₦0.00")}
            </p>
            <div className="mt-2 flex items-center justify-between text-[12px] text-[#667085]">
              <span>
                {walletsList.length}{" "}
                {walletsList.length === 1 ? "Active wallet" : "Active wallets"}
              </span>
              <span className="font-medium text-[#344054]">
                {dashboardSummary?.target_wallet_count ?? 0}{" "}
                {(dashboardSummary?.target_wallet_count ?? 0) === 1
                  ? "Target wallet"
                  : "Target wallets"}
              </span>
            </div>
          </button>

          {/* Expected Next Split Run */}
          <button
            type="button"
            onClick={() => navigate("/salary-account")}
            className="w-full cursor-pointer rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 text-left shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-colors hover:border-[#D0D5DD] lg:col-span-2"
          >
            <div className="flex items-center justify-between text-[13px] font-medium text-[#475467]">
              <span className="truncate">Expected Next Split Run</span>
              <ChevronRightIcon />
            </div>
            <p className="mt-2.5 mb-0 text-[20px] font-semibold tracking-[-0.015em] text-[#101828] sm:text-[22px]">
              {formatShortDate(expectedSchedule?.next_expected_date ?? null)}
            </p>
            <div className="mt-2 flex items-center justify-between gap-2 text-[12px]">
              <span className="text-[#667085]">Fund Status:</span>
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${fundStatusBadge.className}`}
              >
                {fundStatusBadge.label}
              </span>
            </div>
          </button>
        </div>
      </section>

      {/* Main workspace body */}
      <main className="mx-auto max-w-[1200px] space-y-5 px-4 py-6 sm:px-8">
        {error && (
          <div
            role="alert"
            className="rounded-[14px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13.5px] text-[#991B1B]"
          >
            {error}
          </div>
        )}

        {bannerMessage && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#BAE6FD] bg-[#F0F9FF] px-4 py-3 text-[13.5px] text-[#075985]"
          >
            <span>{bannerMessage}</span>
            <button
              type="button"
              onClick={() => setBannerMessage(null)}
              className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-semibold text-[#026AA2] hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Compact Resumable Onboarding Banner shown until KYC is approved */}
        {!loading && !kycUnlocked && (
          <section
            aria-label="Onboarding checklist"
            className="flex flex-col justify-between gap-4 rounded-[18px] border border-[#BAE6FD] bg-gradient-to-r from-[#F0F9FF] via-[#FFFFFF] to-[#FFFFFF] px-5 py-4 shadow-xs sm:flex-row sm:items-center"
          >
            <div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-[#249AF3]/15 px-2.5 py-0.5 text-[11.5px] font-semibold text-[#026AA2]">
                  {onboarding?.completed_steps_count ?? 1} of{" "}
                  {onboarding?.total_steps_count ?? 3} setup steps complete
                </span>
                <span className="text-[12px] font-medium text-[#475467]">
                  KYC status:{" "}
                  <strong className="capitalize">
                    {(onboarding?.kyc_status ?? "not_started").replace(/_/g, " ")}
                  </strong>
                </span>
              </div>
              <p className="mt-1.5 mb-0 text-[13.5px] text-[#344054]">
                {onboarding?.restricted_reason ??
                  "Finish your profile details and KYC verification to unlock your dedicated virtual salary account and split execution."}
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => navigate("/salary-account")}
                className="h-[40px] cursor-pointer rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[13px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
              >
                Set Pay Day
              </button>
              <button
                type="button"
                onClick={() =>
                  navigate(user?.profile_completed ? "/kyc" : "/profile-setup")
                }
                className="h-[40px] cursor-pointer rounded-[10px] bg-[#249AF3] px-4 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3]"
              >
                {user?.profile_completed ? "Continue to KYC" : "Complete Profile"}
              </button>
            </div>
          </section>
        )}

        {/* Primary Bento Grid */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left 8 columns: Cash flow chart + Recent Activity & Splits */}
          <div className="space-y-5 lg:col-span-8">
            <CashFlowChart
              availableBalanceKobo={availableBalanceKobo}
              incomingPayments={recentPayments}
              monthlyCashflow={dashboardSummary?.monthly_cashflow}
              hideBalances={hideBalances}
            />

            {/* Recent Activity & Splits */}
            <section
              aria-labelledby="recent-activity-heading"
              className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-5 shadow-xs sm:p-6"
            >
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                <h2
                  id="recent-activity-heading"
                  className="m-0 text-[15px] font-medium text-[#101828]"
                >
                  Recent Activity &amp; Splits
                </h2>

                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative flex-1 sm:w-[170px] sm:flex-none">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#98A2B3"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                    >
                      <circle cx="11" cy="11" r="7" />
                      <line x1="21" y1="21" x2="16.65" y2="16.65" />
                    </svg>
                    <input
                      type="search"
                      aria-label="Search recent activity"
                      value={activitySearch}
                      onChange={(e) => setActivitySearch(e.target.value)}
                      placeholder="Search"
                      className="h-8 w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] pl-8 pr-3 text-[12.5px] text-[#101828] placeholder:text-[#98A2B3] focus:border-[#249AF3] focus:outline-none"
                    />
                  </div>

                  <div className="inline-flex rounded-[10px] bg-[#F2F4F7] p-0.5 text-[12px]">
                    {(
                      [
                        { key: "all", label: "All Transactions" },
                        { key: "wallets", label: "Wallets" },
                        { key: "beneficiaries", label: "Beneficiaries" },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setActivityTab(tab.key)}
                        className={[
                          "cursor-pointer rounded-[8px] border-0 px-2.5 py-1 transition-all",
                          activityTab === tab.key
                            ? "bg-[#FFFFFF] font-medium text-[#101828] shadow-xs"
                            : "bg-transparent text-[#667085] hover:text-[#101828]",
                        ].join(" ")}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Desktop / Tablet Table */}
              <div className="mt-4 hidden overflow-x-auto sm:block">
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-y border-[#EAECF0] bg-[#F9FAFB] text-[12px] font-medium text-[#667085]">
                      <th className="w-9 py-2.5 pl-3">
                        <span className="sr-only">Select</span>
                        <span className="inline-block h-3.5 w-3.5 rounded-[4px] border border-[#D0D5DD] bg-[#FFFFFF]" />
                      </th>
                      <th className="py-2.5 pr-4">Destination / Rule</th>
                      <th className="py-2.5 pr-4">Category</th>
                      <th className="py-2.5 pr-4">Date</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 pr-3 text-right">Amount</th>
                      <th className="w-8 py-2.5 pr-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2F4F7]">
                    {filteredActivities.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="py-8 text-center text-[13px] text-[#667085]"
                        >
                          {activityTab !== "all"
                            ? `No ${activityTab} splits recorded yet.`
                            : "No salary deposits or split entries recorded yet."}
                        </td>
                      </tr>
                    ) : (
                      filteredActivities.slice(0, 5).map((item) => {
                        const amountPrefix = item.is_internal_transfer
                          ? ""
                          : item.is_inflow_to_customer
                          ? "+"
                          : "-";
                        const amountColor = item.is_internal_transfer
                          ? "text-[#14233C]"
                          : item.is_inflow_to_customer
                          ? "text-[#249AF3]"
                          : "text-[#14233C]";
                        return (
                          <tr
                            key={item.id}
                            onClick={() => navigate(`/transactions/${item.id}`)}
                            className="cursor-pointer transition-colors hover:bg-[#F9FAFB]"
                          >
                            <td className="py-3 pl-3">
                              <span className="inline-block h-3.5 w-3.5 rounded-[4px] border border-[#D0D5DD] bg-[#FFFFFF]" />
                            </td>
                            <td className="py-3 pr-4 font-medium text-[#101828]">
                              <span className="inline-flex items-center gap-2">
                                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#F0F9FF] text-[11px] font-semibold text-[#249AF3]">
                                  ₦
                                </span>
                                <span>{item.category_or_destination}</span>
                              </span>
                            </td>
                            <td className="py-3 pr-4">
                              <span className="inline-flex items-center rounded-[6px] border border-[#EAECF0] bg-[#FFFFFF] px-2 py-0.5 text-[11.5px] font-medium text-[#344054]">
                                {item.transaction_type_label}
                              </span>
                            </td>
                            <td className="py-3 pr-4 whitespace-nowrap text-[#475467]">
                              {formatShortDate(item.occurred_at)}
                            </td>
                            <td className="py-3 pr-4 whitespace-nowrap">
                              <ActivityStatusBadge status={item.status} />
                            </td>
                            <td className={`py-3 pr-3 text-right font-semibold whitespace-nowrap tabular-nums ${amountColor}`}>
                              {hideBalances ? "••••••" : `${amountPrefix}${item.formatted_amount}`}
                            </td>
                            <td className="py-3 pr-2 text-right">
                              <ChevronRightIcon />
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Mobile Compact List (< sm) */}
              <div className="mt-4 space-y-2.5 sm:hidden">
                {filteredActivities.length === 0 ? (
                  <p className="m-0 rounded-[12px] border border-dashed border-[#EAECF0] py-6 text-center text-[13px] text-[#667085]">
                    {activityTab !== "all"
                      ? `No ${activityTab} splits recorded yet.`
                      : "No salary deposits or split entries recorded yet."}
                  </p>
                ) : (
                  filteredActivities.slice(0, 5).map((item) => {
                    const amountPrefix = item.is_internal_transfer
                      ? ""
                      : item.is_inflow_to_customer
                      ? "+"
                      : "-";
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => navigate(`/transactions/${item.id}`)}
                        className="flex w-full cursor-pointer items-center justify-between rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 py-3 text-left"
                      >
                        <div className="min-w-0 pr-3">
                          <p className="m-0 truncate text-[13.5px] font-medium text-[#101828]">
                            {item.category_or_destination}
                          </p>
                          <p className="mt-0.5 mb-0 text-[12px] text-[#667085]">
                            {item.transaction_type_label} · {formatShortDate(item.occurred_at)}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span className="text-[13.5px] font-semibold text-[#249AF3] tabular-nums">
                            {hideBalances ? "••••••" : `${amountPrefix}${item.formatted_amount}`}
                          </span>
                          <ActivityStatusBadge status={item.status} />
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 pt-1 text-[12.5px]">
                <span className="text-[#667085]">
                  Showing {Math.min(5, filteredActivities.length)} of{" "}
                  {recentTransactions.length} activity entries
                </span>
                <button
                  type="button"
                  onClick={() => navigate("/transactions")}
                  className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 font-medium text-[#249AF3] hover:text-[#1A8CE3]"
                >
                  <span>View Full Ledger</span>
                  <ChevronRightIcon className="text-[#249AF3]" />
                </button>
              </div>
            </section>
          </div>

          {/* Right 4 columns: Salary Partition donut + Wallets */}
          <div className="space-y-5 lg:col-span-4">
            <SalaryPartitionDonut
              remainingKobo={dashboardSummary?.remaining_salary_kobo ?? availableBalanceKobo}
              walletsAllocatedKobo={dashboardSummary?.wallets_allocated_kobo ?? 0}
              beneficiariesAllocatedKobo={dashboardSummary?.beneficiaries_allocated_kobo ?? 0}
              hideBalances={hideBalances}
              onSeeRules={() => navigate("/split-rules")}
            />

            {/* Wallets card */}
            <section
              aria-labelledby="wallets-heading"
              className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-5 shadow-xs sm:p-6"
            >
              <div className="flex items-center justify-between gap-2">
                <h2
                  id="wallets-heading"
                  className="m-0 text-[15px] font-medium text-[#101828]"
                >
                  Wallets
                </h2>
                <button
                  type="button"
                  aria-label="Manage wallets"
                  onClick={() => navigate("/wallets")}
                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent hover:bg-[#F9FAFB]"
                >
                  <ChevronRightIcon />
                </button>
              </div>

              <div className="mt-4 space-y-2.5">
                {walletsList.length === 0 ? (
                  <div className="rounded-[14px] border border-dashed border-[#D0D5DD] bg-[#F9FAFB] px-4 py-6 text-center">
                    <p className="m-0 text-[13.5px] font-medium text-[#344054]">
                      No wallets created yet
                    </p>
                    <p className="mt-1 mb-0 text-[12px] text-[#667085]">
                      Create goal wallets to organize your salary allocations.
                    </p>
                    <button
                      type="button"
                      onClick={() => navigate("/wallets/new")}
                      className="mt-3.5 h-[36px] cursor-pointer rounded-[10px] border-0 bg-[#249AF3] px-3.5 text-[12.5px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3]"
                    >
                      + Create Wallet
                    </button>
                  </div>
                ) : (
                  walletsList.slice(0, 3).map((wallet) => {
                    const style = WALLET_CATEGORY_STYLE[wallet.category];
                    return (
                      <button
                        key={wallet.id}
                        type="button"
                        onClick={() => navigate(`/wallets/${wallet.id}`)}
                        className={`flex w-full cursor-pointer items-center justify-between rounded-[14px] border border-[#F2F4F7] bg-gradient-to-r px-3.5 py-3 text-left transition-colors hover:border-[#D0D5DD] ${style.softGradient}`}
                      >
                        <div className="flex min-w-0 items-center gap-3 pr-2">
                          <span
                            className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[14px] font-semibold text-[#FFFFFF] ${style.badgeBg}`}
                          >
                            {style.glyph}
                          </span>
                          <div className="min-w-0">
                            <p className="m-0 truncate text-[13.5px] font-semibold text-[#101828]">
                              {wallet.name}
                            </p>
                            <p className="m-0 text-[11.5px] text-[#667085]">
                              {wallet.category}
                              {wallet.target_progress_pct !== null
                                ? ` • ${wallet.target_progress_pct}% of goal`
                                : ""}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 text-[14px] font-semibold text-[#101828] tabular-nums">
                          {hideBalances ? "••••" : wallet.formatted_available_balance}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </section>
          </div>
        </div>
      </main>

      <RunNowModal
        open={runNowOpen}
        onClose={() => setRunNowOpen(false)}
        onCompleted={(execution) => {
          setBannerMessage(
            `Manual split run ${execution.execution_ref} finished (${execution.status.replace(/_/g, " ")}).`
          );
          setRefreshTick((t) => t + 1);
        }}
      />
    </div>
  );
}
