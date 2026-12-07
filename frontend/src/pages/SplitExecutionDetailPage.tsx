import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  fetchSplitExecutionDetail,
  reconcileSplitExecution,
  retrySplitExecutionItem,
  type SplitExecutionItemRead,
  type SplitExecutionRead,
} from "../api/splitExecutions";
import { AppTopNav } from "../components/AppTopNav";
import { useAuth } from "../context/AuthContext";

function formatDateTime(iso: string | null): string {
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

function ExecutionStatusPill({ status }: { status: SplitExecutionRead["status"] }) {
  const styles: Record<SplitExecutionRead["status"], string> = {
    successful: "bg-[#ECFDF3] text-[#067647]",
    partially_completed: "bg-[#FFFAEB] text-[#B54708]",
    pending: "bg-[#FFFAEB] text-[#B54708]",
    processing: "bg-[#F0F9FF] text-[#026AA2]",
    failed: "bg-[#FEF2F2] text-[#B42318]",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-medium capitalize ${styles[status]}`}
    >
      {status.replace(/_/g, " ")}
    </span>
  );
}

function ItemStatusBadge({ status }: { status: SplitExecutionItemRead["status"] }) {
  const styles: Record<SplitExecutionItemRead["status"], string> = {
    successful: "bg-[#ECFDF3] text-[#067647]",
    pending: "bg-[#FFFAEB] text-[#B54708]",
    skipped: "bg-[#F2F4F7] text-[#475467]",
    failed: "bg-[#FEF2F2] text-[#B42318]",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11.5px] font-medium capitalize ${styles[status]}`}
    >
      {status}
    </span>
  );
}

export function SplitExecutionDetailPage() {
  const { executionId } = useParams<{ executionId: string }>();
  const navigate = useNavigate();
  const { token } = useAuth();

  const [execution, setExecution] = useState<SplitExecutionRead | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [receiptItem, setReceiptItem] = useState<SplitExecutionItemRead | null>(null);

  const loadDetail = useCallback(
    async (signal?: AbortSignal) => {
      if (!token || !executionId) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const res = await fetchSplitExecutionDetail(token, executionId, signal);
        if (!signal?.aborted) {
          setExecution(res);
          setError(null);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Unable to load split execution breakdown."
        );
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [token, executionId]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadDetail(controller.signal);
    return () => controller.abort();
  }, [loadDetail]);

  async function handleReconcile() {
    if (!token || !execution) return;
    setError(null);
    setBusyId(execution.id);
    try {
      const updated = await reconcileSplitExecution(token, execution.id);
      setExecution(updated);
      setNotice(
        `Reconciled ${updated.execution_ref} (${updated.status.replace(/_/g, " ")}).`
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to reconcile pending items."
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleRetry(item: SplitExecutionItemRead) {
    if (!token) return;
    setError(null);
    setBusyId(item.id);
    try {
      const updated = await retrySplitExecutionItem(token, item.id);
      setExecution(updated);
      setReceiptItem(updated.items.find((i) => i.id === item.id) ?? null);
      setNotice(`Retry attempted for "${item.rule_name}".`);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to retry transfer."
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] font-sans text-[#101828]">
      <AppTopNav activeTab="Split Rules" />

      <main className="mx-auto max-w-[1160px] space-y-5 px-4 py-7 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[13px] text-[#667085]">
            <Link
              to="/split-rules"
              className="text-[#475467] no-underline hover:text-[#101828]"
            >
              Split &amp; History
            </Link>
            <span>/</span>
            <span className="font-mono font-medium text-[#101828]">
              {execution?.execution_ref ?? "Execution Breakdown"}
            </span>
          </div>

          <button
            type="button"
            onClick={() => navigate("/split-rules")}
            className="cursor-pointer rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] px-3 py-1.5 text-[13px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
          >
            ← Back to Split History
          </button>
        </div>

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

        {loading ? (
          <div className="h-[340px] animate-pulse rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF]" />
        ) : !execution ? (
          <section className="rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF] p-8 text-center">
            <h1 className="m-0 text-[20px] font-semibold text-[#101828]">
              Split execution not found
            </h1>
            <p className="mt-2 mb-0 text-[14px] text-[#475467]">
              This execution record could not be located on your account.
            </p>
            <button
              type="button"
              onClick={() => navigate("/split-rules")}
              className="mt-5 h-[42px] cursor-pointer rounded-[12px] border-0 bg-[#249AF3] px-5 text-[14px] font-medium text-[#FFFFFF]"
            >
              Return to Split &amp; History
            </button>
          </section>
        ) : (
          <>
            {/* Overview & Financial Totals */}
            <section className="rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs sm:p-7">
              <div className="flex flex-col justify-between gap-4 border-b border-[#EAECF0] pb-5 md:flex-row md:items-start">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="rounded-full bg-[#E0F2FE] px-2.5 py-0.5 text-[12px] font-medium capitalize text-[#0369A1]">
                      {execution.trigger_type} Trigger
                    </span>
                    <ExecutionStatusPill status={execution.status} />
                  </div>
                  <h1 className="mt-2.5 mb-0 font-mono text-[22px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[24px]">
                    {execution.execution_ref}
                  </h1>
                  <p className="mt-1 mb-0 text-[13px] text-[#667085]">
                    Executed {formatDateTime(execution.started_at)}
                    {execution.completed_at
                      ? ` • Completed ${formatDateTime(execution.completed_at)}`
                      : ""}
                  </p>
                  {execution.source_payment && (
                    <p className="mt-1.5 mb-0 text-[13px] text-[#344054]">
                      Source Deposit:{" "}
                      <strong>{execution.source_payment.formatted_amount}</strong>
                      {execution.source_payment.sender_name
                        ? ` from ${execution.source_payment.sender_name}`
                        : ""}
                      {" • Ref "}
                      <span className="font-mono text-[12px]">
                        {execution.source_payment.provider_ref}
                      </span>
                    </p>
                  )}
                </div>

                {execution.status === "pending" && (
                  <button
                    type="button"
                    disabled={busyId === execution.id}
                    onClick={() => void handleReconcile()}
                    className="h-[40px] shrink-0 cursor-pointer rounded-[11px] border border-[#F59E0B] bg-[#FFFAEB] px-4 text-[13.5px] font-semibold text-[#93370D] hover:bg-[#FEF0C7] disabled:opacity-60"
                  >
                    {busyId === execution.id
                      ? "Reconciling..."
                      : "Reconcile Pending Transfers"}
                  </button>
                )}
              </div>

              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">
                    Salary Base Amount
                  </p>
                  <p className="mt-1.5 mb-0 text-[20px] font-semibold text-[#101828] tabular-nums">
                    {execution.formatted_salary_amount}
                  </p>
                </div>

                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">
                    Available Before
                  </p>
                  <p className="mt-1.5 mb-0 text-[20px] font-semibold text-[#101828] tabular-nums">
                    {execution.formatted_available_before}
                  </p>
                </div>

                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">
                    Allocated to Wallets
                  </p>
                  <p className="mt-1.5 mb-0 text-[20px] font-semibold text-[#067647] tabular-nums">
                    {execution.formatted_total_wallet_allocated}
                  </p>
                </div>

                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">
                    To Beneficiaries
                  </p>
                  <p className="mt-1.5 mb-0 text-[20px] font-semibold text-[#249AF3] tabular-nums">
                    {execution.formatted_total_beneficiary_allocated}
                  </p>
                </div>

                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">
                    Remaining Salary
                  </p>
                  <p className="mt-1.5 mb-0 text-[20px] font-semibold text-[#101828] tabular-nums">
                    {execution.formatted_remaining_salary}
                  </p>
                </div>
              </div>
            </section>

            {/* Full Itemized Breakdown (FR-20 & 10.2) */}
            <section
              aria-labelledby="breakdown-heading"
              className="rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2
                  id="breakdown-heading"
                  className="m-0 text-[17px] font-semibold text-[#101828]"
                >
                  Allocation Breakdown
                </h2>
                <span className="text-[12.5px] text-[#667085]">
                  Historical snapshots remain preserved even if rules or destinations change
                </span>
              </div>

              {/* Desktop / Tablet Table */}
              <div className="mt-4 hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-y border-[#EAECF0] bg-[#F9FAFB] text-[12px] font-medium text-[#667085]">
                      <th className="py-2.5 pl-3 pr-3">Priority</th>
                      <th className="py-2.5 pr-4">Rule Snapshot</th>
                      <th className="py-2.5 pr-4">Destination Snapshot</th>
                      <th className="py-2.5 pr-4 text-right">Requested</th>
                      <th className="py-2.5 pr-4 text-right">Actual</th>
                      <th className="py-2.5 pr-4">Status &amp; Reason</th>
                      <th className="py-2.5 pr-3 text-right">Transaction / Receipt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2F4F7]">
                    {execution.items.map((item) => (
                      <tr key={item.id} className="align-top">
                        <td className="py-3.5 pl-3 pr-3">
                          <span className="inline-flex h-7 items-center rounded-[7px] bg-[#0D283A] px-2 text-[11.5px] font-semibold text-[#FFFFFF]">
                            P{item.priority}
                          </span>
                        </td>
                        <td className="py-3.5 pr-4">
                          <p className="m-0 font-semibold text-[#101828]">
                            {item.rule_name}
                          </p>
                          <p className="mt-0.5 mb-0 text-[12px] capitalize text-[#667085]">
                            {item.method}
                            {item.formatted_rule_value
                              ? ` • ${item.formatted_rule_value}`
                              : ""}
                          </p>
                        </td>
                        <td className="py-3.5 pr-4">
                          <p className="m-0 font-medium text-[#101828]">
                            {item.destination_name}
                          </p>
                          <p className="mt-0.5 mb-0 text-[12px] capitalize text-[#667085]">
                            {item.destination_type}
                            {item.destination_detail
                              ? ` • ${item.destination_detail}`
                              : ""}
                          </p>
                        </td>
                        <td className="py-3.5 pr-4 text-right font-medium whitespace-nowrap text-[#475467] tabular-nums">
                          {item.formatted_requested_amount}
                        </td>
                        <td className="py-3.5 pr-4 text-right font-semibold whitespace-nowrap text-[#101828] tabular-nums">
                          {item.formatted_actual_amount}
                        </td>
                        <td className="py-3.5 pr-4">
                          <ItemStatusBadge status={item.status} />
                          {item.reason && (
                            <p className="mt-1 mb-0 max-w-[260px] text-[12px] leading-snug text-[#667085]">
                              {item.reason}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 pr-3 text-right whitespace-nowrap">
                          <div className="flex flex-col items-end gap-1.5">
                            {item.ledger_transaction_id ? (
                              <button
                                type="button"
                                onClick={() => setReceiptItem(item)}
                                className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-semibold text-[#249AF3] hover:underline"
                              >
                                {item.receipt_available
                                  ? `Receipt (${item.transaction_reference ?? "View"})`
                                  : `Tx (${item.transaction_reference ?? "Details"})`}
                              </button>
                            ) : (
                              <span className="text-[12px] text-[#98A2B3]">
                                No ledger entry
                              </span>
                            )}

                            {item.status === "failed" &&
                              item.destination_type === "beneficiary" && (
                                <button
                                  type="button"
                                  disabled={busyId === item.id}
                                  onClick={() => void handleRetry(item)}
                                  className="cursor-pointer rounded-[8px] border border-[#249AF3] bg-[#F0F9FF] px-2.5 py-1 text-[11.5px] font-semibold text-[#026AA2] hover:bg-[#E0F2FE] disabled:opacity-50"
                                >
                                  {busyId === item.id ? "Retrying..." : "Retry Transfer"}
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Card Breakdown (< md) */}
              <div className="mt-4 space-y-3 md:hidden">
                {execution.items.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-[14px] border border-[#EAECF0] bg-[#F8FAFC] p-4 text-[13px]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="text-[11.5px] font-semibold text-[#026AA2]">
                          Priority {item.priority} • {item.method}
                        </span>
                        <h3 className="mt-0.5 mb-0 text-[15px] font-semibold text-[#101828]">
                          {item.rule_name}
                        </h3>
                        <p className="m-0 text-[12.5px] text-[#475467]">
                          {item.destination_name}
                          {item.destination_detail ? ` • ${item.destination_detail}` : ""}
                        </p>
                      </div>
                      <ItemStatusBadge status={item.status} />
                    </div>

                    <div className="mt-3 flex justify-between border-t border-[#EAECF0] pt-2.5 text-[12.5px]">
                      <span className="text-[#667085]">
                        Requested: {item.formatted_requested_amount}
                      </span>
                      <span className="font-semibold text-[#101828] tabular-nums">
                        Actual: {item.formatted_actual_amount}
                      </span>
                    </div>

                    {item.reason && (
                      <p className="mt-2 mb-0 text-[12px] text-[#667085]">
                        {item.reason}
                      </p>
                    )}

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      {item.ledger_transaction_id ? (
                        <button
                          type="button"
                          onClick={() => setReceiptItem(item)}
                          className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-semibold text-[#249AF3]"
                        >
                          {item.receipt_available ? "View Receipt →" : "View Transaction →"}
                        </button>
                      ) : (
                        <span className="text-[12px] text-[#98A2B3]">No ledger entry</span>
                      )}

                      {item.status === "failed" &&
                        item.destination_type === "beneficiary" && (
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => void handleRetry(item)}
                            className="cursor-pointer rounded-[8px] border border-[#249AF3] bg-[#FFFFFF] px-2.5 py-1 text-[12px] font-semibold text-[#026AA2]"
                          >
                            {busyId === item.id ? "Retrying..." : "Retry"}
                          </button>
                        )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </main>

      {/* Authoritative Ledger Transaction / Receipt Modal (10.2) */}
      {receiptItem && execution && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="split-receipt-heading"
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#0B1523]/40 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setReceiptItem(null);
            }
          }}
        >
          <div className="w-full max-w-[460px] rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-[#EAECF0] pb-4">
              <div>
                <p className="m-0 text-[12px] font-medium text-[#667085]">
                  {receiptItem.receipt_available
                    ? "Authoritative Allocation Receipt"
                    : "Transaction Details"}
                </p>
                <h2
                  id="split-receipt-heading"
                  className="mt-1 mb-0 text-[24px] font-semibold text-[#101828] tabular-nums"
                >
                  {receiptItem.status === "successful"
                    ? receiptItem.formatted_actual_amount
                    : receiptItem.formatted_requested_amount}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setReceiptItem(null)}
                aria-label="Close receipt modal"
                className="h-8 w-8 cursor-pointer rounded-lg border-0 bg-transparent text-[#667085] hover:bg-[#F2F4F7] hover:text-[#101828]"
              >
                ×
              </button>
            </div>

            <dl className="mt-4 space-y-2.5 text-[13px]">
              <div className="flex justify-between gap-3">
                <dt className="text-[#667085]">Rule Snapshot</dt>
                <dd className="m-0 font-medium text-[#101828]">
                  {receiptItem.rule_name} (P{receiptItem.priority})
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#667085]">Destination</dt>
                <dd className="m-0 text-right font-medium text-[#101828]">
                  {receiptItem.destination_name}
                  {receiptItem.destination_detail
                    ? ` (${receiptItem.destination_detail})`
                    : ""}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#667085]">Transaction Ref</dt>
                <dd className="m-0 font-mono text-[#101828]">
                  {receiptItem.transaction_reference ?? "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#667085]">Status</dt>
                <dd className="m-0 font-medium capitalize text-[#101828]">
                  {receiptItem.transaction_status ?? receiptItem.status}
                </dd>
              </div>
              {receiptItem.provider_ref && (
                <div className="flex justify-between gap-3">
                  <dt className="text-[#667085]">Provider Ref</dt>
                  <dd className="m-0 font-mono text-[#101828]">
                    {receiptItem.provider_ref}
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-[#667085]">Execution Batch</dt>
                <dd className="m-0 font-mono text-[#101828]">
                  {execution.execution_ref}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#667085]">Timestamp</dt>
                <dd className="m-0 text-[#101828]">
                  {formatDateTime(receiptItem.last_attempt_at || receiptItem.created_at)}
                </dd>
              </div>
            </dl>

            {receiptItem.attempt_history.length > 0 && (
              <div className="mt-4 border-t border-[#EAECF0] pt-3">
                <p className="m-0 text-[12px] font-semibold text-[#344054]">
                  Attempt Audit Trail ({receiptItem.attempt_history.length})
                </p>
                <div className="mt-2 max-h-[120px] space-y-1.5 overflow-y-auto text-[11.5px] text-[#475467]">
                  {receiptItem.attempt_history.map((att, idx) => (
                    <div
                      key={idx}
                      className="flex justify-between gap-2 rounded bg-[#F8FAFC] px-2.5 py-1.5"
                    >
                      <span className="capitalize">
                        #{String(att.attempt ?? idx + 1)} •{" "}
                        {String(att.action ?? "attempt")}
                      </span>
                      <span className="font-medium capitalize text-[#101828]">
                        {String(att.outcome ?? "")}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setReceiptItem(null)}
                className="h-[40px] cursor-pointer rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[13.5px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
