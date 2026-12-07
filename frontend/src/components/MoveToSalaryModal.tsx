import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  executeWalletMoveToSalary,
  fetchWalletMoveToSalaryPreview,
  type WalletMoveToSalaryPreviewResponse,
  type WalletMoveToSalaryResponse,
  type WalletRead,
} from "../api/wallets";
import { useAuth } from "../context/AuthContext";
import { formatKoboForInput, parseOptionalNairaToKobo } from "../utils/wallet";

interface MoveToSalaryModalProps {
  open: boolean;
  wallet: WalletRead;
  onClose: () => void;
  onCompleted: (result: WalletMoveToSalaryResponse) => void;
}

type ModalStep = "amount" | "confirm" | "success";

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `w2s_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function MoveToSalaryModal({
  open,
  wallet,
  onClose,
  onCompleted,
}: MoveToSalaryModalProps) {
  const { token } = useAuth();

  const [step, setStep] = useState<ModalStep>("amount");
  const [amountInput, setAmountInput] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [preview, setPreview] = useState<WalletMoveToSalaryPreviewResponse | null>(null);
  const [result, setResult] = useState<WalletMoveToSalaryResponse | null>(null);

  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Hydrate initial preview context (destination salary account, fee, eligibility) when modal opens
  useEffect(() => {
    if (!open || !token) return;
    setStep("amount");
    setAmountInput("");
    setNoteInput("");
    setIdempotencyKey(generateIdempotencyKey());
    setResult(null);
    setErrorMessage(null);

    const controller = new AbortController();
    setIsLoadingPreview(true);
    fetchWalletMoveToSalaryPreview(token, wallet.id, undefined, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setPreview(res);
          if (!res.eligible && res.blocked_reason) {
            setErrorMessage(res.blocked_reason);
          }
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setErrorMessage(
          err instanceof ApiError
            ? err.message
            : "Could not load transfer confirmation details."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoadingPreview(false);
      });

    return () => controller.abort();
  }, [open, token, wallet.id]);

  if (!open) return null;

  const setQuickPercentage = (pct: number) => {
    const kobo = Math.floor((wallet.available_balance_kobo * pct) / 100);
    if (kobo <= 0) return;
    setAmountInput(formatKoboForInput(kobo));
    setErrorMessage(null);
  };

  const handleReviewSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;

    const { kobo, error } = parseOptionalNairaToKobo(amountInput);
    if (error || kobo === null) {
      setErrorMessage(error || "Enter the amount in Naira to move.");
      return;
    }
    if (kobo > wallet.available_balance_kobo) {
      setErrorMessage(
        `Amount exceeds your available balance of ${wallet.formatted_available_balance}.`
      );
      return;
    }

    setIsLoadingPreview(true);
    setErrorMessage(null);
    try {
      const confirmedPreview = await fetchWalletMoveToSalaryPreview(token, wallet.id, kobo);
      setPreview(confirmedPreview);
      if (!confirmedPreview.eligible) {
        setErrorMessage(
          confirmedPreview.blocked_reason || "This transfer cannot be processed right now."
        );
        return;
      }
      // Fresh idempotency key per distinct amount selection (stable across retries in Step 2)
      setIdempotencyKey(generateIdempotencyKey());
      setStep("confirm");
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : "Could not validate transfer details."
      );
    } finally {
      setIsLoadingPreview(false);
    }
  };

  const handleConfirmMove = async () => {
    if (!token || !preview?.requested_amount_kobo) return;
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const moveRes = await executeWalletMoveToSalary(token, wallet.id, {
        amount_kobo: preview.requested_amount_kobo,
        idempotency_key: idempotencyKey,
        note: noteInput.trim() || null,
      });
      setResult(moveRes);
      setStep("success");
      onCompleted(moveRes);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError
          ? err.message
          : "Could not complete wallet movement. Please try again."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="move-to-salary-heading"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1523]/45 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-[490px] rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center rounded-full bg-[#EFF8FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#175CD3]">
              Internal Movement · ₦0.00 Fee
            </span>
            <h2
              id="move-to-salary-heading"
              className="mt-2 mb-0 text-[19px] font-semibold tracking-[-0.015em] text-[#101828]"
            >
              {step === "success"
                ? "Moved to Salary Account"
                : step === "confirm"
                ? "Confirm Movement"
                : "Move to Salary Account"}
            </h2>
          </div>

          <button
            type="button"
            disabled={isSubmitting}
            aria-label="Close modal"
            onClick={onClose}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-[#F2F4F7] text-[16px] text-[#475467] hover:bg-[#E4E7EC]"
          >
            ×
          </button>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mt-4 rounded-[12px] border border-[#FECDCA] bg-[#FEF3F2] px-3.5 py-2.5 text-[13px] text-[#B42318]"
          >
            {errorMessage}
          </div>
        )}

        {step === "amount" && (
          <form onSubmit={handleReviewSubmit} className="mt-5 space-y-4">
            <div className="rounded-[14px] border border-[#EAECF0] bg-[#F8FAFC] p-3.5">
              <div className="flex items-center justify-between text-[12px] text-[#667085]">
                <span>Source Wallet</span>
                <span>Available Balance</span>
              </div>
              <div className="mt-1 flex items-center justify-between">
                <span className="text-[14px] font-semibold text-[#101828]">
                  {wallet.name}
                </span>
                <span className="text-[14px] font-semibold text-[#067647] tabular-nums">
                  {wallet.formatted_available_balance}
                </span>
              </div>
              {preview?.destination_account_number && (
                <div className="mt-2.5 border-t border-[#EAECF0] pt-2.5 flex items-center justify-between text-[12px]">
                  <span className="text-[#667085]">Destination Salary Account</span>
                  <span className="font-mono font-medium text-[#344054]">
                    {preview.destination_bank_name} · {preview.destination_account_number}
                  </span>
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label
                  htmlFor="move-amount-input"
                  className="text-[13px] font-medium text-[#344054]"
                >
                  Amount to Move (₦)
                </label>
                <div className="flex items-center gap-1.5">
                  {[25, 50, 100].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      disabled={wallet.available_balance_kobo <= 0}
                      onClick={() => setQuickPercentage(pct)}
                      className="cursor-pointer rounded-[6px] border border-[#D0D5DD] bg-[#FFFFFF] px-2 py-0.5 text-[11px] font-medium text-[#344054] hover:border-[#249AF3] hover:text-[#249AF3]"
                    >
                      {pct === 100 ? "Max" : `${pct}%`}
                    </button>
                  ))}
                </div>
              </div>
              <input
                id="move-amount-input"
                type="text"
                inputMode="decimal"
                placeholder="e.g. 25,000"
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
                className="mt-1.5 h-[44px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[15px] font-medium text-[#101828] focus:border-[#249AF3] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="move-note-input"
                className="block text-[13px] font-medium text-[#344054]"
              >
                Optional Note
              </label>
              <input
                id="move-note-input"
                type="text"
                maxLength={200}
                placeholder="e.g. Rebalance to Salary Account"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                className="mt-1.5 h-[40px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[13.5px] text-[#101828] focus:border-[#249AF3] focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="h-[42px] cursor-pointer rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[13.5px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isLoadingPreview || wallet.available_balance_kobo <= 0}
                className="h-[42px] cursor-pointer rounded-[10px] border-0 bg-[#249AF3] px-5 text-[13.5px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3] disabled:opacity-60"
              >
                {isLoadingPreview ? "Validating..." : "Review Movement"}
              </button>
            </div>
          </form>
        )}

        {step === "confirm" && preview && (
          <div className="mt-5 space-y-4">
            <div className="rounded-[14px] border border-[#EAECF0] bg-[#F8FAFC] p-4 space-y-2.5 text-[13px]">
              <div className="flex justify-between gap-4 border-b border-[#EAECF0] pb-2">
                <span className="text-[#667085]">Source Wallet</span>
                <span className="font-semibold text-right text-[#101828]">
                  {preview.source_wallet_name} ({preview.source_wallet_category})
                </span>
              </div>
              <div className="flex justify-between gap-4 border-b border-[#EAECF0] pb-2">
                <span className="text-[#667085]">Destination Salary Account</span>
                <span className="font-medium text-right text-[#101828]">
                  {preview.destination_bank_name} ·{" "}
                  <span className="font-mono">{preview.destination_account_number}</span>
                  {preview.destination_account_name ? (
                    <span className="block text-[11.5px] text-[#667085]">
                      {preview.destination_account_name}
                    </span>
                  ) : null}
                </span>
              </div>
              <div className="flex justify-between gap-4 border-b border-[#EAECF0] pb-2">
                <span className="text-[#667085]">Movement Amount</span>
                <span className="font-semibold text-[#101828] tabular-nums">
                  {preview.formatted_requested_amount}
                </span>
              </div>
              <div className="flex justify-between gap-4 border-b border-[#EAECF0] pb-2">
                <span className="text-[#667085]">Internal Transfer Fee</span>
                <span className="font-medium text-[#067647] tabular-nums">
                  {preview.formatted_fee}
                </span>
              </div>
              <div className="flex justify-between gap-4 border-b border-[#EAECF0] pb-2">
                <span className="text-[#667085]">Credited to Salary Account</span>
                <span className="font-bold text-[#067647] tabular-nums">
                  +{preview.formatted_net_credit}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-[#667085]">Remaining in {preview.source_wallet_name}</span>
                <span className="font-semibold text-[#101828] tabular-nums">
                  {preview.formatted_projected_wallet_balance}
                </span>
              </div>
            </div>

            <p className="m-0 rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] px-3.5 py-2.5 text-[12px] text-[#075985]">
              Recorded strictly as an internal PaySplit movement back to your salary collection account (not an external Beneficiary transfer).
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  setStep("amount");
                  setErrorMessage(null);
                }}
                className="h-[42px] cursor-pointer rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[13.5px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
              >
                Back
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleConfirmMove()}
                className="h-[42px] cursor-pointer rounded-[10px] border-0 bg-[#12B76A] px-5 text-[13.5px] font-semibold text-[#FFFFFF] hover:bg-[#059669] disabled:opacity-60"
              >
                {isSubmitting ? "Moving Funds..." : "Confirm Move"}
              </button>
            </div>
          </div>
        )}

        {step === "success" && result && (
          <div className="mt-5 space-y-4">
            <div className="rounded-[14px] border border-[#ABEFC6] bg-[#ECFDF3] p-4 text-[#067647]">
              <p className="m-0 text-[14px] font-semibold">{result.message}</p>
              <p className="mt-1 mb-0 font-mono text-[12px]">
                Reference: {result.reference}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 text-[13px]">
              <div className="rounded-[12px] border border-[#EAECF0] bg-[#F8FAFC] p-3">
                <div className="text-[11.5px] text-[#667085]">
                  New {result.source_wallet.name} Balance
                </div>
                <div className="mt-1 text-[16px] font-semibold text-[#101828] tabular-nums">
                  {result.source_wallet.formatted_available_balance}
                </div>
              </div>
              <div className="rounded-[12px] border border-[#EAECF0] bg-[#F8FAFC] p-3">
                <div className="text-[11.5px] text-[#667085]">
                  New Salary Account Balance
                </div>
                <div className="mt-1 text-[16px] font-semibold text-[#101828] tabular-nums">
                  {result.formatted_salary_account_balance}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
              <Link
                to={`/transactions/${result.transaction_id}`}
                onClick={onClose}
                className="inline-flex h-[40px] items-center rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[13px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
              >
                View Transaction
              </Link>
              <button
                type="button"
                onClick={onClose}
                className="h-[40px] cursor-pointer rounded-[10px] border-0 bg-[#249AF3] px-5 text-[13.5px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3]"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
