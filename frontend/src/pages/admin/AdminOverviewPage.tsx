import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchAdminOverview, type AdminOverviewResponse } from "../../api/admin";
import { ApiError } from "../../api/client";
import { AdminLayout } from "../../components/AdminLayout";
import { useAdminAuth } from "../../context/AdminAuthContext";

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString();
}

export function AdminOverviewPage() {
  const { token } = useAdminAuth();
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchAdminOverview(token, controller.signal)
      .then((data) => setOverview(data))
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

  return (
    <AdminLayout
      title="Platform Overview"
      subtitle="Verified user base, confirmed customer salary volume, and isolated test telemetry."
      actions={
        <>
          <Link
            to="/admin/users"
            className="rounded-[10px] border border-[#CBD5E1] bg-white px-4 py-2 text-[13px] font-semibold text-[#0F172A] no-underline transition hover:bg-[#F1F5F9]"
          >
            Inspect Users
          </Link>
          <Link
            to="/admin/pay-in"
            className="rounded-[10px] bg-[#16A34A] px-4 py-2 text-[13px] font-semibold text-white no-underline transition hover:bg-[#15803D]"
          >
            Open Pay-In Test Tool
          </Link>
        </>
      }
    >
      {error ? (
        <div className="mb-6 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] font-medium text-[#B91C1C]">
          {error}
        </div>
      ) : null}

      {loading || !overview ? (
        <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-8 text-center text-[14px] text-[#64748B]">
          Loading platform metrics...
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 shadow-xs">
              <p className="m-0 text-[12px] font-semibold uppercase tracking-wider text-[#64748B]">
                Total Registered Users
              </p>
              <p className="mt-2 mb-1 text-[28px] font-bold text-[#0F172A]">
                {overview.total_users}
              </p>
              <p className="m-0 text-[12px] text-[#475569]">
                {overview.payin_eligible_users} eligible for salary pay-in
              </p>
            </div>

            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 shadow-xs">
              <p className="m-0 text-[12px] font-semibold uppercase tracking-wider text-[#64748B]">
                Verified Users (KYC Approved)
              </p>
              <p className="mt-2 mb-1 text-[28px] font-bold text-[#15803D]">
                {overview.verified_users}
              </p>
              <p className="m-0 text-[12px] text-[#475569]">
                Email + KYC verification completed
              </p>
            </div>

            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 shadow-xs">
              <p className="m-0 text-[12px] font-semibold uppercase tracking-wider text-[#64748B]">
                Unverified / Pending Users
              </p>
              <p className="mt-2 mb-1 text-[28px] font-bold text-[#B45309]">
                {overview.unverified_users}
              </p>
              <p className="m-0 text-[12px] text-[#475569]">
                Blocked from salary pay-in testing
              </p>
            </div>

            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 shadow-xs">
              <p className="m-0 text-[12px] font-semibold uppercase tracking-wider text-[#64748B]">
                Confirmed Live Salary Paid
              </p>
              <p className="mt-2 mb-1 text-[26px] font-bold text-[#0F172A]">
                {overview.formatted_total_confirmed_salary_paid}
              </p>
              <p className="m-0 text-[12px] text-[#475569]">
                Strictly real customer receipts (excludes admin tests)
              </p>
            </div>
          </div>

          <section className="rounded-[16px] border border-[#BAE6FD] bg-[#F0F9FF] p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-[#0284C7] px-2.5 py-0.5 text-[11px] font-bold uppercase text-white">
                    Provider Env: {overview.provider_env}
                  </span>
                  <h2 className="m-0 text-[16px] font-bold text-[#0C4A6E]">
                    Isolated Admin Pay-In Test Metrics
                  </h2>
                </div>
                <p className="mt-1 mb-0 text-[13px] text-[#0369A1]">
                  Admin pay-in test volume is tracked separately and never inflates live
                  confirmed customer salary totals.
                </p>
              </div>
              <div className="flex items-center gap-6">
                <div>
                  <p className="m-0 text-[11px] font-semibold uppercase text-[#0369A1]">
                    Confirmed Test Pay-Ins
                  </p>
                  <p className="m-0 text-[18px] font-bold text-[#0C4A6E]">
                    {overview.formatted_admin_test_payin_total}
                  </p>
                </div>
                <div>
                  <p className="m-0 text-[11px] font-semibold uppercase text-[#0369A1]">
                    Total Test Runs
                  </p>
                  <p className="m-0 text-[18px] font-bold text-[#0C4A6E]">
                    {overview.total_payin_runs}
                  </p>
                </div>
              </div>
            </div>
          </section>

          <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 shadow-xs">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="m-0 text-[16px] font-bold text-[#0F172A]">
                Recent Admin Audit Activity
              </h2>
              <Link
                to="/admin/audit-logs"
                className="text-[13px] font-semibold text-[#16A34A] no-underline hover:underline"
              >
                View all audit logs
              </Link>
            </div>

            {overview.recent_audit_logs.length === 0 ? (
              <p className="m-0 text-[13px] text-[#64748B]">
                No audit log events recorded yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-wider text-[#64748B]">
                      <th className="py-2.5 pr-4">Action</th>
                      <th className="py-2.5 pr-4">Admin</th>
                      <th className="py-2.5 pr-4">Summary</th>
                      <th className="py-2.5">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.recent_audit_logs.map((log) => (
                      <tr key={log.id} className="border-b border-[#F1F5F9]">
                        <td className="py-3 pr-4">
                          <span className="rounded-md bg-[#F1F5F9] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#334155]">
                            {log.action}
                          </span>
                        </td>
                        <td className="py-3 pr-4 text-[#334155]">
                          {log.admin_email ?? "system"}
                        </td>
                        <td className="py-3 pr-4 text-[#0F172A]">{log.summary}</td>
                        <td className="py-3 whitespace-nowrap text-[#64748B]">
                          {formatDateTime(log.created_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </AdminLayout>
  );
}
