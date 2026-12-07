import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  activateSplitRule,
  deleteSplitRule,
  fetchSplitRuleDetail,
  pauseSplitRule,
  resumeSplitRule,
  type SplitRuleDetailResponse,
} from "../api/splitRules";
import { AppTopNav } from "../components/AppTopNav";
import { useAuth } from "../context/AuthContext";

interface RuleDetailLocationState {
  notice?: string;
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

export function SplitRuleDetailPage() {
  const { ruleId } = useParams<{ ruleId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { token } = useAuth();

  const initialNotice =
    (location.state as RuleDetailLocationState | null)?.notice ?? null;

  const [detail, setDetail] = useState<SplitRuleDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [confirmActivate, setConfirmActivate] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(initialNotice);

  const loadDetail = useCallback(
    async (signal?: AbortSignal) => {
      if (!token || !ruleId) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const res = await fetchSplitRuleDetail(token, ruleId, signal);
        if (!signal?.aborted) {
          setDetail(res);
          setError(null);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Unable to load split rule details."
        );
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [token, ruleId]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadDetail(controller.signal);
    return () => controller.abort();
  }, [loadDetail]);

  async function handleActivate() {
    if (!token || !ruleId) return;
    setError(null);
    setActionBusy(true);
    try {
      const updated = await activateSplitRule(token, ruleId);
      setDetail(updated);
      setConfirmActivate(false);
      setNotice(
        `Rule "${updated.rule.name}" is now active! It will apply to confirmed salary cycles once split execution runs in Phase 9.`
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to activate this split rule."
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function handlePause() {
    if (!token || !ruleId) return;
    setError(null);
    setActionBusy(true);
    try {
      const updated = await pauseSplitRule(token, ruleId);
      setDetail(updated);
      setNotice(`Rule "${updated.rule.name}" paused. Future executions will skip it.`);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to pause split rule."
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function handleResume() {
    if (!token || !ruleId) return;
    setError(null);
    setActionBusy(true);
    try {
      const updated = await resumeSplitRule(token, ruleId);
      setDetail(updated);
      setNotice(`Rule "${updated.rule.name}" resumed and active.`);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to resume split rule."
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function handleConfirmDelete() {
    if (!token || !ruleId) return;
    setError(null);
    setActionBusy(true);
    try {
      const res = await deleteSplitRule(token, ruleId);
      navigate("/split-rules", { state: { notice: res.message } });
    } catch (err) {
      setConfirmDeleteOpen(false);
      setError(
        err instanceof ApiError ? err.message : "Unable to delete split rule."
      );
    } finally {
      setActionBusy(false);
    }
  }

  const rule = detail?.rule ?? null;

  return (
    <div className="min-h-screen bg-[#F8FAFC] font-sans text-[#101828]">
      <AppTopNav activeTab="Split Rules" />

      <main className="mx-auto max-w-[1040px] space-y-5 px-4 py-7 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[13px] text-[#667085]">
            <Link
              to="/split-rules"
              className="text-[#475467] no-underline hover:text-[#101828]"
            >
              Split Rules
            </Link>
            <span>/</span>
            <span className="font-medium text-[#101828]">
              {rule?.name ?? "Rule Review"}
            </span>
          </div>

          <button
            type="button"
            onClick={() => navigate("/split-rules")}
            className="cursor-pointer rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] px-3 py-1.5 text-[13px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
          >
            ← All Split Rules
          </button>
        </div>

        {notice && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#BAE6FD] bg-[#F0F9FF] px-4 py-3 text-[13.5px] text-[#075985]"
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-semibold text-[#026AA2] hover:underline"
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

        {loading ? (
          <div className="h-[320px] animate-pulse rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF]" />
        ) : !rule || !detail ? (
          <section className="rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF] p-8 text-center">
            <h1 className="m-0 text-[20px] font-semibold text-[#101828]">
              Split rule not found
            </h1>
            <p className="mt-2 mb-0 text-[14px] text-[#475467]">
              This rule may have been deleted or belongs to another account.
            </p>
            <button
              type="button"
              onClick={() => navigate("/split-rules")}
              className="mt-5 h-[42px] cursor-pointer rounded-[12px] border-0 bg-[#249AF3] px-5 text-[14px] font-medium text-[#FFFFFF]"
            >
              Return to Split Rules
            </button>
          </section>
        ) : (
          <>
            {/* Complete Review & Management Card (FR-16, FR-17) */}
            <section className="rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs sm:p-7">
              <div className="flex flex-col justify-between gap-4 border-b border-[#EAECF0] pb-6 md:flex-row md:items-start">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="inline-flex h-8 items-center rounded-[8px] bg-[#0D283A] px-2.5 text-[12.5px] font-semibold text-[#FFFFFF]">
                      Priority {rule.priority}
                    </span>
                    <span
                      className={[
                        "inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-medium capitalize",
                        rule.status === "active"
                          ? rule.operational_ready
                            ? "bg-[#ECFDF3] text-[#067647]"
                            : "bg-[#FFFAEB] text-[#B54708]"
                          : rule.status === "paused"
                            ? "bg-[#FFFAEB] text-[#B54708]"
                            : "bg-[#F2F4F7] text-[#475467]",
                      ].join(" ")}
                    >
                      {rule.status === "active" && !rule.operational_ready
                        ? "Active (Awaiting Eligibility)"
                        : rule.status}
                    </span>
                  </div>

                  <h1 className="mt-2.5 mb-0 text-[24px] font-semibold tracking-[-0.02em] text-[#101828]">
                    {rule.name}
                  </h1>
                  <p className="mt-1 mb-0 text-[12.5px] text-[#667085]">
                    Created {formatDateTime(rule.created_at)} • Last updated{" "}
                    {formatDateTime(rule.updated_at)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => navigate(`/split-rules/${rule.id}/edit`)}
                    className="h-[40px] cursor-pointer rounded-[11px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[13.5px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
                  >
                    Edit Rule
                  </button>

                  {rule.status === "active" && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handlePause()}
                      className="h-[40px] cursor-pointer rounded-[11px] border border-[#FEDF89] bg-[#FFFAEB] px-4 text-[13.5px] font-medium text-[#B54708] hover:bg-[#FEF0C7] disabled:opacity-60"
                    >
                      Pause Rule
                    </button>
                  )}

                  {rule.status === "paused" && (
                    <button
                      type="button"
                      disabled={actionBusy || !detail.can_activate}
                      onClick={() => void handleResume()}
                      className="h-[40px] cursor-pointer rounded-[11px] border-0 bg-[#249AF3] px-4 text-[13.5px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Resume Rule
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => setConfirmDeleteOpen(true)}
                    className="h-[40px] cursor-pointer rounded-[11px] border border-[#FECACA] bg-[#FEF2F2] px-4 text-[13.5px] font-medium text-[#B42318] hover:bg-[#FEE2E2]"
                  >
                    Delete Rule
                  </button>
                </div>
              </div>

              {/* Rule Review Breakdown Grid (FR-16) */}
              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">
                    Destination
                  </p>
                  <p className="mt-1.5 mb-0 text-[16px] font-semibold text-[#101828]">
                    {rule.destination.name}
                  </p>
                  <p className="mt-0.5 mb-0 text-[12px] capitalize text-[#667085]">
                    {rule.destination_type}
                    {rule.destination.category ? ` • ${rule.destination.category}` : ""}
                  </p>
                  {rule.destination.available && (
                    <Link
                      to={
                        rule.destination_type === "wallet"
                          ? `/wallets/${rule.destination_id}`
                          : `/beneficiaries/${rule.destination_id}`
                      }
                      className="mt-2 inline-block text-[12px] font-medium text-[#249AF3] no-underline hover:underline"
                    >
                      Open {rule.destination_type} →
                    </Link>
                  )}
                </div>

                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">
                    Allocation Method
                  </p>
                  <p className="mt-1.5 mb-0 text-[17px] font-semibold capitalize text-[#101828]">
                    {rule.method === "fixed" ? "Fixed Amount" : "Percentage"}
                  </p>
                  <p className="mt-0.5 mb-0 text-[12px] text-[#667085]">
                    {rule.method === "fixed"
                      ? "Skipped if full amount unavailable"
                      : "Calculated on original salary"}
                  </p>
                </div>

                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">
                    Allocation Value
                  </p>
                  <p className="mt-1.5 mb-0 text-[22px] font-semibold text-[#101828] tabular-nums">
                    {rule.formatted_allocation}
                  </p>
                </div>

                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">
                    Execution Order
                  </p>
                  <p className="mt-1.5 mb-0 text-[22px] font-semibold text-[#101828]">
                    Priority {rule.priority}
                  </p>
                  <p className="mt-0.5 mb-0 text-[12px] text-[#667085]">
                    Scale: 1 (first) to 10 (last)
                  </p>
                </div>
              </div>

              {/* Explicit Review & Activation Panel (FR-16 / 8.5) */}
              {rule.status === "draft" && (
                <div className="mt-6 rounded-[16px] border border-[#BAE6FD] bg-gradient-to-r from-[#F0F9FF] via-[#FFFFFF] to-[#FFFFFF] p-5">
                  {detail.can_activate ? (
                    <div className="space-y-3">
                      <div>
                        <h2 className="m-0 text-[16px] font-semibold text-[#101828]">
                          Review &amp; Activate Split Rule
                        </h2>
                        <p className="mt-1 mb-0 text-[13.5px] text-[#475467]">
                          Saving a draft does not move any funds. Confirm below to activate{" "}
                          <strong>{rule.name}</strong> ({rule.formatted_allocation} to{" "}
                          {rule.destination.name} at Priority {rule.priority}).
                        </p>
                      </div>

                      <label className="flex cursor-pointer items-center gap-2.5 text-[13.5px] font-medium text-[#101828]">
                        <input
                          type="checkbox"
                          checked={confirmActivate}
                          onChange={(e) => setConfirmActivate(e.target.checked)}
                          className="h-4 w-4 accent-[#249AF3]"
                        />
                        <span>
                          I have reviewed the destination, allocation amount, and priority.
                        </span>
                      </label>

                      <div className="flex flex-wrap items-center gap-2.5 pt-1">
                        <button
                          type="button"
                          disabled={!confirmActivate || actionBusy}
                          onClick={() => void handleActivate()}
                          className="h-[42px] cursor-pointer rounded-[11px] border-0 bg-[#249AF3] px-5 text-[13.5px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {actionBusy ? "Activating..." : "Activate Rule"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="m-0 text-[16px] font-semibold text-[#93370D]">
                          Activation Blocked Until Eligible
                        </h2>
                        <p className="mt-1 mb-0 text-[13.5px] text-[#B54708]">
                          {detail.activation_blocked_reason ||
                            "KYC approval is required before this draft rule can be activated."}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate("/kyc")}
                        className="h-[40px] cursor-pointer rounded-[10px] border border-[#F59E0B] bg-[#FFFFFF] px-4 text-[13px] font-semibold text-[#93370D] hover:bg-[#FFFBEB]"
                      >
                        Complete KYC
                      </button>
                    </div>
                  )}
                </div>
              )}

              {rule.status === "active" && !rule.operational_ready && (
                <div className="mt-5 rounded-[14px] border border-[#FEDF89] bg-[#FFFAEB] px-4 py-3 text-[13px] text-[#B54708]">
                  {rule.operational_notice ||
                    "This rule is saved as active, but execution is currently blocked until eligibility requirements are met."}
                </div>
              )}
            </section>

            {/* Execution History Placeholder (Phase 9 hook) */}
            <section className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <h2 className="m-0 text-[16px] font-semibold text-[#101828]">
                  Rule Execution History
                </h2>
                <span className="text-[12.5px] text-[#667085]">
                  {detail.execution_history.length} executions
                </span>
              </div>

              {detail.execution_history.length === 0 ? (
                <div className="mt-4 rounded-[14px] border border-dashed border-[#EAECF0] py-10 text-center text-[13.5px] text-[#667085]">
                  No salary split executions recorded for this rule yet.
                </div>
              ) : (
                <div className="mt-4 space-y-2.5">
                  {detail.execution_history.map((entry) => (
                    <button
                      key={entry.execution_id}
                      type="button"
                      onClick={() => navigate(`/split-executions/${entry.execution_id}`)}
                      className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#EAECF0] bg-[#F8FAFC] px-4 py-3 text-left text-[13px] transition-colors hover:border-[#D0D5DD]"
                    >
                      <div>
                        <span className="font-mono font-semibold text-[#101828]">
                          {entry.execution_ref}
                        </span>
                        <p className="mt-0.5 mb-0 text-[12px] text-[#667085]">
                          {formatDateTime(entry.executed_at)} • Requested ₦
                          {(entry.requested_amount_kobo / 100).toLocaleString("en-NG", {
                            minimumFractionDigits: 2,
                          })}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-semibold text-[#101828] tabular-nums">
                          ₦
                          {(entry.actual_amount_kobo / 100).toLocaleString("en-NG", {
                            minimumFractionDigits: 2,
                          })}
                        </span>
                        <span className="rounded-full bg-[#FFFFFF] px-2.5 py-0.5 text-[11.5px] font-medium capitalize text-[#344054]">
                          {entry.status}
                        </span>
                        <span className="font-medium text-[#249AF3]">Open →</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {/* Delete Confirmation Modal */}
      {confirmDeleteOpen && rule && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-rule-heading"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1523]/40 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget && !actionBusy) {
              setConfirmDeleteOpen(false);
            }
          }}
        >
          <div className="w-full max-w-[420px] rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xl">
            <h2
              id="delete-rule-heading"
              className="m-0 text-[18px] font-semibold text-[#101828]"
            >
              Delete "{rule.name}"?
            </h2>
            <p className="mt-2 mb-0 text-[13.5px] leading-relaxed text-[#475467]">
              This rule will be deactivated and removed from your active list. Any historical
              execution records and transactions remain safely preserved.
            </p>
            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setConfirmDeleteOpen(false)}
                className="h-[40px] cursor-pointer rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[13.5px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleConfirmDelete()}
                className="h-[40px] cursor-pointer rounded-[10px] border-0 bg-[#E11D48] px-4 text-[13.5px] font-medium text-[#FFFFFF] hover:bg-[#BE123C] disabled:opacity-60"
              >
                {actionBusy ? "Deleting..." : "Confirm Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
