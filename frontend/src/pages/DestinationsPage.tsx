import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  fetchBeneficiaries,
  type BeneficiaryDetailResponse,
  type BeneficiaryRead,
} from "../api/beneficiaries";
import { ApiError } from "../api/client";
import { fetchTransactions, type TransactionSummaryRead } from "../api/reporting";
import { fetchWallets, type WalletCategory, type WalletDetailResponse, type WalletRead } from "../api/wallets";
import {
  ActivityHistoryCard,
  type ActivityFilterTab,
} from "../components/ActivityHistoryCard";
import {
  AddBeneficiaryModal,
  type AddBeneficiarySubmitMode,
} from "../components/AddBeneficiaryModal";
import { AppTopNav } from "../components/AppTopNav";
import {
  CreateWalletModal,
  type CreateWalletSubmitMode,
} from "../components/CreateWalletModal";
import { useAuth } from "../context/AuthContext";

type DestinationSectionTab = "wallets" | "beneficiary";
type ActivityFlowTab = "all" | "money_in" | "money_out";

const PAGE_SIZE = 10;

const ACTIVITY_FLOW_TABS: ReadonlyArray<ActivityFilterTab> = [
  { key: "all", label: "All" },
  { key: "money_in", label: "Money in" },
  { key: "money_out", label: "Money out" },
];

interface PastelCardTheme {
  gradientBg: string;
  borderClass: string;
  iconBgClass: string;
}

const GREEN_THEME: PastelCardTheme = {
  gradientBg: "linear-gradient(180deg, #E8FAEE 0%, #FFFFFF 100%)",
  borderClass: "border-[#D1FADF]",
  iconBgClass: "bg-[#16A34A]",
};

const CORAL_THEME: PastelCardTheme = {
  gradientBg: "linear-gradient(180deg, #FFF0EC 0%, #FFFFFF 100%)",
  borderClass: "border-[#FEE4E2]",
  iconBgClass: "bg-[#F94D2F]",
};

const VIOLET_THEME: PastelCardTheme = {
  gradientBg: "linear-gradient(180deg, #F3EEFF 0%, #FFFFFF 100%)",
  borderClass: "border-[#E9D7FE]",
  iconBgClass: "bg-[#7F1DFF]",
};

const BLUE_THEME: PastelCardTheme = {
  gradientBg: "linear-gradient(180deg, #EFF8FF 0%, #FFFFFF 100%)",
  borderClass: "border-[#D1E9FF]",
  iconBgClass: "bg-[#249AF3]",
};

const ROTATING_THEMES = [GREEN_THEME, CORAL_THEME, VIOLET_THEME] as const;

function resolveWalletTheme(wallet: WalletRead, index: number): PastelCardTheme {
  if (wallet.accent_color === "green") return GREEN_THEME;
  if (wallet.accent_color === "coral") return CORAL_THEME;
  if (wallet.accent_color === "violet") return VIOLET_THEME;
  if (wallet.accent_color === "blue") return BLUE_THEME;
  if (wallet.category === "Travel" || wallet.category === "Savings") return GREEN_THEME;
  if (wallet.category === "Emergency" || wallet.category === "Rent") return CORAL_THEME;
  if (wallet.category === "Investment" || wallet.category === "Education") return VIOLET_THEME;
  return ROTATING_THEMES[index % ROTATING_THEMES.length];
}

function WalletCategoryGlyph({ category }: { category: WalletCategory }) {
  if (category === "Travel") {
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z" />
      </svg>
    );
  }
  if (category === "Emergency" || category === "Rent") {
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="4" />
        <path d="M7 12h2.5l1.5-3 2 6 1.5-3H17" />
      </svg>
    );
  }
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" />
      <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
    </svg>
  );
}

function BeneficiaryIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function formatWholeOrKoboNaira(amountKobo: number, fallbackFormatted: string): string {
  if (!Number.isFinite(amountKobo)) return fallbackFormatted;
  if (amountKobo % 100 === 0) {
    return `₦${Math.abs(amountKobo / 100).toLocaleString("en-NG", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    })}`;
  }
  return fallbackFormatted;
}

function formatCreatedShort(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function StripedTargetProgress({
  progressPct,
  hasTarget,
}: {
  progressPct: number;
  hasTarget: boolean;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(progressPct)));
  const fillWidth = hasTarget ? Math.max(clamped > 0 ? 12 : 10, clamped) : 10;

  return (
    <div className="relative flex h-[22px] w-full items-center rounded-full border border-[#E4E7EC] bg-[#F2F4F7]">
      <div
        className="h-full rounded-full transition-all duration-300"
        style={{
          width: `${fillWidth}%`,
          background:
            "repeating-linear-gradient(-45deg, #090D16 0px, #090D16 4px, #1F2633 4px, #1F2633 8px)",
        }}
      />
      <span
        aria-hidden="true"
        className="absolute top-1/2 h-[28px] w-[28px] -translate-y-1/2 rounded-full border border-[#98A2B3] shadow-[0_2px_6px_rgba(16,24,40,0.22)] transition-all duration-300"
        style={{
          left: `calc(${fillWidth}% - ${Math.round((fillWidth / 100) * 28)}px)`,
          background:
            "linear-gradient(135deg, #D0D5DD 0%, #FFFFFF 48%, #98A2B3 100%)",
        }}
      />
    </div>
  );
}

interface DestinationsLocationState {
  notice?: string;
}

interface DestinationsPageProps {
  initialModal?: "create-wallet" | "add-beneficiary" | null;
}

export function DestinationsPage({
  initialModal = null,
}: DestinationsPageProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { token } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialNotice =
    (location.state as DestinationsLocationState | null)?.notice ?? null;

  const sectionTab: DestinationSectionTab =
    initialModal === "add-beneficiary" ||
    searchParams.get("tab") === "beneficiary"
      ? "beneficiary"
      : "wallets";

  const [createWalletOpen, setCreateWalletOpen] = useState(
    initialModal === "create-wallet"
  );
  const [addBeneficiaryOpen, setAddBeneficiaryOpen] = useState(
    initialModal === "add-beneficiary"
  );
  const [wallets, setWallets] = useState<WalletRead[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<BeneficiaryRead[]>([]);
  const [cardsLoading, setCardsLoading] = useState(true);
  const [cardsError, setCardsError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(initialNotice);

  useEffect(() => {
    if (initialModal === "create-wallet") {
      setCreateWalletOpen(true);
    } else if (initialModal === "add-beneficiary") {
      setAddBeneficiaryOpen(true);
    }
  }, [initialModal]);

  // Activity table state
  const [activityFlow, setActivityFlow] = useState<ActivityFlowTab>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [transactions, setTransactions] = useState<TransactionSummaryRead[]>([]);
  const [filteredCount, setFilteredCount] = useState(0);
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch((prev) => {
        if (prev !== searchQuery) {
          setCurrentPage(1);
        }
        return searchQuery;
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Load wallets & beneficiaries once
  useEffect(() => {
    if (!token) {
      setCardsLoading(false);
      return;
    }
    const controller = new AbortController();
    setCardsLoading(true);
    setCardsError(null);

    Promise.all([
      fetchWallets(token, null, controller.signal),
      fetchBeneficiaries(token, null, controller.signal),
    ])
      .then(([walletRes, benRes]) => {
        if (controller.signal.aborted) return;
        setWallets(walletRes.wallets);
        setBeneficiaries(benRes.beneficiaries);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setCardsError(
          err instanceof ApiError ? err.message : "Unable to load destinations."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setCardsLoading(false);
      });

    return () => controller.abort();
  }, [token]);

  const loadActivity = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      setActivityLoading(true);
      setActivityError(null);
      try {
        const res = await fetchTransactions(
          token,
          {
            destination_group:
              sectionTab === "wallets" ? "wallet" : "beneficiary",
            flow: activityFlow,
            search: debouncedSearch.trim() || undefined,
            limit: PAGE_SIZE,
            offset: (currentPage - 1) * PAGE_SIZE,
          },
          signal
        );
        if (signal?.aborted) return;
        setTransactions(res.transactions);
        setFilteredCount(res.filtered_count);
      } catch (err) {
        if (signal?.aborted) return;
        setActivityError(
          err instanceof ApiError
            ? err.message
            : "Could not load destination activity."
        );
      } finally {
        if (!signal?.aborted) setActivityLoading(false);
      }
    },
    [token, sectionTab, activityFlow, debouncedSearch, currentPage]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadActivity(controller.signal);
    return () => controller.abort();
  }, [loadActivity]);

  function handleSectionSwitch(nextTab: DestinationSectionTab) {
    if (nextTab === sectionTab) return;
    const next = new URLSearchParams(searchParams);
    if (nextTab === "beneficiary") {
      next.set("tab", "beneficiary");
    } else {
      next.delete("tab");
    }
    setSearchParams(next, { replace: true });
    setActivityFlow("all");
    setSearchQuery("");
    setDebouncedSearch("");
    setCurrentPage(1);
  }

  function handleCloseCreateWalletModal() {
    setCreateWalletOpen(false);
    if (location.pathname === "/wallets/new") {
      navigate("/destinations", { replace: true });
    }
  }

  function handleWalletCreated(
    detail: WalletDetailResponse,
    mode: CreateWalletSubmitMode
  ) {
    setWallets((prev) => [
      detail.wallet,
      ...prev.filter((w) => w.id !== detail.wallet.id),
    ]);
    setCreateWalletOpen(false);

    if (mode === "save_and_rule") {
      navigate(
        `/split-rules/new?destinationType=wallet&destinationId=${encodeURIComponent(
          detail.wallet.id
        )}`,
        {
          state: {
            notice: `Wallet "${detail.wallet.name}" saved! Configure its automatic split rule below.`,
          },
        }
      );
      return;
    }

    setNotice(
      `Wallet "${detail.wallet.name}" created with ₦0.00 starting balance.`
    );
    if (location.pathname === "/wallets/new") {
      navigate("/destinations", { replace: true });
    }
  }

  function handleCloseAddBeneficiaryModal() {
    setAddBeneficiaryOpen(false);
    if (location.pathname === "/beneficiaries/new") {
      navigate("/destinations?tab=beneficiary", { replace: true });
    }
  }

  function handleBeneficiaryCreated(
    detail: BeneficiaryDetailResponse,
    mode: AddBeneficiarySubmitMode
  ) {
    setBeneficiaries((prev) => [
      detail.beneficiary,
      ...prev.filter((b) => b.id !== detail.beneficiary.id),
    ]);
    setAddBeneficiaryOpen(false);

    if (mode === "save_and_rule") {
      navigate(
        `/split-rules/new?destinationType=beneficiary&destinationId=${encodeURIComponent(
          detail.beneficiary.id
        )}`,
        {
          state: {
            notice: `Beneficiary "${detail.beneficiary.name}" saved! Configure its automatic split rule below.`,
          },
        }
      );
      return;
    }

    setNotice(
      `Beneficiary "${detail.beneficiary.name}" (${detail.beneficiary.account_number_masked}) saved. No transfer was initiated.`
    );
    if (location.pathname === "/beneficiaries/new") {
      navigate("/destinations?tab=beneficiary", { replace: true });
    }
  }

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#101828] font-sans">
      <AppTopNav activeTab="Destination" />

      <main className="mx-auto max-w-[1200px] px-4 py-6 sm:px-8 sm:py-7">
        {/* Page Header */}
        <header>
          <h1 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[24px]">
            Destinations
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
            <span className="text-[#667085]">Destinations</span>
          </nav>
        </header>

        {notice && (
          <div
            role="status"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#ABEFC6] bg-[#ECFDF3] px-4 py-3 text-[13px] text-[#067647]"
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-semibold text-[#067647] hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {(cardsError || activityError) && (
          <div
            role="alert"
            className="mt-4 rounded-[12px] border border-[#FECDCA] bg-[#FEF3F2] px-4 py-3 text-[13px] text-[#B42318]"
          >
            {cardsError ?? activityError}
          </div>
        )}

        {/* Top Showcase Card: Wallets & Beneficiary Tabs + 3-Column Gradient Cards */}
        <section className="mt-5 rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)] sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div
              role="tablist"
              aria-label="Destination type tabs"
              className="inline-flex w-full items-center rounded-[10px] border border-[#EAECF0] bg-[#FAFAFB] p-[3px] sm:w-auto"
            >
              <button
                type="button"
                role="tab"
                aria-selected={sectionTab === "wallets"}
                onClick={() => handleSectionSwitch("wallets")}
                className={[
                  "flex-1 cursor-pointer rounded-[7px] px-3.5 py-1.5 text-[13px] transition-all sm:flex-none",
                  sectionTab === "wallets"
                    ? "border border-[#EAECF0] bg-[#FFFFFF] font-medium text-[#101828] shadow-[0_1px_2px_rgba(16,24,40,0.06)]"
                    : "border border-transparent bg-transparent text-[#667085] hover:text-[#101828]",
                ].join(" ")}
              >
                Wallets
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sectionTab === "beneficiary"}
                onClick={() => handleSectionSwitch("beneficiary")}
                className={[
                  "flex-1 cursor-pointer rounded-[7px] px-3.5 py-1.5 text-[13px] transition-all sm:flex-none",
                  sectionTab === "beneficiary"
                    ? "border border-[#EAECF0] bg-[#FFFFFF] font-medium text-[#101828] shadow-[0_1px_2px_rgba(16,24,40,0.06)]"
                    : "border border-transparent bg-transparent text-[#667085] hover:text-[#101828]",
                ].join(" ")}
              >
                Beneficiary
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                if (sectionTab === "wallets") {
                  setCreateWalletOpen(true);
                } else {
                  setAddBeneficiaryOpen(true);
                }
              }}
              className="inline-flex h-[40px] w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border-0 bg-[#249AF3] px-4 text-[13px] font-medium text-[#FFFFFF] shadow-xs transition hover:bg-[#198CE6] sm:w-auto"
            >
              <span>+</span>
              <span>
                {sectionTab === "wallets" ? "Create Wallet" : "Add Beneficiary"}
              </span>
            </button>
          </div>

          {/* Cards Grid */}
          {cardsLoading ? (
            <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((slot) => (
                <div
                  key={slot}
                  className="h-[196px] animate-pulse rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC]"
                />
              ))}
            </div>
          ) : sectionTab === "wallets" ? (
            wallets.length === 0 ? (
              <div className="mt-5 rounded-[16px] border border-dashed border-[#D0D5DD] bg-[#FAFAFB] px-6 py-10 text-center">
                <p className="m-0 text-[15px] font-semibold text-[#101828]">
                  No Wallets Created Yet
                </p>
                <p className="mx-auto mt-1.5 mb-0 max-w-[420px] text-[13px] text-[#667085]">
                  Create purpose wallets for travel, emergencies, or investments so your
                  salary splits fund them automatically.
                </p>
                <button
                  type="button"
                  onClick={() => setCreateWalletOpen(true)}
                  className="mt-4 inline-flex h-[38px] cursor-pointer items-center rounded-[10px] border-0 bg-[#249AF3] px-4 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#198CE6]"
                >
                  + Create Wallet
                </button>
              </div>
            ) : (
              <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {wallets.map((wallet, idx) => {
                  const theme = resolveWalletTheme(wallet, idx);
                  const hasTarget =
                    wallet.target_amount_kobo !== null &&
                    wallet.target_progress_pct !== null;
                  const pct = hasTarget
                    ? Math.round(wallet.target_progress_pct ?? 0)
                    : 0;

                  return (
                    <article
                      key={wallet.id}
                      style={{ background: theme.gradientBg }}
                      className={`flex flex-col justify-between rounded-[16px] border p-5 transition hover:shadow-md ${theme.borderClass}`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <span
                              className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-[#FFFFFF] shadow-xs ${theme.iconBgClass}`}
                            >
                              <WalletCategoryGlyph category={wallet.category} />
                            </span>
                            <div className="min-w-0">
                              <h2 className="m-0 truncate text-[15px] font-semibold text-[#101828]">
                                {wallet.name}
                              </h2>
                              <p className="m-0 mt-0.5 text-[12px] text-[#667085]">
                                {wallet.category === "Travel"
                                  ? "Vacation"
                                  : wallet.category}
                              </p>
                            </div>
                          </div>

                          <p className="m-0 shrink-0 text-[21px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums sm:text-[22px]">
                            {formatWholeOrKoboNaira(
                              wallet.available_balance_kobo,
                              wallet.formatted_available_balance
                            )}
                          </p>
                        </div>

                        <div className="mt-6">
                          <div className="mb-2 flex items-center justify-between text-[12px]">
                            <span className="text-[#475467]">
                              {hasTarget && wallet.formatted_target_amount
                                ? `Target: ${formatWholeOrKoboNaira(
                                    wallet.target_amount_kobo ?? 0,
                                    wallet.formatted_target_amount
                                  )}`
                                : "Goal: Flexible"}
                            </span>
                            <span className="font-semibold text-[#101828] tabular-nums">
                              {hasTarget ? `${pct}%` : "Active"}
                            </span>
                          </div>

                          <StripedTargetProgress
                            progressPct={pct}
                            hasTarget={hasTarget}
                          />
                        </div>
                      </div>

                      <div className="mt-5 border-t border-dashed border-[#D0D5DD]/70 pt-3.5 flex items-center justify-between text-[12px]">
                        <span className="text-[#667085]">
                          Created: {formatCreatedShort(wallet.created_at)}
                        </span>
                        <Link
                          to={`/wallets/${wallet.id}`}
                          className="inline-flex items-center gap-1 font-medium text-[#101828] no-underline hover:text-[#249AF3]"
                        >
                          <span>View wallet</span>
                          <span aria-hidden="true">→</span>
                        </Link>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : beneficiaries.length === 0 ? (
            <div className="mt-5 rounded-[16px] border border-dashed border-[#D0D5DD] bg-[#FAFAFB] px-6 py-10 text-center">
              <p className="m-0 text-[15px] font-semibold text-[#101828]">
                No Beneficiaries Added Yet
              </p>
              <p className="mx-auto mt-1.5 mb-0 max-w-[420px] text-[13px] text-[#667085]">
                Save verified bank recipients like landlords or family members to automate
                salary payouts.
              </p>
              <button
                type="button"
                onClick={() => setAddBeneficiaryOpen(true)}
                className="mt-4 inline-flex h-[38px] cursor-pointer items-center rounded-[10px] border-0 bg-[#249AF3] px-4 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#198CE6]"
              >
                + Add Beneficiary
              </button>
            </div>
          ) : (
            <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {beneficiaries.map((ben, idx) => {
                const theme = ROTATING_THEMES[idx % ROTATING_THEMES.length];

                return (
                  <article
                    key={ben.id}
                    style={{ background: theme.gradientBg }}
                    className={`flex flex-col justify-between rounded-[16px] border p-5 transition hover:shadow-md ${theme.borderClass}`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-[#FFFFFF] shadow-xs ${theme.iconBgClass}`}
                          >
                            <BeneficiaryIcon />
                          </span>
                          <div className="min-w-0">
                            <h2 className="m-0 truncate text-[15px] font-semibold text-[#101828]">
                              {ben.name}
                            </h2>
                            <p className="m-0 mt-0.5 text-[12px] text-[#667085]">
                              {ben.category}
                            </p>
                          </div>
                        </div>

                        <span className="shrink-0 rounded-full border border-[#EAECF0] bg-[#FFFFFF] px-2.5 py-0.5 text-[11px] font-medium text-[#344054]">
                          {ben.bank_name}
                        </span>
                      </div>

                      <div className="mt-5 rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF]/80 px-3.5 py-2.5 text-[12.5px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium text-[#101828]">
                            {ben.account_name}
                          </span>
                          <span className="shrink-0 font-mono text-[12px] text-[#667085]">
                            {ben.account_number_masked}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-5 border-t border-dashed border-[#D0D5DD]/70 pt-3.5 flex items-center justify-between text-[12px]">
                      <span className="text-[#667085]">
                        Added: {formatCreatedShort(ben.created_at)}
                      </span>
                      <Link
                        to={`/beneficiaries/${ben.id}`}
                        className="inline-flex items-center gap-1 font-medium text-[#101828] no-underline hover:text-[#249AF3]"
                      >
                        <span>View beneficiary</span>
                        <span aria-hidden="true">→</span>
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Bottom Activity Table Card */}
        <div className="mt-5">
          <ActivityHistoryCard
            title={
              sectionTab === "wallets"
                ? "All Wallet Activity"
                : "All Beneficiary Activity"
            }
            tabs={ACTIVITY_FLOW_TABS}
            activeTabKey={activityFlow}
            onTabChange={(nextKey) => {
              setActivityFlow(nextKey as ActivityFlowTab);
              setCurrentPage(1);
            }}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            transactions={transactions}
            filteredCount={filteredCount}
            isLoading={activityLoading}
            currentPage={currentPage}
            pageSize={PAGE_SIZE}
            onPageChange={setCurrentPage}
            salaryDisplayLabel="Split from Salary"
            emptyTitle={
              debouncedSearch.trim() || activityFlow !== "all"
                ? "No activity entries match your filters"
                : sectionTab === "wallets"
                  ? "No wallet activity yet"
                  : "No beneficiary payouts yet"
            }
            emptySubtitle={
              debouncedSearch.trim() || activityFlow !== "all"
                ? "Try clearing your search or switching back to All."
                : "Once salary splits or transfers run, entries will appear here."
            }
            onResetEmpty={
              debouncedSearch.trim() || activityFlow !== "all"
                ? () => {
                    setSearchQuery("");
                    setDebouncedSearch("");
                    setActivityFlow("all");
                    setCurrentPage(1);
                  }
                : undefined
            }
          />
        </div>
      </main>

      <CreateWalletModal
        open={createWalletOpen}
        token={token}
        onClose={handleCloseCreateWalletModal}
        onCreated={handleWalletCreated}
      />

      <AddBeneficiaryModal
        open={addBeneficiaryOpen}
        token={token}
        onClose={handleCloseAddBeneficiaryModal}
        onCreated={handleBeneficiaryCreated}
      />
    </div>
  );
}
