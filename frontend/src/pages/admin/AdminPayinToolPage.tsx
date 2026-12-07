import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import {
  executeAdminPayin,
  fetchAdminPayinRunDetail,
  fetchAdminPayinRuns,
  fetchAdminUsers,
  previewAdminPayin,
  type AdminCustomerSummary,
  type AdminPayinPreviewResponse,
  type AdminPayinRunRead,
} from "../../api/admin";
import { ApiError } from "../../api/client";
import { AdminLayout } from "../../components/AdminLayout";
import { useAdminAuth } from "../../context/AdminAuthContext";

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString();
}

export function AdminPayinToolPage() {
  const { token } = useAdminAuth();
  const [searchParams] = useSearchParams();
  const initialUserId = searchParams.get("userId") ?? "";

  const [users, setUsers] = useState<AdminCustomerSummary[]>([]);
  const [selectedUserId, setSelectedUserId] = useState(initialUserId);
  const [preview, setPreview] = useState<AdminPayinPreviewResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [amountNaira, setAmountNaira] = useState("200000");
  const [simulatedStatus, setSimulatedStatus] = useState<"confirmed" | "received">(
    "confirmed"
  );
  const [senderName, setSenderName] = useState("Admin Test Payroll");
  const [narration, setNarration] = useState("");
  const [executing, setExecuting] = useState(false);
  const [executeError, setExecuteError] = useState<string | null>(null);

  const [latestRun, setLatestRun] = useState<AdminPayinRunRead | null>(null);
  const [runs, setRuns] = useState<AdminPayinRunRead[]>([]);

  async function loadRuns(authToken: string, signal?: AbortSignal) {
    const res = await fetchAdminPayinRuns(authToken, { limit: 25 }, signal);
    setRuns(res.runs);
  }

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();

    Promise.all([
      fetchAdminUsers(token, {}, controller.signal),
      fetchAdminPayinRuns(token, { limit: 25 }, controller.signal),
    ])
      .then(([userRes, runsRes]) => {
        setUsers(userRes.users);
        setRuns(runsRes.runs);
        if (!selectedUserId) {
          const firstEligible = userRes.users.find((u) => u.payin_eligible);
          if (firstEligible) setSelectedUserId(firstEligible.id);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setExecuteError(
          err instanceof ApiError ? err.message : "Unable to load pay-in test tool data."
        );
      });

    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    if (!token || !selectedUserId) {
      setPreview(null);
      return;
    }

    const picked = users.find((u) => u.id === selectedUserId);
    if (picked && !picked.payin_eligible) {
      setPreview(null);
      setPreviewError(
        picked.payin_ineligible_reason ?? "Selected user is not eligible for pay-in."
      );
      return;
    }

    const controller = new AbortController();
    setPreviewLoading(true);
    setPreviewError(null);

    previewAdminPayin(token, selectedUserId, controller.signal)
      .then((res) => setPreview(res))
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setPreview(null);
        setPreviewError(
          err instanceof ApiError
            ? err.message
            : "Selected user cannot be previewed for pay-in."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setPreviewLoading(false);
      });

    return () => controller.abort();
  }, [token, selectedUserId, users]);

  async function handleExecuteSubmit(event: FormEvent) {
    event.preventDefault();
    if (!token || !selectedUserId) return;

    const parsedNaira = Number(amountNaira);
    if (!Number.isFinite(parsedNaira) || parsedNaira <= 0) {
      setExecuteError("Enter a valid positive salary test amount in Naira (₦).");
      return;
    }

    const amountKobo = Math.round(parsedNaira * 100);
    setExecuting(true);
    setExecuteError(null);

    try {
      const outcome = await executeAdminPayin(token, {
        user_id: selectedUserId,
        amount_kobo: amountKobo,
        simulated_status: simulatedStatus,
        sender_name: senderName.trim() || "Admin Test Payroll",
        narration: narration.trim() || undefined,
      });
      setLatestRun(outcome);
      await loadRuns(token);
      const refreshedPreview = await previewAdminPayin(token, selectedUserId);
      setPreview(refreshedPreview);
    } catch (err) {
      setExecuteError(
        err instanceof ApiError ? err.message : "Pay-in test execution failed."
      );
    } finally {
      setExecuting(false);
    }
  }

  async function handleSelectHistoryRun(runId: string) {
    if (!token) return;
    try {
      const detail = await fetchAdminPayinRunDetail(token, runId);
      setLatestRun(detail);
    } catch (err) {
      setExecuteError(
        err instanceof ApiError ? err.message : "Failed to load pay-in run details."
      );
    }
  }

  const eligibleUsers = users.filter((u) => u.payin_eligible);
  const ineligibleUsers = users.filter((u) => !u.payin_eligible);

  return (
    <AdminLayout
      title="Salary Pay-In Test Tool"
      subtitle="Exercise the exact provider incoming-payment & automatic split pipeline for verified users only (isolated from live revenue)."
    >
      <div className="flex flex-col gap-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 shadow-xs lg:col-span-5">
            <h2 className="m-0 mb-4 text-[16px] font-bold text-[#0F172A]">
              Configure Test Pay-In
            </h2>

            {executeError ? (
              <div className="mb-4 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] font-medium text-[#B91C1C]">
                {executeError}
              </div>
            ) : null}

            <form onSubmit={handleExecuteSubmit} className="flex flex-col gap-4">
              <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#334155]">
                Verified Customer with Active Salary Account
                <select
                  value={selectedUserId}
                  onChange={(e) => setSelectedUserId(e.target.value)}
                  className="rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-2.5 text-[13px] text-[#0F172A] outline-none focus:border-[#16A34A]"
                >
                  <option value="">Select an eligible user...</option>
                  {eligibleUsers.length > 0 ? (
                    <optgroup label="Eligible Customers">
                      {eligibleUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.first_name} {u.last_name} ({u.email})
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                  {ineligibleUsers.length > 0 ? (
                    <optgroup label="Blocked / Ineligible Customers">
                      {ineligibleUsers.map((u) => (
                        <option key={u.id} value={u.id} disabled>
                          [BLOCKED] {u.first_name} {u.last_name} —{" "}
                          {u.payin_ineligible_reason}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                </select>
              </label>

              <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#334155]">
                Salary Amount (₦ NGN)
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  required
                  value={amountNaira}
                  onChange={(e) => setAmountNaira(e.target.value)}
                  className="rounded-[10px] border border-[#CBD5E1] px-3.5 py-2.5 text-[14px] text-[#0F172A] outline-none focus:border-[#16A34A]"
                />
              </label>

              <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#334155]">
                Provider Confirmation Outcome
                <select
                  value={simulatedStatus}
                  onChange={(e) =>
                    setSimulatedStatus(e.target.value as "confirmed" | "received")
                  }
                  className="rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-2.5 text-[13px] text-[#0F172A] outline-none focus:border-[#16A34A]"
                >
                  <option value="confirmed">
                    confirmed — Provider confirmed receipt (triggers automatic split)
                  </option>
                  <option value="received">
                    received — Pending confirmation (must NOT trigger split)
                  </option>
                </select>
              </label>

              <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#334155]">
                Sender Name
                <input
                  type="text"
                  maxLength={120}
                  value={senderName}
                  onChange={(e) => setSenderName(e.target.value)}
                  className="rounded-[10px] border border-[#CBD5E1] px-3.5 py-2 text-[13px] text-[#0F172A] outline-none focus:border-[#16A34A]"
                />
              </label>

              <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#334155]">
                Narration (Optional)
                <input
                  type="text"
                  maxLength={200}
                  value={narration}
                  onChange={(e) => setNarration(e.target.value)}
                  placeholder="Admin sandbox payroll run"
                  className="rounded-[10px] border border-[#CBD5E1] px-3.5 py-2 text-[13px] text-[#0F172A] outline-none focus:border-[#16A34A]"
                />
              </label>

              <button
                type="submit"
                disabled={executing || !selectedUserId || Boolean(previewError)}
                className="rounded-[10px] bg-[#16A34A] px-4 py-2.5 text-[14px] font-semibold text-white transition hover:bg-[#15803D] disabled:opacity-50 cursor-pointer"
              >
                {executing ? "Running Provider Flow..." : "Execute Pay-In Test"}
              </button>
            </form>
          </section>

          <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 shadow-xs lg:col-span-7">
            <h2 className="m-0 mb-3 text-[16px] font-bold text-[#0F172A]">
              Customer Salary Account & Active Rules Preview
            </h2>

            {previewLoading ? (
              <p className="text-[13px] text-[#64748B]">Loading customer preview...</p>
            ) : previewError ? (
              <div className="rounded-[12px] border border-[#FDE68A] bg-[#FFFBEB] p-4 text-[13px] text-[#92400E]">
                {previewError}
              </div>
            ) : !preview ? (
              <p className="text-[13px] text-[#64748B]">
                Select a verified user to inspect their salary account and split rules.
              </p>
            ) : (
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-1 gap-3 rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-4 sm:grid-cols-3 text-[13px]">
                  <div>
                    <p className="m-0 text-[11px] font-semibold uppercase text-[#64748B]">
                      Salary Account
                    </p>
                    <p className="m-0 mt-1 font-mono font-bold text-[#0F172A]">
                      {preview.salary_account.account_number}
                    </p>
                    <p className="m-0 text-[12px] text-[#475569]">
                      {preview.salary_account.bank_name}
                    </p>
                  </div>
                  <div>
                    <p className="m-0 text-[11px] font-semibold uppercase text-[#64748B]">
                      Current Ledger Balance
                    </p>
                    <p className="m-0 mt-1 text-[16px] font-bold text-[#15803D]">
                      {preview.formatted_current_balance}
                    </p>
                  </div>
                  <div>
                    <p className="m-0 text-[11px] font-semibold uppercase text-[#64748B]">
                      Provider Environment
                    </p>
                    <p className="m-0 mt-1 font-semibold uppercase text-[#0369A1]">
                      {preview.provider_env}
                    </p>
                  </div>
                </div>

                <div>
                  <h3 className="m-0 mb-2 text-[13px] font-bold text-[#334155]">
                    Active Split Rules ({preview.active_rules.length})
                  </h3>
                  {preview.active_rules.length === 0 ? (
                    <p className="m-0 text-[13px] text-[#64748B]">
                      This user has no active split rules yet. A confirmed deposit will stay
                      in their salary account.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {preview.active_rules.map((r) => (
                        <div
                          key={r.id}
                          className="flex items-center justify-between rounded-[10px] border border-[#F1F5F9] bg-[#F8FAFC] px-3.5 py-2 text-[13px]"
                        >
                          <div>
                            <span className="font-mono text-[12px] font-bold text-[#64748B]">
                              #{r.priority}
                            </span>{" "}
                            <span className="font-semibold text-[#0F172A]">{r.name}</span>{" "}
                            <span className="text-[12px] text-[#64748B]">
                              → {r.destination_type}: {r.destination_name}
                            </span>
                          </div>
                          <span className="font-bold text-[#0F172A]">
                            {r.formatted_allocation}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>

        {latestRun ? (
          <section className="rounded-[16px] border border-[#CBD5E1] bg-white p-5 shadow-xs">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="m-0 text-[18px] font-bold text-[#0F172A]">
                    Pay-In Run Result
                  </h2>
                  <span
                    className={`rounded-full px-3 py-0.5 text-[11px] font-bold uppercase ${
                      latestRun.is_confirmed
                        ? latestRun.overall_result === "confirmed_successful"
                          ? "bg-[#DCFCE7] text-[#15803D]"
                          : "bg-[#FEF3C7] text-[#B45309]"
                        : "bg-[#FEF3C7] text-[#92400E]"
                    }`}
                  >
                    {latestRun.overall_result}
                  </span>
                </div>
                <p className="mt-1 mb-0 text-[12px] text-[#64748B]">
                  {latestRun.user_full_name} ({latestRun.user_email}) • Ref:{" "}
                  <span className="font-mono">{latestRun.provider_ref}</span> • Env:{" "}
                  {latestRun.provider_env}
                </p>
              </div>
            </div>

            {!latestRun.is_confirmed ? (
              <div className="mb-4 rounded-[12px] border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-[13px] font-medium text-[#92400E]">
                Provider confirmation is still pending (<code>status = received</code>).
                Confirmed Amount is {latestRun.formatted_confirmed_amount}, and automatic
                split execution did NOT run.
              </div>
            ) : null}

            <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                <p className="m-0 text-[11px] font-semibold uppercase text-[#64748B]">
                  Submitted Amount
                </p>
                <p className="mt-1 mb-0 text-[18px] font-bold text-[#0F172A]">
                  {latestRun.formatted_submitted_amount}
                </p>
              </div>
              <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                <p className="m-0 text-[11px] font-semibold uppercase text-[#64748B]">
                  Confirmed Amount
                </p>
                <p className="mt-1 mb-0 text-[18px] font-bold text-[#15803D]">
                  {latestRun.formatted_confirmed_amount}
                </p>
              </div>
              <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                <p className="m-0 text-[11px] font-semibold uppercase text-[#64748B]">
                  Remaining Unallocated Salary
                </p>
                <p className="mt-1 mb-0 text-[18px] font-bold text-[#0F172A]">
                  {latestRun.formatted_remaining_salary}
                </p>
              </div>
            </div>

            {latestRun.rule_breakdown.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-wider text-[#64748B]">
                      <th className="py-2 pr-3">Priority</th>
                      <th className="py-2 pr-3">Rule</th>
                      <th className="py-2 pr-3">Destination</th>
                      <th className="py-2 pr-3">Requested</th>
                      <th className="py-2 pr-3">Allocated</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {latestRun.rule_breakdown.map((item, idx) => (
                      <tr key={`${item.rule_name}-${idx}`} className="border-b border-[#F1F5F9]">
                        <td className="py-2.5 pr-3">#{item.priority}</td>
                        <td className="py-2.5 pr-3 font-semibold text-[#0F172A]">
                          {item.rule_name}
                        </td>
                        <td className="py-2.5 pr-3 text-[#475569]">
                          {item.destination_type}: {item.destination_name}
                        </td>
                        <td className="py-2.5 pr-3">{item.formatted_requested_amount}</td>
                        <td className="py-2.5 pr-3 font-bold text-[#15803D]">
                          {item.formatted_allocated_amount}
                        </td>
                        <td className="py-2.5 pr-3">{item.status}</td>
                        <td className="py-2.5 text-[#64748B]">{item.reason ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        ) : null}

        <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-5 shadow-xs">
          <h2 className="m-0 mb-3 text-[16px] font-bold text-[#0F172A]">
            Recent Pay-In Test Runs ({runs.length})
          </h2>
          {runs.length === 0 ? (
            <p className="m-0 text-[13px] text-[#64748B]">No admin pay-in test runs yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-wider text-[#64748B]">
                    <th className="py-2 pr-3">Customer</th>
                    <th className="py-2 pr-3">Submitted / Confirmed</th>
                    <th className="py-2 pr-3">Overall Result</th>
                    <th className="py-2 pr-3">Provider Ref</th>
                    <th className="py-2 pr-3">Executed</th>
                    <th className="py-2 text-right">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((run) => (
                    <tr key={run.id} className="border-b border-[#F1F5F9]">
                      <td className="py-2.5 pr-3">
                        <span className="font-semibold text-[#0F172A]">
                          {run.user_full_name}
                        </span>
                        <span className="block text-[11px] text-[#64748B]">
                          {run.user_email}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3">
                        {run.formatted_submitted_amount} /{" "}
                        <strong>{run.formatted_confirmed_amount}</strong>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className="rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-semibold text-[#334155]">
                          {run.overall_result}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[12px]">{run.provider_ref}</td>
                      <td className="py-2.5 pr-3 text-[12px] text-[#64748B]">
                        {formatDateTime(run.created_at)}
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => handleSelectHistoryRun(run.id)}
                          className="rounded-[8px] border border-[#CBD5E1] bg-white px-3 py-1 text-[12px] font-semibold text-[#0F172A] hover:bg-[#F1F5F9] cursor-pointer"
                        >
                          Inspect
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
