import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import {
  BENEFICIARY_CATEGORIES,
  createBeneficiary,
  fetchBanks,
  lookupBeneficiaryAccount,
  type BankOption,
  type BeneficiaryCategory,
  type BeneficiaryDetailResponse,
  type BeneficiaryLookupResponse,
} from "../api/beneficiaries";
import { DestinationModalShell } from "./DestinationModalShell";

export type AddBeneficiarySubmitMode = "save" | "save_and_rule";

interface AddBeneficiaryModalProps {
  open: boolean;
  token: string | null;
  onClose: () => void;
  onCreated: (
    detail: BeneficiaryDetailResponse,
    mode: AddBeneficiarySubmitMode
  ) => void;
}

export function AddBeneficiaryModal({
  open,
  token,
  onClose,
  onCreated,
}: AddBeneficiaryModalProps) {
  const [banks, setBanks] = useState<BankOption[]>([]);
  const [loadingBanks, setLoadingBanks] = useState(false);

  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [category, setCategory] = useState<BeneficiaryCategory>("Emergency");
  const [narration, setNarration] = useState("");

  const [lookupResult, setLookupResult] =
    useState<BeneficiaryLookupResponse | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<AddBeneficiarySubmitMode | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  const bankSelectRef = useRef<HTMLSelectElement | null>(null);
  const lookupSeqRef = useRef(0);

  // Reset form fields cleanly whenever the modal opens
  useEffect(() => {
    if (!open) return;
    setBankCode("");
    setAccountNumber("");
    setCategory("Emergency");
    setNarration("");
    setLookupResult(null);
    setLookingUp(false);
    setLookupError(null);
    setSubmitting(null);
    setError(null);
    lookupSeqRef.current += 1;

    const timer = window.setTimeout(() => {
      bankSelectRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Fetch supported banks directory when opened (once cached cleanly)
  useEffect(() => {
    if (!open || banks.length > 0) return;
    const controller = new AbortController();
    setLoadingBanks(true);

    fetchBanks(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setBanks(res.banks);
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
  }, [open, banks.length]);

  // Automatically resolve the recipient account name once bank + 10 digits are entered
  useEffect(() => {
    if (!open || !token) return;
    const cleanAcc = accountNumber.trim();
    if (!bankCode || !/^\d{10}$/.test(cleanAcc)) {
      setLookupResult(null);
      setLookingUp(false);
      setLookupError(null);
      return;
    }

    const requestSeq = ++lookupSeqRef.current;
    setLookingUp(true);
    setLookupError(null);
    setLookupResult(null);

    const timer = window.setTimeout(() => {
      lookupBeneficiaryAccount(token, {
        bank_code: bankCode,
        account_number: cleanAcc,
      })
        .then((res) => {
          if (lookupSeqRef.current !== requestSeq) return;
          setLookupResult(res);
          setLookupError(null);
        })
        .catch((err) => {
          if (lookupSeqRef.current !== requestSeq) return;
          setLookupResult(null);
          setLookupError(
            err instanceof ApiError
              ? err.message
              : "Account lookup failed. Verify the bank and account number."
          );
        })
        .finally(() => {
          if (lookupSeqRef.current === requestSeq) {
            setLookingUp(false);
          }
        });
    }, 150);

    return () => window.clearTimeout(timer);
  }, [open, token, bankCode, accountNumber]);

  async function submitWithMode(mode: AddBeneficiarySubmitMode) {
    setError(null);
    if (!token) {
      setError("Your session has expired. Please sign in again.");
      return;
    }
    if (!bankCode) {
      setError("Please select a bank.");
      bankSelectRef.current?.focus();
      return;
    }
    const cleanAcc = accountNumber.trim();
    if (!/^\d{10}$/.test(cleanAcc)) {
      setError("Account number must be a 10-digit NUBAN.");
      return;
    }
    if (lookingUp) {
      setError("Please wait for account verification to finish.");
      return;
    }
    if (!lookupResult || !lookupResult.verified || !lookupResult.account_name) {
      setError(
        lookupError ||
          "Please enter a valid 10-digit account number so the recipient name can be verified."
      );
      return;
    }

    setSubmitting(mode);
    try {
      const detail = await createBeneficiary(token, {
        name: lookupResult.account_name,
        category,
        bank_code: bankCode,
        account_number: cleanAcc,
        confirmed_account_name: lookupResult.account_name,
        narration: narration.trim() || null,
      });
      onCreated(detail, mode);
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
    <DestinationModalShell
      open={open}
      title="Add Recipient/Beneficiary"
      closeLabel="Close Add Recipient/Beneficiary modal"
      busy={submitting !== null}
      onClose={onClose}
    >
      <form onSubmit={handleFormSubmit} className="space-y-5">
        {error && (
          <div
            role="alert"
            className="rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-[13px] text-[#991B1B]"
          >
            {error}
          </div>
        )}

        {/* Row 1: Bank Name * */}
        <div>
          <label
            htmlFor="modal-ben-bank"
            className="mb-2 block text-[13.5px] font-medium text-[#344054]"
          >
            Bank Name <span className="text-[#344054]">*</span>
          </label>
          <div className="relative">
            <select
              ref={bankSelectRef}
              id="modal-ben-bank"
              value={bankCode}
              onChange={(e) => {
                setBankCode(e.target.value);
                setError(null);
              }}
              disabled={loadingBanks || submitting !== null}
              className={[
                "h-[46px] w-full cursor-pointer appearance-none rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] pl-3.5 pr-10 text-[14px] transition-colors focus:border-[#249AF3] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F9FAFB]",
                bankCode ? "font-medium text-[#101828]" : "text-[#98A2B3]",
              ].join(" ")}
            >
              <option value="" disabled>
                {loadingBanks ? "Loading banks..." : "e.g Access bank"}
              </option>
              {banks.map((bank) => (
                <option
                  key={bank.bank_code}
                  value={bank.bank_code}
                  className="text-[#101828]"
                >
                  {bank.bank_name}
                </option>
              ))}
            </select>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#344054"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </div>
        </div>

        {/* Row 2: Account Number (10 Digits) + Select Category */}
        <div className="grid grid-cols-1 gap-x-5 gap-y-5 sm:grid-cols-2">
          <div>
            <label
              htmlFor="modal-ben-account-number"
              className="mb-2 block text-[13.5px] font-medium text-[#344054]"
            >
              Account Number (10 Digits)
            </label>
            <input
              id="modal-ben-account-number"
              type="text"
              inputMode="numeric"
              maxLength={10}
              value={accountNumber}
              onChange={(e) => {
                const digitsOnly = e.target.value.replace(/\D/g, "").slice(0, 10);
                setAccountNumber(digitsOnly);
                setError(null);
              }}
              placeholder="e.g 1234567898"
              disabled={submitting !== null}
              className="h-[46px] w-full rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] transition-colors focus:border-[#249AF3] focus:outline-none disabled:bg-[#F9FAFB]"
            />

            {/* Verified Holder Name / Lookup Status directly below account number */}
            {lookingUp && (
              <p className="mt-2 mb-0 flex items-center gap-1.5 text-[13px] font-medium text-[#667085]">
                <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-[#D0D5DD] border-t-[#249AF3]" />
                <span>Verifying account name...</span>
              </p>
            )}

            {!lookingUp && lookupResult && lookupResult.verified && (
              <p className="mt-2 mb-0 flex items-center gap-1.5 text-[13.5px] font-medium text-[#16A34A]">
                <span>{lookupResult.account_name}</span>
                <span
                  aria-hidden="true"
                  className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-[#16A34A] text-[#FFFFFF]"
                >
                  <svg
                    width="11"
                    height="11"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                </span>
              </p>
            )}

            {!lookingUp && lookupError && (
              <p className="mt-2 mb-0 text-[12.5px] font-medium text-[#B42318]">
                {lookupError}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="modal-ben-category"
              className="mb-2 block text-[13.5px] font-medium text-[#344054]"
            >
              Select Category
            </label>
            <div className="relative">
              <select
                id="modal-ben-category"
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as BeneficiaryCategory)
                }
                disabled={submitting !== null}
                className="h-[46px] w-full cursor-pointer appearance-none rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] pl-3.5 pr-10 text-[14px] font-medium text-[#101828] transition-colors focus:border-[#249AF3] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F9FAFB]"
              >
                {BENEFICIARY_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#344054"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2"
              >
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </div>
          </div>
        </div>

        {/* Row 3: Payment Narration / Reference Note (optional) */}
        <div>
          <label
            htmlFor="modal-ben-narration"
            className="mb-2 block text-[13.5px] font-medium text-[#344054]"
          >
            Payment Narration / Reference Note (optional)
          </label>
          <input
            id="modal-ben-narration"
            type="text"
            maxLength={255}
            value={narration}
            onChange={(e) => setNarration(e.target.value)}
            placeholder="e.g., payment for rent"
            disabled={submitting !== null}
            className="h-[46px] w-full rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] transition-colors focus:border-[#249AF3] focus:outline-none disabled:bg-[#F9FAFB]"
          />
        </div>

        {/* Footer Buttons */}
        <div className="mt-6 grid grid-cols-1 gap-3 border-t border-[#F2F4F7] pt-5 sm:grid-cols-2">
          <button
            type="submit"
            disabled={submitting !== null}
            className="inline-flex h-[46px] w-full cursor-pointer items-center justify-center rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] px-5 text-[14px] font-medium text-[#344054] transition-colors hover:bg-[#F9FAFB] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting === "save" ? "Saving..." : "Save"}
          </button>

          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => void submitWithMode("save_and_rule")}
            className="inline-flex h-[46px] w-full cursor-pointer items-center justify-center rounded-[12px] border-0 bg-[#249AF3] px-5 text-[14px] font-medium text-[#FFFFFF] shadow-xs transition-colors hover:bg-[#198CE6] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting === "save_and_rule" ? "Creating..." : "Create Rule"}
          </button>
        </div>
      </form>
    </DestinationModalShell>
  );
}
