import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  BENEFICIARY_CATEGORIES,
  createBeneficiary,
  fetchBanks,
  lookupBeneficiaryAccount,
  type BankOption,
  type BeneficiaryCategory,
  type BeneficiaryLookupResponse,
} from "../api/beneficiaries";
import { AppTopNav } from "../components/AppTopNav";
import { useAuth } from "../context/AuthContext";
import { BENEFICIARY_CATEGORY_STYLE } from "../utils/beneficiary";

type SubmitMode = "save" | "save_and_rule";

export function BeneficiaryCreatePage() {
  const navigate = useNavigate();
  const { token } = useAuth();

  const [banks, setBanks] = useState<BankOption[]>([]);
  const [loadingBanks, setLoadingBanks] = useState(true);

  const [name, setName] = useState("");
  const [category, setCategory] = useState<BeneficiaryCategory>("Family");
  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [narration, setNarration] = useState("");

  const [lookupResult, setLookupResult] =
    useState<BeneficiaryLookupResponse | null>(null);
  const [confirmedLookup, setConfirmedLookup] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [submitting, setSubmitting] = useState<SubmitMode | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchBanks(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setBanks(res.banks);
          if (res.banks.length > 0) {
            setBankCode((prev) => prev || res.banks[0].bank_code);
          }
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError("Unable to load supported banks list.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingBanks(false);
        }
      });

    return () => controller.abort();
  }, []);

  function resetVerification() {
    setLookupResult(null);
    setConfirmedLookup(false);
  }

  async function handleVerifyAccount() {
    setError(null);
    if (!token) {
      setError("Your session has expired. Please sign in again.");
      return;
    }
    if (!bankCode) {
      setError("Please select a supported bank.");
      return;
    }
    const cleanAcc = accountNumber.trim();
    if (!/^\d{10}$/.test(cleanAcc)) {
      setError("Please enter a valid 10-digit NUBAN account number before verifying.");
      return;
    }

    setLookingUp(true);
    try {
      const res = await lookupBeneficiaryAccount(token, {
        bank_code: bankCode,
        account_number: cleanAcc,
      });
      setLookupResult(res);
      setConfirmedLookup(false);
    } catch (err) {
      resetVerification();
      setError(
        err instanceof ApiError
          ? err.message
          : "Account lookup failed. Verify the bank and account number."
      );
    } finally {
      setLookingUp(false);
    }
  }

  async function submitWithMode(mode: SubmitMode) {
    setError(null);
    if (!token) {
      setError("Your session has expired. Please sign in again.");
      return;
    }
    const cleanName = name.trim();
    if (!cleanName) {
      setError("Beneficiary name is required.");
      return;
    }
    if (!bankCode) {
      setError("Bank selection is required.");
      return;
    }
    const cleanAcc = accountNumber.trim();
    if (!/^\d{10}$/.test(cleanAcc)) {
      setError("Account number must be a 10-digit NUBAN.");
      return;
    }
    if (!lookupResult || !lookupResult.verified) {
      setError("Verify the account number via lookup before saving this beneficiary.");
      return;
    }
    if (!confirmedLookup) {
      setError(
        `Please confirm the resolved account name (${lookupResult.account_name}) before saving.`
      );
      return;
    }

    setSubmitting(mode);
    try {
      const detail = await createBeneficiary(token, {
        name: cleanName,
        category,
        bank_code: bankCode,
        account_number: cleanAcc,
        confirmed_account_name: lookupResult.account_name,
        narration: narration.trim() || null,
      });

      if (mode === "save_and_rule") {
        navigate(
          `/split-rules/new?destinationType=beneficiary&destinationId=${encodeURIComponent(detail.beneficiary.id)}`,
          {
            state: {
              notice: `Beneficiary "${detail.beneficiary.name}" saved! Configure its automatic split rule below.`,
            },
          }
        );
      } else {
        navigate("/destinations?tab=beneficiary", {
          state: {
            notice: `Beneficiary "${detail.beneficiary.name}" (${detail.beneficiary.account_number_masked}) saved. No transfer was initiated.`,
          },
        });
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to save beneficiary right now."
      );
    } finally {
      setSubmitting(null);
    }
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitWithMode("save");
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] font-sans text-[#101828]">
      <AppTopNav activeTab="Beneficiaries" />

      <main className="mx-auto max-w-[720px] px-4 py-8 sm:px-8">
        <div className="mb-4 flex items-center gap-2 text-[13px] text-[#667085]">
          <Link
            to="/destinations?tab=beneficiary"
            className="text-[#475467] no-underline hover:text-[#101828]"
          >
            Beneficiaries
          </Link>
          <span>/</span>
          <span className="font-medium text-[#101828]">Add Beneficiary</span>
        </div>

        <section className="rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs sm:p-8">
          <header className="border-b border-[#EAECF0] pb-5">
            <h1 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828]">
              Add External Beneficiary
            </h1>
            <p className="mt-1.5 mb-0 text-[13.5px] leading-relaxed text-[#475467]">
              Verify the recipient bank account name before saving. Adding a beneficiary only
              stores destination details — no money is transferred.
            </p>
          </header>

          {error && (
            <div
              role="alert"
              className="mt-5 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13.5px] text-[#991B1B]"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleFormSubmit} className="mt-6 space-y-5">
            {/* Beneficiary Name */}
            <div>
              <label
                htmlFor="ben-name"
                className="block text-[13.5px] font-medium text-[#344054]"
              >
                Beneficiary Name <span className="text-[#E11D48]">*</span>
              </label>
              <input
                id="ben-name"
                type="text"
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Mum Allowance, Mr. Adeyemi (Landlord)"
                className="mt-1.5 h-[44px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] focus:border-[#249AF3] focus:outline-none"
              />
            </div>

            {/* Category */}
            <div>
              <span className="block text-[13.5px] font-medium text-[#344054]">
                Category <span className="text-[#E11D48]">*</span>
              </span>
              <div
                role="radiogroup"
                aria-label="Beneficiary category"
                className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-4"
              >
                {BENEFICIARY_CATEGORIES.map((item) => {
                  const selected = category === item;
                  const visual = BENEFICIARY_CATEGORY_STYLE[item];
                  return (
                    <button
                      key={item}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setCategory(item)}
                      className={[
                        "flex cursor-pointer items-center gap-2 rounded-[12px] border px-3 py-2.5 text-left text-[13px] font-medium transition-all",
                        selected
                          ? "border-[#249AF3] bg-[#F0F9FF] text-[#026AA2] ring-1 ring-[#249AF3]"
                          : "border-[#EAECF0] bg-[#FFFFFF] text-[#344054] hover:border-[#D0D5DD] hover:bg-[#F9FAFB]",
                      ].join(" ")}
                    >
                      <span
                        className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] text-[11px] font-semibold text-[#FFFFFF] ${visual.badgeBg}`}
                      >
                        {visual.glyph}
                      </span>
                      <span className="truncate">{item}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Bank Name + Account Number + Lookup Button */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="ben-bank"
                  className="block text-[13.5px] font-medium text-[#344054]"
                >
                  Bank Name <span className="text-[#E11D48]">*</span>
                </label>
                <select
                  id="ben-bank"
                  value={bankCode}
                  disabled={loadingBanks}
                  onChange={(e) => {
                    setBankCode(e.target.value);
                    resetVerification();
                  }}
                  className="mt-1.5 h-[44px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3 text-[14px] text-[#101828] focus:border-[#249AF3] focus:outline-none disabled:bg-[#F9FAFB]"
                >
                  {banks.length === 0 ? (
                    <option value="">Loading banks...</option>
                  ) : (
                    banks.map((bank) => (
                      <option key={bank.bank_code} value={bank.bank_code}>
                        {bank.bank_name}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label
                  htmlFor="ben-account-number"
                  className="block text-[13.5px] font-medium text-[#344054]"
                >
                  Account Number (10 digits) <span className="text-[#E11D48]">*</span>
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    id="ben-account-number"
                    type="text"
                    inputMode="numeric"
                    maxLength={10}
                    value={accountNumber}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, "").slice(0, 10);
                      setAccountNumber(digits);
                      resetVerification();
                    }}
                    placeholder="0123456789"
                    className="h-[44px] min-w-0 flex-1 rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 font-mono text-[14px] text-[#101828] placeholder:text-[#98A2B3] focus:border-[#249AF3] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={lookingUp || loadingBanks || accountNumber.length !== 10}
                    onClick={() => void handleVerifyAccount()}
                    className="h-[44px] shrink-0 cursor-pointer rounded-[12px] border border-[#249AF3] bg-[#F0F9FF] px-3.5 text-[13px] font-semibold text-[#026AA2] transition-colors hover:bg-[#E0F2FE] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {lookingUp ? "Checking..." : "Verify"}
                  </button>
                </div>
              </div>
            </div>

            {/* Verified Account Holder Name Confirmation Box */}
            {lookupResult && (
              <div className="rounded-[14px] border border-[#ABEFC6] bg-[#ECFDF3] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="m-0 text-[12px] font-medium text-[#067647]">
                      Account Name Verified ({lookupResult.bank_name} •{" "}
                      {lookupResult.account_number_masked})
                    </p>
                    <p className="mt-1 mb-0 text-[17px] font-semibold text-[#101828]">
                      {lookupResult.account_name}
                    </p>
                  </div>
                  <span className="rounded-full bg-[#FFFFFF] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#067647]">
                    Verified
                  </span>
                </div>

                <label className="mt-3 flex cursor-pointer items-center gap-2.5 text-[13px] font-medium text-[#067647]">
                  <input
                    type="checkbox"
                    checked={confirmedLookup}
                    onChange={(e) => setConfirmedLookup(e.target.checked)}
                    className="h-4 w-4 rounded border-[#067647] accent-[#067647]"
                  />
                  <span>
                    I confirm this recipient account belongs to{" "}
                    <strong>{lookupResult.account_name}</strong>.
                  </span>
                </label>
              </div>
            )}

            {/* Optional Narration */}
            <div>
              <label
                htmlFor="ben-narration"
                className="block text-[13.5px] font-medium text-[#344054]"
              >
                Payment Narration or Reference{" "}
                <span className="font-normal text-[#667085]">(Optional)</span>
              </label>
              <input
                id="ben-narration"
                type="text"
                maxLength={255}
                value={narration}
                onChange={(e) => setNarration(e.target.value)}
                placeholder="e.g., Monthly upkeep or Apartment 4B rent"
                className="mt-1.5 h-[44px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] focus:border-[#249AF3] focus:outline-none"
              />
            </div>

            {/* Dual Submit Buttons (FR-12) */}
            <div className="flex flex-col-reverse gap-3 border-t border-[#EAECF0] pt-5 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                disabled={submitting !== null}
                onClick={() => navigate("/beneficiaries")}
                className="inline-flex h-[44px] cursor-pointer items-center justify-center rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[14px] font-medium text-[#344054] transition-colors hover:bg-[#F9FAFB] disabled:opacity-60"
              >
                Cancel
              </button>

              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <button
                  type="submit"
                  disabled={submitting !== null || !confirmedLookup}
                  className="inline-flex h-[44px] cursor-pointer items-center justify-center rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[14px] font-medium text-[#101828] transition-colors hover:bg-[#F9FAFB] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting === "save" ? "Saving..." : "Save Beneficiary"}
                </button>

                <button
                  type="button"
                  disabled={submitting !== null || !confirmedLookup}
                  onClick={() => void submitWithMode("save_and_rule")}
                  className="inline-flex h-[44px] cursor-pointer items-center justify-center rounded-[12px] border-0 bg-[#249AF3] px-5 text-[14px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting === "save_and_rule"
                    ? "Saving..."
                    : "Save Beneficiary and Create Split Rule"}
                </button>
              </div>
            </div>
          </form>
        </section>
      </main>
    </div>
  );
}
