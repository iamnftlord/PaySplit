import { useEffect, useId, type ReactNode } from "react";

interface DestinationModalShellProps {
  open: boolean;
  title: string;
  subtitle?: string;
  closeLabel: string;
  busy?: boolean;
  onClose: () => void;
  onEscapeOverride?: () => boolean;
  children: ReactNode;
}

export function DestinationModalShell({
  open,
  title,
  subtitle,
  closeLabel,
  busy = false,
  onClose,
  onEscapeOverride,
  children,
}: DestinationModalShellProps) {
  const titleId = useId();
  const fadeGradId = useId();
  const waveGradId = useId();

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (onEscapeOverride?.()) return;
      if (!busy) {
        onClose();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, busy, onClose, onEscapeOverride]);

  if (!open) return null;

  return (
    <div
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-3 backdrop-blur-[2px] sm:p-6"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative max-h-[92vh] w-full max-w-[660px] overflow-y-auto rounded-[24px] border border-[#EAECF0] bg-[#FFFFFF] shadow-[0_24px_64px_rgba(15,23,42,0.22)]"
      >
        {/* Soft abstract ribbon header */}
        <div className="relative overflow-hidden px-5 pt-8 pb-4 sm:px-8 sm:pt-9">
          <svg
            aria-hidden="true"
            viewBox="0 0 660 110"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-x-0 top-0 h-[96px] w-full"
          >
            <defs>
              <linearGradient id={fadeGradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#E6E9EE" stopOpacity="0.9" />
                <stop offset="55%" stopColor="#F2F4F7" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
              </linearGradient>
              <linearGradient id={waveGradId} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#DCE1E8" stopOpacity="0.65" />
                <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
              </linearGradient>
            </defs>
            <rect width="660" height="110" fill={`url(#${fadeGradId})`} />
            <path
              d="M-30,18 C95,-8 190,62 325,38 C465,12 560,-10 695,30 L695,0 L-30,0 Z"
              fill={`url(#${waveGradId})`}
            />
            <path
              d="M-20,68 C110,92 225,22 365,48 C485,70 595,46 690,82 L690,0 L-20,0 Z"
              fill="#FFFFFF"
              fillOpacity="0.42"
            />
          </svg>

          <button
            type="button"
            aria-label={closeLabel}
            disabled={busy}
            onClick={onClose}
            className="absolute top-5 right-5 z-10 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[#667085] transition-colors hover:bg-[#F2F4F7] hover:text-[#101828] disabled:cursor-not-allowed disabled:opacity-50 sm:top-6 sm:right-6"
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
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>

          <h2
            id={titleId}
            className="relative m-0 pr-8 text-center text-[21px] font-semibold tracking-[-0.02em] text-[#101828] sm:pr-0 sm:text-[23px]"
          >
            {title}
          </h2>
          {subtitle && (
            <p className="relative mt-1.5 mb-0 text-center text-[13px] text-[#667085]">
              {subtitle}
            </p>
          )}
        </div>

        <div className="px-5 pt-2 pb-6 sm:px-8 sm:pb-7">{children}</div>
      </div>
    </div>
  );
}
