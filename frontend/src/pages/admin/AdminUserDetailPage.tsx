import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  fetchAdminUserDetail,
  type AdminCustomerDetailResponse,
} from "../../api/admin";
import { ApiError } from "../../api/client";
import { AdminLayout } from "../../components/AdminLayout";
import { useAdminAuth } from "../../context/AdminAuthContext";

function formatDateTime(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString();
}

export function AdminUserDetailPage() {
  const { userId } = useParams<{ userId: string }>();
  const { token } = useAdminAuth();

  const [detail, setDetail] = useState<AdminCustomerDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token || !userId) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchAdminUserDetail(token, userId, controller.signal)
      .then((res) => setDetail(res))
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError ? err.message : "Unable to load customer details."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [token, userId]);

  const user = detail?.user;

  return (
    <AdminLayout
      title={user ? `${user.first_name} ${user.last_name}` : "Customer Inspection"}
      subtitle={user ? user.email : "Read-only inspection of profile, masked destinations, rules, and executions."}
      actions={
        <>
          <Link
            to="/admin/users"
            className="rounded-[10px] border border-[#CBD5E1] bg-white px-4 py-2 text-[13px] font-semibold text-[#0F172A] no-underline hover:bg-[#F1F5F9]"
          >
            Back to Users
          </Link>
          {user?.payin_eligible ? (
            <Link
              to={`/admin/pay-in?userId=${user.id}`}
              className="rounded-[10px] bg-[#16A34A] px-4 py-2 text-[13px] font-semibold text-white no-underline hover:bg-[#15803D]"
            >
              Run Pay-In Test
            </Link>
          ) : null}
        </>
      }
    >
      {error ? (
        <div className="mb-5 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] font-medium text-[#B91C1C]">
          {error}
        </div>
      ) : null}

      {loading || !detail || !user ? (
        <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-8 text-center text-[14px] text-[#64748B]">
          Loading customer inspection profile...
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {!user.payin_eligible && user.payin_ineligible_reason ? (
            <div className="rounded-[12px] border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-[13px] font-medium text-[#92400E]">
              <strong>Pay-In Blocked:</strong> {user.payin_ineligible_reason}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 shadow-xs">
              <h2 className="m-0 mb-3 text-[16px] font-bold text-[#0F172A]">
                Identity & KYC Status (Sensitive Identifiers Masked)
              </h2>
              <dl className="m-0 grid grid-cols-2 gap-3 text-[13px]">
                <div>
                  <dt className="text-[#64748B]">Verification Status</dt>
                  <dd className="m-0 font-semibold text-[#0F172A]">
                    {user.is_verified ? "Verified" : "Unverified"} (KYC: {user.kyc_status})
                  </dd>
                </div>
                <div>
                  <dt className="text-[#64748B]">Email Verified</dt>
                  <dd className="m-0 font-semibold text-[#0F172A]">
                    {user.email_verified ? "Yes" : "No"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#64748B]">Country / Phone</dt>
                  <dd className="m-0 font-semibold text-[#0F172A]">
                    {detail.country ?? "—"} / {detail.phone_number ?? "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#64748B]">Masked ID ({detail.kyc_id_type ?? "ID"})</dt>
                  <dd className="m-0 font-mono font-semibold text-[#0F172A]">
                    {detail.kyc_masked_id_number ?? "Not submitted"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#64748B]">KYC Approved At</dt>
                  <dd className="m-0 text-[#334155]">{formatDateTime(detail.kyc_approved_at)}</dd>
                </div>
                <div>
                  <dt className="text-[#64748B]">Failure Reason</dt>
                  <dd className="m-0 text-[#B91C1C]">{detail.kyc_failure_reason ?? "None"}</dd>
                </div>
              </dl>
            </section>

            <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 shadow-xs">
              <h2 className="m-0 mb-3 text-[16px] font-bold text-[#0F172A]">
                Provisioned Salary Account
              </h2>
              {detail.salary_account ? (
                <dl className="m-0 grid grid-cols-2 gap-3 text-[13px]">
                  <div>
                    <dt className="text-[#64748B]">Account Number</dt>
                    <dd className="m-0 font-mono font-semibold text-[#0F172A]">
                      {detail.salary_account.account_number ?? "Pending"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#64748B]">Bank</dt>
                    <dd className="m-0 font-semibold text-[#0F172A]">
                      {detail.salary_account.bank_name ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#64748B]">Status / Provider</dt>
                    <dd className="m-0 font-semibold text-[#0F172A]">
                      {detail.salary_account.status} ({detail.salary_account.provider})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#64748B]">Ledger Balance</dt>
                    <dd className="m-0 font-bold text-[#15803D]">
                      {detail.salary_balance?.formatted_available_balance ?? "₦0.00"}
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-[#64748B]">Pending Inflow Hold</dt>
                    <dd className="m-0 text-[#B45309]">
                      {detail.salary_balance?.formatted_pending_inflow ?? "₦0.00"}
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="m-0 text-[13px] text-[#64748B]">
                  No salary account has been provisioned for this user yet.
                </p>
              )}
            </section>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 shadow-xs">
              <h2 className="m-0 mb-3 text-[16px] font-bold text-[#0F172A]">
                Wallets ({detail.wallets.length})
              </h2>
              {detail.wallets.length === 0 ? (
                <p className="m-0 text-[13px] text-[#64748B]">No wallets created.</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {detail.wallets.map((w) => (
                    <div
                      key={w.id}
                      className="flex items-center justify-between rounded-[10px] border border-[#F1F5F9] bg-[#F8FAFC] px-3.5 py-2.5 text-[13px]"
                    >
                      <div>
                        <p className="m-0 font-semibold text-[#0F172A]">{w.name}</p>
                        <p className="m-0 text-[11px] text-[#64748B]">
                          {w.category}
                          {w.linked_rule_name
                            ? ` • Rule: ${w.linked_rule_name} (${w.linked_rule_status})`
                            : ""}
                        </p>
                      </div>
                      <span className="font-bold text-[#0F172A]">
                        {w.formatted_available_balance}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 shadow-xs">
              <h2 className="m-0 mb-3 text-[16px] font-bold text-[#0F172A]">
                Beneficiaries ({detail.beneficiaries.length})
              </h2>
              {detail.beneficiaries.length === 0 ? (
                <p className="m-0 text-[13px] text-[#64748B]">No beneficiaries added.</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {detail.beneficiaries.map((b) => (
                    <div
                      key={b.id}
                      className="flex items-center justify-between rounded-[10px] border border-[#F1F5F9] bg-[#F8FAFC] px-3.5 py-2.5 text-[13px]"
                    >
                      <div>
                        <p className="m-0 font-semibold text-[#0F172A]">{b.name}</p>
                        <p className="m-0 text-[11px] text-[#64748B]">
                          {b.bank_name} • {b.account_name}
                        </p>
                      </div>
                      <span className="font-mono text-[12px] font-semibold text-[#334155]">
                        {b.account_number_masked}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 shadow-xs">
            <h2 className="m-0 mb-3 text-[16px] font-bold text-[#0F172A]">
              Configured Split Rules ({detail.split_rules.length})
            </h2>
            {detail.split_rules.length === 0 ? (
              <p className="m-0 text-[13px] text-[#64748B]">No split rules configured.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-wider text-[#64748B]">
                      <th className="py-2 pr-4">Priority</th>
                      <th className="py-2 pr-4">Rule</th>
                      <th className="py-2 pr-4">Destination</th>
                      <th className="py-2 pr-4">Allocation</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.split_rules.map((r) => (
                      <tr key={r.id} className="border-b border-[#F1F5F9]">
                        <td className="py-2.5 pr-4 font-semibold">#{r.priority}</td>
                        <td className="py-2.5 pr-4 font-medium text-[#0F172A]">{r.name}</td>
                        <td className="py-2.5 pr-4 text-[#475569]">
                          {r.destination_type}: {r.destination_name}
                        </td>
                        <td className="py-2.5 pr-4 font-semibold text-[#0F172A]">
                          {r.formatted_allocation}
                        </td>
                        <td className="py-2.5">
                          <span className="rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-semibold text-[#334155]">
                            {r.is_deleted ? "deleted" : r.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 shadow-xs">
            <h2 className="m-0 mb-3 text-[16px] font-bold text-[#0F172A]">
              Salary Executions ({detail.split_executions.length})
            </h2>
            {detail.split_executions.length === 0 ? (
              <p className="m-0 text-[13px] text-[#64748B]">No split executions recorded.</p>
            ) : (
              <div className="flex flex-col gap-3">
                {detail.split_executions.map((ex) => (
                  <div
                    key={ex.id}
                    className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-[12px] font-bold text-[#0F172A]">
                          {ex.execution_ref}
                        </span>
                        <span className="ml-2 rounded-full bg-[#E2E8F0] px-2 py-0.5 text-[11px] font-semibold text-[#334155]">
                          {ex.status}
                        </span>
                      </div>
                      <span className="text-[12px] text-[#64748B]">
                        Salary: <strong>{ex.formatted_salary_amount}</strong> • Remaining:{" "}
                        <strong>{ex.formatted_remaining_salary}</strong> •{" "}
                        {formatDateTime(ex.created_at)}
                      </span>
                    </div>

                    {ex.items.length > 0 ? (
                      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {ex.items.map((item) => (
                          <div
                            key={item.id}
                            className="rounded-[8px] border border-[#E2E8F0] bg-white px-3 py-2 text-[12px]"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-[#0F172A]">
                                {item.rule_name}
                              </span>
                              <span className="font-bold text-[#15803D]">
                                {item.formatted_actual_amount}
                              </span>
                            </div>
                            <p className="m-0 mt-0.5 text-[11px] text-[#64748B]">
                              Status: {item.status}
                              {item.reason ? ` — ${item.reason}` : ""}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </AdminLayout>
  );
}
