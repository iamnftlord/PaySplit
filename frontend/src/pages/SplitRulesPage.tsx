import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  fetchExpectedSalaryDate,
  type ExpectedSalaryScheduleResponse,
} from "../api/salary";
import {
  fetchSplitExecutions,
  previewRunNow,
  type RunNowPreviewResponse,
  type SplitExecutionRead,
} from "../api/splitExecutions";
import {
  fetchSplitRules,
  pauseSplitRule,
  resumeSplitRule,
  type SplitRuleFilter,
  type SplitRuleListResponse,
  type SplitRuleRead,
} from "../api/splitRules";
import { AppTopNav } from "../components/AppTopNav";
import { RunNowModal } from "../components/RunNowModal";
import { useAuth } from "../context/AuthContext";

interface SplitRulesLocationState {
  notice?: string;
}

type HistoryStatusFilter =
  | "all"
  | "successful"
  | "partially_completed"
  | "pending"
  | "failed";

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

function formatDateTime(iso: string): string {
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

function RuleStatusBadge({ rule }: { rule: SplitRuleRead }) {
  if (rule.status === "active" && !rule.operational_ready) {
    return (
      <span className="inline-flex items-center rounded-full bg-[#FFFAEB] px-2.5 py-0.5 text-[11.5px] font-medium text-[#B54708]">
        Active • Awaiting Eligibility
      </span>
    );
  }
  if (rule.status === "active") {
    return (
      <span className="inline-flex items-center rounded-full bg-[#ECFDF3] px-2.5 py-0.5 text-[11.5px] font-medium text-[#067647]">
        Active
      </span>
    );
  }
  if (rule.status === "paused") {
    return (
      <span className="inline-flex items-center rounded-full bg-[#FFFAEB] px-2.5 py-0.5 text-[11.5px] font-medium text-[#B54708]">
        Paused
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-[#F2F4F7] px-2.5 py-0.5 text-[11.5px] font-medium text-[#475467]">
      Draft
    </span>
  );
}

function ExecutionStatusBadge({ status }: { status: SplitExecutionRead["status"] }) {
  const styles: Record<SplitExecutionRead["status"], string> = {
    successful: "bg-[#ECFDF3] text-[#067647]",
    partially_completed: "bg-[#FFFAEB] text-[#B54708]",
    pending: "bg-[#FFFAEB] text-[#B54708]",
    processing: "bg-[#F0F9FF] text-[#026AA2]",
    failed: "bg-[#FEF2F2] text-[#B42318]",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11.5px] font-medium capitalize ${styles[status]}`}
    >
      {status.replace(/_/g, " ")}
    </span>
  );
}

export function SplitRulesPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { token } = useAuth();

  const initialNotice =
    (location.state as SplitRulesLocationState | null)?.notice ?? null;

  const [filter, setFilter] = useState<SplitRuleFilter>("all");
  const [historyFilter, setHistoryFilter] = useState<HistoryStatusFilter>("all");
  const [data, setData] = useState<SplitRuleListResponse | null>(null);
  const [executions, setExecutions] = useState<SplitExecutionRead[]>([]);
  const [expectedSchedule, setExpectedSchedule] =
    useState<ExpectedSalaryScheduleResponse | null>(null);
  const [runNowPreview, setRunNowPreview] =
    useState<RunNowPreviewResponse | null>(null);

  const [runNowOpen, setRunNowOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyRuleId, setBusyRuleId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(initialNotice);

  const loadData = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const [rulesRes, execRes, scheduleRes, previewRes] = await Promise.all([
          fetchSplitRules(token, filter, signal),
          fetchSplitExecutions(
            token,
            { limit: 25, status: historyFilter },
            signal
          ),
          fetchExpectedSalaryDate(token, signal),
          previewRunNow(token, signal),
        ]);
        if (!signal?.aborted) {
          setData(rulesRes);
          setExecutions(execRes.executions);
          setExpectedSchedule(scheduleRes);
          setRunNowPreview(previewRes);
          setError(null);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Unable to load split rules and history."
        );
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [token, filter, historyFilter]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadData(controller.signal);
    return () => controller.abort();
  }, [loadData]);

  async function handleTogglePauseResume(rule: SplitRuleRead) {
    if (!token) return;
    setError(null);
    setBusyRuleId(rule.id);
    try {
      if (rule.status === "active") {
        await pauseSplitRule(token, rule.id);
        setNotice(`Rule "${rule.name}" paused.`);
      } else if (rule.status === "paused") {
        await resumeSplitRule(token, rule.id);
        setNotice(`Rule "${rule.name}" resumed.`);
      }
      await loadData();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to update split rule status."
      );
    } finally {
      setBusyRuleId(null);
    }
  }

  const rules = data?.rules ?? [];
  const counts = data?.counts ?? { all: 0, active: 0, paused: 0, draft: 0 };
  const canRunNow = Boolean(runNowPreview?.eligible);

  return (
    <div className="min-h-screen bg-[#F8FAFC] font-sans text-[#101828]">
      <AppTopNav activeTab="Split Rules" />

      {/* Atmospheric Dark Header */}
      <section
        aria-label="Split rules and history overview"
        className="relative overflow-hidden text-[#FFFFFF]"
        style={{
          background:
            "radial-gradient(50% 130% at 50% 45%, #072844 0%, #041525 58%, #020810 100%)",
        }}
      >
        <div className="mx-auto flex max-w-[1200px] flex-col gap-5 px-4 py-7 sm:px-8 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="m-0 text-[12px] font-medium tracking-wide text-[#7DD3FC] uppercase">
              Priority Allocation &amp; Audit History
            </p>
            <h1 className="mt-1 mb-0 text-[26px] font-semibold tracking-[-0.02em] text-[#FFFFFF] sm:text-[30px]">
              Split Rules &amp; History
            </h1>
            <p className="mt-1.5 mb-0 max-w-[580px] text-[13.5px] leading-relaxed text-[#98A2B3]">
              Manage allocation rules in ascending priority order (1 → 10), track your next
              expected salary split cycle, and audit every historical distribution.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => navigate("/dashboard")}
              className="inline-flex h-[42px] cursor-pointer items-center rounded-[12px] border border-white/20 bg-white/5 px-4 text-[13.5px] font-medium text-[#FFFFFF] transition-colors hover:bg-white/10"
            >
              Back to Dashboard
            </button>

            {/* 10.4: Run Now appears strictly when eligible unallocated salary funds & rules exist */}
            {canRunNow && (
              <button
                type="button"
                onClick={() => setRunNowOpen(true)}
                className="inline-flex h-[42px] cursor-pointer items-center rounded-[12px] border border-[#38BDF8]/50 bg-[#0C2B46] px-4 text-[13.5px] font-medium text-[#7DD3FC] transition-colors hover:bg-[#12395B]"
              >
                Run Now
              </button>
            )}

            <button
              type="button"
              onClick={() => navigate("/split-rules/new")}
              className="inline-flex h-[42px] cursor-pointer items-center gap-1.5 rounded-[12px] border-0 bg-[#249AF3] px-4 text-[13.5px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3]"
            >
              <span>+ Create Split Rule</span>
            </button>
          </div>
        </div>
      </section>

      {/* Key Split & Schedule Summary Strip (10.4) */}
      <section aria-label="Split schedule and funds overview" className="border-b border-[#EAECF0] bg-[#FFFFFF]">
        <div className="mx-auto grid max-w-[1200px] grid-cols-1 gap-4 px-4 py-5 sm:grid-cols-2 sm:px-8 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => navigate("/salary-account")}
            className="w-full cursor-pointer rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 text-left shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-colors hover:border-[#D0D5DD]"
          >
            <p className="m-0 text-[12.5px] font-medium text-[#667085]">
              Next Expected Split Date
            </p>
            <p className="mt-1.5 mb-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828]">
              {formatShortDate(expectedSchedule?.next_expected_date ?? null)}
            </p>
            <p className="mt-1 mb-0 text-[11.5px] text-[#667085]">
              {expectedSchedule?.expected_salary_day
                ? `${expectedSchedule.status_label} • Estimate only`
                : "Set pay day on Salary Account →"}
            </p>
          </button>

          <div className="rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
            <p className="m-0 text-[12.5px] font-medium text-[#667085]">
              Unallocated Salary Balance
            </p>
            <p className="mt-1.5 mb-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums">
              {runNowPreview?.formatted_available_funds ?? "₦0.00"}
            </p>
            <p className="mt-1 mb-0 truncate text-[11.5px] text-[#667085]">
              {canRunNow
                ? `Eligible to split ${runNowPreview?.formatted_planned_total}`
                : runNowPreview?.reason || "No eligible unallocated balance"}
            </p>
          </div>

          <div className="rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
            <p className="m-0 text-[12.5px] font-medium text-[#667085]">
              Active Split Rules
            </p>
            <p className="mt-1.5 mb-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums">
              {counts.active}{" "}
              <span className="text-[14px] font-normal text-[#667085]">
                of {counts.all} configured
              </span>
            </p>
            <p className="mt-1 mb-0 text-[11.5px] text-[#667085]">
              {counts.paused} paused • {counts.draft} draft
            </p>
          </div>

          <div className="rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
            <p className="m-0 text-[12.5px] font-medium text-[#667085]">
              Recorded Executions
            </p>
            <p className="mt-1.5 mb-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums">
              {executions.length}
            </p>
            <p className="mt-1 mb-0 text-[11.5px] text-[#667085]">
              Automatic &amp; manual split runs
            </p>
          </div>
        </div>
      </section>

      {/* Main Content */}
      <main className="mx-auto max-w-[1200px] space-y-6 px-4 py-6 sm:px-8">
        {data && !data.kyc_approved && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] border border-[#FEDF89] bg-[#FFFAEB] px-5 py-4 text-[13.5px] text-[#B54708]"
          >
            <div>
              <p className="m-0 font-semibold text-[#93370D]">
                Drafting enabled • Activation &amp; execution require KYC Approval
              </p>
              <p className="mt-0.5 mb-0 text-[13px] text-[#B54708]">
                {data.execution_blocked_reason ||
                  "You can save and review draft split rules now, then activate them once your KYC is approved."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate("/kyc")}
              className="h-[38px] shrink-0 cursor-pointer rounded-[10px] border border-[#F59E0B] bg-[#FFFFFF] px-3.5 text-[13px] font-semibold text-[#93370D] hover:bg-[#FFFBEB]"
            >
              Complete KYC
            </button>
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#ABEFC6] bg-[#ECFDF3] px-4 py-3 text-[13.5px] text-[#067647]"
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
            className="rounded-[14px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13.5px] text-[#991B1B]"
          >
            {error}
          </div>
        )}

        {/* Section 1: Configured Rules */}
        <section aria-label="Configured split rules" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Filter split rules by status"
              className="inline-flex flex-wrap gap-1.5 rounded-[14px] border border-[#EAECF0] bg-[#FFFFFF] p-1"
            >
              {(
                [
                  { key: "all", label: `All Rules (${counts.all})` },
                  { key: "active", label: `Active (${counts.active})` },
                  { key: "paused", label: `Paused (${counts.paused})` },
                  { key: "draft", label: `Draft (${counts.draft})` },
                ] as const
              ).map((tab) => {
                const selected = filter === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setFilter(tab.key)}
                    className={[
                      "cursor-pointer rounded-[10px] border-0 px-3.5 py-1.5 text-[13px] font-medium transition-colors",
                      selected
                        ? "bg-[#249AF3] text-[#FFFFFF]"
                        : "bg-transparent text-[#475467] hover:bg-[#F9FAFB] hover:text-[#101828]",
                    ].join(" ")}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <span className="text-[12.5px] text-[#667085]">
              Sorted by execution priority (1 → 10)
            </span>
          </div>

          {loading ? (
            <div className="h-[200px] animate-pulse rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF]" />
          ) : rules.length === 0 ? (
            <div className="rounded-[22px] border border-dashed border-[#D0D5DD] bg-[#FFFFFF] px-6 py-10 text-center shadow-xs">
              <h2 className="m-0 text-[18px] font-semibold text-[#101828]">
                {filter === "all"
                  ? "No Split Rules Configured Yet"
                  : `No ${filter} split rules found`}
              </h2>
              <p className="mx-auto mt-2 mb-0 max-w-[460px] text-[13.5px] leading-relaxed text-[#475467]">
                {filter === "all"
                  ? "Create one split rule per Wallet or Beneficiary to define fixed amounts or salary percentages and set execution priority."
                  : `You don't have any ${filter} rules right now.`}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                {filter !== "all" && (
                  <button
                    type="button"
                    onClick={() => setFilter("all")}
                    className="h-[40px] cursor-pointer rounded-[11px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[13px] font-medium text-[#344054]"
                  >
                    Show All Rules
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => navigate("/split-rules/new")}
                  className="h-[40px] cursor-pointer rounded-[11px] border-0 bg-[#249AF3] px-5 text-[13px] font-medium text-[#FFFFFF]"
                >
                  + Create Split Rule
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {rules.map((rule) => {
                const busy = busyRuleId === rule.id;
                return (
                  <article
                    key={rule.id}
                    className="flex flex-col justify-between gap-4 rounded-[18px] border border-[#EAECF0] bg-[#FFFFFF] p-5 shadow-xs transition-all hover:border-[#D0D5DD] lg:flex-row lg:items-center"
                  >
                    <div className="flex min-w-0 items-start gap-4">
                      <span
                        title={`Priority ${rule.priority}`}
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] bg-[#0D283A] text-[14px] font-semibold text-[#FFFFFF]"
                      >
                        P{rule.priority}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="m-0 text-[16px] font-semibold text-[#101828]">
                            {rule.name}
                          </h2>
                          <RuleStatusBadge rule={rule} />
                        </div>
                        <p className="mt-1 mb-0 text-[13px] text-[#475467]">
                          <span className="capitalize">{rule.destination_type}</span>:{" "}
                          <strong className="font-medium text-[#101828]">
                            {rule.destination.name}
                          </strong>
                          {rule.destination.bank_name
                            ? ` • ${rule.destination.bank_name} (${rule.destination.account_number_masked})`
                            : rule.destination.category
                              ? ` • ${rule.destination.category}`
                              : ""}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#F2F4F7] pt-3 lg:border-t-0 lg:pt-0">
                      <div className="text-left lg:text-right">
                        <p className="m-0 text-[11.5px] font-medium uppercase tracking-wide text-[#667085]">
                          {rule.method === "fixed" ? "Fixed Amount" : "% of Salary"}
                        </p>
                        <p className="mt-0.5 mb-0 text-[18px] font-semibold text-[#101828] tabular-nums">
                          {rule.formatted_allocation}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {rule.status === "draft" ? (
                          <button
                            type="button"
                            onClick={() => navigate(`/split-rules/${rule.id}`)}
                            className="h-[36px] cursor-pointer rounded-[10px] border-0 bg-[#249AF3] px-3.5 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3]"
                          >
                            Review &amp; Activate
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleTogglePauseResume(rule)}
                            className="h-[36px] cursor-pointer rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[13px] font-medium text-[#344054] hover:bg-[#F9FAFB] disabled:opacity-60"
                          >
                            {busy
                              ? "Updating..."
                              : rule.status === "active"
                                ? "Pause"
                                : "Resume"}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => navigate(`/split-rules/${rule.id}`)}
                          className="h-[36px] cursor-pointer rounded-[10px] border border-[#EAECF0] bg-[#F8FAFC] px-3.5 text-[13px] font-medium text-[#101828] hover:bg-[#F2F4F7]"
                        >
                          View / Edit
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Section 2: Split Execution History (FR-20 / 10.1 / 10.4) */}
        <section
          aria-labelledby="split-history-heading"
          className="rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs"
        >
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h2
                id="split-history-heading"
                className="m-0 text-[18px] font-semibold text-[#101828]"
              >
                Split Execution History
              </h2>
              <p className="mt-0.5 mb-0 text-[13px] text-[#667085]">
                Complete audit history of automatic and manual salary splits. Open any run to
                inspect rule-by-rule breakdowns and receipts.
              </p>
            </div>

            <div className="inline-flex flex-wrap gap-1 rounded-[12px] bg-[#F2F4F7] p-1 text-[12px]">
              {(
                [
                  { key: "all", label: "All" },
                  { key: "successful", label: "Successful" },
                  { key: "partially_completed", label: "Partial" },
                  { key: "pending", label: "Pending" },
                  { key: "failed", label: "Failed" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setHistoryFilter(tab.key)}
                  className={[
                    "cursor-pointer rounded-[8px] border-0 px-2.5 py-1 font-medium transition-colors",
                    historyFilter === tab.key
                      ? "bg-[#FFFFFF] text-[#101828] shadow-xs"
                      : "bg-transparent text-[#667085] hover:text-[#101828]",
                  ].join(" ")}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {executions.length === 0 ? (
            <div className="mt-5 rounded-[14px] border border-dashed border-[#EAECF0] py-10 text-center text-[13.5px] text-[#667085]">
              {historyFilter === "all"
                ? "No split executions recorded yet. Confirm a salary deposit or trigger Run Now when eligible funds are available."
                : `No split executions with status "${historyFilter.replace(/_/g, " ")}".`}
            </div>
          ) : (
            <>
              {/* Desktop / Tablet History Table (10.1 columns) */}
              <div className="mt-4 hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-y border-[#EAECF0] bg-[#F9FAFB] text-[12px] font-medium text-[#667085]">
                      <th className="py-2.5 pl-3 pr-4">Date</th>
                      <th className="py-2.5 pr-4">Execution / Trigger</th>
                      <th className="py-2.5 pr-4 text-right">Salary Amount</th>
                      <th className="py-2.5 pr-4 text-right">To Wallets</th>
                      <th className="py-2.5 pr-4 text-right">To Beneficiaries</th>
                      <th className="py-2.5 pr-4 text-right">Remaining</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 pr-3 text-right" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2F4F7]">
                    {executions.map((ex) => (
                      <tr
                        key={ex.id}
                        onClick={() => navigate(`/split-executions/${ex.id}`)}
                        className="cursor-pointer transition-colors hover:bg-[#F9FAFB]"
                      >
                        <td className="py-3.5 pl-3 pr-4 whitespace-nowrap text-[#475467]">
                          {formatDateTime(ex.started_at)}
                        </td>
                        <td className="py-3.5 pr-4">
                          <span className="font-mono text-[12.5px] font-semibold text-[#101828]">
                            {ex.execution_ref}
                          </span>
                          <span className="ml-2 rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[11px] font-medium capitalize text-[#0369A1]">
                            {ex.trigger_type}
                          </span>
                        </td>
                        <td className="py-3.5 pr-4 text-right font-medium whitespace-nowrap text-[#101828] tabular-nums">
                          {ex.formatted_salary_amount}
                        </td>
                        <td className="py-3.5 pr-4 text-right font-semibold whitespace-nowrap text-[#067647] tabular-nums">
                          {ex.formatted_total_wallet_allocated}
                        </td>
                        <td className="py-3.5 pr-4 text-right font-semibold whitespace-nowrap text-[#249AF3] tabular-nums">
                          {ex.formatted_total_beneficiary_allocated}
                        </td>
                        <td className="py-3.5 pr-4 text-right font-medium whitespace-nowrap text-[#344054] tabular-nums">
                          {ex.formatted_remaining_salary}
                        </td>
                        <td className="py-3.5 pr-4 whitespace-nowrap">
                          <ExecutionStatusBadge status={ex.status} />
                        </td>
                        <td className="py-3.5 pr-3 text-right font-semibold whitespace-nowrap text-[#249AF3]">
                          Breakdown →
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Compact History List (< md) */}
              <div className="mt-4 space-y-2.5 md:hidden">
                {executions.map((ex) => (
                  <button
                    key={ex.id}
                    type="button"
                    onClick={() => navigate(`/split-executions/${ex.id}`)}
                    className="w-full cursor-pointer rounded-[14px] border border-[#EAECF0] bg-[#F8FAFC] p-4 text-left"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono text-[12.5px] font-semibold text-[#101828]">
                          {ex.execution_ref}
                        </span>
                        <p className="mt-0.5 mb-0 text-[12px] capitalize text-[#667085]">
                          {ex.trigger_type} • {formatDateTime(ex.started_at)}
                        </p>
                      </div>
                      <ExecutionStatusBadge status={ex.status} />
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[#EAECF0] pt-2.5 text-[12px] text-[#475467]">
                      <span>Salary: {ex.formatted_salary_amount}</span>
                      <span className="text-right">Wallets: {ex.formatted_total_wallet_allocated}</span>
                      <span>Beneficiaries: {ex.formatted_total_beneficiary_allocated}</span>
                      <span className="text-right font-medium text-[#101828]">
                        Left: {ex.formatted_remaining_salary}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
      </main>

      <RunNowModal
        open={runNowOpen}
        onClose={() => setRunNowOpen(false)}
        onCompleted={(execution) => {
          setNotice(
            `Manual Run Now completed (${execution.execution_ref} — ${execution.status.replace(/_/g, " ")}).`
          );
          void loadData();
        }}
      />
    </div>
  );
}
