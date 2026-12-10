import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  fetchAdminOverview,
  fetchAdminUsers,
  type AdminCustomerSummary,
  type AdminOverviewResponse,
} from "../../api/admin";
import { ApiError } from "../../api/client";
import { AdminLayout } from "../../components/AdminLayout";
import { useAdminAuth } from "../../context/AdminAuthContext";

const PAGE_SIZE = 10;

const COUNTRY_NAME_MAP: Record<string, string> = {
  NG: "Nigeria",
  GH: "Ghana",
  KE: "Kenya",
  ZA: "South Africa",
  GB: "United Kingdom",
  UK: "United Kingdom",
  US: "United States",
  CA: "Canada",
};

function getCountryLabel(code?: string | null): string {
  if (!code) return "—";
  const upper = code.trim().toUpperCase();
  if (COUNTRY_NAME_MAP[upper]) return COUNTRY_NAME_MAP[upper];
  try {
    const dn = new Intl.DisplayNames(["en"], { type: "region" });
    return dn.of(upper) || upper;
  } catch {
    return upper;
  }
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

function formatDateWithTime(iso: string): string {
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

function formatCompactNaira(formatted: string): string {
  return formatted.endsWith(".00") ? formatted.slice(0, -3) : formatted;
}

function formatKycStatusTitle(status: string): string {
  switch (status) {
    case "approved":
      return "Verified";
    case "pending_review":
      return "Pending Review";
    case "action_required":
      return "Action Required";
    case "in_progress":
      return "In Progress";
    case "rejected":
      return "Rejected";
    case "re_verification_required":
      return "Re-verification";
    default:
      return "Not Started";
  }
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

function ChevronLeftIcon() {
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
    >
      <polyline points="15 18 9 12 15 6" />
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
      width="16"
      height="16"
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

export function AdminUsersPage() {
  const { token } = useAdminAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialVerification = searchParams.get("verification");

  const [searchInput, setSearchInput] = useState("");
  const [verificationStatus, setVerificationStatus] = useState<
    "all" | "verified" | "unverified"
  >(
    initialVerification === "verified" || initialVerification === "unverified"
      ? initialVerification
      : "all"
  );
  const [currentPage, setCurrentPage] = useState(1);

  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [allUsers, setAllUsers] = useState<AdminCustomerSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const param = searchParams.get("verification");
    if (param === "verified" || param === "unverified") {
      setVerificationStatus(param);
      setCurrentPage(1);
    } else if (param === null) {
      setVerificationStatus("all");
    }
  }, [searchParams]);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    Promise.all([
      fetchAdminOverview(token, controller.signal),
      fetchAdminUsers(token, undefined, controller.signal),
    ])
      .then(([overviewRes, usersRes]) => {
        setOverview(overviewRes);
        setAllUsers(usersRes.users);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError ? err.message : "Failed to load customer list."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [token]);

  function handleSelectVerification(next: "all" | "verified" | "unverified") {
    setVerificationStatus(next);
    setCurrentPage(1);
    const nextParams = new URLSearchParams(searchParams);
    if (next === "all") {
      nextParams.delete("verification");
    } else {
      nextParams.set("verification", next);
    }
    setSearchParams(nextParams, { replace: true });
  }

  const filteredUsers = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    return allUsers.filter((u) => {
      if (verificationStatus === "verified" && !u.is_verified) return false;
      if (verificationStatus === "unverified" && u.is_verified) return false;
      if (!q) return true;
      const fullName = `${u.first_name} ${u.last_name}`.toLowerCase();
      return (
        fullName.includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.id.toLowerCase().includes(q) ||
        (u.salary_account_bank_name ?? "").toLowerCase().includes(q)
      );
    });
  }, [allUsers, verificationStatus, searchInput]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const visibleUsers = filteredUsers.slice(pageStart, pageStart + PAGE_SIZE);

  const totalUsersCount = overview?.total_users ?? allUsers.length;
  const verifiedUsersCount =
    overview?.verified_users ?? allUsers.filter((u) => u.is_verified).length;
  const pendingVerificationCount =
    overview?.unverified_users ?? allUsers.filter((u) => !u.is_verified).length;
  const verificationRate =
    totalUsersCount > 0 ? Math.round((verifiedUsersCount / totalUsersCount) * 100) : 0;

  const pageNumbers = useMemo(() => {
    const pages: number[] = [];
    for (let i = 1; i <= totalPages; i += 1) {
      pages.push(i);
    }
    return pages;
  }, [totalPages]);

  return (
    <AdminLayout
      title="Users"
      hidePageHeader
      onHeaderSearchClick={() => searchInputRef.current?.focus()}
    >
      {/* Page Title & Breadcrumb */}
      <div className="mb-5">
        <h1 className="m-0 text-[24px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[26px]">
          Users
        </h1>
        <nav aria-label="Breadcrumb" className="mt-1 text-[13px]">
          <Link
            to="/admin"
            className="font-medium text-[#249AF3] no-underline hover:text-[#1A8CE3]"
          >
            Dashboard
          </Link>
          <span aria-hidden="true" className="mx-1.5 text-[#98A2B3]">
            /
          </span>
          <span className="text-[#667085]">Manage Users</span>
        </nav>
      </div>

      {/* 3 KPI Summary Cards */}
      <section
        aria-label="User verification summary"
        className="grid grid-cols-1 gap-4 md:grid-cols-3"
      >
        <button
          type="button"
          onClick={() => handleSelectVerification("all")}
          className={[
            "group flex cursor-pointer flex-col justify-between rounded-[14px] border bg-gradient-to-b from-[#F4FAFF] to-[#FFFFFF] p-5 text-left transition",
            verificationStatus === "all"
              ? "border-[#BAE6FD]"
              : "border-[#E6F1FC] hover:border-[#BAE6FD]",
          ].join(" ")}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[#344054]">
              Total Users
            </span>
            <ChevronRightIcon className="text-[#475467] transition-transform group-hover:translate-x-0.5" />
          </div>
          <div className="mt-5">
            <p className="m-0 text-[28px] leading-tight font-semibold tracking-[-0.02em] text-[#101828]">
              {totalUsersCount}
            </p>
            <p className="mt-1.5 mb-0 text-[12px] text-[#667085]">
              Enrolled Employees
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleSelectVerification("verified")}
          className={[
            "group flex cursor-pointer flex-col justify-between rounded-[14px] border bg-gradient-to-b from-[#F4FAFF] to-[#FFFFFF] p-5 text-left transition",
            verificationStatus === "verified"
              ? "border-[#BAE6FD]"
              : "border-[#E6F1FC] hover:border-[#BAE6FD]",
          ].join(" ")}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[#344054]">
              Verified Users
            </span>
            <ChevronRightIcon className="text-[#475467] transition-transform group-hover:translate-x-0.5" />
          </div>
          <div className="mt-5">
            <p className="m-0 text-[28px] leading-tight font-semibold tracking-[-0.02em] text-[#101828]">
              {verifiedUsersCount}
            </p>
            <p className="mt-1.5 mb-0 text-[12px] text-[#667085]">
              {verificationRate}% verification rate
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleSelectVerification("unverified")}
          className={[
            "group flex cursor-pointer flex-col justify-between rounded-[14px] border bg-gradient-to-b from-[#F4FAFF] to-[#FFFFFF] p-5 text-left transition",
            verificationStatus === "unverified"
              ? "border-[#BAE6FD]"
              : "border-[#E6F1FC] hover:border-[#BAE6FD]",
          ].join(" ")}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[#344054]">
              Pending Verification
            </span>
            <ChevronRightIcon className="text-[#475467] transition-transform group-hover:translate-x-0.5" />
          </div>
          <div className="mt-5">
            <p className="m-0 text-[28px] leading-tight font-semibold tracking-[-0.02em] text-[#101828]">
              {pendingVerificationCount}
            </p>
            <p className="mt-1.5 mb-0 text-[12px] text-[#667085]">
              Pending compliance ID review
            </p>
          </div>
        </button>
      </section>

      {error && (
        <div
          role="alert"
          className="mt-5 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] font-medium text-[#B91C1C]"
        >
          {error}
        </div>
      )}

      {/* All Employee Directory Table Card */}
      <section
        aria-label="All employees"
        className="mt-5 rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)] sm:p-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="m-0 text-[16px] font-medium text-[#101828]">
            All Employee
          </h2>

          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            {/* Search Input */}
            <div className="relative w-full sm:w-[210px]">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2">
                <TableSearchIcon />
              </span>
              <input
                ref={searchInputRef}
                type="search"
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search"
                aria-label="Search employees"
                className="h-[38px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] pr-3 pl-9 text-[13px] text-[#101828] placeholder:text-[#667085] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
              />
            </div>

            {/* Segmented Verification Filter */}
            <div
              role="group"
              aria-label="Filter users by verification"
              className="inline-flex h-[38px] items-center rounded-[10px] border border-[#EAECF0] bg-[#F9FAFB] p-1"
            >
              {(
                [
                  { key: "all", label: "All" },
                  { key: "verified", label: "Verified" },
                  { key: "unverified", label: "Unverified" },
                ] as const
              ).map((tab) => {
                const active = verificationStatus === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => handleSelectVerification(tab.key)}
                    className={[
                      "h-full cursor-pointer rounded-[7px] border-0 px-3 text-[12.5px] transition",
                      active
                        ? "bg-[#FFFFFF] font-medium text-[#101828] shadow-xs"
                        : "bg-transparent font-normal text-[#667085] hover:text-[#101828]",
                    ].join(" ")}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Table */}
        <div className="mt-4">
          {loading ? (
            <div className="py-12 text-center text-[13.5px] text-[#667085]">
              Loading employees...
            </div>
          ) : visibleUsers.length === 0 ? (
            <div className="rounded-[12px] border border-dashed border-[#EAECF0] py-12 text-center text-[13.5px] text-[#667085]">
              No employees match your current filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] border-collapse text-left">
                <thead>
                  <tr className="bg-[#F9FAFB] text-[11.5px] font-medium text-[#667085]">
                    <th className="rounded-l-[8px] py-2.5 pr-3 pl-3">Employee</th>
                    <th className="py-2.5 pr-3">Country</th>
                    <th className="py-2.5 pr-3">Date Joined</th>
                    <th className="py-2.5 pr-3">KYC Verification</th>
                    <th className="py-2.5 pr-3">Salary Account</th>
                    <th className="py-2.5 pr-3">Total Amount paid</th>
                    <th className="py-2.5 pr-3">Pay date</th>
                    <th className="py-2.5 pr-3">Salary Amount</th>
                    <th className="rounded-r-[8px] py-2.5 pr-3 text-right">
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
                      <td className="py-3.5 pr-3 pl-3">
                        <div className="font-medium text-[#101828]">
                          {u.first_name} {u.last_name}
                        </div>
                        <div className="max-w-[170px] truncate text-[11px] text-[#98A2B3]">
                          {u.email}
                        </div>
                      </td>
                      <td className="py-3.5 pr-3 whitespace-nowrap text-[#344054]">
                        {getCountryLabel(u.country)}
                      </td>
                      <td className="py-3.5 pr-3 whitespace-nowrap text-[#344054]">
                        {formatDateWithTime(u.created_at)}
                      </td>
                      <td className="py-3.5 pr-3 whitespace-nowrap">
                        <div
                          className={
                            u.is_verified
                              ? "font-medium text-[#067647]"
                              : u.kyc_status === "rejected"
                                ? "font-medium text-[#B42318]"
                                : "font-medium text-[#B54708]"
                          }
                        >
                          {formatKycStatusTitle(u.kyc_status)}
                        </div>
                        <div className="text-[11px] text-[#98A2B3]">
                          {u.kyc_id_type
                            ? `${u.kyc_id_type.toUpperCase()} + Biometrics ID`
                            : "Identity pending"}
                        </div>
                      </td>
                      <td className="py-3.5 pr-3 whitespace-nowrap">
                        <div className="font-medium text-[#101828]">
                          {u.salary_account_bank_name
                            ? `${u.salary_account_bank_name}`
                            : "Not provisioned"}
                        </div>
                        <div className="text-[11px] text-[#98A2B3]">
                          {u.salary_account_number_masked
                            ? `${u.salary_account_number_masked} ${u.salary_account_currency ?? "NGN"}`
                            : "—"}
                        </div>
                      </td>
                      <td className="py-3.5 pr-3 font-semibold whitespace-nowrap text-[#101828]">
                        {formatCompactNaira(u.formatted_confirmed_salary_total)}
                      </td>
                      <td className="py-3.5 pr-3 whitespace-nowrap text-[#344054]">
                        {u.expected_salary_day
                          ? getDayOrdinal(u.expected_salary_day)
                          : "—"}
                      </td>
                      <td className="py-3.5 pr-3 font-semibold whitespace-nowrap text-[#101828]">
                        {u.formatted_monthly_salary_baseline
                          ? formatCompactNaira(u.formatted_monthly_salary_baseline)
                          : "—"}
                      </td>
                      <td className="py-3.5 pr-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-2.5">
                          {u.paid_this_month ? (
                            <span className="text-[12.5px] font-medium text-[#067647]">
                              Paid
                            </span>
                          ) : u.payin_eligible ? (
                            <Link
                              to={`/admin/pay-in?userId=${u.id}`}
                              className="inline-flex items-center rounded-[8px] bg-[#249AF3] px-3 py-1.5 text-[12px] font-medium text-[#FFFFFF] no-underline transition-colors hover:bg-[#1A8CE3]"
                            >
                              Pay salary
                            </Link>
                          ) : (
                            <span
                              title={u.payin_ineligible_reason ?? undefined}
                              className="text-[12px] font-medium text-[#98A2B3]"
                            >
                              Blocked
                            </span>
                          )}

                          <Link
                            to={`/admin/users/${u.id}`}
                            aria-label={`Inspect ${u.first_name} ${u.last_name}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#475467] transition-colors hover:bg-[#F2F4F7] hover:text-[#101828]"
                          >
                            <InspectTargetIcon />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Pagination Footer */}
        <div className="mt-4 flex flex-col items-center justify-between gap-3 border-t border-[#F2F4F7] pt-4 text-[12.5px] sm:flex-row">
          <span className="text-[#667085]">
            Showing {visibleUsers.length} of {filteredUsers.length} activity entries
          </span>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              aria-label="Previous page"
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[#475467] hover:bg-[#F2F4F7] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeftIcon />
            </button>

            {pageNumbers.map((pageNum) => {
              const isCurrent = pageNum === safePage;
              return (
                <button
                  key={pageNum}
                  type="button"
                  onClick={() => setCurrentPage(pageNum)}
                  className={[
                    "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 text-[12.5px] font-medium transition-colors",
                    isCurrent
                      ? "bg-[#101828] text-[#FFFFFF]"
                      : "bg-transparent text-[#475467] hover:bg-[#F2F4F7]",
                  ].join(" ")}
                >
                  {pageNum}
                </button>
              );
            })}

            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              aria-label="Next page"
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[#475467] hover:bg-[#F2F4F7] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronRightIcon />
            </button>
          </div>
        </div>
      </section>
    </AdminLayout>
  );
}
