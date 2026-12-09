import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { fetchKycStatus } from "../api/kyc";
import {
  fetchExpectedSalaryDate,
  fetchSalaryAccount,
  initializeSalaryFunding,
  provisionSalaryAccount,
  retrySalaryAccountProvisioning,
  updateExpectedSalaryDate,
  verifySalaryFunding,
  type ExpectedSalaryScheduleResponse,
  type IncomingPaymentStatus,
  type SalaryAccountDetailResponse,
} from "../api/salary";
import { DashboardLayout } from "../components/DashboardLayout";
import { useAuth } from "../context/AuthContext";
import { parseOptionalNairaToKobo } from "../utils/wallet";

const DAYS_OF_MONTH = Array.from({ length: 31 }, (_, i) => i + 1);

function formatDisplayDate(isoDate: string | null): string {
  if (!isoDate) return "Not configured";
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString("en-NG", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatDateTime(isoDateTime: string): string {
  const parsed = new Date(isoDateTime);
  if (Number.isNaN(parsed.getTime())) return isoDateTime;
  return parsed.toLocaleString("en-NG", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function IncomingStatusBadge({ status }: { status: IncomingPaymentStatus }) {
  if (status === "confirmed") {
    return (
      <span className="inline-flex items-center rounded-full border border-[#ABEFC6] bg-[#ECFDF3] px-2.5 py-0.5 text-[11.5px] font-medium text-[#067647]">
        Confirmed • Available
      </span>
    );
  }
  if (status === "received") {
    return (
      <span className="inline-flex items-center rounded-full border border-[#FEDF89] bg-[#FFFAEB] px-2.5 py-0.5 text-[11.5px] font-medium text-[#B54708]">
        Received • Pending Confirmation
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-[#FECDCA] bg-[#FEF2F2] px-2.5 py-0.5 text-[11.5px] font-medium text-[#991B1B]">
      Failed
    </span>
  );
}

export function SalaryAccountPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { token } = useAuth();

  const [kycUnlocked, setKycUnlocked] = useState<boolean>(false);
  const [detail, setDetail] = useState<SalaryAccountDetailResponse | null>(null);
  const [schedule, setSchedule] = useState<ExpectedSalaryScheduleResponse | null>(null);
  const [selectedDay, setSelectedDay] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [provisioning, setProvisioning] = useState<boolean>(false);
  const [savingDay, setSavingDay] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [scheduleFeedback, setScheduleFeedback] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [fundAmountInput, setFundAmountInput] = useState<string>("");
  const [fundingBusy, setFundingBusy] = useState<boolean>(false);
  const [verifyingFunding, setVerifyingFunding] = useState<boolean>(false);
  const [fundingFeedback, setFundingFeedback] = useState<string | null>(null);
  const [fundingError, setFundingError] = useState<string | null>(null);
  const autoProvisionAttempted = useRef(false);
  const verifiedRefGuard = useRef<string | null>(null);

  const loadData = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      setLoading(true);
      setError(null);

      try {
        const [kycRes, expectedRes] = await Promise.all([
          fetchKycStatus(token, signal),
          fetchExpectedSalaryDate(token, signal),
        ]);
        if (signal?.aborted) return;

        setKycUnlocked(kycRes.restricted_actions_unlocked);
        setSchedule(expectedRes);
        setSelectedDay(
          expectedRes.expected_salary_day !== null
            ? String(expectedRes.expected_salary_day)
            : ""
        );

        if (kycRes.restricted_actions_unlocked) {
          let salaryDetail = await fetchSalaryAccount(token, signal);
          if (signal?.aborted) return;

          if (!salaryDetail.account && !autoProvisionAttempted.current) {
            autoProvisionAttempted.current = true;
            salaryDetail = await provisionSalaryAccount(token);
          }

          if (!signal?.aborted) {
            setDetail(salaryDetail);
            setSchedule(salaryDetail.expected_salary);
          }
        } else {
          setDetail(null);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Unable to load salary account details."
        );
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [token]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadData(controller.signal);
    return () => controller.abort();
  }, [loadData]);

  useEffect(() => {
    const ref =
      searchParams.get("paystack_ref") ||
      searchParams.get("reference") ||
      searchParams.get("trxref");
    if (!token || !ref || verifiedRefGuard.current === ref) {
      return;
    }
    verifiedRefGuard.current = ref;

    const mockAmountRaw = searchParams.get("mock_amount");
    const parsedMockAmount =
      mockAmountRaw && /^\d+$/.test(mockAmountRaw)
        ? Number.parseInt(mockAmountRaw, 10)
        : null;

    let cancelled = false;
    setVerifyingFunding(true);
    setFundingError(null);
    setFundingFeedback(null);

    void (async () => {
      try {
        const res = await verifySalaryFunding(token, {
          reference: ref,
          amount_kobo:
            parsedMockAmount !== null && parsedMockAmount > 0
              ? parsedMockAmount
              : null,
        });
        if (cancelled) return;

        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete("paystack_ref");
        nextParams.delete("reference");
        nextParams.delete("trxref");
        nextParams.delete("mock_amount");
        setSearchParams(nextParams, { replace: true });

        await loadData();
        if (cancelled) return;

        setFundAmountInput("");
        setFundingFeedback(
          `${res.message}${
            res.formatted_available_balance
              ? ` Available balance: ${res.formatted_available_balance}.`
              : ""
          }`
        );
      } catch (err) {
        if (cancelled) return;
        setFundingError(
          err instanceof ApiError
            ? err.message
            : "Unable to verify your Paystack payment right now."
        );
      } finally {
        if (!cancelled) {
          setVerifyingFunding(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token, searchParams, setSearchParams, loadData]);

  async function handleInitializePaystackFunding(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setFundingError(null);
    setFundingFeedback(null);

    const parsed = parseOptionalNairaToKobo(fundAmountInput);
    if (parsed.error) {
      setFundingError(parsed.error);
      return;
    }
    if (parsed.kobo === null || parsed.kobo < 10_000) {
      setFundingError("Minimum Paystack funding amount is ₦100.");
      return;
    }

    setFundingBusy(true);
    try {
      const callbackUrl = `${window.location.origin}/salary-account`;
      const initRes = await initializeSalaryFunding(token, {
        amount_kobo: parsed.kobo,
        callback_url: callbackUrl,
      });

      const resolvedUrl = new URL(initRes.authorization_url, window.location.origin);
      if (resolvedUrl.origin === window.location.origin) {
        navigate(`${resolvedUrl.pathname}${resolvedUrl.search}`, { replace: true });
      } else {
        window.location.assign(initRes.authorization_url);
      }
    } catch (err) {
      setFundingError(
        err instanceof ApiError
          ? err.message
          : "Unable to start Paystack checkout."
      );
    } finally {
      setFundingBusy(false);
    }
  }

  async function handleProvisionOrRetry(retry: boolean) {
    if (!token) return;
    setError(null);
    setProvisioning(true);
    try {
      const updated = retry
        ? await retrySalaryAccountProvisioning(token)
        : await provisionSalaryAccount(token);
      setDetail(updated);
      setSchedule(updated.expected_salary);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to provision salary account right now."
      );
    } finally {
      setProvisioning(false);
    }
  }

  async function handleSaveExpectedDay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    setError(null);
    setScheduleFeedback(null);
    setSavingDay(true);

    try {
      const numericDay = selectedDay === "" ? null : Number(selectedDay);
      const updated = await updateExpectedSalaryDate(token, numericDay);
      setSchedule(updated);
      setDetail((prev) =>
        prev ? { ...prev, expected_salary: updated } : prev
      );
      setScheduleFeedback(
        numericDay !== null
          ? `Expected salary day updated to day ${numericDay}.`
          : "Expected salary day cleared."
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not save expected salary day."
      );
    } finally {
      setSavingDay(false);
    }
  }

  async function handleCopyAccountNumber() {
    const acctNum = detail?.account?.account_number;
    if (!acctNum) return;
    try {
      await navigator.clipboard.writeText(acctNum);
      setCopyStatus("Account number copied.");
      window.setTimeout(() => setCopyStatus(null), 2500);
    } catch {
      setCopyStatus("Copy unavailable in this browser.");
    }
  }

  function buildShareText(): string {
    const acct = detail?.account;
    if (!acct) return "";
    return [
      "PaySplit Salary Account Details",
      `Bank: ${acct.bank_name ?? ""}`,
      `Account Name: ${acct.account_name ?? ""}`,
      `Account Number: ${acct.account_number ?? ""}`,
      `Currency: ${acct.currency}`,
    ].join("\n");
  }

  async function handleShareDetails() {
    const shareText = buildShareText();
    if (!shareText) return;

    if (navigator.share) {
      try {
        await navigator.share({
          title: "My PaySplit Salary Account",
          text: shareText,
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
      }
    }

    try {
      await navigator.clipboard.writeText(shareText);
      setCopyStatus("Full salary account details copied for sharing.");
      window.setTimeout(() => setCopyStatus(null), 2500);
    } catch {
      setCopyStatus("Share unavailable in this browser.");
    }
  }

  const account = detail?.account ?? null;
  const balance = detail?.balance ?? null;
  const effectiveSchedule = detail?.expected_salary ?? schedule;

  return (
    <DashboardLayout
      title="Salary Account & Schedule"
      subtitle="View your dedicated virtual salary collection account and track your expected monthly salary date."
      kycUnlocked={kycUnlocked}
    >
      <div className="space-y-6">
        <nav aria-label="Breadcrumb" className="text-[13px]">
          <Link
            to="/dashboard"
            className="font-medium text-[#249AF3] hover:text-[#1A8CE3]"
          >
            Dashboard
          </Link>
          <span aria-hidden="true" className="mx-1.5 text-[#98A2B3]">
            /
          </span>
          <span className="text-[#667085]">Salary Account</span>
        </nav>

        {error && (
          <div
            role="alert"
            className="rounded-[14px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13.5px] text-[#991B1B]"
          >
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Dedicated Salary Collection Account Card */}
          <section
            aria-labelledby="salary-account-heading"
            className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs lg:col-span-7"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2
                  id="salary-account-heading"
                  className="m-0 text-[18px] font-semibold tracking-[-0.015em] text-[#101828]"
                >
                  Dedicated Salary Collection Account
                </h2>
                <p className="mt-1 mb-0 text-[13.5px] text-[#475467]">
                  Share these bank details with your employer or payroll team for direct salary deposits.
                </p>
              </div>

              {account && (
                <span
                  className={[
                    "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[12px] font-medium capitalize",
                    account.status === "active"
                      ? "border-[#ABEFC6] bg-[#ECFDF3] text-[#067647]"
                      : account.status === "pending"
                        ? "border-[#FEDF89] bg-[#FFFAEB] text-[#B54708]"
                        : "border-[#FECDCA] bg-[#FEF2F2] text-[#991B1B]",
                  ].join(" ")}
                >
                  {account.status}
                </span>
              )}
            </div>

            {loading ? (
              <p className="mt-6 mb-0 text-[14px] text-[#667085]">
                Loading your salary account...
              </p>
            ) : !kycUnlocked ? (
              <div className="mt-6 rounded-[14px] border border-[#FEDF89] bg-[#FFFAEB] p-5">
                <p className="m-0 text-[14.5px] font-semibold text-[#B54708]">
                  KYC Approval Required
                </p>
                <p className="mt-1.5 mb-4 text-[13.5px] text-[#B54708]">
                  Complete your identity verification and biometric liveness check to unlock virtual salary account provisioning.
                </p>
                <button
                  type="button"
                  onClick={() => navigate("/kyc")}
                  className="h-[42px] cursor-pointer rounded-[10px] bg-[#249AF3] px-4 text-[13.5px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3]"
                >
                  Complete KYC
                </button>
              </div>
            ) : !account ? (
              <div className="mt-6 rounded-[14px] border border-[#EAECF0] bg-[#F9FAFB] p-5">
                <p className="m-0 text-[14px] font-medium text-[#101828]">
                  Your KYC is approved and your salary account is ready to provision.
                </p>
                <button
                  type="button"
                  disabled={provisioning}
                  onClick={() => void handleProvisionOrRetry(false)}
                  className="mt-4 h-[44px] cursor-pointer rounded-[12px] bg-[#249AF3] px-5 text-[14px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3] disabled:opacity-60"
                >
                  {provisioning ? "Provisioning..." : "Provision Salary Account"}
                </button>
              </div>
            ) : account.status !== "active" ? (
              <div className="mt-6 rounded-[14px] border border-[#FEDF89] bg-[#FFFAEB] p-5">
                <p className="m-0 text-[14.5px] font-semibold text-[#B54708]">
                  {account.status === "pending"
                    ? "Provisioning in progress"
                    : "Provisioning failed"}
                </p>
                <p className="mt-1.5 mb-4 text-[13.5px] text-[#B54708]">
                  {detail?.next_step ??
                    "We could not finalize your virtual salary account yet. Retry provisioning below."}
                </p>
                <button
                  type="button"
                  disabled={provisioning}
                  onClick={() => void handleProvisionOrRetry(true)}
                  className="h-[42px] cursor-pointer rounded-[10px] bg-[#249AF3] px-4 text-[13.5px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3] disabled:opacity-60"
                >
                  {provisioning ? "Retrying..." : "Retry Provisioning"}
                </button>
              </div>
            ) : (
              <div className="mt-6 space-y-5">
                {/* Ledger Balance strip */}
                <div className="rounded-[16px] border border-[#E0F2FE] bg-gradient-to-br from-[#F0F9FF] to-[#FFFFFF] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12.5px] font-medium text-[#026AA2]">
                      Available Salary Balance
                    </span>
                    {balance && balance.pending_inflow_kobo > 0 && (
                      <span className="inline-flex items-center rounded-full bg-[#FFFAEB] px-2.5 py-0.5 text-[11.5px] font-medium text-[#B54708]">
                        Pending confirmation: {balance.formatted_pending_inflow}
                      </span>
                    )}
                  </div>
                  <p className="mt-2 mb-0 text-[28px] font-semibold tracking-[-0.02em] text-[#101828]">
                    {balance?.formatted_available_balance ?? "₦0.00"}
                  </p>
                  <p className="mt-1 mb-0 text-[12px] text-[#475467]">
                    Derived strictly from confirmed double-entry ledger deposits.
                  </p>
                </div>

                {/* Account details grid */}
                <dl className="m-0 grid grid-cols-1 gap-4 rounded-[14px] border border-[#EAECF0] bg-[#F9FAFB] p-4 sm:grid-cols-2">
                  <div>
                    <dt className="text-[12px] font-medium text-[#667085]">
                      Bank Name
                    </dt>
                    <dd className="mt-1 ml-0 text-[14.5px] font-semibold text-[#101828]">
                      {account.bank_name}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[12px] font-medium text-[#667085]">
                      Account Number
                    </dt>
                    <dd className="mt-1 ml-0 font-mono text-[16px] font-semibold tracking-wider text-[#101828]">
                      {account.account_number}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-[12px] font-medium text-[#667085]">
                      Account Name
                    </dt>
                    <dd className="mt-1 ml-0 text-[14.5px] font-semibold text-[#101828]">
                      {account.account_name}
                    </dd>
                  </div>
                </dl>

                {/* Copy & Share actions (FR-07) */}
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void handleCopyAccountNumber()}
                    className="h-[42px] cursor-pointer rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[13.5px] font-medium text-[#344054] transition-colors hover:bg-[#F9FAFB]"
                  >
                    Copy Account Number
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShareDetails()}
                    className="h-[42px] cursor-pointer rounded-[10px] bg-[#249AF3] px-4 text-[13.5px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3]"
                  >
                    Share Account Details
                  </button>
                  {copyStatus && (
                    <span
                      role="status"
                      className="text-[13px] font-medium text-[#067647]"
                    >
                      {copyStatus}
                    </span>
                  )}
                </div>

                {/* Paystack Checkout Funding Panel */}
                {account.status === "active" && (
                  <div className="mt-5 rounded-[14px] border border-[#EAECF0] bg-[#F9FAFB] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="m-0 text-[14.5px] font-semibold text-[#101828]">
                          Fund Salary via Paystack
                        </h3>
                        <p className="mt-0.5 mb-0 text-[12.5px] text-[#475467]">
                          Deposit via card, bank transfer, or USSD (min ₦100). Confirmed deposits trigger your active split rules.
                        </p>
                      </div>
                      <span className="inline-flex items-center rounded-full border border-[#BAE6FD] bg-[#F0F9FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#026AA2]">
                        Paystack
                      </span>
                    </div>

                    {verifyingFunding && (
                      <div
                        role="status"
                        className="mt-3 rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] px-3.5 py-2 text-[13px] font-medium text-[#026AA2]"
                      >
                        Verifying your Paystack payment and applying split rules...
                      </div>
                    )}

                    {fundingFeedback && (
                      <div
                        role="status"
                        className="mt-3 rounded-[10px] border border-[#ABEFC6] bg-[#ECFDF3] px-3.5 py-2 text-[13px] font-medium text-[#067647]"
                      >
                        {fundingFeedback}
                      </div>
                    )}

                    {fundingError && (
                      <div
                        role="alert"
                        className="mt-3 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2 text-[13px] font-medium text-[#991B1B]"
                      >
                        {fundingError}
                      </div>
                    )}

                    <form
                      onSubmit={handleInitializePaystackFunding}
                      className="mt-3.5 flex flex-col gap-3 sm:flex-row sm:items-end"
                    >
                      <div className="flex-1">
                        <label
                          htmlFor="paystack-fund-amount"
                          className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                        >
                          Deposit Amount (₦)
                        </label>
                        <input
                          id="paystack-fund-amount"
                          type="text"
                          inputMode="decimal"
                          value={fundAmountInput}
                          onChange={(e) => {
                            setFundAmountInput(e.target.value);
                            setFundingError(null);
                          }}
                          placeholder="e.g. 250,000"
                          className="h-[42px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={fundingBusy || verifyingFunding}
                        className="h-[42px] shrink-0 cursor-pointer rounded-[10px] bg-[#0BA4DB] px-4 text-[13.5px] font-semibold text-[#FFFFFF] transition-colors hover:bg-[#088AB8] disabled:opacity-60"
                      >
                        {fundingBusy ? "Redirecting..." : "Fund with Paystack"}
                      </button>
                    </form>

                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <span className="text-[11.5px] font-medium text-[#667085]">
                        Quick amount:
                      </span>
                      {["50,000", "150,000", "500,000"].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            setFundAmountInput(preset);
                            setFundingError(null);
                          }}
                          className="cursor-pointer rounded-full border border-[#D0D5DD] bg-[#FFFFFF] px-2.5 py-0.5 text-[11.5px] font-medium text-[#344054] hover:bg-[#F2F4F7]"
                        >
                          ₦{preset}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Expected Monthly Salary Date Card (FR-08) */}
          <section
            aria-labelledby="expected-salary-heading"
            className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs lg:col-span-5"
          >
            <div className="flex items-start justify-between gap-2">
              <h2
                id="expected-salary-heading"
                className="m-0 text-[18px] font-semibold tracking-[-0.015em] text-[#101828]"
              >
                Expected Salary Date
              </h2>
              <span className="inline-flex shrink-0 items-center rounded-full bg-[#F2F4F7] px-2.5 py-0.5 text-[11.5px] font-medium text-[#475467]">
                {effectiveSchedule?.status_label ?? "Estimate"}
              </span>
            </div>

            <p className="mt-1.5 mb-0 text-[13.5px] text-[#475467]">
              Set your normal monthly pay day (1–31). Shorter months automatically use the last day of the month.
            </p>

            <div className="mt-5 rounded-[14px] border border-[#EAECF0] bg-[#F9FAFB] p-4">
              <span className="block text-[12px] font-medium text-[#667085]">
                Next Expected Salary Date (Estimate)
              </span>
              <p className="mt-1 mb-0 text-[18px] font-semibold text-[#101828]">
                {formatDisplayDate(effectiveSchedule?.next_expected_date ?? null)}
              </p>
              <p className="mt-2 mb-0 text-[12px] leading-[1.5] text-[#475467]">
                {effectiveSchedule?.awaited_notice ??
                  "Expected dates are estimates only and never trigger automatic splits."}
              </p>
            </div>

            <form onSubmit={handleSaveExpectedDay} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="expected_salary_day"
                  className="mb-1.5 block text-[13px] font-medium text-[#344054]"
                >
                  Monthly Pay Day (1–31)
                </label>
                <select
                  id="expected_salary_day"
                  value={selectedDay}
                  onChange={(e) => {
                    setSelectedDay(e.target.value);
                    setScheduleFeedback(null);
                  }}
                  className="h-[46px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                >
                  <option value="">Not set</option>
                  {DAYS_OF_MONTH.map((day) => (
                    <option key={day} value={String(day)}>
                      Day {day} of each month
                    </option>
                  ))}
                </select>
              </div>

              {scheduleFeedback && (
                <div
                  role="status"
                  className="rounded-[10px] border border-[#ABEFC6] bg-[#ECFDF3] px-3.5 py-2 text-[13px] font-medium text-[#067647]"
                >
                  {scheduleFeedback}
                </div>
              )}

              <button
                type="submit"
                disabled={savingDay}
                className="h-[44px] w-full cursor-pointer rounded-[12px] bg-[#101828] text-[14px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1D2939] disabled:opacity-60"
              >
                {savingDay ? "Saving..." : "Save Expected Salary Date"}
              </button>
            </form>
          </section>
        </div>

        {/* Incoming Salary Receipts */}
        {kycUnlocked && (
          <section
            aria-labelledby="incoming-receipts-heading"
            className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2
                  id="incoming-receipts-heading"
                  className="m-0 text-[16px] font-semibold text-[#101828]"
                >
                  Incoming Salary Deposits
                </h2>
                <p className="mt-1 mb-0 text-[13px] text-[#475467]">
                  Deposits enter as pending confirmation and become available balance once confirmed by the provider.
                </p>
              </div>
            </div>

            {!detail?.recent_incoming_payments.length ? (
              <div className="mt-4 rounded-[12px] border border-dashed border-[#EAECF0] px-4 py-6 text-center text-[13.5px] text-[#667085]">
                No incoming salary deposits recorded yet. Salary is awaited until a confirmed payment arrives.
              </div>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full border-collapse text-left text-[13.5px]">
                  <thead>
                    <tr className="border-b border-[#EAECF0] text-[12px] font-medium text-[#667085]">
                      <th className="py-2.5 pr-4">Date</th>
                      <th className="py-2.5 pr-4">Reference</th>
                      <th className="py-2.5 pr-4">Sender / Narration</th>
                      <th className="py-2.5 pr-4">Amount</th>
                      <th className="py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2F4F7]">
                    {detail.recent_incoming_payments.map((payment) => (
                      <tr key={payment.id}>
                        <td className="py-3 pr-4 whitespace-nowrap text-[#475467]">
                          {formatDateTime(payment.occurred_at)}
                        </td>
                        <td className="py-3 pr-4 font-mono text-[12.5px] text-[#344054]">
                          {payment.provider_ref}
                        </td>
                        <td className="py-3 pr-4 text-[#101828]">
                          <div className="font-medium">
                            {payment.sender_name || payment.narration || "Salary deposit"}
                          </div>
                          {payment.sender_name && payment.narration && (
                            <div className="text-[12px] text-[#667085]">
                              {payment.narration}
                            </div>
                          )}
                        </td>
                        <td className="py-3 pr-4 font-semibold whitespace-nowrap text-[#101828]">
                          {payment.formatted_amount}
                        </td>
                        <td className="py-3 whitespace-nowrap">
                          <IncomingStatusBadge status={payment.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>
    </DashboardLayout>
  );
}
