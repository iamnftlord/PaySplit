import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { fetchBeneficiaries, type BeneficiaryRead } from "../api/beneficiaries";
import { ApiError } from "../api/client";
import {
  activateSplitRule,
  createSplitRule,
  fetchSplitRules,
  type SplitAllocationMethod,
  type SplitDestinationType,
  type SplitRuleDetailResponse,
  type SplitRuleRead,
} from "../api/splitRules";
import { fetchWallets, type WalletRead } from "../api/wallets";
import { parseOptionalNairaToKobo } from "../utils/wallet";
import { DestinationModalShell } from "./DestinationModalShell";

const PRIORITIES = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1] as const;

interface CreateSplitRuleModalProps {
  open: boolean;
  token: string | null;
  kycApproved: boolean;
  initialDestinationType?: SplitDestinationType;
  initialDestinationId?: string;
  onClose: () => void;
  onCreated: (
    detail: SplitRuleDetailResponse,
    activated: boolean,
    activationNotice?: string | null
  ) => void;
}

export function CreateSplitRuleModal({
  open,
  token,
  kycApproved,
  initialDestinationType,
  initialDestinationId,
  onClose,
  onCreated,
}: CreateSplitRuleModalProps) {
  const [wallets, setWallets] = useState<WalletRead[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<BeneficiaryRead[]>([]);
  const [allExistingRules, setAllExistingRules] = useState<SplitRuleRead[]>([]);
  const [loadingDestinations, setLoadingDestinations] = useState(false);

  const [name, setName] = useState("");
  const [priority, setPriority] = useState<number>(10);
  const [destinationType, setDestinationType] =
    useState<SplitDestinationType>("wallet");
  const [destinationId, setDestinationId] = useState("");
  const [method, setMethod] = useState<SplitAllocationMethod>("fixed");
  const [allocationInput, setAllocationInput] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameInputRef = useRef<HTMLInputElement | null>(null);

  // Reset form state cleanly every time the modal opens
  useEffect(() => {
    if (!open) return;
    setName("");
    setPriority(10);
    setDestinationType(
      initialDestinationType === "beneficiary" ? "beneficiary" : "wallet"
    );
    setDestinationId(initialDestinationId ?? "");
    setMethod("fixed");
    setAllocationInput("");
    setSubmitting(false);
    setError(null);

    const timer = window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [open, initialDestinationType, initialDestinationId]);

  // Fetch current wallets, beneficiaries, and all existing rules whenever modal opens
  useEffect(() => {
    if (!open || !token) return;
    const controller = new AbortController();
    setLoadingDestinations(true);

    Promise.all([
      fetchWallets(token, null, controller.signal),
      fetchBeneficiaries(token, null, controller.signal),
      fetchSplitRules(token, "all", controller.signal),
    ])
      .then(([walletRes, benRes, rulesRes]) => {
        if (controller.signal.aborted) return;
        setWallets(walletRes.wallets);
        setBeneficiaries(benRes.beneficiaries);
        setAllExistingRules(rulesRes.rules);

        const targetType =
          initialDestinationType === "beneficiary" ? "beneficiary" : "wallet";

        if (initialDestinationId) {
          setDestinationId(initialDestinationId);
          return;
        }

        if (targetType === "wallet") {
          const available = walletRes.wallets.find(
            (w) =>
              !rulesRes.rules.some(
                (r) =>
                  r.destination_type === "wallet" && r.destination_id === w.id
              )
          );
          setDestinationId(available?.id ?? walletRes.wallets[0]?.id ?? "");
        } else {
          const available = benRes.beneficiaries.find(
            (b) =>
              !rulesRes.rules.some(
                (r) =>
                  r.destination_type === "beneficiary" &&
                  r.destination_id === b.id
              )
          );
          setDestinationId(
            available?.id ?? benRes.beneficiaries[0]?.id ?? ""
          );
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Unable to load wallets and beneficiaries."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingDestinations(false);
      });

    return () => controller.abort();
  }, [open, token, initialDestinationType, initialDestinationId]);

  function findRuleForDestination(
    type: SplitDestinationType,
    id: string
  ): SplitRuleRead | undefined {
    if (!id) return undefined;
    return allExistingRules.find(
      (r) => r.destination_type === type && r.destination_id === id
    );
  }

  function handleSwitchDestinationType(nextType: SplitDestinationType) {
    setDestinationType(nextType);
    setError(null);
    if (nextType === "wallet") {
      const nextWallet =
        wallets.find((w) => !findRuleForDestination("wallet", w.id)) ??
        wallets[0];
      setDestinationId(nextWallet?.id ?? "");
    } else {
      const nextBen =
        beneficiaries.find(
          (b) => !findRuleForDestination("beneficiary", b.id)
        ) ?? beneficiaries[0];
      setDestinationId(nextBen?.id ?? "");
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!token) {
      setError("Your session has expired. Please sign in again.");
      return;
    }

    const cleanName = name.trim();
    if (!cleanName) {
      setError("Please enter a rule name.");
      nameInputRef.current?.focus();
      return;
    }

    if (!destinationId) {
      setError(
        `Please select a ${destinationType === "wallet" ? "wallet" : "beneficiary"} destination.`
      );
      return;
    }

    const duplicate = findRuleForDestination(destinationType, destinationId);
    if (duplicate) {
      setError(
        `"${duplicate.destination.name}" already has an active/configured rule ("${duplicate.name}"). Edit or delete the existing rule first.`
      );
      return;
    }

    let resolvedValue: number;
    if (method === "fixed") {
      const { kobo, error: amountError } =
        parseOptionalNairaToKobo(allocationInput);
      if (amountError || kobo === null) {
        setError(
          amountError ?? "Enter a valid positive fixed amount in Naira."
        );
        return;
      }
      resolvedValue = kobo;
    } else {
      const cleanedPct = allocationInput.replace(/[%\s]/g, "").trim();
      if (!/^\d+(\.\d{1,2})?$/.test(cleanedPct)) {
        setError(
          "Enter a valid percentage between 0.01% and 100% (up to 2 decimal places)."
        );
        return;
      }
      const parsed = Number.parseFloat(cleanedPct);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100) {
        setError("Percentage must be greater than 0 and at most 100.");
        return;
      }
      resolvedValue = parsed;
    }

    setSubmitting(true);
    try {
      const created = await createSplitRule(token, {
        name: cleanName,
        destination_type: destinationType,
        destination_id: destinationId,
        method,
        value: resolvedValue,
        priority,
      });

      if (!kycApproved) {
        onCreated(
          created,
          false,
          `Draft rule "${created.rule.name}" saved! Complete KYC verification to activate automatic splits.`
        );
        return;
      }

      try {
        const activated = await activateSplitRule(token, created.rule.id);
        onCreated(activated, true);
      } catch (activateErr) {
        const fallbackMsg =
          activateErr instanceof ApiError
            ? `Rule "${created.rule.name}" was saved as a draft: ${activateErr.message}`
            : `Rule "${created.rule.name}" was saved as a draft.`;
        onCreated(created, false, fallbackMsg);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to create split rule right now."
      );
    } finally {
      setSubmitting(false);
    }
  }

  const destinationOptions =
    destinationType === "wallet" ? wallets : beneficiaries;
  const duplicateForSelection = findRuleForDestination(
    destinationType,
    destinationId
  );

  return (
    <DestinationModalShell
      open={open}
      title="Create Split Rule"
      subtitle="Configure automatic distribution of incoming funds"
      closeLabel="Close Create Split Rule modal"
      busy={submitting}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        {error && (
          <div
            role="alert"
            className="rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-[13px] text-[#991B1B]"
          >
            {error}
          </div>
        )}

        {/* Row 1: Rule Name * + Priority */}
        <div className="grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2">
          <div>
            <label
              htmlFor="modal-rule-name"
              className="mb-2 block text-[13.5px] font-medium text-[#344054]"
            >
              Rule Name <span className="text-[#344054]">*</span>
            </label>
            <input
              ref={nameInputRef}
              id="modal-rule-name"
              type="text"
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g Payment for gbese"
              disabled={submitting}
              className="h-[46px] w-full rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] transition-colors focus:border-[#249AF3] focus:outline-none disabled:bg-[#F9FAFB]"
            />
          </div>

          <div>
            <label
              htmlFor="modal-rule-priority"
              className="mb-2 block text-[13.5px] font-medium text-[#344054]"
            >
              Priority
            </label>
            <div className="relative">
              <select
                id="modal-rule-priority"
                value={priority}
                onChange={(e) => setPriority(Number.parseInt(e.target.value, 10))}
                disabled={submitting}
                className="h-[46px] w-full cursor-pointer appearance-none rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] pl-3.5 pr-10 text-[14px] font-medium text-[#101828] transition-colors focus:border-[#249AF3] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F9FAFB]"
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p}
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

        {/* Row 2: Destination Type * */}
        <div>
          <span className="mb-2 block text-[13.5px] font-medium text-[#344054]">
            Destination Type <span className="text-[#344054]">*</span>
          </span>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {/* Move to Wallet */}
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSwitchDestinationType("wallet")}
              className={[
                "flex cursor-pointer items-center justify-between gap-3 rounded-[14px] p-3.5 text-left transition-all disabled:opacity-60",
                destinationType === "wallet"
                  ? "border-[1.5px] border-[#101828] bg-[#FFFFFF]"
                  : "border border-[#EAECF0] bg-[#FFFFFF] hover:border-[#D0D5DD]",
              ].join(" ")}
            >
              <div className="flex min-w-0 items-center gap-3">
                <span
                  className={[
                    "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px]",
                    destinationType === "wallet"
                      ? "bg-[#F2F4F7] text-[#101828]"
                      : "bg-[#F2F4F7] text-[#667085]",
                  ].join(" ")}
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path d="M9.5 3h5l1 2.5H8.5L9.5 3zm-4 5.5A3.5 3.5 0 0 1 9 5h6a3.5 3.5 0 0 1 3.5 3.5c0 .9-.3 1.7-.9 2.3l2.1 2.7c.8 1 .3 2.5-.9 2.8a28 28 0 0 1-13.6 0c-1.2-.3-1.7-1.8-.9-2.8l2.1-2.7c-.6-.6-.9-1.4-.9-2.3zM12 11a1 1 0 0 0-1 1v.3c-.6.2-1 .7-1 1.3 0 .8.7 1.3 1.5 1.5l1 .2c.3.1.5.2.5.4 0 .2-.3.4-.7.4-.5 0-.9-.2-1.2-.4l-.7 1.1c.4.3 1 .5 1.6.6v.4h1v-.4c.7-.2 1.2-.7 1.2-1.4 0-.8-.6-1.3-1.5-1.5l-1-.2c-.4-.1-.5-.2-.5-.4s.2-.3.6-.3c.4 0 .8.1 1 .3l.7-1c-.4-.3-.8-.4-1.3-.5V12a1 1 0 0 0-1-1z" />
                  </svg>
                </span>
                <div className="min-w-0">
                  <p className="m-0 text-[13.5px] font-semibold text-[#101828]">
                    Move to Wallet
                  </p>
                  <p className="m-0 mt-0.5 truncate text-[11.5px] text-[#667085]">
                    Internal budget, savings acc...
                  </p>
                </div>
              </div>

              <span
                aria-hidden="true"
                className={[
                  "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                  destinationType === "wallet"
                    ? "border-[2px] border-[#101828]"
                    : "border border-[#D0D5DD]",
                ].join(" ")}
              >
                {destinationType === "wallet" && (
                  <span className="h-2.5 w-2.5 rounded-full bg-[#101828]" />
                )}
              </span>
            </button>

            {/* Send to Beneficiary */}
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSwitchDestinationType("beneficiary")}
              className={[
                "flex cursor-pointer items-center justify-between gap-3 rounded-[14px] p-3.5 text-left transition-all disabled:opacity-60",
                destinationType === "beneficiary"
                  ? "border-[1.5px] border-[#101828] bg-[#FFFFFF]"
                  : "border border-[#EAECF0] bg-[#FFFFFF] hover:border-[#D0D5DD]",
              ].join(" ")}
            >
              <div className="flex min-w-0 items-center gap-3">
                <span
                  className={[
                    "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px]",
                    destinationType === "beneficiary"
                      ? "bg-[#F2F4F7] text-[#101828]"
                      : "bg-[#F2F4F7] text-[#667085]",
                  ].join(" ")}
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                    <circle cx="9" cy="7" r="4" />
                    <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                  </svg>
                </span>
                <div className="min-w-0">
                  <p className="m-0 text-[13.5px] font-semibold text-[#101828]">
                    Send to Beneficiary
                  </p>
                  <p className="m-0 mt-0.5 truncate text-[11.5px] text-[#667085]">
                    External bank payout
                  </p>
                </div>
              </div>

              <span
                aria-hidden="true"
                className={[
                  "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                  destinationType === "beneficiary"
                    ? "border-[2px] border-[#101828]"
                    : "border border-[#D0D5DD]",
                ].join(" ")}
              >
                {destinationType === "beneficiary" && (
                  <span className="h-2.5 w-2.5 rounded-full bg-[#101828]" />
                )}
              </span>
            </button>
          </div>
        </div>

        {/* Row 3: Select Wallet * / Select Beneficiary * */}
        <div>
          <label
            htmlFor="modal-rule-destination"
            className="mb-2 block text-[13.5px] font-medium text-[#344054]"
          >
            {destinationType === "wallet"
              ? "Select Wallet *"
              : "Select Beneficiary *"}
          </label>

          {loadingDestinations ? (
            <div className="h-[46px] animate-pulse rounded-[12px] bg-[#F2F4F7]" />
          ) : destinationOptions.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-dashed border-[#D0D5DD] bg-[#F9FAFB] px-4 py-3 text-[13px] text-[#475467]">
              <span>
                No {destinationType === "wallet" ? "wallets" : "beneficiaries"}{" "}
                found yet.
              </span>
              <Link
                to={
                  destinationType === "wallet"
                    ? "/wallets/new"
                    : "/beneficiaries/new"
                }
                className="font-semibold text-[#249AF3] no-underline hover:underline"
              >
                +{" "}
                {destinationType === "wallet"
                  ? "Create Wallet"
                  : "Add Beneficiary"}
              </Link>
            </div>
          ) : (
            <div className="relative">
              <select
                id="modal-rule-destination"
                value={destinationId}
                onChange={(e) => {
                  setDestinationId(e.target.value);
                  setError(null);
                }}
                disabled={submitting}
                className="h-[46px] w-full cursor-pointer appearance-none rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] pl-3.5 pr-10 text-[14px] text-[#344054] transition-colors focus:border-[#249AF3] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F9FAFB]"
              >
                {destinationOptions.map((dest) => {
                  const taken = findRuleForDestination(destinationType, dest.id);
                  const baseLabel =
                    "available_balance_kobo" in dest
                      ? `${dest.name} (current bal: ${dest.formatted_available_balance})`
                      : `${dest.name} (${dest.bank_name} • ${dest.account_number_masked})`;
                  return (
                    <option key={dest.id} value={dest.id}>
                      {taken ? `${baseLabel} — Has existing rule` : baseLabel}
                    </option>
                  );
                })}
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
          )}

          {duplicateForSelection && (
            <p className="mt-2 mb-0 text-[12.5px] font-medium text-[#B42318]">
              "{duplicateForSelection.destination.name}" already has a rule (
              <Link
                to={`/split-rules/${duplicateForSelection.id}/edit`}
                className="underline text-[#B42318]"
              >
                edit "{duplicateForSelection.name}"
              </Link>
              ).
            </p>
          )}
        </div>

        {/* Row 4: Allocation Method & Value * */}
        <div>
          <label
            htmlFor="modal-rule-allocation"
            className="mb-2 block text-[13.5px] font-medium text-[#344054]"
          >
            Allocation Method &amp; Value <span className="text-[#344054]">*</span>
          </label>

          <div
            role="tablist"
            aria-label="Allocation method"
            className="mb-3 inline-flex items-center rounded-[10px] border border-[#EAECF0] bg-[#FAFAFB] p-[3px]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={method === "fixed"}
              disabled={submitting}
              onClick={() => {
                setMethod("fixed");
                setAllocationInput("");
                setError(null);
              }}
              className={[
                "cursor-pointer rounded-[7px] px-3 py-1.5 text-[12.5px] whitespace-nowrap transition-all",
                method === "fixed"
                  ? "border border-[#EAECF0] bg-[#FFFFFF] font-medium text-[#101828] shadow-[0_1px_2px_rgba(16,24,40,0.06)]"
                  : "border border-transparent bg-transparent text-[#667085] hover:text-[#101828]",
              ].join(" ")}
            >
              Fix Amount (₦)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={method === "percentage"}
              disabled={submitting}
              onClick={() => {
                setMethod("percentage");
                setAllocationInput("");
                setError(null);
              }}
              className={[
                "cursor-pointer rounded-[7px] px-3 py-1.5 text-[12.5px] whitespace-nowrap transition-all",
                method === "percentage"
                  ? "border border-[#EAECF0] bg-[#FFFFFF] font-medium text-[#101828] shadow-[0_1px_2px_rgba(16,24,40,0.06)]"
                  : "border border-transparent bg-transparent text-[#667085] hover:text-[#101828]",
              ].join(" ")}
            >
              Percentage (%)
            </button>
          </div>

          <input
            id="modal-rule-allocation"
            type="text"
            inputMode="decimal"
            value={allocationInput}
            onChange={(e) => setAllocationInput(e.target.value)}
            placeholder={method === "fixed" ? "e.g ₦30,000" : "e.g 15%"}
            disabled={submitting}
            className="h-[46px] w-full rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] transition-colors focus:border-[#249AF3] focus:outline-none disabled:bg-[#F9FAFB]"
          />
        </div>

        {/* Full-Width Primary CTA */}
        <div className="mt-6 border-t border-[#F2F4F7] pt-5">
          <button
            type="submit"
            disabled={submitting || Boolean(duplicateForSelection)}
            className="inline-flex h-[48px] w-full cursor-pointer items-center justify-center rounded-[12px] border-0 bg-[#249AF3] px-5 text-[14.5px] font-medium text-[#FFFFFF] shadow-xs transition-colors hover:bg-[#198CE6] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? "Activating Split Rule..." : "Activate Split Rule"}
          </button>
        </div>
      </form>
    </DestinationModalShell>
  );
}
