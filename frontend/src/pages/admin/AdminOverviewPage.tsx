import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  fetchAdminOverview,
  fetchAdminSalaryTransactions,
  fetchAdminUsers,
  type AdminCustomerSummary,
  type AdminOverviewResponse,
  type AdminSalaryTransactionSummary,
} from "../../api/admin";
import { ApiError } from "../../api/client";
import { AdminLayout } from "../../components/AdminLayout";
import { useAdminAuth } from "../../context/AdminAuthContext";

function getGreetingPrefix(now: Date): string {
  const hour = now.getHours();
  if (hour < 12) return "Good Morning";
  if (hour < 17) return "Good Afternoon";
  return "Good Evening";
}

function getDayOrdinal(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

function formatGreetingDate(now: Date): { weekday: string; rest: string } {
  const weekday = now.toLocaleDateString("en-US", { weekday: "long" });
  const month = now.toLocaleDateString("en-US", { month: "long" });
  const dayOrdinal = getDayOrdinal(now.getDate());
  const year = now.getFullYear();
  return {
    weekday,
    rest: `${month} ${dayOrdinal}, ${year}`,
  };
}

function formatShortDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatCompactNaira(formatted: string): string {
  return formatted.endsWith(".00") ? formatted.slice(0, -3) : formatted;
}

function ChevronRightIcon({ className = "" }: { className?: string }) {
  return (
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
      className={className}
    >
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

function TableSearchIcon() {
  return (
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
      className="text-[#667085]"
    >
      <circle cx="11" cy="11" r="7.5" />
      <path d="M21 21l-4.35-4.35" />
    </svg>
  );
}

function InspectTargetIcon() {
  return (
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
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function ReceiptDownloadIcon() {
  return (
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
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

function SalaryFlowMiniBadge() {
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#EFF8FF] text-[#249AF3]"
    >
      <svg
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 2v20" />
        <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
      </svg>
    </span>
  );
}

export function AdminOverviewPage() {
  const { token, admin } = useAdminAuth();

  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [users, setUsers] = useState<AdminCustomerSummary[]>([]);
  const [transactions, setTransactions] = useState<AdminSalaryTransactionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [userSearch, setUserSearch] = useState("");
  const [paymentSearch, setPaymentSearch] = useState("");
  const [selectedUserIds, setSelectedUserIds] = useState<Record<string, boolean>>({});
  const userSearchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    Promise.all([
      fetchAdminOverview(token, controller.signal),
      fetchAdminUsers(token, undefined, controller.signal),
      fetchAdminSalaryTransactions(
        token,
        { include_admin_tests: false, limit: 25 },
        controller.signal
      ),
    ])
      .then(([overviewRes, usersRes, txRes]) => {
        setOverview(overviewRes);
        setUsers(usersRes.users);
        setTransactions(txRes.transactions);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError ? err.message : "Failed to load admin overview."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [token]);

  const now = useMemo(() => new Date(), []);
  const greetingPrefix = getGreetingPrefix(now);
  const { weekday, rest: dateRest } = formatGreetingDate(now);
  const adminFirstName = admin?.first_name?.trim() || "Admin";

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        `${u.first_name} ${u.last_name}`.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q)
    );
  }, [users, userSearch]);

  const visibleUsers = filteredUsers.slice(0, 7);

  const filteredTransactions = useMemo(() => {
    const q = paymentSearch.trim().toLowerCase();
    if (!q) return transactions;
    return transactions.filter(
      (tx) =>
        tx.user_full_name.toLowerCase().includes(q) ||
        tx.user_email.toLowerCase().includes(q) ||
        tx.provider_ref.toLowerCase().includes(q)
    );
  }, [transactions, paymentSearch]);

  const visibleTransactions = filteredTransactions.slice(0, 7);

  const allVisibleUsersSelected =
    visibleUsers.length > 0 && visibleUsers.every((u) => Boolean(selectedUserIds[u.id]));

  function toggleAllVisibleUsers() {
    if (allVisibleUsersSelected) {
      setSelectedUserIds({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const u of visibleUsers) {
      next[u.id] = true;
    }
    setSelectedUserIds(next);
  }

  function toggleUserSelection(userId: string) {
    setSelectedUserIds((prev) => ({
      ...prev,
      [userId]: !prev[userId],
    }));
  }

  const verificationRate =
    overview && overview.total_users > 0
      ? Math.round((overview.verified_users / overview.total_users) * 100)
      : 0;

  const disbursedEmployeeCount = useMemo(() => {
    const uniqueUsers = new Set(
      transactions.filter((tx) => tx.status === "confirmed").map((tx) => tx.user_id)
    );
    return uniqueUsers.size;
  }, [transactions]);

  return (
    <AdminLayout
      title="Overview"
      hidePageHeader
      onHeaderSearchClick={() => userSearchInputRef.current?.focus()}
    >
      {/* Personalized Greeting */}
      <section className="mb-6">
        <h1 className="m-0 text-[26px] font-normal tracking-[-0.025em] text-[#101828] sm:text-[30px]">
          {greetingPrefix}, {adminFirstName}!
        </h1>
        <p className="mt-1 mb-0 text-[13.5px] text-[#667085]">
          <span className="font-semibold text-[#101828]">{weekday},</span> {dateRest}
        </p>
      </section>

      {error && (
        <div
          role="alert"
          className="mb-5 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] font-medium text-[#B91C1C]"
        >
          {error}
        </div>
      )}

      {loading || !overview ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((slot) => (
              <div
                key={slot}
                className="h-[132px] animate-pulse rounded-[14px] border border-[#E6F1FC] bg-[#F4FAFF]/60 p-5"
              />
            ))}
          </div>
          <div className="h-[420px] animate-pulse rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF]" />
        </div>
      ) : (
        <div className="space-y-5">
          {/* 4 Top KPI Summary Cards */}
          <section
            aria-label="Platform metrics"
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
          >
            {/* Card 1: Total Users */}
            <Link
              to="/admin/users"
              className="group flex flex-col justify-between rounded-[14px] border border-[#E6F1FC] bg-gradient-to-b from-[#F4FAFF] to-[#FFFFFF] p-5 no-underline transition hover:border-[#BAE6FD]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-[#344054]">
                  Total Users
                </span>
                <ChevronRightIcon className="text-[#475467] transition-transform group-hover:translate-x-0.5" />
              </div>
              <div className="mt-5">
                <p className="m-0 text-[28px] leading-tight font-semibold tracking-[-0.02em] text-[#101828]">
                  {overview.total_users}
                </p>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[12px]">
                  <span className="text-[#667085]">Enrolled Employees</span>
                  <span className="font-medium text-[#249AF3]">
                    Browse/view all
                  </span>
                </div>
              </div>
            </Link>

            {/* Card 2: Verified Users */}
            <Link
              to="/admin/users?verification=verified"
              className="group flex flex-col justify-between rounded-[14px] border border-[#E6F1FC] bg-gradient-to-b from-[#F4FAFF] to-[#FFFFFF] p-5 no-underline transition hover:border-[#BAE6FD]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-[#344054]">
                  Verified Users
                </span>
                <ChevronRightIcon className="text-[#475467] transition-transform group-hover:translate-x-0.5" />
              </div>
              <div className="mt-5">
                <p className="m-0 text-[28px] leading-tight font-semibold tracking-[-0.02em] text-[#101828]">
                  {overview.verified_users}
                </p>
                <p className="mt-1.5 mb-0 text-[12px] text-[#667085]">
                  {verificationRate}% verification rate
                </p>
              </div>
            </Link>

            {/* Card 3: Pending Verification */}
            <Link
              to="/admin/users?verification=unverified"
              className="group flex flex-col justify-between rounded-[14px] border border-[#E6F1FC] bg-gradient-to-b from-[#F4FAFF] to-[#FFFFFF] p-5 no-underline transition hover:border-[#BAE6FD]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-[#344054]">
                  Pending Verification
                </span>
                <ChevronRightIcon className="text-[#475467] transition-transform group-hover:translate-x-0.5" />
              </div>
              <div className="mt-5">
                <p className="m-0 text-[28px] leading-tight font-semibold tracking-[-0.02em] text-[#101828]">
                  {overview.unverified_users}
                </p>
                <p className="mt-1.5 mb-0 text-[12px] text-[#667085]">
                  Pending compliance ID review
                </p>
              </div>
            </Link>

            {/* Card 4: Total Salary Paid */}
            <Link
              to="/admin/transactions"
              className="group flex flex-col justify-between rounded-[14px] border border-[#E6F1FC] bg-gradient-to-b from-[#F4FAFF] to-[#FFFFFF] p-5 no-underline transition hover:border-[#BAE6FD]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-[#344054]">
                  Total Salary Paid
                </span>
                <ChevronRightIcon className="text-[#475467] transition-transform group-hover:translate-x-0.5" />
              </div>
              <div className="mt-5">
                <p className="m-0 truncate text-[26px] leading-tight font-semibold tracking-[-0.02em] text-[#101828] sm:text-[28px]">
                  {formatCompactNaira(overview.formatted_total_confirmed_salary_paid)}
                </p>
                <p className="mt-1.5 mb-0 text-[12px] text-[#667085]">
                  disbursed to {disbursedEmployeeCount} employee
                  {disbursedEmployeeCount === 1 ? "" : "s"}
                </p>
              </div>
            </Link>
          </section>

          {/* Two-Column Tables Container */}
          <section
            aria-label="Recent platform activity"
            className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.03)] sm:p-4"
          >
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              {/* Left Table: Recent Users */}
              <div className="flex flex-col justify-between rounded-[14px] border border-[#EAECF0] bg-[#FFFFFF]">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 pb-3">
                    <h2 className="m-0 text-[15.5px] font-medium text-[#101828]">
                      Recent Users
                    </h2>
                    <div className="relative w-full sm:w-[190px]">
                      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2">
                        <TableSearchIcon />
                      </span>
                      <input
                        ref={userSearchInputRef}
                        type="search"
                        value={userSearch}
                        onChange={(e) => setUserSearch(e.target.value)}
                        placeholder="Search"
                        aria-label="Search recent users"
                        className="h-[36px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] pr-3 pl-9 text-[13px] text-[#101828] placeholder:text-[#667085] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                      />
                    </div>
                  </div>

                  {visibleUsers.length === 0 ? (
                    <div className="px-4 py-12 text-center text-[13px] text-[#667085]">
                      No employees match your search.
                    </div>
                  ) : (
                    <div className="overflow-x-auto px-3">
                      <table className="w-full min-w-[520px] border-collapse text-left">
                        <thead>
                          <tr className="bg-[#F9FAFB] text-[11.5px] font-medium text-[#667085]">
                            <th className="w-9 rounded-l-[8px] py-2.5 pl-3">
                              <input
                                type="checkbox"
                                checked={allVisibleUsersSelected}
                                onChange={toggleAllVisibleUsers}
                                aria-label="Select all visible employees"
                                className="h-3.5 w-3.5 cursor-pointer rounded-[4px] border border-[#D0D5DD] accent-[#249AF3]"
                              />
                            </th>
                            <th className="py-2.5 pr-3">Employee</th>
                            <th className="py-2.5 pr-3">Joined</th>
                            <th className="py-2.5 pr-3">Verification</th>
                            <th className="py-2.5 pr-3">Status</th>
                            <th className="rounded-r-[8px] py-2.5 pr-3 text-center">
                              Action
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F2F4F7] text-[12.5px]">
                          {visibleUsers.map((u) => (
                            <tr
                              key={u.id}
                              className="transition-colors hover:bg-[#F9FAFB]/70"
                            >
                              <td className="py-3 pl-3">
                                <input
                                  type="checkbox"
                                  checked={Boolean(selectedUserIds[u.id])}
                                  onChange={() => toggleUserSelection(u.id)}
                                  aria-label={`Select ${u.first_name} ${u.last_name}`}
                                  className="h-3.5 w-3.5 cursor-pointer rounded-[4px] border border-[#D0D5DD] accent-[#249AF3]"
                                />
                              </td>
                              <td className="py-3 pr-3">
                                <div className="font-medium text-[#101828]">
                                  {u.first_name} {u.last_name}
                                </div>
                                <div className="text-[11px] text-[#667085]">
                                  {u.email}
                                </div>
                              </td>
                              <td className="py-3 pr-3 whitespace-nowrap text-[#475467]">
                                {formatShortDate(u.created_at)}
                              </td>
                              <td className="py-3 pr-3 whitespace-nowrap">
                                <span
                                  className={
                                    u.is_verified
                                      ? "font-medium text-[#344054]"
                                      : "font-medium text-[#B54708]"
                                  }
                                >
                                  {u.is_verified ? "Verified" : "Pending"}
                                </span>
                              </td>
                              <td className="py-3 pr-3 whitespace-nowrap">
                                {u.is_active ? (
                                  <span className="inline-flex items-center rounded-full border border-[#ABEFC6] bg-[#ECFDF3] px-2.5 py-0.5 text-[11px] font-medium text-[#067647]">
                                    Active
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center rounded-full border border-[#EAECF0] bg-[#F2F4F7] px-2.5 py-0.5 text-[11px] font-medium text-[#475467]">
                                    Inactive
                                  </span>
                                )}
                              </td>
                              <td className="py-3 pr-3 text-center">
                                <Link
                                  to={`/admin/users/${u.id}`}
                                  aria-label={`Inspect ${u.first_name} ${u.last_name}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#475467] transition-colors hover:bg-[#F2F4F7] hover:text-[#101828]"
                                >
                                  <InspectTargetIcon />
                                </Link>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F4F7] px-4 py-3 text-[12px]">
                  <span className="text-[#667085]">
                    Showing {visibleUsers.length} of {filteredUsers.length} activity
                    entries
                  </span>
                  <Link
                    to="/admin/users"
                    className="inline-flex items-center gap-1 font-medium text-[#249AF3] no-underline hover:text-[#1A8CE3]"
                  >
                    <span>View Full List</span>
                    <ChevronRightIcon />
                  </Link>
                </div>
              </div>

              {/* Right Table: Recent Salary payment */}
              <div className="flex flex-col justify-between rounded-[14px] border border-[#EAECF0] bg-[#FFFFFF]">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 pb-3">
                    <h2 className="m-0 text-[15.5px] font-medium text-[#101828]">
                      Recent Salary payment
                    </h2>
                    <div className="relative w-full sm:w-[190px]">
                      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2">
                        <TableSearchIcon />
                      </span>
                      <input
                        type="search"
                        value={paymentSearch}
                        onChange={(e) => setPaymentSearch(e.target.value)}
                        placeholder="Search"
                        aria-label="Search recent salary payments"
                        className="h-[36px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] pr-3 pl-9 text-[13px] text-[#101828] placeholder:text-[#667085] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                      />
                    </div>
                  </div>

                  {visibleTransactions.length === 0 ? (
                    <div className="px-4 py-12 text-center text-[13px] text-[#667085]">
                      No live salary payments recorded yet.
                    </div>
                  ) : (
                    <div className="overflow-x-auto px-3">
                      <table className="w-full min-w-[520px] border-collapse text-left">
                        <thead>
                          <tr className="bg-[#F9FAFB] text-[11.5px] font-medium text-[#667085]">
                            <th className="rounded-l-[8px] py-2.5 pl-3 pr-3">
                              Employee
                            </th>
                            <th className="py-2.5 pr-3">Pay ID</th>
                            <th className="py-2.5 pr-3">Status</th>
                            <th className="py-2.5 pr-3">Amount</th>
                            <th className="rounded-r-[8px] py-2.5 pr-3 text-center">
                              Action
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F2F4F7] text-[12.5px]">
                          {visibleTransactions.map((tx) => (
                            <tr
                              key={tx.id}
                              className="transition-colors hover:bg-[#F9FAFB]/70"
                            >
                              <td className="py-3 pr-3 pl-3">
                                <div className="flex items-center gap-2.5">
                                  <SalaryFlowMiniBadge />
                                  <div>
                                    <div className="font-medium text-[#101828]">
                                      {tx.user_full_name}
                                    </div>
                                    <div className="text-[11px] text-[#667085]">
                                      {tx.user_email}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="py-3 pr-3 font-mono text-[12px] whitespace-nowrap text-[#344054]">
                                {tx.provider_ref}
                              </td>
                              <td className="py-3 pr-3 whitespace-nowrap">
                                {tx.status === "confirmed" ? (
                                  <span className="inline-flex items-center rounded-full border border-[#ABEFC6] bg-[#ECFDF3] px-2.5 py-0.5 text-[11px] font-medium text-[#067647]">
                                    Completed
                                  </span>
                                ) : tx.status === "received" ? (
                                  <span className="inline-flex items-center rounded-full border border-[#FEDF89] bg-[#FFFAEB] px-2.5 py-0.5 text-[11px] font-medium text-[#B54708]">
                                    Pending
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center rounded-full border border-[#FECDCA] bg-[#FEF2F2] px-2.5 py-0.5 text-[11px] font-medium text-[#B42318]">
                                    Failed
                                  </span>
                                )}
                              </td>
                              <td className="py-3 pr-3 font-medium whitespace-nowrap text-[#249AF3]">
                                {formatCompactNaira(tx.formatted_amount)}
                              </td>
                              <td className="py-3 pr-3 text-center">
                                <Link
                                  to={`/admin/transactions/${tx.id}`}
                                  aria-label={`View transaction ${tx.provider_ref}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#475467] transition-colors hover:bg-[#F2F4F7] hover:text-[#101828]"
                                >
                                  <ReceiptDownloadIcon />
                                </Link>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F4F7] px-4 py-3 text-[12px]">
                  <span className="text-[#667085]">
                    Showing {visibleTransactions.length} of{" "}
                    {filteredTransactions.length} activity entries
                  </span>
                  <Link
                    to="/admin/transactions"
                    className="inline-flex items-center gap-1 font-medium text-[#249AF3] no-underline hover:text-[#1A8CE3]"
                  >
                    <span>View Full Ledger</span>
                    <ChevronRightIcon />
                  </Link>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}
    </AdminLayout>
  );
}
