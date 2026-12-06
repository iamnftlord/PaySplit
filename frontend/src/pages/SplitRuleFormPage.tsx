import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  fetchBeneficiaries,
  type BeneficiaryRead,
} from "../api/beneficiaries";
import { ApiError } from "../api/client";
import {
  createSplitRule,
  fetchSplitRuleDetail,
  fetchSplitRules,
  updateSplitRule,
  type SplitAllocationMethod,
  type SplitDestinationType,
  type SplitRuleRead,
} from "../api/splitRules";
import { fetchWallets, type WalletRead } from "../api/wallets";
import { AppTopNav } from "../components/AppTopNav";
import { useAuth } from "../context/AuthContext";
import { formatKoboForInput, parseOptionalNairaToKobo } from "../utils/wallet";

interface RuleFormLocationState {
  notice?: string;
}

const PRIORITIES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

export function SplitRuleFormPage() {
  const { ruleId } = useParams<{ ruleId?: string }>();
  const isEditing = Boolean(ruleId);
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { token } = useAuth();

  const initialNotice =
    (location.state as RuleFormLocationState | null)?.notice ?? null;

  const queryDestType = searchParams.get("destinationType");
  const queryDestId = searchParams.get("destinationId") ?? "";

  const [wallets, setWallets] = useState<WalletRead[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<BeneficiaryRead[]>([]);
  const [existingRules, setExistingRules] = useState<SplitRuleRead[]>([]);
  const [loading, setLoading] = useState(true);

  const [name, setName] = useState("");
  const [destinationType, setDestinationType] = useState<SplitDestinationType>(
    queryDestType === "beneficiary" ? "beneficiary" : "wallet"
  );
  const [destinationId, setDestinationId] = useState(queryDestId);
  const [method, setMethod] = useState<SplitAllocationMethod>("percentage");
  const [fixedNaira, setFixedNaira] = useState("");
  const [percentageInput, setPercentageInput] = useState("");
  const [priority, setPriority] = useState<number>(1);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(initialNotice);

  // Load destinations, existing rules (for duplicate check & redirect), and editing rule
  useEffect(() => {
    const controller = new AbortController();
    if (!token) {
      setLoading(false);
      return () => controller.abort();
    }

    setLoading(true);
    Promise.all([
      fetchWallets(token, null, controller.signal),
      fetchBeneficiaries(token, null, controller.signal),
      fetchSplitRules(token, "all", controller.signal),
      ruleId
        ? fetchSplitRuleDetail(token, ruleId, controller.signal)
        : Promise.resolve(null),
    ])
      .then(([walletRes, benRes, rulesRes, editingDetail]) => {
        if (controller.signal.aborted) return;

        setWallets(walletRes.wallets);
        setBeneficiaries(benRes.beneficiaries);
        setExistingRules(rulesRes.rules);

        if (editingDetail) {
          const r = editingDetail.rule;
          setName(r.name);
          setDestinationType(r.destination_type);
          setDestinationId(r.destination_id);
          setMethod(r.method);
          if (r.method === "fixed") {
            setFixedNaira(formatKoboForInput(r.value_kobo ?? r.value));
            setPercentageInput("");
          } else {
            setPercentageInput(String(r.value));
            setFixedNaira("");
          }
          setPriority(r.priority);
        } else {
          // Enforce 8.8: If preselected destination already has a rule, redirect immediately to edit it!
          if (
            queryDestId &&
            (queryDestType === "wallet" || queryDestType === "beneficiary")
          ) {
            const matchedRule = rulesRes.rules.find(
              (item) =>
                item.destination_type === queryDestType &&
                item.destination_id === queryDestId
            );
            if (matchedRule) {
              navigate(`/split-rules/${matchedRule.id}/edit`, {
                replace: true,
                state: {
                  notice:
                    "This destination already has a split rule — redirected to reconfigure it.",
                },
              });
              return;
            }
            setDestinationType(queryDestType);
            setDestinationId(queryDestId);
          } else if (walletRes.wallets.length > 0) {
            const firstAvailable = walletRes.wallets.find(
              (w) =>
                !rulesRes.rules.some(
                  (r) => r.destination_type === "wallet" && r.destination_id === w.id
                )
            );
            setDestinationType("wallet");
            setDestinationId(firstAvailable?.id ?? walletRes.wallets[0].id);
          } else if (benRes.beneficiaries.length > 0) {
            const firstBen = benRes.beneficiaries.find(
              (b) =>
                !rulesRes.rules.some(
                  (r) =>
                    r.destination_type === "beneficiary" && r.destination_id === b.id
                )
            );
            setDestinationType("beneficiary");
            setDestinationId(firstBen?.id ?? benRes.beneficiaries[0].id);
          }
        }
        setError(null);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Unable to load split rule configuration."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [token, ruleId, queryDestType, queryDestId, navigate]);

  function findDuplicateForSelection(
    nextType: SplitDestinationType,
    nextId: string
  ): SplitRuleRead | undefined {
    if (!nextId) return undefined;
    return existingRules.find(
      (r) =>
        r.id !== ruleId &&
        r.destination_type === nextType &&
        r.destination_id === nextId
    );
  }

  function handleDestinationTypeChange(nextType: SplitDestinationType) {
    setDestinationType(nextType);
    setError(null);
    if (nextType === "wallet") {
      const nextWallet =
        wallets.find((w) => !findDuplicateForSelection("wallet", w.id)) ??
        wallets[0];
      setDestinationId(nextWallet?.id ?? "");
    } else {
      const nextBen =
        beneficiaries.find(
          (b) => !findDuplicateForSelection("beneficiary", b.id)
        ) ?? beneficiaries[0];
      setDestinationId(nextBen?.id ?? "");
    }
  }

  function handleDestinationIdChange(nextId: string) {
    setDestinationId(nextId);
    setError(null);

    // 8.8: When selecting a destination that already has a rule during creation, redirect cleanly to edit
    if (!isEditing) {
      const duplicate = findDuplicateForSelection(destinationType, nextId);
      if (duplicate) {
        navigate(`/split-rules/${duplicate.id}/edit`, {
          replace: true,
          state: {
            notice: `"${duplicate.destination.name}" already has a rule — opened its configuration for editing.`,
          },
        });
      }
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
      setError("Please enter a name for this split rule.");
      return;
    }
    if (!destinationId) {
      setError(
        `Please select a ${destinationType} destination before saving this rule.`
      );
      return;
    }

    let resolvedValue: number;
    if (method === "fixed") {
      const { kobo, error: amountError } = parseOptionalNairaToKobo(fixedNaira);
      if (amountError || kobo === null) {
        setError(amountError ?? "Enter a valid positive fixed amount in Naira.");
        return;
      }
      resolvedValue = kobo;
    } else {
      const cleanedPct = percentageInput.trim();
      if (!/^\d+(\.\d{1,2})?$/.test(cleanedPct)) {
        setError(
          "Enter a valid percentage between 0.01 and 100 (up to 2 decimal places)."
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
      if (isEditing && ruleId) {
        const updated = await updateSplitRule(token, ruleId, {
          name: cleanName,
          destination_type: destinationType,
          destination_id: destinationId,
          method,
          value: resolvedValue,
          priority,
        });
        navigate(`/split-rules/${updated.rule.id}`, {
          state: {
            notice: `Updated "${updated.rule.name}". Review its settings below.`,
          },
        });
      } else {
        const created = await createSplitRule(token, {
          name: cleanName,
          destination_type: destinationType,
          destination_id: destinationId,
          method,
          value: resolvedValue,
          priority,
        });
        navigate(`/split-rules/${created.rule.id}`, {
          state: {
            notice: `Draft rule "${created.rule.name}" saved! Review all details and click Activate Rule when ready.`,
          },
        });
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to save split rule configuration."
      );
    } finally {
      setSubmitting(false);
    }
  }

  const destinationOptions = destinationType === "wallet" ? wallets : beneficiaries;
  const duplicateForEdit = isEditing
    ? findDuplicateForSelection(destinationType, destinationId)
    : undefined;

  return (
    <div className="min-h-screen bg-[#F8FAFC] font-sans text-[#101828]">
      <AppTopNav activeTab="Split Rules" />

      <main className="mx-auto max-w-[740px] px-4 py-8 sm:px-8">
        <div className="mb-4 flex items-center gap-2 text-[13px] text-[#667085]">
          <Link
            to="/split-rules"
            className="text-[#475467] no-underline hover:text-[#101828]"
          >
            Split Rules
          </Link>
          <span>/</span>
          <span className="font-medium text-[#101828]">
            {isEditing ? "Edit Split Rule" : "Create Split Rule"}
          </span>
        </div>

        {notice && (
          <div
            role="status"
            className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[#BAE6FD] bg-[#F0F9FF] px-4 py-3 text-[13.5px] text-[#075985]"
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-semibold text-[#026AA2] hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        <section className="rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs sm:p-8">
          <header className="border-b border-[#EAECF0] pb-5">
            <h1 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828]">
              {isEditing ? "Reconfigure Split Rule" : "Create a Split Rule"}
            </h1>
            <p className="mt-1.5 mb-0 text-[13.5px] leading-relaxed text-[#475467]">
              {isEditing
                ? "Update rule amount, percentage, priority, or destination. Saving changes does not trigger a salary distribution."
                : "New rules are saved in Draft status first so you can review them before explicit activation. Nothing executes until activated and salary arrives."}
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

          {loading ? (
            <div className="mt-6 h-[320px] animate-pulse rounded-[16px] bg-[#F9FAFB]" />
          ) : (
            <form onSubmit={handleSubmit} className="mt-6 space-y-5">
              {/* Rule Name */}
              <div>
                <label
                  htmlFor="rule-name"
                  className="block text-[13.5px] font-medium text-[#344054]"
                >
                  Rule Name <span className="text-[#E11D48]">*</span>
                </label>
                <input
                  id="rule-name"
                  type="text"
                  required
                  maxLength={100}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Monthly Rent Reserve, Family Allowance"
                  className="mt-1.5 h-[44px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] focus:border-[#249AF3] focus:outline-none"
                />
              </div>

              {/* Destination Type + Destination Picker */}
              <div className="space-y-3">
                <span className="block text-[13.5px] font-medium text-[#344054]">
                  Destination Type <span className="text-[#E11D48]">*</span>
                </span>
                <div className="grid grid-cols-2 gap-2.5">
                  {(
                    [
                      { key: "wallet", label: "Wallet (Internal Goal)" },
                      { key: "beneficiary", label: "Beneficiary (External Bank)" },
                    ] as const
                  ).map((opt) => {
                    const active = destinationType === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => handleDestinationTypeChange(opt.key)}
                        className={[
                          "h-[44px] cursor-pointer rounded-[12px] border px-3.5 text-[13.5px] font-medium transition-all",
                          active
                            ? "border-[#249AF3] bg-[#F0F9FF] text-[#026AA2] ring-1 ring-[#249AF3]"
                            : "border-[#EAECF0] bg-[#FFFFFF] text-[#344054] hover:border-[#D0D5DD]",
                        ].join(" ")}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                <div>
                  <label
                    htmlFor="rule-destination"
                    className="block text-[13.5px] font-medium text-[#344054]"
                  >
                    Select{" "}
                    {destinationType === "wallet" ? "Wallet" : "Beneficiary"}{" "}
                    <span className="text-[#E11D48]">*</span>
                  </label>

                  {destinationOptions.length === 0 ? (
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-dashed border-[#D0D5DD] bg-[#F9FAFB] px-4 py-3 text-[13px] text-[#475467]">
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
                        + Create{" "}
                        {destinationType === "wallet" ? "Wallet" : "Beneficiary"}
                      </Link>
                    </div>
                  ) : (
                    <select
                      id="rule-destination"
                      value={destinationId}
                      onChange={(e) => handleDestinationIdChange(e.target.value)}
                      className="mt-1.5 h-[44px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3 text-[14px] text-[#101828] focus:border-[#249AF3] focus:outline-none"
                    >
                      {destinationOptions.map((dest) => {
                        const taken = existingRules.find(
                          (r) =>
                            r.id !== ruleId &&
                            r.destination_type === destinationType &&
                            r.destination_id === dest.id
                        );
                        const label =
                          "account_number_masked" in dest
                            ? `${dest.name} — ${dest.bank_name} (${dest.account_number_masked})`
                            : `${dest.name} — ${dest.category}`;
                        return (
                          <option key={dest.id} value={dest.id}>
                            {taken ? `${label} (Already has rule)` : label}
                          </option>
                        );
                      })}
                    </select>
                  )}

                  {duplicateForEdit && (
                    <p className="mt-1.5 mb-0 text-[12.5px] font-medium text-[#B42318]">
                      That destination already belongs to rule "{duplicateForEdit.name}".
                      Each destination supports at most one split rule.
                    </p>
                  )}
                </div>
              </div>

              {/* Allocation Method + Value */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <span className="block text-[13.5px] font-medium text-[#344054]">
                    Allocation Method <span className="text-[#E11D48]">*</span>
                  </span>
                  <div className="mt-1.5 grid grid-cols-2 gap-2">
                    {(
                      [
                        { key: "percentage", label: "Percentage (%)" },
                        { key: "fixed", label: "Fixed (₦)" },
                      ] as const
                    ).map((opt) => {
                      const active = method === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setMethod(opt.key)}
                          className={[
                            "h-[44px] cursor-pointer rounded-[12px] border px-3 text-[13px] font-medium transition-all",
                            active
                              ? "border-[#249AF3] bg-[#F0F9FF] text-[#026AA2] ring-1 ring-[#249AF3]"
                              : "border-[#EAECF0] bg-[#FFFFFF] text-[#344054]",
                          ].join(" ")}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  {method === "fixed" ? (
                    <>
                      <label
                        htmlFor="rule-fixed-amount"
                        className="block text-[13.5px] font-medium text-[#344054]"
                      >
                        Fixed Amount (₦) <span className="text-[#E11D48]">*</span>
                      </label>
                      <div className="relative mt-1.5">
                        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[14px] font-medium text-[#667085]">
                          ₦
                        </span>
                        <input
                          id="rule-fixed-amount"
                          type="text"
                          inputMode="decimal"
                          required
                          value={fixedNaira}
                          onChange={(e) => setFixedNaira(e.target.value)}
                          placeholder="e.g., 50000"
                          className="h-[44px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] pl-8 pr-3.5 text-[14px] text-[#101828] tabular-nums focus:border-[#249AF3] focus:outline-none"
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <label
                        htmlFor="rule-percentage"
                        className="block text-[13.5px] font-medium text-[#344054]"
                      >
                        Salary Percentage (0.01 – 100%){" "}
                        <span className="text-[#E11D48]">*</span>
                      </label>
                      <div className="relative mt-1.5">
                        <input
                          id="rule-percentage"
                          type="text"
                          inputMode="decimal"
                          required
                          value={percentageInput}
                          onChange={(e) => setPercentageInput(e.target.value)}
                          placeholder="e.g., 20 or 12.5"
                          className="h-[44px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] pl-3.5 pr-9 text-[14px] text-[#101828] tabular-nums focus:border-[#249AF3] focus:outline-none"
                        />
                        <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[14px] font-medium text-[#667085]">
                          %
                        </span>
                      </div>
                    </>
                  )}
                </div>
              </div>

              <p className="m-0 rounded-[12px] bg-[#F8FAFC] px-3.5 py-2.5 text-[12.5px] text-[#475467]">
                {method === "percentage"
                  ? "Percentage allocations always calculate against your original confirmed salary amount before earlier rules are deducted."
                  : "Fixed-amount rules execute only if the full requested amount remains available when their priority turn arrives."}
              </p>

              {/* Priority 1-10 */}
              <div>
                <label
                  htmlFor="rule-priority"
                  className="block text-[13.5px] font-medium text-[#344054]"
                >
                  Execution Priority (1 = Highest, 10 = Lowest){" "}
                  <span className="text-[#E11D48]">*</span>
                </label>
                <select
                  id="rule-priority"
                  value={priority}
                  onChange={(e) => setPriority(Number.parseInt(e.target.value, 10))}
                  className="mt-1.5 h-[44px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3 text-[14px] text-[#101828] focus:border-[#249AF3] focus:outline-none"
                >
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      Priority {p}
                      {p === 1 ? " (Highest)" : p === 10 ? " (Lowest)" : ""}
                    </option>
                  ))}
                </select>
                <p className="mt-1.5 mb-0 text-[12px] text-[#667085]">
                  Rules execute in ascending priority order (1 → 10). If two rules share a
                  priority, the earlier-created rule runs first.
                </p>
              </div>

              {/* Submit Buttons */}
              <div className="flex flex-col-reverse gap-3 border-t border-[#EAECF0] pt-5 sm:flex-row sm:items-center sm:justify-between">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    navigate(isEditing && ruleId ? `/split-rules/${ruleId}` : "/split-rules")
                  }
                  className="inline-flex h-[44px] cursor-pointer items-center justify-center rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[14px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={submitting || destinationOptions.length === 0 || Boolean(duplicateForEdit)}
                  className="inline-flex h-[44px] cursor-pointer items-center justify-center rounded-[12px] border-0 bg-[#249AF3] px-5 text-[14px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting
                    ? "Saving..."
                    : isEditing
                      ? "Save Rule Changes"
                      : "Save Draft & Review"}
                </button>
              </div>
            </form>
          )}
        </section>
      </main>
    </div>
  );
}
