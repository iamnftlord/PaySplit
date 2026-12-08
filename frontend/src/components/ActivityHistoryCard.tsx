import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { TransactionSummaryRead } from "../api/reporting";

export interface ActivityFilterTab {
  key: string;
  label: string;
}

interface ActivityHistoryCardProps {
  title: string;
  tabs: ReadonlyArray<ActivityFilterTab>;
  activeTabKey: string;
  onTabChange: (key: string) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  transactions: TransactionSummaryRead[];
  filteredCount: number;
  isLoading: boolean;
  currentPage: number;
  pageSize?: number;
  onPageChange: (page: number) => void;
  emptyTitle: string;
  emptySubtitle: string;
  onResetEmpty?: () => void;
  salaryDisplayLabel?: string;
}

function formatTransactionDate(iso: string | null): string {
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

function formatWholeOrKoboNaira(amountKobo: number, fallbackFormatted: string): string {
  if (!Number.isFinite(amountKobo)) return fallbackFormatted;
  const naira = amountKobo / 100;
  if (amountKobo % 100 === 0) {
    return `₦${Math.abs(naira).toLocaleString("en-NG", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    })}`;
  }
  return fallbackFormatted;
}

function cleanLabelBeforeBank(raw: string): string {
  const idx = raw.indexOf(" (");
  return idx > 0 ? raw.slice(0, idx).trim() : raw.trim();
}

function formatDestinationDisplay(
  tx: TransactionSummaryRead,
  salaryDisplayLabel?: string
): string {
  if (tx.transaction_type === "salary_receipt") {
    if (salaryDisplayLabel) return salaryDisplayLabel;
    const sender = cleanLabelBeforeBank(tx.source_label || "Salary");
    if (sender.toLowerCase() === "external salary deposit") {
      return "Salary Deposit";
    }
    return `Transfer from ${sender}`;
  }
  if (tx.transaction_type === "wallet_allocation") {
    return tx.destination_label;
  }
  if (tx.transaction_type === "wallet_to_salary") {
    return `Transfer from ${cleanLabelBeforeBank(tx.source_label || "Wallet")}`;
  }
  if (tx.transaction_type === "beneficiary_transfer") {
    const recipient = cleanLabelBeforeBank(tx.destination_label || "Beneficiary");
    return `Transfer to ${recipient}`;
  }
  return tx.destination_label || tx.transaction_type_label;
}

function resolveCategoryBadge(tx: TransactionSummaryRead): string {
  if (tx.category_label && tx.category_label.trim()) {
    return tx.category_label;
  }
  return tx.category_or_destination || tx.transaction_type_label;
}

function resolveAmountPresentation(tx: TransactionSummaryRead): {
  text: string;
  colorClass: string;
} {
  const base = formatWholeOrKoboNaira(tx.amount_kobo, tx.formatted_amount);

  if (tx.transaction_type === "salary_receipt" || tx.transaction_type === "reversal") {
    return { text: base, colorClass: "text-[#12B76A]" };
  }
  if (tx.transaction_type === "wallet_allocation") {
    return { text: `-${base}`, colorClass: "text-[#249AF3]" };
  }
  if (tx.transaction_type === "wallet_to_salary") {
    return { text: base, colorClass: "text-[#249AF3]" };
  }
  return { text: `-${base}`, colorClass: "text-[#F04438]" };
}

function StatusBadge({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  if (normalized === "successful") {
    return (
      <span className="inline-flex items-center rounded-full bg-[#ECFDF3] px-3 py-0.5 text-[12px] font-medium text-[#12B76A]">
        Success
      </span>
    );
  }
  if (normalized === "pending") {
    return (
      <span className="inline-flex items-center rounded-full bg-[#FFFAEB] px-3 py-0.5 text-[12px] font-medium text-[#B54708]">
        Pending
      </span>
    );
  }
  if (normalized === "failed") {
    return (
      <span className="inline-flex items-center rounded-full bg-[#FEF3F2] px-3 py-0.5 text-[12px] font-medium text-[#F04438]">
        Failed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-[#F2F4F7] px-3 py-0.5 text-[12px] font-medium capitalize text-[#475467]">
      {status}
    </span>
  );
}

function DestinationBadgeIcon({ txType }: { txType: string }) {
  if (txType === "salary_receipt" || txType === "reversal") {
    return (
      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#ECFDF3] text-[#12B76A]">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 22c5.523 0 10-4.477 10-10a9.96 9.96 0 0 0-2.063-6.082" />
          <path d="M2.28 9.6A10 10 0 0 0 12 22" />
          <path d="M12 4v6m0 0-2.5-2.5M12 10l2.5-2.5" />
          <circle cx="12" cy="14.5" r="2.2" />
        </svg>
      </span>
    );
  }

  if (txType === "wallet_allocation" || txType === "wallet_to_salary") {
    return (
      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#EFF8FF] text-[#249AF3]">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 7.5A9 9 0 1 0 16.5 19" />
          <path d="M16 4v5h5" />
          <path d="M16 9l4-4" />
          <circle cx="11.5" cy="12.5" r="2.2" />
        </svg>
      </span>
    );
  }

  return (
    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#FEF3F2] text-[#F04438]">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 7.5A9 9 0 1 0 16.5 19" />
        <path d="M16 4v5h5" />
        <path d="M16 9l4-4" />
        <circle cx="11.5" cy="12.5" r="2.2" />
      </svg>
    </span>
  );
}

function buildPaginationItems(currentPage: number, totalPages: number): Array<number | "..."> {
  if (totalPages <= 6) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  if (currentPage <= 4) {
    return [1, 2, 3, 4, 5, "...", totalPages];
  }
  if (currentPage >= totalPages - 3) {
    return [
      1,
      "...",
      totalPages - 4,
      totalPages - 3,
      totalPages - 2,
      totalPages - 1,
      totalPages,
    ];
  }
  return [1, "...", currentPage - 1, currentPage, currentPage + 1, "...", totalPages];
}

export function ActivityHistoryCard({
  title,
  tabs,
  activeTabKey,
  onTabChange,
  searchQuery,
  onSearchChange,
  transactions,
  filteredCount,
  isLoading,
  currentPage,
  pageSize = 10,
  onPageChange,
  emptyTitle,
  emptySubtitle,
  onResetEmpty,
  salaryDisplayLabel,
}: ActivityHistoryCardProps) {
  const navigate = useNavigate();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setSelectedIds(new Set());
  }, [activeTabKey, currentPage, transactions]);

  const totalPages = Math.max(1, Math.ceil(filteredCount / pageSize));
  const paginationItems = useMemo(
    () => buildPaginationItems(currentPage, totalPages),
    [currentPage, totalPages]
  );

  const allCurrentPageSelected =
    transactions.length > 0 && transactions.every((tx) => selectedIds.has(tx.id));

  function toggleSelectAll() {
    if (allCurrentPageSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(transactions.map((tx) => tx.id)));
    }
  }

  function toggleRowSelection(txId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(txId)) {
        next.delete(txId);
      } else {
        next.add(txId);
      }
      return next;
    });
  }

  return (
    <section className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
      {/* Card Toolbar */}
      <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-5">
        <h2 className="m-0 text-[15.5px] font-medium text-[#101828]">{title}</h2>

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
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search"
              aria-label={`Search ${title.toLowerCase()}`}
              className="h-[36px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] pl-9 pr-3 text-[13px] text-[#101828] placeholder:text-[#98A2B3] focus:border-[#249AF3] focus:outline-none"
            />
          </div>

          <div
            role="tablist"
            aria-label={`${title} filter`}
            className="inline-flex w-full items-center rounded-[10px] border border-[#EAECF0] bg-[#FAFAFB] p-[3px] sm:w-auto"
          >
            {tabs.map((tab) => {
              const isActive = activeTabKey === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => onTabChange(tab.key)}
                  className={[
                    "flex-1 cursor-pointer rounded-[7px] px-3 py-1 text-[12.5px] transition-all sm:flex-none whitespace-nowrap",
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

      {/* Inset Bordered Table / Mobile Cards */}
      <div className="px-4 sm:px-6">
        {isLoading ? (
          <div className="space-y-2.5 rounded-[12px] border border-[#EAECF0] p-4">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div
                key={idx}
                className="h-[46px] animate-pulse rounded-[8px] bg-[#F2F4F7]"
              />
            ))}
          </div>
        ) : transactions.length === 0 ? (
          <div className="rounded-[12px] border border-[#EAECF0] px-6 py-12 text-center">
            <p className="m-0 text-[15px] font-medium text-[#101828]">
              {emptyTitle}
            </p>
            <p className="mt-1 mb-0 text-[13px] text-[#667085]">{emptySubtitle}</p>
            {onResetEmpty && (
              <button
                type="button"
                onClick={onResetEmpty}
                className="mt-4 inline-flex h-[36px] cursor-pointer items-center rounded-[8px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[12.5px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
              >
                Reset View
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop & Tablet Table */}
            <div className="hidden overflow-x-auto rounded-[12px] border border-[#EAECF0] md:block">
              <table className="w-full min-w-[780px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-[#EAECF0] bg-[#FAFAFB] text-[12px] font-medium text-[#667085]">
                    <th className="w-11 py-3 pl-4 pr-2">
                      <input
                        type="checkbox"
                        aria-label="Select all activity entries on this page"
                        checked={allCurrentPageSelected}
                        onChange={toggleSelectAll}
                        className="h-4 w-4 cursor-pointer rounded-[4px] border border-[#D0D5DD] accent-[#249AF3] align-middle"
                      />
                    </th>
                    <th className="py-3 pr-4">Reference</th>
                    <th className="py-3 pr-4">Destination</th>
                    <th className="py-3 pr-4">Category</th>
                    <th className="py-3 pr-4">Date</th>
                    <th className="py-3 pr-4">Status</th>
                    <th className="py-3 pr-4 text-right">Amount</th>
                    <th className="w-10 py-3 pr-4">
                      <span className="sr-only">Open detail</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2F4F7] bg-[#FFFFFF] text-[13px]">
                  {transactions.map((tx) => {
                    const amountDisplay = resolveAmountPresentation(tx);
                    const isChecked = selectedIds.has(tx.id);

                    return (
                      <tr
                        key={tx.id}
                        onClick={() => navigate(`/transactions/${tx.id}`)}
                        className="cursor-pointer transition-colors hover:bg-[#F9FAFB]"
                      >
                        <td
                          className="py-3.5 pl-4 pr-2"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            aria-label={`Select transaction ${tx.reference}`}
                            checked={isChecked}
                            onChange={() => toggleRowSelection(tx.id)}
                            className="h-4 w-4 cursor-pointer rounded-[4px] border border-[#D0D5DD] accent-[#249AF3] align-middle"
                          />
                        </td>

                        <td className="py-3.5 pr-4 whitespace-nowrap text-[#101828]">
                          {tx.reference}
                        </td>

                        <td className="py-3.5 pr-4">
                          <div className="flex items-center gap-2.5">
                            <DestinationBadgeIcon txType={tx.transaction_type} />
                            <span className="truncate max-w-[230px] text-[#344054]">
                              {formatDestinationDisplay(tx, salaryDisplayLabel)}
                            </span>
                          </div>
                        </td>

                        <td className="py-3.5 pr-4 whitespace-nowrap">
                          <span className="inline-flex items-center rounded-[6px] border border-[#EAECF0] bg-[#FAFAFB] px-2.5 py-0.5 text-[12px] font-normal text-[#344054]">
                            {resolveCategoryBadge(tx)}
                          </span>
                        </td>

                        <td className="py-3.5 pr-4 whitespace-nowrap text-[#344054]">
                          {formatTransactionDate(tx.occurred_at)}
                        </td>

                        <td className="py-3.5 pr-4 whitespace-nowrap">
                          <StatusBadge status={tx.status} />
                        </td>

                        <td
                          className={`py-3.5 pr-4 text-right font-medium whitespace-nowrap tabular-nums ${amountDisplay.colorClass}`}
                        >
                          {amountDisplay.text}
                        </td>

                        <td className="py-3.5 pr-4 text-right text-[#667085]">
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
                            className="inline-block"
                          >
                            <polyline points="9 18 15 12 9 6" />
                          </svg>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Responsive Cards (< md) */}
            <div className="space-y-2.5 md:hidden">
              {transactions.map((tx) => {
                const amountDisplay = resolveAmountPresentation(tx);

                return (
                  <Link
                    key={tx.id}
                    to={`/transactions/${tx.id}`}
                    className="block rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] p-3.5 no-underline transition hover:border-[#D0D5DD] hover:bg-[#F9FAFB]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <DestinationBadgeIcon txType={tx.transaction_type} />
                        <div className="min-w-0">
                          <p className="m-0 truncate text-[13.5px] font-medium text-[#101828]">
                            {formatDestinationDisplay(tx, salaryDisplayLabel)}
                          </p>
                          <p className="m-0 mt-0.5 truncate text-[11.5px] text-[#667085]">
                            {tx.reference}
                          </p>
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        <p
                          className={`m-0 text-[13.5px] font-semibold tabular-nums ${amountDisplay.colorClass}`}
                        >
                          {amountDisplay.text}
                        </p>
                        <div className="mt-1">
                          <StatusBadge status={tx.status} />
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F4F7] pt-2.5 text-[12px] text-[#667085]">
                      <span className="inline-flex items-center rounded-[6px] border border-[#EAECF0] bg-[#FAFAFB] px-2 py-0.5 text-[11.5px] text-[#344054]">
                        {resolveCategoryBadge(tx)}
                      </span>
                      <span className="flex items-center gap-1">
                        <span>{formatTransactionDate(tx.occurred_at)}</span>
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
                          <polyline points="9 18 15 12 9 6" />
                        </svg>
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Card Footer: Entry Summary & Pagination */}
      <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-5">
        <p className="m-0 text-[12.5px] text-[#667085]">
          Showing{" "}
          <span className="font-medium text-[#475467]">
            {transactions.length}
          </span>{" "}
          of{" "}
          <span className="font-medium text-[#475467]">
            {filteredCount.toLocaleString()}
          </span>{" "}
          activity entries
        </p>

        <nav
          aria-label={`${title} pagination`}
          className="flex flex-wrap items-center gap-1"
        >
          <button
            type="button"
            aria-label="Previous page"
            disabled={currentPage <= 1}
            onClick={() => onPageChange(Math.max(1, currentPage - 1))}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-transparent bg-transparent text-[#667085] transition hover:bg-[#F2F4F7] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>

          {paginationItems.map((item, idx) =>
            item === "..." ? (
              <span
                key={`ellipsis-${idx}`}
                className="inline-flex h-8 w-8 items-center justify-center text-[12.5px] text-[#667085]"
              >
                ...
              </span>
            ) : (
              <button
                key={item}
                type="button"
                onClick={() => onPageChange(item)}
                aria-current={item === currentPage ? "page" : undefined}
                className={[
                  "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[12.5px] transition",
                  item === currentPage
                    ? "bg-[#0A0D14] font-semibold text-[#FFFFFF]"
                    : "bg-transparent font-medium text-[#475467] hover:bg-[#F2F4F7]",
                ].join(" ")}
              >
                {item}
              </button>
            )
          )}

          <button
            type="button"
            aria-label="Next page"
            disabled={currentPage >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[#EAECF0] bg-[#FFFFFF] text-[#344054] transition hover:bg-[#F9FAFB] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </nav>
      </div>
    </section>
  );
}
