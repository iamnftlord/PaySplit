import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { fetchAdminUsers, type AdminCustomerSummary } from "../../api/admin";
import { ApiError } from "../../api/client";
import { AdminLayout } from "../../components/AdminLayout";
import { useAdminAuth } from "../../context/AdminAuthContext";

export function AdminUsersPage() {
  const { token } = useAdminAuth();
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [verificationStatus, setVerificationStatus] = useState<
    "all" | "verified" | "unverified"
  >("all");
  const [eligibleOnly, setEligibleOnly] = useState(false);

  const [users, setUsers] = useState<AdminCustomerSummary[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [filteredCount, setFilteredCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchAdminUsers(
      token,
      {
        search: appliedSearch,
        verification_status: verificationStatus,
        eligible_only: eligibleOnly,
      },
      controller.signal
    )
      .then((res) => {
        setUsers(res.users);
        setTotalCount(res.total_count);
        setFilteredCount(res.filtered_count);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof ApiError ? err.message : "Failed to load customer list.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [token, appliedSearch, verificationStatus, eligibleOnly]);

  function handleSearchSubmit(event: FormEvent) {
    event.preventDefault();
    setAppliedSearch(searchInput);
  }

  return (
    <AdminLayout
      title="Users & KYC Eligibility"
      subtitle={`Showing ${filteredCount} of ${totalCount} registered customers with verification and pay-in readiness status.`}
    >
      <div className="flex flex-col gap-5">
        <form
          onSubmit={handleSearchSubmit}
          className="flex flex-col gap-3 rounded-[16px] border border-[#E2E8F0] bg-white p-4 shadow-xs lg:flex-row lg:items-center"
        >
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by customer name, email, or UUID..."
            className="flex-1 rounded-[10px] border border-[#CBD5E1] px-3.5 py-2 text-[14px] text-[#0F172A] outline-none focus:border-[#16A34A]"
          />

          <select
            value={verificationStatus}
            onChange={(e) =>
              setVerificationStatus(e.target.value as "all" | "verified" | "unverified")
            }
            aria-label="Filter by verification status"
            className="rounded-[10px] border border-[#CBD5E1] bg-white px-3.5 py-2 text-[13px] font-medium text-[#0F172A] outline-none focus:border-[#16A34A]"
          >
            <option value="all">All Verification States</option>
            <option value="verified">Verified Only</option>
            <option value="unverified">Unverified Only</option>
          </select>

          <label className="flex items-center gap-2 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] font-medium text-[#334155] cursor-pointer">
            <input
              type="checkbox"
              checked={eligibleOnly}
              onChange={(e) => setEligibleOnly(e.target.checked)}
            />
            Pay-In Eligible Only
          </label>

          <button
            type="submit"
            className="rounded-[10px] bg-[#0F172A] px-4 py-2 text-[13px] font-semibold text-white transition hover:bg-[#1E293B] cursor-pointer"
          >
            Search
          </button>
        </form>

        {error ? (
          <div className="rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] font-medium text-[#B91C1C]">
            {error}
          </div>
        ) : null}

        <section className="rounded-[16px] border border-[#E2E8F0] bg-white shadow-xs overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-[14px] text-[#64748B]">
              Loading customers...
            </div>
          ) : users.length === 0 ? (
            <div className="p-8 text-center text-[14px] text-[#64748B]">
              No customer accounts matched your filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] uppercase tracking-wider text-[#64748B]">
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Verification / KYC</th>
                    <th className="px-4 py-3">Pay-In Eligibility</th>
                    <th className="px-4 py-3">Confirmed Live Salary</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id} className="border-b border-[#F1F5F9] hover:bg-[#F8FAFC]">
                      <td className="px-4 py-3.5">
                        <p className="m-0 font-semibold text-[#0F172A]">
                          {u.first_name} {u.last_name}
                        </p>
                        <p className="m-0 text-[12px] text-[#64748B]">{u.email}</p>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                              u.is_verified
                                ? "bg-[#DCFCE7] text-[#15803D]"
                                : "bg-[#FEF3C7] text-[#B45309]"
                            }`}
                          >
                            {u.is_verified ? "Verified" : "Unverified"}
                          </span>
                          <span className="rounded-md bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-medium text-[#475569]">
                            KYC: {u.kyc_status}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        {u.payin_eligible ? (
                          <span className="rounded-full bg-[#DCFCE7] px-2.5 py-0.5 text-[11px] font-semibold text-[#15803D]">
                            Eligible (Active Salary Account)
                          </span>
                        ) : (
                          <div>
                            <span className="rounded-full bg-[#FEE2E2] px-2.5 py-0.5 text-[11px] font-semibold text-[#B91C1C]">
                              Blocked
                            </span>
                            {u.payin_ineligible_reason ? (
                              <p className="mt-1 mb-0 max-w-[260px] text-[11px] text-[#64748B]">
                                {u.payin_ineligible_reason}
                              </p>
                            ) : null}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 font-semibold text-[#0F172A]">
                        {u.formatted_confirmed_salary_total}
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <Link
                            to={`/admin/users/${u.id}`}
                            className="rounded-[8px] border border-[#CBD5E1] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#0F172A] no-underline hover:bg-[#F1F5F9]"
                          >
                            Inspect
                          </Link>
                          {u.payin_eligible ? (
                            <Link
                              to={`/admin/pay-in?userId=${u.id}`}
                              className="rounded-[8px] bg-[#16A34A] px-3 py-1.5 text-[12px] font-semibold text-white no-underline hover:bg-[#15803D]"
                            >
                              Test Pay-In
                            </Link>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AdminLayout>
  );
}
