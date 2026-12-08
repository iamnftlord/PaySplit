import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  downloadStatementExport,
  fetchStatementSummary,
  fetchTransactions,
  type StatementSummaryResponse,
  type TransactionSummaryRead,
} from "../api/reporting";
import {
  ActivityHistoryCard,
  type ActivityFilterTab,
} from "../components/ActivityHistoryCard";
import { AppTopNav } from "../components/AppTopNav";
import { useAuth } from "../context/AuthContext";

type DestinationTab = "all" | "wallet" | "beneficiary";

const PAGE_SIZE = 10;

const TRANSACTION_FILTER_TABS: ReadonlyArray<ActivityFilterTab> = [
  { key: "all", label: "All" },
  { key: "wallet", label: "Wallet" },
  { key: "beneficiary", label: "Beneficiary" },
];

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

export function TransactionsPage() {
  const { token } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialGroup = ((): DestinationTab => {
    const raw = searchParams.get("tab");
    if (raw === "wallet" || raw === "beneficiary") return raw;
    return "all";
  })();

  const [activeGroup, setActiveGroup] = useState<DestinationTab>(initialGroup);
  const [searchQuery, setSearchQuery] = useState(searchParams.get("search") ?? "");
  const [debouncedSearch, setDebouncedSearch] = useState(searchParams.get("search") ?? "");
  const [currentPage, setCurrentPage] = useState<number>(() => {
    const p = Number.parseInt(searchParams.get("page") ?? "1", 10);
    return Number.isFinite(p) && p >= 1 ? p : 1;
  });

  const walletIdFilter = searchParams.get("wallet_id") ?? "";
  const beneficiaryIdFilter = searchParams.get("beneficiary_id") ?? "";
  const startDateFilter = searchParams.get("start_date") ?? "";
  const endDateFilter = searchParams.get("end_date") ?? "";

  const [transactions, setTransactions] = useState<TransactionSummaryRead[]>([]);
  const [filteredCount, setFilteredCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [exportingCsv, setExportingCsv] = useState(false);
  const [exportToast, setExportToast] = useState<string | null>(null);
  const [statementModalOpen, setStatementModalOpen] = useState(
    searchParams.get("export") === "1"
  );
  const [stmtStart, setStmtStart] = useState(
    () => startDateFilter || defaultStartOfMonthIso()
  );
  const [stmtEnd, setStmtEnd] = useState(() => endDateFilter || defaultTodayIso());
  const [stmtSummary, setStmtSummary] = useState<StatementSummaryResponse | null>(null);
  const [stmtLoading, setStmtLoading] = useState(false);
  const [stmtExporting, setStmtExporting] = useState<"csv" | "pdf" | null>(null);
  const [stmtError, setStmtError] = useState<string | null>(null);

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

  useEffect(() => {
    const next = new URLSearchParams();
    if (activeGroup !== "all") next.set("tab", activeGroup);
    if (debouncedSearch.trim()) next.set("search", debouncedSearch.trim());
    if (currentPage > 1) next.set("page", String(currentPage));
    if (walletIdFilter) next.set("wallet_id", walletIdFilter);
    if (beneficiaryIdFilter) next.set("beneficiary_id", beneficiaryIdFilter);
    if (startDateFilter) next.set("start_date", startDateFilter);
    if (endDateFilter) next.set("end_date", endDateFilter);
    setSearchParams(next, { replace: true });
  }, [
    activeGroup,
    debouncedSearch,
    currentPage,
    walletIdFilter,
    beneficiaryIdFilter,
    startDateFilter,
    endDateFilter,
    setSearchParams,
  ]);

  const loadTransactions = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const res = await fetchTransactions(
          token,
          {
            destination_group: activeGroup,
            wallet_id: walletIdFilter || undefined,
            beneficiary_id: beneficiaryIdFilter || undefined,
            start_date: startDateFilter || undefined,
            end_date: endDateFilter || undefined,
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
        setErrorMessage(
          err instanceof ApiError ? err.message : "Could not load transactions."
        );
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [
      token,
      activeGroup,
      walletIdFilter,
      beneficiaryIdFilter,
      startDateFilter,
      endDateFilter,
      debouncedSearch,
      currentPage,
    ]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadTransactions(controller.signal);
    return () => controller.abort();
  }, [loadTransactions]);

  useEffect(() => {
    if (!token || !statementModalOpen) return;
    if (!stmtStart || !stmtEnd || stmtStart > stmtEnd) {
      setStmtError("Start date must be on or before end date.");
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
        setStmtError(
          err instanceof ApiError ? err.message : "Could not load statement summary."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setStmtLoading(false);
      });

    return () => controller.abort();
  }, [token, statementModalOpen, stmtStart, stmtEnd]);

  async function handleQuickExportCsv() {
    if (!token || exportingCsv) return;
    setExportingCsv(true);
    setErrorMessage(null);
    const start = startDateFilter || defaultStartOfMonthIso();
    const end = endDateFilter || defaultTodayIso();
    try {
      await downloadStatementExport(token, start, end, "csv");
      setExportToast(`Exported CSV statement (${start} to ${end}).`);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : "Could not export CSV statement."
      );
    } finally {
      setExportingCsv(false);
    }
  }

  async function handleModalExport(format: "csv" | "pdf") {
    if (!token || !stmtStart || !stmtEnd || stmtStart > stmtEnd) return;
    setStmtExporting(format);
    setStmtError(null);
    try {
      await downloadStatementExport(token, stmtStart, stmtEnd, format);
    } catch (err) {
      setStmtError(
        err instanceof ApiError
          ? err.message
          : `Could not export ${format.toUpperCase()} statement.`
      );
    } finally {
      setStmtExporting(null);
    }
  }

  const hasFilter = Boolean(debouncedSearch.trim() || activeGroup !== "all");

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#101828] font-sans">
      <AppTopNav activeTab="Transactions" />

      <main className="mx-auto max-w-[1200px] px-4 py-6 sm:px-8 sm:py-7">
        {/* Page Header */}
        <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[24px]">
              Transactions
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
              <span className="text-[#667085]">Transactions</span>
            </nav>
          </div>

          <button
            type="button"
            disabled={exportingCsv}
            onClick={handleQuickExportCsv}
            className="inline-flex h-[42px] w-full shrink-0 cursor-pointer items-center justify-center gap-2 rounded-[10px] bg-[#249AF3] px-4 text-[13px] font-medium text-[#FFFFFF] shadow-xs transition hover:bg-[#198CE6] disabled:opacity-60 sm:w-auto"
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
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            <span>{exportingCsv ? "Exporting CSV..." : "Export Statement CSV"}</span>
          </button>
        </header>

        {errorMessage && (
          <div
            role="alert"
            className="mt-4 rounded-[12px] border border-[#FECDCA] bg-[#FEF3F2] px-4 py-3 text-[13px] text-[#B42318]"
          >
            {errorMessage}
          </div>
        )}

        {exportToast && (
          <div
            role="status"
            className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[#BAE6FD] bg-[#F0F9FF] px-4 py-2.5 text-[13px] text-[#075985]"
          >
            <span>{exportToast}</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setStatementModalOpen(true)}
                className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-semibold text-[#026AA2] hover:underline"
              >
                Custom range or PDF
              </button>
              <button
                type="button"
                onClick={() => setExportToast(null)}
                className="cursor-pointer border-0 bg-transparent p-0 text-[12px] text-[#667085] hover:text-[#101828]"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        <div className="mt-5">
          <ActivityHistoryCard
            title="Transaction & Splits History"
            tabs={TRANSACTION_FILTER_TABS}
            activeTabKey={activeGroup}
            onTabChange={(nextKey) => {
              setActiveGroup(nextKey as DestinationTab);
              setCurrentPage(1);
            }}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            transactions={transactions}
            filteredCount={filteredCount}
            isLoading={isLoading}
            currentPage={currentPage}
            pageSize={PAGE_SIZE}
            onPageChange={setCurrentPage}
            emptyTitle={
              hasFilter
                ? "No transactions match your current view"
                : "No transactions recorded yet"
            }
            emptySubtitle={
              hasFilter
                ? "Try clearing your search or switching back to All."
                : "Once a salary arrives or a split runs, activity entries will appear here."
            }
            onResetEmpty={
              hasFilter
                ? () => {
                    setSearchQuery("");
                    setDebouncedSearch("");
                    setActiveGroup("all");
                    setCurrentPage(1);
                  }
                : undefined
            }
          />
        </div>
      </main>

      {statementModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="statement-export-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/40 px-4"
        >
          <div className="w-full max-w-[540px] rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="statement-export-modal-title"
                  className="m-0 text-[17px] font-semibold text-[#101828]"
                >
                  Export Account Statement
                </h3>
                <p className="mt-1 mb-0 text-[13px] text-[#667085]">
                  Choose a period to verify reconciled balances and download CSV or PDF.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStatementModalOpen(false)}
                aria-label="Close export modal"
                className="cursor-pointer rounded-[8px] border border-[#EAECF0] bg-white px-2.5 py-1 text-[12px] font-medium text-[#475467] hover:bg-[#F9FAFB]"
              >
                Close
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-[12px] font-medium text-[#475467]">
                From
                <input
                  type="date"
                  value={stmtStart}
                  onChange={(e) => setStmtStart(e.target.value)}
                  className="mt-1 h-[38px] w-full rounded-[8px] border border-[#D0D5DD] px-3 text-[13px] text-[#101828]"
                />
              </label>
              <label className="block text-[12px] font-medium text-[#475467]">
                To
                <input
                  type="date"
                  value={stmtEnd}
                  onChange={(e) => setStmtEnd(e.target.value)}
                  className="mt-1 h-[38px] w-full rounded-[8px] border border-[#D0D5DD] px-3 text-[13px] text-[#101828]"
                />
              </label>
            </div>

            {stmtError && (
              <div className="mt-3 rounded-[8px] border border-[#FECDCA] bg-[#FEF3F2] px-3 py-2 text-[12.5px] text-[#B42318]">
                {stmtError}
              </div>
            )}

            {stmtLoading ? (
              <div className="mt-4 h-[72px] animate-pulse rounded-[10px] bg-[#F2F4F7]" />
            ) : stmtSummary ? (
              <div className="mt-4 grid grid-cols-2 gap-2.5 rounded-[12px] border border-[#EAECF0] bg-[#FAFAFB] p-3.5 text-[12.5px] sm:grid-cols-4">
                <div>
                  <div className="text-[#667085]">Opening</div>
                  <div className="mt-0.5 font-semibold text-[#101828]">
                    {stmtSummary.formatted_opening_balance}
                  </div>
                </div>
                <div>
                  <div className="text-[#667085]">Salary In</div>
                  <div className="mt-0.5 font-semibold text-[#12B76A]">
                    +{stmtSummary.formatted_salary_received}
                  </div>
                </div>
                <div>
                  <div className="text-[#667085]">Payouts</div>
                  <div className="mt-0.5 font-semibold text-[#101828]">
                    -{stmtSummary.formatted_beneficiary_payouts}
                  </div>
                </div>
                <div>
                  <div className="text-[#667085]">Closing</div>
                  <div className="mt-0.5 font-semibold text-[#249AF3]">
                    {stmtSummary.formatted_closing_balance}
                  </div>
                </div>
              </div>
            ) : null}

            <div className="mt-5 flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                disabled={stmtExporting !== null || stmtLoading || !stmtSummary}
                onClick={() => handleModalExport("csv")}
                className="h-[38px] cursor-pointer rounded-[8px] border border-[#D0D5DD] bg-white px-4 text-[13px] font-medium text-[#344054] hover:bg-[#F9FAFB] disabled:opacity-50"
              >
                {stmtExporting === "csv" ? "Downloading CSV..." : "Download CSV"}
              </button>
              <button
                type="button"
                disabled={stmtExporting !== null || stmtLoading || !stmtSummary}
                onClick={() => handleModalExport("pdf")}
                className="h-[38px] cursor-pointer rounded-[8px] bg-[#249AF3] px-4 text-[13px] font-medium text-white hover:bg-[#198CE6] disabled:opacity-50"
              >
                {stmtExporting === "pdf" ? "Generating PDF..." : "Download PDF"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
