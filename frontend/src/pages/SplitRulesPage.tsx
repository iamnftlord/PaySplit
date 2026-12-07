import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  fetchSplitExecutions,
  reconcileSplitExecution,
  retrySplitExecutionItem,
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

export function SplitRulesPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { token } = useAuth();

  const initialNotice =
    (location.state as SplitRulesLocationState | null)?.notice ?? null;

  const [filter, setFilter] = useState<SplitRuleFilter>("all");
  const [data, setData] = useState<SplitRuleListResponse | null>(null);
  const [executions, setExecutions] = useState<SplitExecutionRead[]>([]);
  const [runNowOpen, setRunNowOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyRuleId, setBusyRuleId] = useState<string | null>(null);
  const [busyExecId, setBusyExecId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(initialNotice);

  const loadRules = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const [res, execRes] = await Promise.all([
          fetchSplitRules(token, filter, signal),
          fetchSplitExecutions(token, 10, signal),
        ]);
        if (!signal?.aborted) {
          setData(res);
          setExecutions(execRes.executions);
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
    [token, filter]
  );

  async function handleReconcile(execId: string) {
    if (!token) return;
    setError(null);
    setBusyExecId(execId);
    try {
      const updated = await reconcileSplitExecution(token, execId);
      setExecutions((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
      setNotice(`Reconciled execution ${updated.execution_ref} (${updated.status.replace("_", " ")}).`);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to reconcile split execution."
      );
    } finally {
      setBusyExecId(null);
    }
  }

  async function handleRetryItem(execId: string, itemId: string) {
    if (!token) return;
    setError(null);
    setBusyExecId(itemId);
    try {
      const updated = await retrySplitExecutionItem(token, itemId);
      setExecutions((prev) => prev.map((e) => (e.id === execId ? updated : e)));
      setNotice(`Retried transfer inside ${updated.execution_ref} (${updated.status.replace("_", " ")}).`);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to retry transfer item."
      );
    } finally {
      setBusyExecId(null);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void loadRules(controller.signal);
    return () => controller.abort();
  }, [loadRules]);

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
      await loadRules();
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

  return (
    <div className="min-h-screen bg-[#F8FAFC] font-sans text-[#101828]">
      <AppTopNav activeTab="Split Rules" />

      {/* Atmospheric Dark Header */}
      <section
        aria-label="Split rules overview header"
        className="relative overflow-hidden text-[#FFFFFF]"
        style={{
          background:
            "radial-gradient(50% 130% at 50% 45%, #072844 0%, #041525 58%, #020810 100%)",
        }}
      >
        <div className="mx-auto flex max-w-[1200px] flex-col gap-5 px-4 py-7 sm:px-8 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="m-0 text-[12px] font-medium tracking-wide text-[#7DD3FC] uppercase">
              Priority Allocation Plan
            </p>
            <h1 className="mt-1 mb-0 text-[26px] font-semibold tracking-[-0.02em] text-[#FFFFFF] sm:text-[30px]">
              Split Rules
            </h1>
            <p className="mt-1.5 mb-0 max-w-[580px] text-[13.5px] leading-relaxed text-[#98A2B3]">
              Configure how confirmed salary payments allocate across Wallets and Beneficiaries in
              ascending priority order (1 = highest, 10 = lowest).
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
            <button
              type="button"
              onClick={() => setRunNowOpen(true)}
              className="inline-flex h-[42px] cursor-pointer items-center rounded-[12px] border border-[#38BDF8]/50 bg-[#0C2B46] px-4 text-[13.5px] font-medium text-[#7DD3FC] transition-colors hover:bg-[#12395B]"
            >
              Run Now
            </button>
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

      {/* Main Content */}
      <main className="mx-auto max-w-[1200px] space-y-5 px-4 py-6 sm:px-8">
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

        {/* Filter Tabs (All / Active / Paused / Draft) */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Filter split rules by status"
            className="inline-flex flex-wrap gap-1.5 rounded-[14px] border border-[#EAECF0] bg-[#FFFFFF] p-1"
          >
            {(
              [
                { key: "all", label: `All (${counts.all})` },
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
            Sorted by execution priority (1 → 10, earliest created breaks ties)
          </span>
        </div>

        {/* Rules List / Table / Empty State */}
        {loading ? (
          <div className="h-[240px] animate-pulse rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF]" />
        ) : rules.length === 0 ? (
          <section
            aria-label="No split rules empty state"
            className="rounded-[22px] border border-dashed border-[#D0D5DD] bg-[#FFFFFF] px-6 py-12 text-center shadow-xs"
          >
            <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F0F9FF] text-[20px] font-semibold text-[#249AF3]">
              #
            </div>
            <h2 className="mt-4 mb-0 text-[19px] font-semibold text-[#101828]">
              {filter === "all"
                ? "No Split Rules Configured Yet"
                : `No ${filter} split rules found`}
            </h2>
            <p className="mx-auto mt-2 mb-0 max-w-[460px] text-[14px] leading-relaxed text-[#475467]">
              {filter === "all"
                ? "Create one split rule per Wallet or Beneficiary to define fixed amounts or salary percentages and set execution priority."
                : `You don't have any ${filter} rules right now. Switch tabs or create a new rule.`}
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              {filter !== "all" && (
                <button
                  type="button"
                  onClick={() => setFilter("all")}
                  className="h-[42px] cursor-pointer rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[13.5px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
                >
                  Show All Rules
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate("/split-rules/new")}
                className="h-[42px] cursor-pointer rounded-[12px] border-0 bg-[#249AF3] px-5 text-[13.5px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3]"
              >
                + Create First Split Rule
              </button>
            </div>
          </section>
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
                      {!rule.destination.available && (
                        <p className="mt-1 mb-0 text-[12px] font-medium text-[#B42318]">
                          {rule.destination.unavailable_reason}
                        </p>
                      )}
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

        {/* Recent Split Executions (FR-18 / FR-19 live execution results) */}
        {executions.length > 0 && (
          <section
            aria-label="Recent split executions"
            className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="m-0 text-[16px] font-semibold text-[#101828]">
                Recent Split Executions
              </h2>
              <span className="text-[12.5px] text-[#667085]">
                Latest {executions.length} run(s)
              </span>
            </div>

            <div className="mt-4 space-y-3">
              {executions.map((ex) => (
                <div
                  key={ex.id}
                  className="rounded-[14px] border border-[#EAECF0] bg-[#F8FAFC] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[13px] font-semibold text-[#101828]">
                          {ex.execution_ref}
                        </span>
                        <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[11px] font-medium capitalize text-[#0369A1]">
                          {ex.trigger_type}
                        </span>
                        <span
                          className={[
                            "rounded-full px-2 py-0.5 text-[11px] font-medium capitalize",
                            ex.status === "successful"
                              ? "bg-[#ECFDF3] text-[#067647]"
                              : ex.status === "pending" ||
                                  ex.status === "partially_completed"
                                ? "bg-[#FFFAEB] text-[#B54708]"
                                : "bg-[#FEF2F2] text-[#B42318]",
                          ].join(" ")}
                        >
                          {ex.status.replace(/_/g, " ")}
                        </span>
                      </div>
                      <p className="mt-1 mb-0 text-[12.5px] text-[#475467]">
                        Wallets: <strong>{ex.formatted_total_wallet_allocated}</strong> •
                        Beneficiaries:{" "}
                        <strong>{ex.formatted_total_beneficiary_allocated}</strong> •
                        Remaining Salary: <strong>{ex.formatted_remaining_salary}</strong>
                      </p>
                    </div>

                    {ex.status === "pending" && (
                      <button
                        type="button"
                        disabled={busyExecId === ex.id}
                        onClick={() => void handleReconcile(ex.id)}
                        className="h-[34px] cursor-pointer rounded-[9px] border border-[#F59E0B] bg-[#FFFFFF] px-3 text-[12px] font-semibold text-[#93370D] hover:bg-[#FFFBEB] disabled:opacity-50"
                      >
                        {busyExecId === ex.id ? "Reconciling..." : "Reconcile Pending"}
                      </button>
                    )}
                  </div>

                  {ex.items.length > 0 && (
                    <div className="mt-3 space-y-1.5 border-t border-[#EAECF0] pt-3">
                      {ex.items.map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-[#101828]">
                              P{item.priority} • {item.rule_name}
                            </span>{" "}
                            <span className="text-[#667085]">
                              ({item.destination_name})
                            </span>
                            {item.reason && (
                              <span className="ml-2 text-[11.5px] text-[#B54708]">
                                — {item.reason}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2.5">
                            <span className="font-semibold text-[#101828] tabular-nums">
                              {item.formatted_actual_amount}
                            </span>
                            <span className="capitalize text-[#475467]">
                              {item.status}
                            </span>
                            {item.status === "failed" &&
                              item.destination_type === "beneficiary" && (
                                <button
                                  type="button"
                                  disabled={busyExecId === item.id}
                                  onClick={() => void handleRetryItem(ex.id, item.id)}
                                  className="cursor-pointer rounded-[7px] border border-[#249AF3] bg-[#FFFFFF] px-2 py-0.5 text-[11.5px] font-semibold text-[#026AA2] hover:bg-[#F0F9FF] disabled:opacity-50"
                                >
                                  {busyExecId === item.id ? "Retrying..." : "Retry"}
                                </button>
                              )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      <RunNowModal
        open={runNowOpen}
        onClose={() => setRunNowOpen(false)}
        onCompleted={(execution) => {
          setExecutions((prev) => [execution, ...prev]);
          setNotice(
            `Manual Run Now completed (${execution.execution_ref} — ${execution.status.replace(/_/g, " ")}).`
          );
          void loadRules();
        }}
      />
    </div>
  );
}
