import { useEffect, useState } from "react";
import { fetchAdminAuditLogs, type AdminAuditLogRead } from "../../api/admin";
import { ApiError } from "../../api/client";
import { AdminLayout } from "../../components/AdminLayout";
import { useAdminAuth } from "../../context/AdminAuthContext";

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString();
}

export function AdminAuditLogsPage() {
  const { token } = useAdminAuth();
  const [actionFilter, setActionFilter] = useState("all");
  const [logs, setLogs] = useState<AdminAuditLogRead[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchAdminAuditLogs(token, { action: actionFilter, limit: 150 }, controller.signal)
      .then((res) => {
        setLogs(res.logs);
        setTotalCount(res.total_count);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof ApiError ? err.message : "Failed to load audit logs.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [token, actionFilter]);

  return (
    <AdminLayout
      title="Admin Audit Logs"
      subtitle={`Immutable trail of admin logins, credential changes, and pay-in test actions (${totalCount} events matched).`}
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <label className="flex items-center gap-3 text-[13px] font-semibold text-[#334155]">
            Filter by Event Action:
            <select
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-2 text-[13px] font-medium text-[#0F172A] outline-none focus:border-[#16A34A]"
            >
              <option value="all">All Audit Actions</option>
              <option value="admin_login">Admin Login</option>
              <option value="admin_login_failed">Failed Login</option>
              <option value="admin_forgot_password">Forgot Password</option>
              <option value="admin_reset_password">Reset Password</option>
              <option value="admin_profile_update">Profile Update</option>
              <option value="admin_password_change">Password Change</option>
              <option value="admin_payin_test">Pay-In Test Run</option>
            </select>
          </label>
        </div>

        {error ? (
          <div className="rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] font-medium text-[#B91C1C]">
            {error}
          </div>
        ) : null}

        <section className="rounded-[16px] border border-[#E2E8F0] bg-white shadow-xs overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-[14px] text-[#64748B]">
              Loading audit trail...
            </div>
          ) : logs.length === 0 ? (
            <div className="p-8 text-center text-[14px] text-[#64748B]">
              No audit events recorded for this filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] uppercase tracking-wider text-[#64748B]">
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Actor</th>
                    <th className="px-4 py-3">Summary</th>
                    <th className="px-4 py-3">IP Address</th>
                    <th className="px-4 py-3">Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((log) => (
                    <tr key={log.id} className="border-b border-[#F1F5F9]">
                      <td className="px-4 py-3">
                        <span className="rounded-md bg-[#F1F5F9] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#334155]">
                          {log.action}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-[#334155]">
                        {log.admin_email ?? "system"}
                      </td>
                      <td className="px-4 py-3 text-[#0F172A]">{log.summary}</td>
                      <td className="px-4 py-3 font-mono text-[12px] text-[#64748B]">
                        {log.ip_address ?? "—"}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-[12px] text-[#64748B]">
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
    </AdminLayout>
  );
}
