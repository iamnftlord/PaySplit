interface SalaryPartitionDonutProps {
  remainingKobo: number;
  walletsAllocatedKobo: number;
  beneficiariesAllocatedKobo: number;
  hideBalances?: boolean;
  onSeeRules: () => void;
}

function formatWholeNaira(kobo: number): string {
  const naira = Math.round(kobo / 100);
  return `₦${naira.toLocaleString("en-NG")}`;
}

export function SalaryPartitionDonut({
  remainingKobo,
  walletsAllocatedKobo,
  beneficiariesAllocatedKobo,
  hideBalances = false,
  onSeeRules,
}: SalaryPartitionDonutProps) {
  const totalBaseKobo =
    remainingKobo + walletsAllocatedKobo + beneficiariesAllocatedKobo;

  const walletsPct =
    totalBaseKobo > 0 ? Math.min(1, walletsAllocatedKobo / totalBaseKobo) : 0;
  const beneficiariesPct =
    totalBaseKobo > 0
      ? Math.min(1 - walletsPct, beneficiariesAllocatedKobo / totalBaseKobo)
      : 0;
  const remainingPct =
    totalBaseKobo > 0 ? Math.round((remainingKobo / totalBaseKobo) * 100) : 0;

  // Ring geometry
  const radius = 78;
  const circumference = 2 * Math.PI * radius;

  // Keep a visible minimal accent arc if total > 0, or full clean track when 0
  const walletsArc = walletsPct * circumference;
  const beneficiariesArc = beneficiariesPct * circumference;

  return (
    <section
      aria-labelledby="partition-heading"
      className="flex flex-col justify-between rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-5 shadow-xs sm:p-6"
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          id="partition-heading"
          className="m-0 text-[15px] font-medium text-[#101828]"
        >
          Salary Partition
        </h2>
        <button
          type="button"
          onClick={onSeeRules}
          className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[12.5px] font-medium text-[#249AF3] hover:text-[#1A8CE3]"
        >
          <span>See rules</span>
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </div>

      <div className="relative mx-auto my-5 flex h-[194px] w-[194px] items-center justify-center">
        <svg
          viewBox="0 0 200 200"
          className="h-full w-full -rotate-90"
          role="img"
          aria-label="Salary partition breakdown ring"
        >
          {/* Inner subtle dashed guide circle */}
          <circle
            cx="100"
            cy="100"
            r="60"
            fill="none"
            stroke="#E4E7EC"
            strokeWidth="1.5"
            strokeDasharray="4 4"
          />

          {/* Base ring track */}
          <circle
            cx="100"
            cy="100"
            r={radius}
            fill="none"
            stroke="#EAECF0"
            strokeWidth="12"
          />

          {/* Beneficiaries segment (dark) */}
          {beneficiariesArc > 0 && (
            <circle
              cx="100"
              cy="100"
              r={radius}
              fill="none"
              stroke="#101828"
              strokeWidth="12"
              strokeLinecap="round"
              strokeDasharray={`${Math.max(4, beneficiariesArc - 6)} ${circumference}`}
              strokeDashoffset={0}
            />
          )}

          {/* Wallets segment (PaySplit blue) */}
          {walletsArc > 0 && (
            <circle
              cx="100"
              cy="100"
              r={radius}
              fill="none"
              stroke="#249AF3"
              strokeWidth="12"
              strokeLinecap="round"
              strokeDasharray={`${Math.max(4, walletsArc - 6)} ${circumference}`}
              strokeDashoffset={-(beneficiariesArc + (beneficiariesArc > 0 ? 4 : 0))}
            />
          )}
        </svg>

        <div className="absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
          <span className="text-[11.5px] font-normal text-[#667085]">
            Salary Remaining
          </span>
          <span className="mt-1 text-[20px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums sm:text-[22px]">
            {hideBalances ? "••••••" : formatWholeNaira(remainingKobo)}
          </span>
          <span className="mt-0.5 text-[11.5px] font-medium text-[#12B76A]">
            {remainingPct}% Left
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 pt-1">
        <button
          type="button"
          onClick={onSeeRules}
          className="flex cursor-pointer items-center justify-between border-0 border-l-[3px] border-[#249AF3] bg-transparent py-0.5 pl-3 text-left transition-opacity hover:opacity-80"
        >
          <div>
            <span className="block text-[14.5px] font-semibold text-[#101828] tabular-nums">
              {hideBalances ? "••••" : formatWholeNaira(walletsAllocatedKobo)}
            </span>
            <span className="block text-[11.5px] text-[#667085]">Wallets</span>
          </div>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#667085"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>

        <button
          type="button"
          onClick={onSeeRules}
          className="flex cursor-pointer items-center justify-between border-0 border-l-[3px] border-[#101828] bg-transparent py-0.5 pl-3 text-left transition-opacity hover:opacity-80"
        >
          <div>
            <span className="block text-[14.5px] font-semibold text-[#101828] tabular-nums">
              {hideBalances
                ? "••••"
                : formatWholeNaira(beneficiariesAllocatedKobo)}
            </span>
            <span className="block text-[11.5px] text-[#667085]">
              Beneficiaries
            </span>
          </div>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#667085"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </div>
    </section>
  );
}
