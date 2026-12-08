import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  activateSplitRule,
  deleteSplitRule,
  fetchSplitRules,
  pauseSplitRule,
  resumeSplitRule,
  type SplitDestinationType,
  type SplitRuleDetailResponse,
  type SplitRuleFilter,
  type SplitRuleListResponse,
  type SplitRuleRead,
} from "../api/splitRules";
import { AppTopNav } from "../components/AppTopNav";
import { CreateSplitRuleModal } from "../components/CreateSplitRuleModal";
import { DestinationModalShell } from "../components/DestinationModalShell";
import { useAuth } from "../context/AuthContext";

interface SplitRulesLocationState {
  notice?: string;
}

type RulesTableFilter = "all" | "active" | "paused";

const PAGE_SIZE = 10;

const SEGMENT_PALETTE = [
  {
    dotClass: "bg-[#249AF3]",
    stripeBg:
      "repeating-linear-gradient(-45deg, #249AF3 0px, #249AF3 5px, #1788E0 5px, #1788E0 10px)",
  },
  {
    dotClass: "bg-[#06B6D4]",
    stripeBg:
      "repeating-linear-gradient(-45deg, #06B6D4 0px, #06B6D4 5px, #0891B2 5px, #0891B2 10px)",
  },
  {
    dotClass: "bg-[#0A0D14]",
    stripeBg:
      "repeating-linear-gradient(-45deg, #0A0D14 0px, #0A0D14 5px, #1F2633 5px, #1F2633 10px)",
  },
  {
    dotClass: "bg-[#0B4F6C]",
    stripeBg:
      "repeating-linear-gradient(-45deg, #0B4F6C 0px, #0B4F6C 5px, #0E6285 5px, #0E6285 10px)",
  },
  {
    dotClass: "bg-[#0B3B8C]",
    stripeBg:
      "repeating-linear-gradient(-45deg, #0B3B8C 0px, #0B3B8C 5px, #134AA8 5px, #134AA8 10px)",
  },
  {
    dotClass: "bg-[#249AF3]",
    stripeBg:
      "repeating-linear-gradient(-45deg, #249AF3 0px, #249AF3 5px, #1788E0 5px, #1788E0 10px)",
  },
] as const;

function formatWholeOrKoboNaira(amountKobo: number, fallbackFormatted?: string): string {
  if (!Number.isFinite(amountKobo)) return fallbackFormatted ?? "₦0";
  if (amountKobo % 100 === 0) {
    return `₦${Math.abs(amountKobo / 100).toLocaleString("en-NG", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    })}`;
  }
  return (
    fallbackFormatted ??
    `₦${(amountKobo / 100).toLocaleString("en-NG", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`
  );
}

function formatRuleMethodDisplay(rule: SplitRuleRead): string {
  if (rule.method === "fixed") {
    return formatWholeOrKoboNaira(rule.value_kobo ?? rule.value, rule.formatted_allocation);
  }
  return rule.formatted_allocation;
}

function formatDestinationDisplay(rule: SplitRuleRead): string {
  if (rule.destination_type === "beneficiary") {
    return rule.destination.bank_name
      ? `${rule.destination.name} (${rule.destination.bank_name})`
      : rule.destination.name;
  }
  return `${rule.destination.name} (wallet)`;
}

function formatRuleDateTime(iso: string | null): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;

  const datePart = parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const timePart = parsed
    .toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
    .replace(/\s+/g, "");

  return `${datePart} | ${timePart}`;
}

interface SplitRulesPageProps {
  initialCreateOpen?: boolean;
}

export function SplitRulesPage({
  initialCreateOpen = false,
}: SplitRulesPageProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { token } = useAuth();

  const initialNotice =
    (location.state as SplitRulesLocationState | null)?.notice ?? null;

  const queryDestTypeRaw = searchParams.get("destinationType");
  const initialDestType: SplitDestinationType | undefined =
    queryDestTypeRaw === "beneficiary"
      ? "beneficiary"
      : queryDestTypeRaw === "wallet"
        ? "wallet"
        : undefined;
  const initialDestId = searchParams.get("destinationId") ?? undefined;

  const [createModalOpen, setCreateModalOpen] = useState(initialCreateOpen);
  const [filter, setFilter] = useState<RulesTableFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);

  const [data, setData] = useState<SplitRuleListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyRuleId, setBusyRuleId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SplitRuleRead | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(initialNotice);

  useEffect(() => {
    if (initialCreateOpen) {
      setCreateModalOpen(true);
    }
  }, [initialCreateOpen]);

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

  const loadRules = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const res = await fetchSplitRules(
          token,
          filter as SplitRuleFilter,
          signal,
          debouncedSearch.trim() || undefined
        );
        if (!signal?.aborted) {
          setData(res);
          setError(null);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError ? err.message : "Unable to load split rules."
        );
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [token, filter, debouncedSearch]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadRules(controller.signal);
    return () => controller.abort();
  }, [loadRules]);

  const rules = data?.rules ?? [];
  const totalPages = Math.max(1, Math.ceil(rules.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const pagedRules = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return rules.slice(start, start + PAGE_SIZE);
  }, [rules, safePage]);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [filter, debouncedSearch, safePage, rules.length]);

  const allSelected =
    pagedRules.length > 0 && pagedRules.every((r) => selectedIds.has(r.id));

  function toggleSelectAll() {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(pagedRules.map((r) => r.id)));
    }
  }

  function toggleRowSelection(ruleId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(ruleId)) {
        next.delete(ruleId);
      } else {
        next.add(ruleId);
      }
      return next;
    });
  }

  async function handleToggleStatus(rule: SplitRuleRead) {
    if (!token) return;
    if (rule.status === "draft" && !rule.destination.available) {
      navigate(`/split-rules/${rule.id}`);
      return;
    }

    setError(null);
    setBusyRuleId(rule.id);
    try {
      if (rule.status === "active") {
        await pauseSplitRule(token, rule.id);
        setNotice(`Rule "${rule.name}" paused.`);
      } else if (rule.status === "paused") {
        await resumeSplitRule(token, rule.id);
        setNotice(`Rule "${rule.name}" resumed.`);
      } else {
        await activateSplitRule(token, rule.id);
        setNotice(`Rule "${rule.name}" activated.`);
      }
      await loadRules();
    } catch (err) {
      if (err instanceof ApiError && err.status === 403 && rule.status === "draft") {
        navigate(`/split-rules/${rule.id}`);
        return;
      }
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to update split rule status."
      );
    } finally {
      setBusyRuleId(null);
    }
  }

  function handleCloseCreateModal() {
    setCreateModalOpen(false);
    if (location.pathname === "/split-rules/new") {
      navigate("/split-rules", { replace: true });
    }
  }

  function handleRuleCreated(
    detail: SplitRuleDetailResponse,
    activated: boolean,
    activationNotice?: string | null
  ) {
    setCreateModalOpen(false);
    setNotice(
      activationNotice ??
        (activated
          ? `Split rule "${detail.rule.name}" created and activated.`
          : `Draft split rule "${detail.rule.name}" saved.`)
    );
    if (location.pathname === "/split-rules/new") {
      navigate("/split-rules", { replace: true });
    }
    void loadRules();
  }

  async function handleConfirmDelete() {
    if (!token || !deleteTarget) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await deleteSplitRule(token, deleteTarget.id);
      setNotice(res.message);
      setDeleteTarget(null);
      await loadRules();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not delete split rule."
      );
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  const summary = data?.summary;
  const baselineKobo = summary?.monthly_salary_baseline_kobo ?? 0;
  const totalAllocatedKobo = summary?.total_allocated_kobo ?? 0;
  const spendRemainderKobo = summary?.spend_remainder_kobo ?? 0;
  const allocationPct = summary?.allocation_pct ?? 0;
  const segments = summary?.segments ?? [];

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#101828] font-sans">
      <AppTopNav activeTab="Split Rules" />

      <main className="mx-auto max-w-[1200px] px-4 py-6 sm:px-8 sm:py-7">
        {/* Header Row: Title + Breadcrumb left, + Add New Rule CTA right */}
        <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[24px]">
              Split Rules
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
              <span className="text-[#667085]">Split Rules</span>
            </nav>
          </div>

          <button
            type="button"
            onClick={() => setCreateModalOpen(true)}
            className="inline-flex h-[42px] w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border-0 bg-[#249AF3] px-4 text-[13px] font-medium text-[#FFFFFF] shadow-xs transition-colors hover:bg-[#198CE6] sm:w-auto"
          >
            <span>+</span>
            <span>Add New Rule</span>
          </button>
        </header>

        {data && !data.kyc_approved && (
          <div
            role="status"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#FEDF89] bg-[#FFFAEB] px-4 py-3 text-[13px] text-[#B54708]"
          >
            <span>
              {data.execution_blocked_reason ||
                "You can draft and prioritize split rules now; KYC approval is required before activating them."}
            </span>
            <button
              type="button"
              onClick={() => navigate("/kyc")}
              className="h-[34px] shrink-0 cursor-pointer rounded-[8px] border border-[#F59E0B] bg-[#FFFFFF] px-3 text-[12.5px] font-semibold text-[#93370D] hover:bg-[#FFFBEB]"
            >
              Complete KYC
            </button>
          </div>
        )}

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

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-[12px] border border-[#FECDCA] bg-[#FEF3F2] px-4 py-3 text-[13px] text-[#B42318]"
          >
            {error}
          </div>
        )}

        {/* Top Allocation Overview Card */}
        <section
          aria-label="Salary allocation overview"
          style={{
            background: "linear-gradient(180deg, #F0F8FF 0%, #FFFFFF 55%)",
          }}
          className="mt-5 rounded-[20px] border border-[#EAECF0] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.03)] sm:p-6"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="m-0 text-[12px] font-medium text-[#667085]">
                Monthly Salary Baseline
              </p>
              <p className="mt-1 mb-0 text-[28px] font-semibold tracking-[-0.025em] text-[#101828] tabular-nums sm:text-[32px]">
                {formatWholeOrKoboNaira(
                  baselineKobo,
                  summary?.formatted_monthly_salary_baseline
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-start gap-6 sm:gap-8 sm:text-right">
              <div>
                <p className="m-0 text-[12px] font-medium text-[#667085]">
                  Total Allocated
                </p>
                <p className="mt-1 mb-0 text-[18px] font-semibold tracking-[-0.015em] text-[#101828] tabular-nums sm:text-[19px]">
                  {formatWholeOrKoboNaira(
                    totalAllocatedKobo,
                    summary?.formatted_total_allocated
                  )}
                </p>
              </div>

              <div>
                <p className="m-0 text-[12px] font-medium text-[#667085]">
                  Spend Account Remainder
                </p>
                <p className="mt-1 mb-0 text-[18px] font-semibold tracking-[-0.015em] text-[#12B76A] tabular-nums sm:text-[19px]">
                  {formatWholeOrKoboNaira(
                    spendRemainderKobo,
                    summary?.formatted_spend_remainder
                  )}
                </p>
              </div>
            </div>
          </div>

          {/* Allocation Progress Label Row */}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
            <p className="m-0 text-[#475467]">
              Allocation Progress:{" "}
              <span className="font-semibold text-[#101828] tabular-nums">
                {Math.round(allocationPct)}% of Salary
              </span>
            </p>
            <span className="text-[#667085] tabular-nums">
              {formatWholeOrKoboNaira(
                spendRemainderKobo,
                summary?.formatted_spend_remainder
              )}{" "}
              unallocated
            </span>
          </div>

          {/* Segmented Striped Allocation Bar */}
          <div
            role="img"
            aria-label={`Salary allocation progress bar showing ${Math.round(allocationPct)}% allocated`}
            className="mt-2.5 flex h-[22px] w-full overflow-hidden rounded-[8px] bg-[#F2F4F7]"
          >
            {segments.map((seg, idx) => {
              const style = SEGMENT_PALETTE[idx % SEGMENT_PALETTE.length];
              return (
                <div
                  key={seg.rule_id}
                  title={`${seg.destination_name}: ${seg.formatted_allocated} (${seg.share_pct}%)`}
                  style={{
                    width: `${seg.share_pct}%`,
                    minWidth: seg.share_pct > 0 ? "6px" : undefined,
                    background: style.stripeBg,
                  }}
                  className="h-full transition-all duration-300 first:rounded-l-[8px]"
                />
              );
            })}
          </div>

          {/* Legend */}
          <div className="mt-3.5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[12px] text-[#475467]">
            {segments.map((seg, idx) => {
              const style = SEGMENT_PALETTE[idx % SEGMENT_PALETTE.length];
              return (
                <span
                  key={seg.rule_id}
                  className="inline-flex items-center gap-1.5"
                >
                  <span
                    aria-hidden="true"
                    className={`inline-block h-2 w-2 rounded-full ${style.dotClass}`}
                  />
                  <span>{seg.destination_name}</span>
                </span>
              );
            })}
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block h-2 w-2 rounded-full bg-[#D0D5DD]"
              />
              <span>Spend Balance</span>
            </span>
          </div>
        </section>

        {/* Bottom Card: All Salary Rules */}
        <section
          aria-labelledby="all-salary-rules-heading"
          className="mt-5 rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] shadow-[0_1px_2px_rgba(16,24,40,0.03)]"
        >
          {/* Card Toolbar */}
          <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-5">
            <h2
              id="all-salary-rules-heading"
              className="m-0 text-[15.5px] font-medium text-[#101828]"
            >
              All Salary Rules
            </h2>

            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <div className="relative w-full sm:w-[190px]">
                <svg
                  width="15"
                  height="15"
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
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search"
                  aria-label="Search split rules"
                  className="h-[36px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] pl-9 pr-3 text-[13px] text-[#101828] placeholder:text-[#98A2B3] focus:border-[#249AF3] focus:outline-none"
                />
              </div>

              <div
                role="tablist"
                aria-label="Filter split rules"
                className="inline-flex w-full items-center rounded-[10px] border border-[#EAECF0] bg-[#FAFAFB] p-[3px] sm:w-auto"
              >
                {(
                  [
                    { key: "all", label: "All" },
                    { key: "active", label: "Active" },
                    { key: "paused", label: "Paused" },
                  ] as const
                ).map((tab) => {
                  const isActive = filter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => {
                        setFilter(tab.key);
                        setCurrentPage(1);
                      }}
                      className={[
                        "flex-1 cursor-pointer rounded-[7px] px-3 py-1 text-[12.5px] whitespace-nowrap transition-all sm:flex-none",
                        isActive
                          ? "border border-[#EAECF0] bg-[#FFFFFF] font-medium text-[#101828] shadow-[0_1px_2px_rgba(16,24,40,0.06)]"
                          : "border border-transparent bg-transparent text-[#667085] hover:text-[#101828]",
                      ].join(" ")}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Inset Table / Mobile Cards */}
          <div className="px-4 sm:px-6">
            {loading ? (
              <div className="space-y-2.5 rounded-[12px] border border-[#EAECF0] p-4">
                {Array.from({ length: 3 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-[46px] animate-pulse rounded-[8px] bg-[#F2F4F7]"
                  />
                ))}
              </div>
            ) : pagedRules.length === 0 ? (
              <div className="rounded-[12px] border border-[#EAECF0] px-6 py-12 text-center">
                <p className="m-0 text-[15px] font-medium text-[#101828]">
                  {debouncedSearch.trim() || filter !== "all"
                    ? "No salary rules match your filters"
                    : "No salary rules configured yet"}
                </p>
                <p className="mx-auto mt-1 mb-0 max-w-[420px] text-[13px] text-[#667085]">
                  {debouncedSearch.trim() || filter !== "all"
                    ? "Try clearing your search or switching back to All."
                    : "Add your first split rule to allocate confirmed salary across your wallets and beneficiaries."}
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                  {(debouncedSearch.trim() || filter !== "all") && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery("");
                        setDebouncedSearch("");
                        setFilter("all");
                        setCurrentPage(1);
                      }}
                      className="inline-flex h-[36px] cursor-pointer items-center rounded-[8px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[12.5px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
                    >
                      Reset View
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCreateModalOpen(true)}
                    className="inline-flex h-[36px] cursor-pointer items-center rounded-[8px] border-0 bg-[#249AF3] px-4 text-[12.5px] font-medium text-[#FFFFFF] hover:bg-[#198CE6]"
                  >
                    + Add New Rule
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Desktop & Tablet Inset Table */}
                <div className="hidden overflow-x-auto rounded-[12px] border border-[#EAECF0] md:block">
                  <table className="w-full min-w-[780px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-[#EAECF0] bg-[#FAFAFB] text-[12px] font-medium text-[#667085]">
                        <th className="w-11 py-3 pl-4 pr-2">
                          <input
                            type="checkbox"
                            aria-label="Select all rules on this page"
                            checked={allSelected}
                            onChange={toggleSelectAll}
                            className="h-4 w-4 cursor-pointer rounded-[4px] border border-[#D0D5DD] accent-[#249AF3] align-middle"
                          />
                        </th>
                        <th className="py-3 pr-4">Rule Name</th>
                        <th className="py-3 pr-4">Destination</th>
                        <th className="py-3 pr-4">Method</th>
                        <th className="py-3 pr-4">Date Created</th>
                        <th className="py-3 pr-4">Allocated This Month</th>
                        <th className="py-3 pr-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F2F4F7] bg-[#FFFFFF] text-[13px]">
                      {pagedRules.map((rule) => {
                        const busy = busyRuleId === rule.id;
                        const isChecked = selectedIds.has(rule.id);

                        return (
                          <tr
                            key={rule.id}
                            onClick={() => navigate(`/split-rules/${rule.id}`)}
                            className="cursor-pointer transition-colors hover:bg-[#F9FAFB]"
                          >
                            <td
                              className="py-3.5 pl-4 pr-2"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                aria-label={`Select rule ${rule.name}`}
                                checked={isChecked}
                                onChange={() => toggleRowSelection(rule.id)}
                                className="h-4 w-4 cursor-pointer rounded-[4px] border border-[#D0D5DD] accent-[#249AF3] align-middle"
                              />
                            </td>

                            <td className="py-3.5 pr-4 font-normal text-[#101828]">
                              <div className="flex items-center gap-2">
                                <span className="truncate max-w-[210px]">
                                  {rule.name}
                                </span>
                                {rule.status === "paused" && (
                                  <span className="inline-flex rounded-full bg-[#FFFAEB] px-2 py-0.5 text-[10.5px] font-medium text-[#B54708]">
                                    Paused
                                  </span>
                                )}
                                {rule.status === "draft" && (
                                  <span className="inline-flex rounded-full bg-[#F2F4F7] px-2 py-0.5 text-[10.5px] font-medium text-[#475467]">
                                    Draft
                                  </span>
                                )}
                              </div>
                            </td>

                            <td className="py-3.5 pr-4 text-[#344054]">
                              <span className="block truncate max-w-[240px]">
                                {formatDestinationDisplay(rule)}
                              </span>
                            </td>

                            <td className="py-3.5 pr-4 whitespace-nowrap text-[#101828] tabular-nums">
                              {formatRuleMethodDisplay(rule)}
                            </td>

                            <td className="py-3.5 pr-4 whitespace-nowrap text-[#344054]">
                              {formatRuleDateTime(rule.created_at)}
                            </td>

                            <td className="py-3.5 pr-4 font-semibold whitespace-nowrap text-[#101828] tabular-nums">
                              {formatWholeOrKoboNaira(
                                rule.allocated_this_month_kobo ?? 0,
                                rule.formatted_allocated_this_month
                              )}
                            </td>

                            <td
                              className="py-3.5 pr-4 text-right whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  disabled={busy}
                                  title={
                                    rule.status === "active"
                                      ? "Pause rule"
                                      : rule.status === "paused"
                                        ? "Resume rule"
                                        : "Activate rule"
                                  }
                                  aria-label={
                                    rule.status === "active"
                                      ? `Pause ${rule.name}`
                                      : rule.status === "paused"
                                        ? `Resume ${rule.name}`
                                        : `Activate ${rule.name}`
                                  }
                                  onClick={() => void handleToggleStatus(rule)}
                                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] border-0 bg-transparent text-[#344054] transition-colors hover:bg-[#F2F4F7] hover:text-[#101828] disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  {rule.status === "active" ? (
                                    <svg
                                      width="15"
                                      height="15"
                                      viewBox="0 0 24 24"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="2"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      aria-hidden="true"
                                    >
                                      <rect x="6" y="4" width="4" height="16" rx="1" />
                                      <rect x="14" y="4" width="4" height="16" rx="1" />
                                    </svg>
                                  ) : (
                                    <svg
                                      width="15"
                                      height="15"
                                      viewBox="0 0 24 24"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="2"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      aria-hidden="true"
                                    >
                                      <polygon points="6 4 20 12 6 20 6 4" />
                                    </svg>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  title="Edit rule"
                                  aria-label={`Edit ${rule.name}`}
                                  onClick={() =>
                                    navigate(`/split-rules/${rule.id}/edit`)
                                  }
                                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] border-0 bg-transparent text-[#344054] transition-colors hover:bg-[#F2F4F7] hover:text-[#101828]"
                                >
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
                                    <path d="M12 20h9" />
                                    <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                                  </svg>
                                </button>

                                <button
                                  type="button"
                                  title="Delete rule"
                                  aria-label={`Delete ${rule.name}`}
                                  onClick={() => setDeleteTarget(rule)}
                                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] border-0 bg-transparent text-[#F04438] transition-colors hover:bg-[#FEF3F2]"
                                >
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
                                    <polyline points="3 6 5 6 21 6" />
                                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                                  </svg>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Responsive Cards (< md) */}
                <div className="space-y-2.5 md:hidden">
                  {pagedRules.map((rule) => {
                    const busy = busyRuleId === rule.id;
                    return (
                      <article
                        key={rule.id}
                        className="rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] p-3.5 transition-colors hover:border-[#D0D5DD]"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <Link
                            to={`/split-rules/${rule.id}`}
                            className="min-w-0 flex-1 no-underline"
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="m-0 truncate text-[14px] font-semibold text-[#101828]">
                                {rule.name}
                              </p>
                              {rule.status !== "active" && (
                                <span
                                  className={[
                                    "inline-flex rounded-full px-2 py-0.5 text-[10.5px] font-medium capitalize",
                                    rule.status === "paused"
                                      ? "bg-[#FFFAEB] text-[#B54708]"
                                      : "bg-[#F2F4F7] text-[#475467]",
                                  ].join(" ")}
                                >
                                  {rule.status}
                                </span>
                              )}
                            </div>
                            <p className="m-0 mt-0.5 truncate text-[12.5px] text-[#667085]">
                              {formatDestinationDisplay(rule)}
                            </p>
                          </Link>

                          <div className="shrink-0 text-right">
                            <p className="m-0 text-[13.5px] font-semibold text-[#101828] tabular-nums">
                              {formatRuleMethodDisplay(rule)}
                            </p>
                            <p className="m-0 mt-0.5 text-[11.5px] text-[#667085] tabular-nums">
                              This mo:{" "}
                              {formatWholeOrKoboNaira(
                                rule.allocated_this_month_kobo ?? 0,
                                rule.formatted_allocated_this_month
                              )}
                            </p>
                          </div>
                        </div>

                        <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#F2F4F7] pt-2.5">
                          <span className="text-[11.5px] text-[#667085]">
                            {formatRuleDateTime(rule.created_at)}
                          </span>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              aria-label={
                                rule.status === "active"
                                  ? `Pause ${rule.name}`
                                  : rule.status === "paused"
                                    ? `Resume ${rule.name}`
                                    : `Activate ${rule.name}`
                              }
                              onClick={() => void handleToggleStatus(rule)}
                              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] border border-[#EAECF0] bg-[#FFFFFF] text-[#344054] hover:bg-[#F9FAFB] disabled:opacity-50"
                            >
                              {rule.status === "active" ? (
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <rect x="6" y="4" width="4" height="16" rx="1" />
                                  <rect x="14" y="4" width="4" height="16" rx="1" />
                                </svg>
                              ) : (
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <polygon points="6 4 20 12 6 20 6 4" />
                                </svg>
                              )}
                            </button>

                            <button
                              type="button"
                              aria-label={`Edit ${rule.name}`}
                              onClick={() =>
                                navigate(`/split-rules/${rule.id}/edit`)
                              }
                              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] border border-[#EAECF0] bg-[#FFFFFF] text-[#344054] hover:bg-[#F9FAFB]"
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M12 20h9" />
                                <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                              </svg>
                            </button>

                            <button
                              type="button"
                              aria-label={`Delete ${rule.name}`}
                              onClick={() => setDeleteTarget(rule)}
                              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] border border-[#FEE4E2] bg-[#FEF3F2] text-[#F04438] hover:bg-[#FEE4E2]"
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <polyline points="3 6 5 6 21 6" />
                                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                              </svg>
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* Card Footer */}
          <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-5">
            <p className="m-0 text-[12.5px] text-[#667085]">
              Showing{" "}
              <span className="font-medium text-[#475467]">
                {pagedRules.length}
              </span>{" "}
              of{" "}
              <span className="font-medium text-[#475467]">
                {rules.length.toLocaleString()}
              </span>{" "}
              activity entries
            </p>

            {totalPages > 1 && (
              <nav
                aria-label="Split rules pagination"
                className="flex flex-wrap items-center gap-1"
              >
                <button
                  type="button"
                  aria-label="Previous page"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage(Math.max(1, safePage - 1))}
                  className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-transparent bg-transparent text-[#667085] transition hover:bg-[#F2F4F7] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="15 18 9 12 15 6" />
                  </svg>
                </button>

                {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => (
                  <button
                    key={page}
                    type="button"
                    onClick={() => setCurrentPage(page)}
                    aria-current={page === safePage ? "page" : undefined}
                    className={[
                      "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[12.5px] transition",
                      page === safePage
                        ? "bg-[#0A0D14] font-semibold text-[#FFFFFF]"
                        : "bg-transparent font-medium text-[#475467] hover:bg-[#F2F4F7]",
                    ].join(" ")}
                  >
                    {page}
                  </button>
                ))}

                <button
                  type="button"
                  aria-label="Next page"
                  disabled={safePage >= totalPages}
                  onClick={() =>
                    setCurrentPage(Math.min(totalPages, safePage + 1))
                  }
                  className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[#EAECF0] bg-[#FFFFFF] text-[#344054] transition hover:bg-[#F9FAFB] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
              </nav>
            )}
          </div>
        </section>
      </main>

      {/* Create Split Rule Modal */}
      <CreateSplitRuleModal
        open={createModalOpen}
        token={token}
        kycApproved={Boolean(data?.kyc_approved)}
        initialDestinationType={initialDestType}
        initialDestinationId={initialDestId}
        onClose={handleCloseCreateModal}
        onCreated={handleRuleCreated}
      />

      {/* Delete Rule Confirmation Modal */}
      <DestinationModalShell
        open={deleteTarget !== null}
        title="Delete Split Rule"
        closeLabel="Close delete split rule modal"
        busy={deleting}
        onClose={() => setDeleteTarget(null)}
      >
        <div className="space-y-4 text-center">
          <p className="m-0 text-[14px] leading-relaxed text-[#475467]">
            Are you sure you want to delete{" "}
            <strong className="font-semibold text-[#101828]">
              {deleteTarget?.name}
            </strong>
            ? Future salary deposits will no longer allocate to{" "}
            <strong className="font-semibold text-[#101828]">
              {deleteTarget?.destination.name}
            </strong>
            , while your past execution audit history remains preserved.
          </p>

          <div className="mt-5 grid grid-cols-1 gap-3 border-t border-[#F2F4F7] pt-5 sm:grid-cols-2">
            <button
              type="button"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
              className="inline-flex h-[44px] w-full cursor-pointer items-center justify-center rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] px-4 text-[14px] font-medium text-[#344054] hover:bg-[#F9FAFB] disabled:opacity-60"
            >
              Cancel
            </button>

            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
              className="inline-flex h-[44px] w-full cursor-pointer items-center justify-center rounded-[12px] border-0 bg-[#F04438] px-4 text-[14px] font-medium text-[#FFFFFF] hover:bg-[#D92D20] disabled:opacity-60"
            >
              {deleting ? "Deleting..." : "Delete Rule"}
            </button>
          </div>
        </div>
      </DestinationModalShell>
    </div>
  );
}
