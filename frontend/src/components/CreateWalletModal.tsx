import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import {
  WALLET_CATEGORIES,
  createWallet,
  type WalletAccentColor,
  type WalletCategory,
  type WalletDetailResponse,
} from "../api/wallets";
import { parseOptionalNairaToKobo } from "../utils/wallet";
import { DestinationModalShell } from "./DestinationModalShell";

export type CreateWalletSubmitMode = "save" | "save_and_rule";

interface AccentColorOption {
  value: WalletAccentColor;
  label: string;
  dotClass: string;
}

const ACCENT_COLOR_OPTIONS: ReadonlyArray<AccentColorOption> = [
  { value: "green", label: "Green", dotClass: "bg-[#16A34A]" },
  { value: "coral", label: "Orange", dotClass: "bg-[#F94D2F]" },
  { value: "violet", label: "Purple", dotClass: "bg-[#7F1DFF]" },
  { value: "blue", label: "Blue", dotClass: "bg-[#249AF3]" },
];

interface CreateWalletModalProps {
  open: boolean;
  token: string | null;
  onClose: () => void;
  onCreated: (detail: WalletDetailResponse, mode: CreateWalletSubmitMode) => void;
}

export function CreateWalletModal({
  open,
  token,
  onClose,
  onCreated,
}: CreateWalletModalProps) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<WalletCategory>("Emergency");
  const [targetNaira, setTargetNaira] = useState("");
  const [noTargetedAmount, setNoTargetedAmount] = useState(false);
  const [accentColor, setAccentColor] = useState<WalletAccentColor>("green");
  const [colorMenuOpen, setColorMenuOpen] = useState(false);
  const [submitting, setSubmitting] = useState<CreateWalletSubmitMode | null>(null);
  const [error, setError] = useState<string | null>(null);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const colorDropdownRef = useRef<HTMLDivElement | null>(null);

  // Reset form state cleanly every time the modal opens
  useEffect(() => {
    if (!open) return;
    setName("");
    setCategory("Emergency");
    setTargetNaira("");
    setNoTargetedAmount(false);
    setAccentColor("green");
    setColorMenuOpen(false);
    setSubmitting(null);
    setError(null);

    const timer = window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Dismiss Accent Color menu when clicking outside
  useEffect(() => {
    if (!colorMenuOpen) return;
    function handleOutsideClick(event: MouseEvent) {
      if (
        colorDropdownRef.current &&
        !colorDropdownRef.current.contains(event.target as Node)
      ) {
        setColorMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [colorMenuOpen]);

  const handleEscapeOverride = useCallback(() => {
    if (colorMenuOpen) {
      setColorMenuOpen(false);
      return true;
    }
    return false;
  }, [colorMenuOpen]);

  const selectedAccent =
    ACCENT_COLOR_OPTIONS.find((item) => item.value === accentColor) ??
    ACCENT_COLOR_OPTIONS[0];

  async function submitWithMode(mode: CreateWalletSubmitMode) {
    setError(null);
    if (!token) {
      setError("Your session has expired. Please sign in again.");
      return;
    }

    const cleanedName = name.trim();
    if (!cleanedName) {
      setError("Please enter a wallet name.");
      nameInputRef.current?.focus();
      return;
    }

    let targetKobo: number | null = null;
    if (!noTargetedAmount && targetNaira.trim()) {
      const parsed = parseOptionalNairaToKobo(targetNaira);
      if (parsed.error) {
        setError(parsed.error);
        return;
      }
      targetKobo = parsed.kobo;
    }

    setSubmitting(mode);
    try {
      const detail = await createWallet(token, {
        name: cleanedName,
        category,
        accent_color: accentColor,
        target_amount_kobo: targetKobo,
        description: null,
      });
      onCreated(detail, mode);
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
    <DestinationModalShell
      open={open}
      title="Create New Wallet"
      closeLabel="Close Create New Wallet modal"
      busy={submitting !== null}
      onClose={onClose}
      onEscapeOverride={handleEscapeOverride}
    >
      <form onSubmit={handleFormSubmit}>
        {error && (
          <div
            role="alert"
            className="mb-4 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-[13px] text-[#991B1B]"
          >
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-x-5 gap-y-5 sm:grid-cols-2">
          {/* Wallet Name */}
          <div>
            <label
              htmlFor="modal-wallet-name"
              className="mb-2 block text-[13.5px] font-medium text-[#344054]"
            >
              Wallet Name <span className="text-[#344054]">*</span>
            </label>
            <input
              ref={nameInputRef}
              id="modal-wallet-name"
              type="text"
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g Children school fees"
              disabled={submitting !== null}
              className="h-[46px] w-full rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] transition-colors focus:border-[#249AF3] focus:outline-none disabled:bg-[#F9FAFB]"
            />
          </div>

          {/* Select Category */}
          <div>
            <label
              htmlFor="modal-wallet-category"
              className="mb-2 block text-[13.5px] font-medium text-[#344054]"
            >
              Select Category
            </label>
            <div className="relative">
              <select
                id="modal-wallet-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as WalletCategory)}
                disabled={submitting !== null}
                className="h-[46px] w-full cursor-pointer appearance-none rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] pl-3.5 pr-10 text-[14px] font-medium text-[#101828] transition-colors focus:border-[#249AF3] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F9FAFB]"
              >
                {WALLET_CATEGORIES.map((cat) => (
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

          {/* Budget Target Amount (₦) + No Targeted Amount */}
          <div>
            <label
              htmlFor="modal-wallet-target"
              className="mb-2 block text-[13.5px] font-medium text-[#344054]"
            >
              Budget Target Amount (₦)
            </label>
            <input
              id="modal-wallet-target"
              type="text"
              inputMode="decimal"
              value={targetNaira}
              onChange={(e) => setTargetNaira(e.target.value)}
              placeholder="e.g ₦1,500,000"
              disabled={noTargetedAmount || submitting !== null}
              className="h-[46px] w-full rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] transition-colors focus:border-[#249AF3] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F9FAFB] disabled:text-[#98A2B3]"
            />

            <label
              htmlFor="modal-no-target"
              className="mt-3 inline-flex cursor-pointer items-center gap-2.5 text-[13.5px] font-medium text-[#344054] select-none"
            >
              <input
                id="modal-no-target"
                type="checkbox"
                checked={noTargetedAmount}
                disabled={submitting !== null}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setNoTargetedAmount(checked);
                  if (checked) {
                    setTargetNaira("");
                  }
                }}
                className="h-4 w-4 cursor-pointer rounded-[4px] border border-[#D0D5DD] accent-[#249AF3]"
              />
              <span>No Targeted Amount</span>
            </label>
          </div>

          {/* Accent Color */}
          <div ref={colorDropdownRef} className="relative">
            <span
              id="modal-accent-color-label"
              className="mb-2 block text-[13.5px] font-medium text-[#344054]"
            >
              Accent Color
            </span>
            <button
              type="button"
              aria-labelledby="modal-accent-color-label"
              aria-haspopup="listbox"
              aria-expanded={colorMenuOpen}
              disabled={submitting !== null}
              onClick={() => setColorMenuOpen((prev) => !prev)}
              className="flex h-[46px] w-full cursor-pointer items-center justify-between rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 text-left text-[14px] font-medium text-[#101828] transition-colors hover:border-[#D0D5DD] focus:border-[#249AF3] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F9FAFB]"
            >
              <span className="inline-flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className={`inline-block h-6 w-6 rounded-full ${selectedAccent.dotClass}`}
                />
                <span>{selectedAccent.label}</span>
              </span>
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
                className={`transition-transform duration-150 ${
                  colorMenuOpen ? "rotate-180" : ""
                }`}
              >
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>

            {colorMenuOpen && (
              <ul
                role="listbox"
                aria-labelledby="modal-accent-color-label"
                className="absolute left-0 right-0 z-20 mt-1.5 list-none rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] p-1.5 shadow-[0_12px_28px_rgba(16,24,40,0.12)]"
              >
                {ACCENT_COLOR_OPTIONS.map((opt) => {
                  const isSelected = opt.value === accentColor;
                  return (
                    <li key={opt.value} role="option" aria-selected={isSelected}>
                      <button
                        type="button"
                        onClick={() => {
                          setAccentColor(opt.value);
                          setColorMenuOpen(false);
                        }}
                        className={[
                          "flex w-full cursor-pointer items-center justify-between rounded-[8px] px-3 py-2 text-[13.5px] transition-colors",
                          isSelected
                            ? "bg-[#F0F9FF] font-semibold text-[#101828]"
                            : "bg-transparent font-medium text-[#344054] hover:bg-[#F9FAFB]",
                        ].join(" ")}
                      >
                        <span className="inline-flex items-center gap-2.5">
                          <span
                            aria-hidden="true"
                            className={`inline-block h-5 w-5 rounded-full ${opt.dotClass}`}
                          />
                          <span>{opt.label}</span>
                        </span>
                        {isSelected && (
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="#249AF3"
                            strokeWidth="2.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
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
