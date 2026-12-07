import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  fetchAdminSalaryTransactionDetail,
  fetchAdminSalaryTransactions,
  type AdminSalaryTransactionDetailResponse,
  type AdminSalaryTransactionSummary,
} from "../../api/admin";
import { ApiError } from "../../api/client";
import { AdminLayout } from "../../components/AdminLayout";
import { useAdminAuth } from "../../context/AdminAuthContext";

function formatDateTime(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString();
}

export function AdminTransactionsPage() {
  const { token } = useAdminAuth();

  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [includeAdminTests, setIncludeAdminTests] = useState(true);

  const [transactions, setTransactions] = useState<AdminSalaryTransactionSummary[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [filteredCount, setFilteredCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedDetail, setSelectedDetail] =
    useState<AdminSalaryTransactionDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchAdminSalaryTransactions(
      token,
      {
        search: appliedSearch,
        status: statusFilter,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
        include_admin_tests: includeAdminTests,
        limit: 100,
      },
      controller.signal
    )
      .then((res) => {
        setTransactions(res.transactions);
        setTotalCount(res.total_count);
        setFilteredCount(res.filtered_count);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Failed to load platform salary transactions."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [token, appliedSearch, statusFilter, startDate, endDate, includeAdminTests]);

  function handleFilterSubmit(event: FormEvent) {
    event.preventDefault();
    setAppliedSearch(searchInput);
  }

  async function handleInspectTransaction(paymentId: string) {
    if (!token) return;
    setDetailLoading(true);
    setError(null);
    try {
      const detail = await fetchAdminSalaryTransactionDetail(token, paymentId);
      setSelectedDetail(detail);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to load transaction execution detail."
      );
    } finally {
      setDetailLoading(false);
    }
  }

  return (
    <AdminLayout
      title="Platform Salary Transactions"
      subtitle={`Showing ${filteredCount} of ${totalCount} incoming salary payments across live and test environments.`}
    >
      <div className="flex flex-col gap-5">
        <form
          onSubmit={handleFilterSubmit}
          className="grid grid-cols-1 gap-3 rounded-[16px] border border-[#E2E8F0] bg-white p-4 shadow-xs sm:grid-cols-2 lg:grid-cols-6"
        >
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search user, email, ref..."
            className="rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-[13px] text-[#0F172A] outline-none focus:border-[#16A34A] lg:col-span-2"
          />

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by payment status"
            className="rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-2 text-[13px] text-[#0F172A] outline-none focus:border-[#16A34A]"
          >
            <option value="all">All Statuses</option>
            <option value="confirmed">Confirmed</option>
            <option value="received">Received (Pending)</option>
            <option value="failed">Failed</option>
          </select>

          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            aria-label="Start date"
            className="rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-[13px] text-[#0F172A] outline-none focus:border-[#16A34A]"
          />

          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            aria-label="End date"
            className="rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-[13px] text-[#0F172A] outline-none focus:border-[#16A34A]"
          />

          <button
            type="submit"
            className="rounded-[10px] bg-[#0F172A] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[#1E293B] cursor-pointer"
          >
            Apply Filters
          </button>

          <label className="flex items-center gap-2 text-[13px] font-medium text-[#334155] sm:col-span-2 lg:col-span-6 cursor-pointer">
            <input
              type="checkbox"
              checked={includeAdminTests}
              onChange={(e) => setIncludeAdminTests(e.target.checked)}
            />
            Include Admin Pay-In Test Runs (tagged separately from live customer totals)
          </label>
        </form>

        {error ? (
          <div className="rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] font-medium text-[#B91C1C]">
            {error}
          </div>
        ) : null}

        {detailLoading ? (
          <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 text-[13px] text-[#64748B]">
            Loading split execution detail...
          </div>
        ) : selectedDetail ? (
          <section className="rounded-[16px] border border-[#CBD5E1] bg-white p-5 shadow-xs">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
              <div>
                <h2 className="m-0 text-[16px] font-bold text-[#0F172A]">
                  Payment Inspection: {selectedDetail.transaction.provider_ref}
                </h2>
                <p className="m-0 text-[12px] text-[#475569]">
                  {selectedDetail.transaction.user_full_name} (
                  {selectedDetail.transaction.user_email}) •{" "}
                  {selectedDetail.transaction.formatted_amount} • Env:{" "}
                  {selectedDetail.transaction.provider_env}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="rounded-[8px] border border-[#CBD5E1] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#334155] hover:bg-[#F1F5F9] cursor-pointer"
              >
                Close Inspection
              </button>
            </div>

            {selectedDetail.linked_execution ? (
              <div>
                <p className="m-0 mb-2 text-[13px] font-semibold text-[#0F172A]">
                  Linked Execution {selectedDetail.linked_execution.execution_ref} (
                  {selectedDetail.linked_execution.status}) — Remaining Salary:{" "}
                  {selectedDetail.linked_execution.formatted_remaining_salary}
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-[12px]">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                        <th className="py-2 pr-3">Rule</th>
                        <th className="py-2 pr-3">Destination</th>
                        <th className="py-2 pr-3">Requested</th>
                        <th className="py-2 pr-3">Allocated</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2">Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedDetail.linked_execution.items.map((item) => (
                        <tr key={item.id} className="border-b border-[#F1F5F9]">
                          <td className="py-2 pr-3 font-semibold">{item.rule_name}</td>
                          <td className="py-2 pr-3">
                            {item.destination_type}: {item.destination_name}
                          </td>
                          <td className="py-2 pr-3">{item.formatted_requested_amount}</td>
                          <td className="py-2 pr-3 font-bold text-[#15803D]">
                            {item.formatted_actual_amount}
                          </td>
                          <td className="py-2 pr-3">{item.status}</td>
                          <td className="py-2 text-[#64748B]">{item.reason ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <p className="m-0 text-[13px] text-[#64748B]">
                No split execution linked yet (payment status:{" "}
                {selectedDetail.transaction.status}).
              </p>
            )}
          </section>
        ) : null}

        <section className="rounded-[16px] border border-[#E2E8F0] bg-white shadow-xs overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-[14px] text-[#64748B]">
              Loading salary transactions...
            </div>
          ) : transactions.length === 0 ? (
            <div className="p-8 text-center text-[14px] text-[#64748B]">
              No salary transactions matched your filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] uppercase tracking-wider text-[#64748B]">
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Reference / Source</th>
                    <th className="px-4 py-3">Amount</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Occurred</th>
                    <th className="px-4 py-3 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((tx) => (
                    <tr key={tx.id} className="border-b border-[#F1F5F9] hover:bg-[#F8FAFC]">
                      <td className="px-4 py-3">
                        <Link
                          to={`/admin/users/${tx.user_id}`}
                          className="font-semibold text-[#0F172A] no-underline hover:underline"
                        >
                          {tx.user_full_name}
                        </Link>
                        <p className="m-0 text-[11px] text-[#64748B]">{tx.user_email}</p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[12px] font-semibold text-[#0F172A]">
                            {tx.provider_ref}
                          </span>
                          {tx.is_admin_test ? (
                            <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-bold uppercase text-[#0369A1]">
                              Admin Test ({tx.provider_env})
                            </span>
                          ) : (
                            <span className="rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-bold uppercase text-[#15803D]">
                              Live
                            </span>
                          )}
                        </div>
                        <p className="m-0 text-[11px] text-[#64748B]">
                          {tx.sender_name ?? tx.provider}
                          {tx.salary_account_number_masked
                            ? ` • Acct ${tx.salary_account_number_masked}`
                            : ""}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-bold text-[#0F172A]">
                        {tx.formatted_amount}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            tx.status === "confirmed"
                              ? "bg-[#DCFCE7] text-[#15803D]"
                              : tx.status === "received"
                                ? "bg-[#FEF3C7] text-[#B45309]"
                                : "bg-[#FEE2E2] text-[#B91C1C]"
                          }`}
                        >
                          {tx.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-[12px] text-[#64748B]">
                        {formatDateTime(tx.occurred_at)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleInspectTransaction(tx.id)}
                          className="rounded-[8px] border border-[#CBD5E1] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#0F172A] hover:bg-[#F1F5F9] cursor-pointer"
                        >
                          View Split
                        </button>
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
