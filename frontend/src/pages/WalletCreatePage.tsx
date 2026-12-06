import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  WALLET_CATEGORIES,
  createWallet,
  type WalletCategory,
} from "../api/wallets";
import { AppTopNav } from "../components/AppTopNav";
import { useAuth } from "../context/AuthContext";
import { WALLET_CATEGORY_STYLE, parseOptionalNairaToKobo } from "../utils/wallet";

type SubmitMode = "save" | "save_and_rule";

export function WalletCreatePage() {
  const navigate = useNavigate();
  const { token } = useAuth();

  const [name, setName] = useState("");
  const [category, setCategory] = useState<WalletCategory>("Savings");
  const [targetNaira, setTargetNaira] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState<SubmitMode | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submitWithMode(mode: SubmitMode) {
    setError(null);
    if (!token) {
      setError("Your session has expired. Please sign in again.");
      return;
    }

    const cleanedName = name.trim();
    if (!cleanedName) {
      setError("Please enter a name for your wallet.");
      return;
    }

    const { kobo: targetKobo, error: targetError } =
      parseOptionalNairaToKobo(targetNaira);
    if (targetError) {
      setError(targetError);
      return;
    }

    setSubmitting(mode);
    try {
      const detail = await createWallet(token, {
        name: cleanedName,
        category,
        target_amount_kobo: targetKobo,
        description: description.trim() || null,
      });

      if (mode === "save_and_rule") {
        navigate(`/wallets/${detail.wallet.id}`, {
          state: {
            createRuleRequested: true,
            notice: `Wallet "${detail.wallet.name}" saved! Automated split-rule configuration opens in Phase 8 — this wallet is ready to be preselected as your destination.`,
          },
        });
      } else {
        navigate("/wallets", {
          state: {
            notice: `Wallet "${detail.wallet.name}" created with ₦0.00 starting balance.`,
          },
        });
      }
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not create wallet right now."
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
      <AppTopNav activeTab="Wallets" />

      <main className="mx-auto max-w-[700px] px-4 py-8 sm:px-8">
        <div className="mb-4 flex items-center gap-2 text-[13px] text-[#667085]">
          <Link to="/wallets" className="text-[#475467] no-underline hover:text-[#101828]">
            Wallets
          </Link>
          <span>/</span>
          <span className="font-medium text-[#101828]">Create Wallet</span>
        </div>

        <section className="rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs sm:p-8">
          <header className="border-b border-[#EAECF0] pb-5">
            <h1 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828]">
              Create a Purpose Wallet
            </h1>
            <p className="mt-1.5 mb-0 text-[13.5px] leading-relaxed text-[#475467]">
              New wallets start at ₦0.00 balance and become immediately available for your salary
              split rules. Goal targets are optional and informational only.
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
            {/* Wallet Name */}
            <div>
              <label
                htmlFor="wallet-name"
                className="block text-[13.5px] font-medium text-[#344054]"
              >
                Wallet Name <span className="text-[#E11D48]">*</span>
              </label>
              <input
                id="wallet-name"
                type="text"
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Emergency Fund, December Rent, Tuition Vault"
                className="mt-1.5 h-[44px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] focus:border-[#249AF3] focus:outline-none"
              />
            </div>

            {/* Category Selector */}
            <div>
              <span className="block text-[13.5px] font-medium text-[#344054]">
                Category <span className="text-[#E11D48]">*</span>
              </span>
              <div
                role="radiogroup"
                aria-label="Wallet category"
                className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-4"
              >
                {WALLET_CATEGORIES.map((item) => {
                  const selected = category === item;
                  const visual = WALLET_CATEGORY_STYLE[item];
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

            {/* Optional Target Amount */}
            <div>
              <label
                htmlFor="wallet-target"
                className="block text-[13.5px] font-medium text-[#344054]"
              >
                Target Amount (₦){" "}
                <span className="font-normal text-[#667085]">(Optional)</span>
              </label>
              <div className="relative mt-1.5">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[14px] font-medium text-[#667085]">
                  ₦
                </span>
                <input
                  id="wallet-target"
                  type="text"
                  inputMode="decimal"
                  value={targetNaira}
                  onChange={(e) => setTargetNaira(e.target.value)}
                  placeholder="e.g., 500000"
                  className="h-[44px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] pl-8 pr-3.5 text-[14px] text-[#101828] tabular-nums placeholder:text-[#98A2B3] focus:border-[#249AF3] focus:outline-none"
                />
              </div>
              <p className="mt-1.5 mb-0 text-[12px] text-[#667085]">
                Leave blank if you don't want a target goal. Setting a target tracks progress
                only and never restricts transfers or split execution.
              </p>
            </div>

            {/* Optional Description */}
            <div>
              <label
                htmlFor="wallet-description"
                className="block text-[13.5px] font-medium text-[#344054]"
              >
                Description <span className="font-normal text-[#667085]">(Optional)</span>
              </label>
              <textarea
                id="wallet-description"
                rows={3}
                maxLength={500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What is this wallet for?"
                className="mt-1.5 w-full resize-y rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 py-2.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] focus:border-[#249AF3] focus:outline-none"
              />
            </div>

            {/* Dual Submit Buttons (FR-09) */}
            <div className="flex flex-col-reverse gap-3 border-t border-[#EAECF0] pt-5 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                disabled={submitting !== null}
                onClick={() => navigate("/wallets")}
                className="inline-flex h-[44px] cursor-pointer items-center justify-center rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[14px] font-medium text-[#344054] transition-colors hover:bg-[#F9FAFB] disabled:opacity-60"
              >
                Cancel
              </button>

              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <button
                  type="submit"
                  disabled={submitting !== null}
                  className="inline-flex h-[44px] cursor-pointer items-center justify-center rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[14px] font-medium text-[#101828] transition-colors hover:bg-[#F9FAFB] disabled:opacity-60"
                >
                  {submitting === "save" ? "Saving..." : "Save Wallet"}
                </button>

                <button
                  type="button"
                  disabled={submitting !== null}
                  onClick={() => void submitWithMode("save_and_rule")}
                  className="inline-flex h-[44px] cursor-pointer items-center justify-center rounded-[12px] border-0 bg-[#249AF3] px-5 text-[14px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3] disabled:opacity-60"
                >
                  {submitting === "save_and_rule"
                    ? "Saving..."
                    : "Save Wallet and Create Split Rule"}
                </button>
              </div>
            </div>
          </form>
        </section>
      </main>
    </div>
  );
}
