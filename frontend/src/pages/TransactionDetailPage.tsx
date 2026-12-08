import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  downloadTransactionReceiptPdf,
  fetchTransactionDetail,
  type TransactionDetailRead,
} from "../api/reporting";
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
    second: "2-digit",
  });
}

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    successful: "bg-[#ECFDF3] text-[#067647] border-[#ABEFC6]",
    pending: "bg-[#FFFAEB] text-[#B54708] border-[#FEDF89]",
    failed: "bg-[#FEF2F2] text-[#B42318] border-[#FECDCA]",
    reversed: "bg-[#F2F4F7] text-[#344054] border-[#D0D5DD]",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full border px-3 py-1 text-[12.5px] font-semibold capitalize ${
        styles[status] ?? "bg-[#F2F4F7] text-[#344054] border-[#D0D5DD]"
      }`}
    >
      {status}
    </span>
  );
}

export function TransactionDetailPage() {
  const { transactionId } = useParams<{ transactionId: string }>();
  const { token } = useAuth();

  const [detail, setDetail] = useState<TransactionDetailRead | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  useEffect(() => {
    if (!token || !transactionId) return;
    const controller = new AbortController();
    setIsLoading(true);
    setErrorMessage(null);

    fetchTransactionDetail(token, transactionId, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setDetail(res);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setErrorMessage(
          err instanceof ApiError ? err.message : "Could not load transaction details."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });

    return () => controller.abort();
  }, [token, transactionId]);

  const handleDownloadPdf = async () => {
    if (!token || !detail || !detail.receipt_available) return;
    setIsDownloadingPdf(true);
    setDownloadError(null);
    try {
      await downloadTransactionReceiptPdf(token, detail.id, detail.reference);
    } catch (err) {
      setDownloadError(
        err instanceof ApiError ? err.message : "Could not download PDF receipt."
      );
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#101828]">
      <AppTopNav activeTab="Transactions" />

      <main className="mx-auto max-w-[1040px] px-4 py-6 sm:px-8 sm:py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[12.5px] text-[#667085]">
            <Link to="/dashboard" className="hover:text-[#0076F5] transition">
              Dashboard
            </Link>
            <span>/</span>
            <Link to="/transactions" className="hover:text-[#0076F5] transition">
              Transactions
            </Link>
            <span>/</span>
            <span className="font-mono text-[#14233C]">
              {detail?.reference ?? "Detail"}
            </span>
          </div>

          <Link
            to="/transactions"
            className="inline-flex h-[36px] items-center rounded-[8px] border border-[#EAECF0] bg-white px-3.5 text-[12.5px] font-medium text-[#344054] hover:bg-[#F9FAFB] transition"
          >
            ← Back to Transactions
          </Link>
        </div>

        {isLoading ? (
          <div className="mt-6 space-y-4">
            <div className="h-[160px] animate-pulse rounded-[14px] bg-white border border-[#EAECF0]" />
            <div className="h-[220px] animate-pulse rounded-[14px] bg-white border border-[#EAECF0]" />
          </div>
        ) : errorMessage || !detail ? (
          <div className="mt-6 rounded-[14px] border border-[#FECDCA] bg-white p-8 text-center">
            <h1 className="text-[18px] font-semibold text-[#14233C]">
              Unable to load transaction
            </h1>
            <p className="mt-1.5 text-[13.5px] text-[#B42318]">
              {errorMessage ?? "Transaction record not found."}
            </p>
            <Link
              to="/transactions"
              className="mt-5 inline-flex h-[38px] items-center rounded-[8px] bg-[#0076F5] px-4 text-[13px] font-medium text-white hover:bg-[#0066D6]"
            >
              Return to Transactions
            </Link>
          </div>
        ) : (
          <div className="mt-6 space-y-5">
            {/* Hero Summary & Receipt Download Card */}
            <section className="rounded-[16px] border border-[#EAECF0] bg-white p-6">
              <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-[12.5px] font-medium uppercase tracking-wide text-[#667085]">
                      {detail.transaction_type_label}
                    </span>
                    <StatusBadge status={detail.status} />
                    {detail.is_internal_transfer && (
                      <span className="inline-flex items-center rounded-full bg-[#EFF8FF] px-2.5 py-0.5 text-[11.5px] font-medium text-[#175CD3]">
                        Internal Wallet Move
                      </span>
                    )}
                  </div>

                  <div className="mt-2 text-[32px] font-bold tracking-[-0.02em] text-[#14233C]">
                    {detail.formatted_amount}
                  </div>
                  <div className="mt-1 text-[13px] text-[#667085]">
                    {detail.source_label} →{" "}
                    <span className="font-medium text-[#14233C]">
                      {detail.destination_label}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[#667085]">
                    <span>
                      Reference:{" "}
                      <span className="font-mono font-medium text-[#344054]">
                        {detail.reference}
                      </span>
                    </span>
                    <span>Timestamp: {formatDateTime(detail.occurred_at)}</span>
                  </div>
                </div>

                <div className="flex flex-col items-start sm:items-end gap-2">
                  {detail.receipt_available ? (
                    <button
                      type="button"
                      disabled={isDownloadingPdf}
                      onClick={handleDownloadPdf}
                      className="inline-flex h-[42px] items-center justify-center gap-2 rounded-[10px] bg-[#0076F5] px-5 text-[13.5px] font-medium text-white shadow-xs hover:bg-[#0066D6] disabled:opacity-60 cursor-pointer transition"
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <polyline points="14 2 14 8 20 8" />
                        <line x1="12" y1="18" x2="12" y2="12" />
                        <polyline points="9 15 12 18 15 15" />
                      </svg>
                      {isDownloadingPdf ? "Generating PDF Receipt..." : "Download PDF Receipt"}
                    </button>
                  ) : (
                    <div className="rounded-[10px] border border-[#EAECF0] bg-[#F9FAFB] px-3.5 py-2 text-[12px] text-[#475467]">
                      PDF receipts are generated strictly for settled (<span className="font-medium">successful</span>) transactions.
                    </div>
                  )}
                  {downloadError && (
                    <span className="text-[12px] text-[#B42318]">{downloadError}</span>
                  )}
                </div>
              </div>

              {/* Pending / Failure Status Banner */}
              {(detail.status_notice || detail.failure_reason) && (
                <div
                  className={`mt-5 rounded-[10px] border px-4 py-3 text-[13px] ${
                    detail.status === "failed"
                      ? "border-[#FECDCA] bg-[#FEF3F2] text-[#B42318]"
                      : "border-[#FEDF89] bg-[#FFFAEB] text-[#B54708]"
                  }`}
                >
                  <div className="font-semibold">
                    {detail.status === "failed"
                      ? "Transaction Failed"
                      : detail.status === "pending"
                      ? "Pending Clearing Notice"
                      : "Status Note"}
                  </div>
                  <p className="mt-0.5">
                    {detail.failure_reason || detail.status_notice}
                  </p>
                </div>
              )}
            </section>

            {/* Metadata + Linked Governance Grid */}
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <section className="rounded-[14px] border border-[#EAECF0] bg-white p-5">
                <h2 className="text-[15px] font-semibold text-[#14233C]">
                  Transaction Details
                </h2>
                <dl className="mt-4 space-y-3 text-[13px]">
                  <div className="flex justify-between gap-4 border-b border-[#F2F4F7] pb-2.5">
                    <dt className="text-[#667085]">Source</dt>
                    <dd className="font-medium text-right text-[#14233C]">
                      {detail.source_label}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4 border-b border-[#F2F4F7] pb-2.5">
                    <dt className="text-[#667085]">Destination</dt>
                    <dd className="font-medium text-right text-[#14233C]">
                      {detail.destination_label}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4 border-b border-[#F2F4F7] pb-2.5">
                    <dt className="text-[#667085]">Provider Reference</dt>
                    <dd className="font-mono text-right text-[#344054]">
                      {detail.provider_reference ?? "—"}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4 border-b border-[#F2F4F7] pb-2.5">
                    <dt className="text-[#667085]">Processing Fee</dt>
                    <dd className="font-medium text-right text-[#14233C]">
                      {detail.formatted_fee}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-[#667085]">Description</dt>
                    <dd className="text-right text-[#344054]">
                      {detail.description ?? "—"}
                    </dd>
                  </div>
                </dl>
              </section>

              <section className="rounded-[14px] border border-[#EAECF0] bg-white p-5">
                <h2 className="text-[15px] font-semibold text-[#14233C]">
                  Linked Split Governance
                </h2>
                <div className="mt-4 space-y-3.5 text-[13px]">
                  <div className="rounded-[10px] border border-[#EAECF0] bg-[#FAFAFB] p-3.5">
                    <div className="text-[11.5px] text-[#667085]">Split Execution Run</div>
                    {detail.linked_execution ? (
                      <div className="mt-1 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-mono text-[13px] font-semibold text-[#14233C]">
                            {detail.linked_execution.execution_ref}
                          </div>
                          <div className="text-[12px] capitalize text-[#667085]">
                            {detail.linked_execution.trigger_type} ·{" "}
                            {detail.linked_execution.status.replace(/_/g, " ")}
                          </div>
                        </div>
                        <Link
                          to={`/split-executions/${detail.linked_execution.id}`}
                          className="rounded-[8px] border border-[#D0D5DD] bg-white px-3 py-1.5 text-[12px] font-medium text-[#0076F5] hover:bg-[#F9FAFB]"
                        >
                          View Run
                        </Link>
                      </div>
                    ) : (
                      <div className="mt-1 text-[12.5px] text-[#667085]">
                        Not triggered by a split execution run.
                      </div>
                    )}
                  </div>

                  <div className="rounded-[10px] border border-[#EAECF0] bg-[#FAFAFB] p-3.5">
                    <div className="text-[11.5px] text-[#667085]">Split Rule</div>
                    {detail.linked_rule ? (
                      <div className="mt-1 flex items-center justify-between gap-2">
                        <div className="font-medium text-[#14233C]">
                          {detail.linked_rule.name}
                        </div>
                        {detail.linked_rule.id ? (
                          <Link
                            to={`/split-rules/${detail.linked_rule.id}`}
                            className="rounded-[8px] border border-[#D0D5DD] bg-white px-3 py-1.5 text-[12px] font-medium text-[#0076F5] hover:bg-[#F9FAFB]"
                          >
                            View Rule
                          </Link>
                        ) : (
                          <span className="text-[11.5px] text-[#667085]">Snapshot</span>
                        )}
                      </div>
                    ) : (
                      <div className="mt-1 text-[12.5px] text-[#667085]">
                        Direct / external transaction (no rule attached).
                      </div>
                    )}
                  </div>
                </div>
              </section>
            </div>

            {/* Balanced Double-Entry Ledger Legs */}
            <section className="rounded-[14px] border border-[#EAECF0] bg-white overflow-hidden">
              <div className="border-b border-[#EAECF0] px-5 py-4 flex items-center justify-between">
                <div>
                  <h2 className="text-[15px] font-semibold text-[#14233C]">
                    Double-Entry Ledger Legs
                  </h2>
                  <p className="text-[12px] text-[#667085]">
                    Immutable accounting entries backing this transaction (total debits equal total credits).
                  </p>
                </div>
                <span className="rounded-full bg-[#ECFDF3] px-2.5 py-0.5 text-[11.5px] font-medium text-[#067647]">
                  Balanced
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#EAECF0] bg-[#FAFAFB] text-[12px] font-medium text-[#667085]">
                      <th className="px-5 py-3">Account</th>
                      <th className="px-5 py-3">Account Type</th>
                      <th className="px-5 py-3">Direction</th>
                      <th className="px-5 py-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2F4F7] text-[13px]">
                    {detail.entries.map((leg) => (
                      <tr key={leg.id}>
                        <td className="px-5 py-3 font-medium text-[#14233C]">
                          {leg.account_name}
                        </td>
                        <td className="px-5 py-3 capitalize text-[#667085]">
                          {leg.account_type.replace(/_/g, " ")}
                        </td>
                        <td className="px-5 py-3">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-medium uppercase ${
                              leg.direction === "credit"
                                ? "bg-[#ECFDF3] text-[#067647]"
                                : "bg-[#FEF3F2] text-[#B42318]"
                            }`}
                          >
                            {leg.direction}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-right font-semibold text-[#14233C]">
                          {leg.formatted_amount}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
