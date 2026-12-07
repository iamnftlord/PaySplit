import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { fetchBeneficiaries, type BeneficiaryRead } from "../api/beneficiaries";
import { ApiError } from "../api/client";
import {
  downloadStatementExport,
  downloadTransactionReceiptPdf,
  fetchStatementSummary,
  fetchTransactions,
  type StatementSummaryResponse,
  type TransactionSummaryRead,
} from "../api/reporting";
import { fetchWallets, type WalletRead } from "../api/wallets";
import { AppTopNav } from "../components/AppTopNav";
import { useAuth } from "../context/AuthContext";

function toIsoDateInput(dateObj: Date): string {
  const year = dateObj.getFullYear();
  const month = String(dateObj.getMonth() + 1).padStart(2, "0");
  const day = String(dateObj.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function defaultStartOfMonthIso(): string {
  const now = new Date();
  return toIsoDateInput(new Date(now.getFullYear(), now.getMonth(), 1));
}

function defaultTodayIso(): string {
  return toIsoDateInput(new Date());
}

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

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    successful: "bg-[#ECFDF3] text-[#067647]",
    pending: "bg-[#FFFAEB] text-[#B54708]",
    failed: "bg-[#FEF2F2] text-[#B42318]",
    reversed: "bg-[#F2F4F7] text-[#344054]",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11.5px] font-medium capitalize ${
        styles[status] ?? "bg-[#F2F4F7] text-[#344054]"
      }`}
    >
      {status}
    </span>
  );
}

const TRANSACTION_TYPE_OPTIONS = [
  { value: "", label: "All Types" },
  { value: "salary_receipt", label: "Salary Deposit" },
  { value: "wallet_allocation", label: "Wallet Allocation" },
  { value: "wallet_to_salary", label: "Wallet to Salary" },
  { value: "beneficiary_transfer", label: "Beneficiary Transfer" },
  { value: "fee", label: "Fee" },
  { value: "reversal", label: "Reversal" },
  { value: "adjustment", label: "Adjustment" },
] as const;

const STATUS_OPTIONS = [
  { value: "", label: "All Statuses" },
  { value: "successful", label: "Successful" },
  { value: "pending", label: "Pending" },
  { value: "failed", label: "Failed" },
  { value: "reversed", label: "Reversed" },
] as const;

export function TransactionsPage() {
  const { token } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  // Filter controls
  const [transactionType, setTransactionType] = useState(searchParams.get("type") ?? "");
  const [statusFilter, setStatusFilter] = useState(searchParams.get("status") ?? "");
  const [walletId, setWalletId] = useState(searchParams.get("wallet_id") ?? "");
  const [beneficiaryId, setBeneficiaryId] = useState(searchParams.get("beneficiary_id") ?? "");
  const [startDate, setStartDate] = useState(searchParams.get("start_date") ?? "");
  const [endDate, setEndDate] = useState(searchParams.get("end_date") ?? "");
  const [searchQuery, setSearchQuery] = useState(searchParams.get("search") ?? "");
  const [debouncedSearch, setDebouncedSearch] = useState(searchParams.get("search") ?? "");

  // Reference lists for filter dropdowns
  const [wallets, setWallets] = useState<WalletRead[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<BeneficiaryRead[]>([]);

  // Transactions data
  const [transactions, setTransactions] = useState<TransactionSummaryRead[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [filteredCount, setFilteredCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Per-row PDF download feedback
  const [downloadingReceiptId, setDownloadingReceiptId] = useState<string | null>(null);

  // Statement export panel state
  const [stmtOpen, setStmtOpen] = useState(searchParams.get("export") === "1");
  const [stmtStart, setStmtStart] = useState(defaultStartOfMonthIso);
  const [stmtEnd, setStmtEnd] = useState(defaultTodayIso);
  const [stmtSummary, setStmtSummary] = useState<StatementSummaryResponse | null>(null);
  const [stmtLoading, setStmtLoading] = useState(false);
  const [stmtExporting, setStmtExporting] = useState<"csv" | "pdf" | null>(null);
  const [stmtError, setStmtError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Keep query string synchronized cleanly without losing direct links
  useEffect(() => {
    const next = new URLSearchParams();
    if (transactionType) next.set("type", transactionType);
    if (statusFilter) next.set("status", statusFilter);
    if (walletId) next.set("wallet_id", walletId);
    if (beneficiaryId) next.set("beneficiary_id", beneficiaryId);
    if (startDate) next.set("start_date", startDate);
    if (endDate) next.set("end_date", endDate);
    if (debouncedSearch.trim()) next.set("search", debouncedSearch.trim());
    if (stmtOpen) next.set("export", "1");
    setSearchParams(next, { replace: true });
  }, [
    transactionType,
    statusFilter,
    walletId,
    beneficiaryId,
    startDate,
    endDate,
    debouncedSearch,
    stmtOpen,
    setSearchParams,
  ]);

  // Load filter entities (wallets + beneficiaries) once
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    Promise.allSettled([
      fetchWallets(token, null, controller.signal),
      fetchBeneficiaries(token, null, controller.signal),
    ]).then(([walletRes, benRes]) => {
      if (controller.signal.aborted) return;
      if (walletRes.status === "fulfilled") setWallets(walletRes.value.wallets);
      if (benRes.status === "fulfilled") setBeneficiaries(benRes.value.beneficiaries);
    });
    return () => controller.abort();
  }, [token]);

  const loadTransactions = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      if (startDate && endDate && startDate > endDate) {
        setErrorMessage("Start date cannot be after end date.");
        setTransactions([]);
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      setErrorMessage(null);
      try {
        const res = await fetchTransactions(
          token,
          {
            transaction_type: transactionType || undefined,
            status: statusFilter || undefined,
            wallet_id: walletId || undefined,
            beneficiary_id: beneficiaryId || undefined,
            start_date: startDate || undefined,
            end_date: endDate || undefined,
            search: debouncedSearch.trim() || undefined,
            limit: 100,
          },
          signal
        );
        if (signal?.aborted) return;
        setTransactions(res.transactions);
        setTotalCount(res.total_count);
        setFilteredCount(res.filtered_count);
      } catch (err) {
        if (signal?.aborted) return;
        setErrorMessage(
          err instanceof ApiError ? err.message : "Could not load transactions."
        );
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [
      token,
      transactionType,
      statusFilter,
      walletId,
      beneficiaryId,
      startDate,
      endDate,
      debouncedSearch,
    ]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadTransactions(controller.signal);
    return () => controller.abort();
  }, [loadTransactions]);

  // Load statement summary whenever statement panel is open and date range is valid
  useEffect(() => {
    if (!token || !stmtOpen) return;
    if (!stmtStart || !stmtEnd || stmtStart > stmtEnd) {
      setStmtError("Statement start date must be on or before end date.");
      setStmtSummary(null);
      return;
    }

    const controller = new AbortController();
    setStmtLoading(true);
    setStmtError(null);
    fetchStatementSummary(token, stmtStart, stmtEnd, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setStmtSummary(res);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setStmtError(err instanceof ApiError ? err.message : "Could not load statement preview.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setStmtLoading(false);
      });

    return () => controller.abort();
  }, [token, stmtOpen, stmtStart, stmtEnd]);

  const hasActiveFilters = useMemo(
    () =>
      Boolean(
        transactionType ||
          statusFilter ||
          walletId ||
          beneficiaryId ||
          startDate ||
          endDate ||
          searchQuery.trim()
      ),
    [transactionType, statusFilter, walletId, beneficiaryId, startDate, endDate, searchQuery]
  );

  const clearFilters = () => {
    setTransactionType("");
    setStatusFilter("");
    setWalletId("");
    setBeneficiaryId("");
    setStartDate("");
    setEndDate("");
    setSearchQuery("");
    setDebouncedSearch("");
  };

  const handleRowReceiptDownload = async (tx: TransactionSummaryRead) => {
    if (!token || !tx.receipt_available) return;
    setDownloadingReceiptId(tx.id);
    setErrorMessage(null);
    try {
      await downloadTransactionReceiptPdf(token, tx.id, tx.reference);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : "Could not download PDF receipt."
      );
    } finally {
      setDownloadingReceiptId(null);
    }
  };

  const handleExportStatement = async (format: "csv" | "pdf") => {
    if (!token || !stmtStart || !stmtEnd || stmtStart > stmtEnd) return;
    setStmtExporting(format);
    setStmtError(null);
    try {
      await downloadStatementExport(token, stmtStart, stmtEnd, format);
    } catch (err) {
      setStmtError(
        err instanceof ApiError ? err.message : `Could not export ${format.toUpperCase()} statement.`
      );
    } finally {
      setStmtExporting(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F6F8] text-[#14233C]">
      <AppTopNav />

      <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-8 sm:py-8">
        {/* Page Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-[12px] text-[#667085]">
              <Link to="/dashboard" className="hover:text-[#0076F5] transition">
                Dashboard
              </Link>
              <span>/</span>
              <span className="font-medium text-[#14233C]">Transactions & Statements</span>
            </div>
            <h1 className="mt-1 text-[24px] font-semibold tracking-[-0.02em] text-[#14233C] sm:text-[28px]">
              Transactions Ledger
            </h1>
            <p className="mt-1 text-[13.5px] text-[#667085]">
              Every salary receipt, internal wallet move, beneficiary transfer, fee, and reversal derived from your double-entry ledger.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              to="/split-executions"
              className="inline-flex h-[40px] items-center justify-center rounded-[10px] border border-[#EAECF0] bg-white px-4 text-[13px] font-medium text-[#344054] hover:border-[#D0D5DD] hover:bg-[#F9FAFB] transition"
            >
              Split Runs
            </Link>
            <button
              type="button"
              onClick={() => setStmtOpen((prev) => !prev)}
              className="inline-flex h-[40px] items-center justify-center gap-2 rounded-[10px] bg-[#0076F5] px-4 text-[13px] font-medium text-white shadow-sm hover:bg-[#0066D6] transition cursor-pointer"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              {stmtOpen ? "Hide Statement Export" : "Statements & Export"}
            </button>
          </div>
        </div>

        {/* Statement Reconciliation & Export Panel */}
        {stmtOpen && (
          <section className="mt-6 rounded-[14px] border border-[#EAECF0] bg-white p-5 sm:p-6 shadow-xs">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-[16px] font-semibold text-[#14233C]">
                    Reconciled Financial Statement
                  </h2>
                  {stmtSummary?.reconciled_to_ledger && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF3] px-2.5 py-0.5 text-[11.5px] font-medium text-[#067647]">
                      ✓ Reconciled to Ledger
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[12.5px] text-[#667085]">
                  Select a date range to preview opening/closing balances and export auditable CSV or PDF statements.
                </p>
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-[11.5px] font-medium text-[#475467] mb-1">
                    From
                  </label>
                  <input
                    type="date"
                    value={stmtStart}
                    onChange={(e) => setStmtStart(e.target.value)}
                    className="h-[38px] rounded-[8px] border border-[#D0D5DD] px-3 text-[13px] text-[#14233C] focus:border-[#0076F5] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] font-medium text-[#475467] mb-1">
                    To
                  </label>
                  <input
                    type="date"
                    value={stmtEnd}
                    onChange={(e) => setStmtEnd(e.target.value)}
                    className="h-[38px] rounded-[8px] border border-[#D0D5DD] px-3 text-[13px] text-[#14233C] focus:border-[#0076F5] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={stmtExporting !== null || stmtLoading || !stmtSummary}
                  onClick={() => handleExportStatement("csv")}
                  className="inline-flex h-[38px] items-center justify-center rounded-[8px] border border-[#D0D5DD] bg-white px-3.5 text-[12.5px] font-medium text-[#344054] hover:bg-[#F9FAFB] disabled:opacity-50 cursor-pointer transition"
                >
                  {stmtExporting === "csv" ? "Exporting CSV..." : "Download CSV"}
                </button>
                <button
                  type="button"
                  disabled={stmtExporting !== null || stmtLoading || !stmtSummary}
                  onClick={() => handleExportStatement("pdf")}
                  className="inline-flex h-[38px] items-center justify-center rounded-[8px] bg-[#14233C] px-3.5 text-[12.5px] font-medium text-white hover:bg-[#1E3356] disabled:opacity-50 cursor-pointer transition"
                >
                  {stmtExporting === "pdf" ? "Generating PDF..." : "Download PDF"}
                </button>
              </div>
            </div>

            {stmtError && (
              <div className="mt-4 rounded-[8px] border border-[#FECDCA] bg-[#FEF3F2] px-3.5 py-2.5 text-[12.5px] text-[#B42318]">
                {stmtError}
              </div>
            )}

            {stmtLoading ? (
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
                {Array.from({ length: 5 }).map((_, idx) => (
                  <div key={idx} className="h-[68px] animate-pulse rounded-[10px] bg-[#F2F4F7]" />
                ))}
              </div>
            ) : (
              stmtSummary && (
                <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  <div className="rounded-[10px] border border-[#EAECF0] bg-[#FAFAFB] p-3.5">
                    <div className="text-[11.5px] text-[#667085]">Opening Balance</div>
                    <div className="mt-1 text-[16px] font-semibold text-[#14233C]">
                      {stmtSummary.formatted_opening_balance}
                    </div>
                  </div>
                  <div className="rounded-[10px] border border-[#EAECF0] bg-[#FAFAFB] p-3.5">
                    <div className="text-[11.5px] text-[#667085]">Salary Received (External)</div>
                    <div className="mt-1 text-[16px] font-semibold text-[#067647]">
                      +{stmtSummary.formatted_salary_received}
                    </div>
                  </div>
                  <div className="rounded-[10px] border border-[#EAECF0] bg-[#FAFAFB] p-3.5">
                    <div className="text-[11.5px] text-[#667085]">Internal Wallet Moves</div>
                    <div className="mt-1 text-[16px] font-semibold text-[#1D6FF2]">
                      {stmtSummary.formatted_internal_wallet_allocations}
                    </div>
                    <div className="text-[10.5px] text-[#667085]">Stays in your wallets</div>
                  </div>
                  <div className="rounded-[10px] border border-[#EAECF0] bg-[#FAFAFB] p-3.5">
                    <div className="text-[11.5px] text-[#667085]">Beneficiary Payouts</div>
                    <div className="mt-1 text-[16px] font-semibold text-[#14233C]">
                      -{stmtSummary.formatted_beneficiary_payouts}
                    </div>
                  </div>
                  <div className="rounded-[10px] border border-[#D0D5DD] bg-[#F4F8FF] p-3.5">
                    <div className="text-[11.5px] font-medium text-[#1D6FF2]">
                      Closing Balance ({stmtSummary.transaction_count} txns)
                    </div>
                    <div className="mt-1 text-[16px] font-semibold text-[#14233C]">
                      {stmtSummary.formatted_closing_balance}
                    </div>
                  </div>
                </div>
              )
            )}
          </section>
        )}

        {/* Filter Bar */}
        <section className="mt-6 rounded-[14px] border border-[#EAECF0] bg-white p-4 sm:p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            {/* Search */}
            <div className="lg:col-span-2">
              <label className="block text-[11.5px] font-medium text-[#475467] mb-1">
                Search
              </label>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Reference, description, recipient, or provider ref..."
                className="h-[38px] w-full rounded-[8px] border border-[#D0D5DD] px-3 text-[13px] text-[#14233C] placeholder:text-[#98A2B3] focus:border-[#0076F5] focus:outline-none"
              />
            </div>

            {/* Transaction Type */}
            <div>
              <label className="block text-[11.5px] font-medium text-[#475467] mb-1">
                Type
              </label>
              <select
                value={transactionType}
                onChange={(e) => setTransactionType(e.target.value)}
                className="h-[38px] w-full rounded-[8px] border border-[#D0D5DD] bg-white px-2.5 text-[13px] text-[#14233C] focus:border-[#0076F5] focus:outline-none"
              >
                {TRANSACTION_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Status */}
            <div>
              <label className="block text-[11.5px] font-medium text-[#475467] mb-1">
                Status
              </label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-[38px] w-full rounded-[8px] border border-[#D0D5DD] bg-white px-2.5 text-[13px] text-[#14233C] focus:border-[#0076F5] focus:outline-none"
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Wallet */}
            <div>
              <label className="block text-[11.5px] font-medium text-[#475467] mb-1">
                Wallet
              </label>
              <select
                value={walletId}
                onChange={(e) => {
                  setWalletId(e.target.value);
                  if (e.target.value) setBeneficiaryId("");
                }}
                className="h-[38px] w-full rounded-[8px] border border-[#D0D5DD] bg-white px-2.5 text-[13px] text-[#14233C] focus:border-[#0076F5] focus:outline-none"
              >
                <option value="">All Wallets</option>
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Beneficiary */}
            <div>
              <label className="block text-[11.5px] font-medium text-[#475467] mb-1">
                Beneficiary
              </label>
              <select
                value={beneficiaryId}
                onChange={(e) => {
                  setBeneficiaryId(e.target.value);
                  if (e.target.value) setWalletId("");
                }}
                className="h-[38px] w-full rounded-[8px] border border-[#D0D5DD] bg-white px-2.5 text-[13px] text-[#14233C] focus:border-[#0076F5] focus:outline-none"
              >
                <option value="">All Beneficiaries</option>
                {beneficiaries.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Date Range + Result Count Row */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#F2F4F7]">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-2">
                <span className="text-[12px] text-[#667085]">From</span>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="h-[34px] rounded-[8px] border border-[#D0D5DD] px-2.5 text-[12.5px] text-[#14233C] focus:border-[#0076F5] focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[12px] text-[#667085]">To</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="h-[34px] rounded-[8px] border border-[#D0D5DD] px-2.5 text-[12.5px] text-[#14233C] focus:border-[#0076F5] focus:outline-none"
                />
              </div>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="text-[12.5px] font-medium text-[#0076F5] hover:underline cursor-pointer px-1"
                >
                  Clear filters
                </button>
              )}
            </div>

            <div className="text-[12.5px] text-[#667085]">
              Showing <span className="font-semibold text-[#14233C]">{filteredCount}</span> of{" "}
              <span className="font-semibold text-[#14233C]">{totalCount}</span> transactions
            </div>
          </div>
        </section>

        {errorMessage && (
          <div className="mt-4 rounded-[10px] border border-[#FECDCA] bg-[#FEF3F2] px-4 py-3 text-[13px] text-[#B42318]">
            {errorMessage}
          </div>
        )}

        {/* Transactions Table (Desktop) & Card List (Mobile) */}
        <section className="mt-5 rounded-[14px] border border-[#EAECF0] bg-white overflow-hidden">
          {isLoading ? (
            <div className="p-6 space-y-3">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="h-[52px] animate-pulse rounded-[8px] bg-[#F2F4F7]" />
              ))}
            </div>
          ) : transactions.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <p className="text-[15px] font-medium text-[#14233C]">
                {hasActiveFilters
                  ? "No transactions match these filters"
                  : "No transactions recorded yet"}
              </p>
              <p className="mt-1 text-[13px] text-[#667085]">
                {hasActiveFilters
                  ? "Try clearing your filters or broadening your date range."
                  : "Once a salary arrives or you run a split, every debit and credit transaction appears here."}
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="mt-4 inline-flex h-[36px] items-center rounded-[8px] border border-[#D0D5DD] px-4 text-[12.5px] font-medium text-[#344054] hover:bg-[#F9FAFB] cursor-pointer"
                >
                  Reset Filters
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#EAECF0] bg-[#FAFAFB] text-[12px] font-medium text-[#667085]">
                      <th className="px-5 py-3.5">Date & Reference</th>
                      <th className="px-5 py-3.5">Type</th>
                      <th className="px-5 py-3.5">Route (Source → Destination)</th>
                      <th className="px-5 py-3.5 text-right">Amount</th>
                      <th className="px-5 py-3.5">Status</th>
                      <th className="px-5 py-3.5 text-right">Receipt / View</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2F4F7] text-[13.5px]">
                    {transactions.map((tx) => {
                      const amountPrefix = tx.is_internal_transfer
                        ? ""
                        : tx.is_inflow_to_customer
                        ? "+"
                        : "-";
                      const amountTone = tx.is_internal_transfer
                        ? "text-[#14233C]"
                        : tx.is_inflow_to_customer
                        ? "text-[#067647]"
                        : "text-[#14233C]";

                      return (
                        <tr key={tx.id} className="hover:bg-[#F9FAFB] transition">
                          <td className="px-5 py-3.5">
                            <Link
                              to={`/transactions/${tx.id}`}
                              className="block font-medium text-[#14233C] hover:text-[#0076F5]"
                            >
                              {formatDateTime(tx.occurred_at)}
                            </Link>
                            <div className="mt-0.5 font-mono text-[11.5px] text-[#667085]">
                              {tx.reference}
                            </div>
                          </td>
                          <td className="px-5 py-3.5">
                            <div className="font-medium text-[#344054]">
                              {tx.transaction_type_label}
                            </div>
                            {tx.is_internal_transfer && (
                              <span className="mt-0.5 inline-block rounded bg-[#EFF8FF] px-1.5 py-0.5 text-[10.5px] font-medium text-[#175CD3]">
                                Internal move
                              </span>
                            )}
                          </td>
                          <td className="px-5 py-3.5 text-[#475467]">
                            <div className="truncate max-w-[260px]">
                              <span className="text-[#667085]">{tx.source_label}</span>{" "}
                              <span className="text-[#98A2B3]">→</span>{" "}
                              <span className="font-medium text-[#14233C]">
                                {tx.destination_label}
                              </span>
                            </div>
                            {tx.description && (
                              <div className="mt-0.5 truncate max-w-[260px] text-[12px] text-[#667085]">
                                {tx.description}
                              </div>
                            )}
                          </td>
                          <td className={`px-5 py-3.5 text-right font-semibold ${amountTone}`}>
                            {amountPrefix}
                            {tx.formatted_amount}
                            {tx.fee_kobo > 0 && (
                              <div className="text-[11px] font-normal text-[#667085]">
                                Fee: {tx.formatted_fee}
                              </div>
                            )}
                          </td>
                          <td className="px-5 py-3.5">
                            <StatusBadge status={tx.status} />
                          </td>
                          <td className="px-5 py-3.5 text-right">
                            <div className="inline-flex items-center gap-2">
                              {tx.receipt_available && (
                                <button
                                  type="button"
                                  disabled={downloadingReceiptId === tx.id}
                                  onClick={() => handleRowReceiptDownload(tx)}
                                  title="Download PDF Receipt"
                                  className="rounded-[7px] border border-[#D0D5DD] px-2.5 py-1 text-[12px] font-medium text-[#344054] hover:bg-white hover:border-[#0076F5] hover:text-[#0076F5] disabled:opacity-50 cursor-pointer transition"
                                >
                                  {downloadingReceiptId === tx.id ? "..." : "PDF"}
                                </button>
                              )}
                              <Link
                                to={`/transactions/${tx.id}`}
                                className="rounded-[7px] bg-[#EFF6FF] px-3 py-1 text-[12px] font-medium text-[#0076F5] hover:bg-[#DBEAFE] transition"
                              >
                                Details
                              </Link>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Compact Mobile Card List */}
              <div className="md:hidden divide-y divide-[#F2F4F7]">
                {transactions.map((tx) => {
                  const amountPrefix = tx.is_internal_transfer
                    ? ""
                    : tx.is_inflow_to_customer
                    ? "+"
                    : "-";
                  return (
                    <Link
                      key={tx.id}
                      to={`/transactions/${tx.id}`}
                      className="block px-4 py-3.5 hover:bg-[#F9FAFB] transition"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-medium text-[14px] text-[#14233C] truncate">
                            {tx.category_or_destination}
                          </div>
                          <div className="mt-0.5 text-[12px] text-[#667085]">
                            {tx.transaction_type_label} · {formatDateTime(tx.occurred_at)}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-[#98A2B3]">
                            {tx.reference}
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div
                            className={`text-[14px] font-semibold ${
                              tx.is_inflow_to_customer && !tx.is_internal_transfer
                                ? "text-[#067647]"
                                : "text-[#14233C]"
                            }`}
                          >
                            {amountPrefix}
                            {tx.formatted_amount}
                          </div>
                          <div className="mt-1">
                            <StatusBadge status={tx.status} />
                          </div>
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
