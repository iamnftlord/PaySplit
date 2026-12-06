import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { fetchOnboardingStatus } from "../api/profile";
import {
  fetchSalaryAccount,
  provisionSalaryAccount,
  type SalaryAccountRead,
} from "../api/salary";
import { useAuth } from "../context/AuthContext";

interface ProfileOverlayModalProps {
  open: boolean;
  onClose: () => void;
  /** Optional preloaded virtual salary account when opened from DashboardPage */
  preloadedAccount?: SalaryAccountRead | null;
  /** Optional preloaded KYC unlock status when opened from DashboardPage */
  preloadedKycUnlocked?: boolean;
}

function CopySquaresIcon({ copied }: { copied: boolean }) {
  if (copied) {
    return (
      <svg
        width="19"
        height="19"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <polyline points="20 6 9 17 4 12" />
      </svg>
    );
  }

  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="9"
        y="4"
        width="11"
        height="11"
        rx="2.5"
        fill="#16A34A"
      />
      <rect
        x="4"
        y="9"
        width="11"
        height="11"
        rx="2.5"
        fill="#16A34A"
        stroke="#FFFFFF"
        strokeWidth="1.6"
      />
    </svg>
  );
}

function formatBankDisplay(bankName: string | null | undefined): string {
  const clean = bankName?.trim();
  if (!clean) return "PaySplit Mock Bank";
  if (clean.toLowerCase().includes("paysplit")) {
    return clean;
  }
  return `${clean} / PaySplit`;
}

export function ProfileOverlayModal({
  open,
  onClose,
  preloadedAccount,
  preloadedKycUnlocked,
}: ProfileOverlayModalProps) {
  const navigate = useNavigate();
  const { token, user, clearSession } = useAuth();
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const autoProvisionAttemptedRef = useRef(false);

  const [loading, setLoading] = useState(false);
  const [account, setAccount] = useState<SalaryAccountRead | null>(
    preloadedAccount ?? null
  );
  const [kycUnlocked, setKycUnlocked] = useState<boolean>(
    preloadedKycUnlocked ?? false
  );
  const [copied, setCopied] = useState(false);

  // Sync preloaded props when parent updates them
  useEffect(() => {
    if (preloadedAccount !== undefined) {
      setAccount(preloadedAccount);
    }
  }, [preloadedAccount]);

  useEffect(() => {
    if (preloadedKycUnlocked !== undefined) {
      setKycUnlocked(preloadedKycUnlocked);
    }
  }, [preloadedKycUnlocked]);

  // Fetch latest onboarding & salary account status when opened if needed
  useEffect(() => {
    if (!open || !token) return;

    const controller = new AbortController();
    const needsFetch =
      preloadedKycUnlocked === undefined ||
      (preloadedKycUnlocked && preloadedAccount === undefined);

    if (needsFetch) {
      setLoading(true);
    }

    fetchOnboardingStatus(token, controller.signal)
      .then(async (status) => {
        if (controller.signal.aborted) return;
        setKycUnlocked(status.restricted_actions_unlocked);

        if (status.restricted_actions_unlocked) {
          try {
            let detail = await fetchSalaryAccount(token, controller.signal);
            if (!controller.signal.aborted && !detail.account && !autoProvisionAttemptedRef.current) {
              autoProvisionAttemptedRef.current = true;
              detail = await provisionSalaryAccount(token);
            }
            if (!controller.signal.aborted) {
              setAccount(detail.account);
            }
          } catch {
            // Keep previously loaded account if background refresh fails
          }
        } else {
          setAccount(null);
        }
      })
      .catch(() => {
        // Non-fatal: modal still displays user profile identity and navigation actions
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [open, token, preloadedAccount, preloadedKycUnlocked]);

  // Handle Escape key, body scroll lock, and initial close-button focus
  useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusTimer = window.setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 10);

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (!open) return null;

  const firstName = user?.first_name?.trim() || "User";
  const lastName = user?.last_name?.trim() || "";
  const fullName = `${firstName} ${lastName}`.trim();
  const initials = `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase() || "U";

  const tierLabel = kycUnlocked
    ? "Tier 1"
    : user?.profile_completed
      ? "Pending KYC"
      : "Setup Required";

  const hasActiveAccountNumber = Boolean(kycUnlocked && account?.account_number);

  async function handleCopyAccountNumber() {
    if (!account?.account_number) return;
    try {
      await navigator.clipboard.writeText(account.account_number);
      setCopied(true);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = account.account_number;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "absolute";
      textarea.style.left = "-9999px";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
      setCopied(true);
    }
  }

  function handleViewProfile() {
    onClose();
    navigate("/profile-setup");
  }

  function handleLogout() {
    onClose();
    clearSession();
  }

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-[#0B1523]/35 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-overlay-user-name"
      onClick={(event) => {
        if (cardRef.current && !cardRef.current.contains(event.target as Node)) {
          onClose();
        }
      }}
    >
      <div className="mx-auto flex min-h-full max-w-[1200px] items-start justify-end px-4 pt-[70px] pb-6 sm:px-8 sm:pt-[74px]">
        <div
          ref={cardRef}
          className="relative w-full max-w-[380px] origin-top-right overflow-hidden rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF] shadow-[0_24px_60px_rgba(16,24,40,0.22)]"
        >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#EAECF0] px-6 py-5">
          <div className="flex min-w-0 items-center gap-3.5">
            <div className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#0D283A] via-[#133B57] to-[#249AF3] text-[15px] font-semibold tracking-wide text-[#FFFFFF] ring-2 ring-[#F2F4F7]">
              {initials}
            </div>
            <div className="min-w-0">
              <h2
                id="profile-overlay-user-name"
                className="m-0 truncate text-[18px] font-semibold leading-tight tracking-[-0.015em] text-[#101828]"
              >
                {fullName}
              </h2>
              <p className="mt-0.5 mb-0 text-[13.5px] font-normal text-[#667085]">
                {tierLabel}
              </p>
            </div>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close profile overlay"
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent text-[#667085] transition-colors hover:bg-[#F2F4F7] hover:text-[#101828] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#249AF3]"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Account Summary Body */}
        <div className="space-y-4 border-b border-[#EAECF0] px-6 py-5">
          {loading ? (
            <div className="space-y-3 py-1" aria-busy="true" aria-label="Loading account details">
              <div className="h-3.5 w-28 animate-pulse rounded bg-[#F2F4F7]" />
              <div className="h-7 w-48 animate-pulse rounded bg-[#F2F4F7]" />
              <div className="h-3.5 w-24 animate-pulse rounded bg-[#F2F4F7]" />
              <div className="h-4 w-40 animate-pulse rounded bg-[#F2F4F7]" />
            </div>
          ) : (
            <>
              {/* Account Number + Copy Action */}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-normal text-[#667085]">
                    Account Number:
                  </span>
                  {hasActiveAccountNumber && (
                    <div className="flex items-center gap-1.5">
                      {copied && (
                        <span
                          role="status"
                          className="rounded-full bg-[#ECFDF3] px-2 py-0.5 text-[11px] font-medium text-[#067647]"
                        >
                          Copied
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={handleCopyAccountNumber}
                        aria-label="Copy salary account number"
                        title="Copy account number"
                        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[8px] border-0 bg-transparent text-[#16A34A] transition-colors hover:bg-[#ECFDF3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16A34A]"
                      >
                        <CopySquaresIcon copied={copied} />
                      </button>
                    </div>
                  )}
                </div>

                {hasActiveAccountNumber ? (
                  <p className="mt-1 mb-0 text-[25px] font-medium leading-tight tracking-[0.02em] text-[#101828] tabular-nums">
                    {account?.account_number}
                  </p>
                ) : (
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                    <p className="m-0 text-[15px] font-medium text-[#344054]">
                      {kycUnlocked
                        ? account?.status === "failed"
                          ? "Provisioning needs retry"
                          : "Pending provisioning"
                        : "Pending KYC approval"}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        navigate(
                          kycUnlocked
                            ? "/salary-account"
                            : user?.profile_completed
                              ? "/kyc"
                              : "/profile-setup"
                        );
                      }}
                      className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-medium text-[#249AF3] hover:text-[#1A8CE3]"
                    >
                      {kycUnlocked
                        ? "Open Salary Account"
                        : user?.profile_completed
                          ? "Complete KYC"
                          : "Complete Profile"}
                    </button>
                  </div>
                )}
              </div>

              {/* Account Name */}
              <div>
                <p className="m-0 text-[13px] font-normal text-[#667085]">
                  Account Name:
                </p>
                <p className="mt-1 mb-0 text-[15.5px] font-medium text-[#101828]">
                  {account?.account_name || fullName}
                </p>
              </div>

              {/* Bank Name */}
              <div>
                <p className="m-0 text-[13px] font-normal text-[#667085]">
                  Bank Name:
                </p>
                <p className="mt-1 mb-0 text-[15.5px] font-medium text-[#101828]">
                  {kycUnlocked
                    ? formatBankDisplay(account?.bank_name)
                    : "Available once KYC is verified"}
                </p>
              </div>
            </>
          )}
        </div>

        {/* Footer Action Buttons */}
        <div className="grid grid-cols-2 gap-3 px-6 py-5">
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex h-[46px] cursor-pointer items-center justify-center rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[14.5px] font-medium text-[#344054] transition-colors hover:bg-[#F9FAFB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#344054]"
          >
            Log Out
          </button>

          <button
            type="button"
            onClick={handleViewProfile}
            className="inline-flex h-[46px] cursor-pointer items-center justify-center rounded-[12px] border-0 bg-[#249AF3] px-4 text-[14.5px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#249AF3]"
          >
            View Profile
          </button>
        </div>
      </div>
      </div>
    </div>
  );
}
