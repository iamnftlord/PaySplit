import { useMemo, useState } from "react";
import type { MonthlyCashFlowBucket } from "../../api/reporting";
import type { IncomingPaymentRead } from "../../api/salary";

export interface CashFlowPoint {
  key: string;
  label: string;
  fullDateLabel: string;
  inflowKobo: number;
  outflowKobo: number;
}

interface CashFlowChartProps {
  availableBalanceKobo: number;
  incomingPayments: IncomingPaymentRead[];
  monthlyCashflow?: MonthlyCashFlowBucket[];
  hideBalances?: boolean;
}

function formatCompactNaira(kobo: number): string {
  const naira = Math.round(Math.abs(kobo) / 100);
  const sign = kobo < 0 ? "-" : "";
  if (naira >= 1_000_000) {
    const m = naira / 1_000_000;
    return `${sign}₦${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (naira >= 1_000) {
    const k = naira / 1_000;
    return `${sign}₦${Number.isInteger(k) ? k : k.toFixed(0)}k`;
  }
  return `${sign}₦${naira.toLocaleString("en-NG")}`;
}

function formatFullNaira(kobo: number): string {
  const abs = Math.abs(kobo);
  const sign = kobo < 0 ? "-" : "";
  const naira = Math.floor(abs / 100);
  const rem = abs % 100;
  if (rem === 0) {
    return `${sign}₦${naira.toLocaleString("en-NG")}`;
  }
  return `${sign}₦${naira.toLocaleString("en-NG")}.${String(rem).padStart(2, "0")}`;
}

export function CashFlowChart({
  availableBalanceKobo,
  incomingPayments,
  monthlyCashflow,
  hideBalances = false,
}: CashFlowChartProps) {
  const [rangeMode, setRangeMode] = useState<"9m" | "6m">("9m");

  const points = useMemo<CashFlowPoint[]>(() => {
    const monthsCount = rangeMode === "9m" ? 9 : 6;
    if (monthlyCashflow && monthlyCashflow.length > 0) {
      return monthlyCashflow.slice(-monthsCount).map((bucket) => ({
        key: bucket.month_key,
        label: bucket.label,
        fullDateLabel: bucket.full_date_label,
        inflowKobo: bucket.salary_received_kobo,
        outflowKobo: bucket.beneficiaries_transferred_kobo,
      }));
    }

    const now = new Date();
    const monthBuckets: CashFlowPoint[] = [];

    for (let i = monthsCount - 1; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 25);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const shortMonth = d.toLocaleDateString("en-NG", { month: "short" });
      const label = `${shortMonth} 25`;
      const fullDateLabel = d.toLocaleDateString("en-NG", {
        month: "long",
        day: "numeric",
        year: "numeric",
      });
      monthBuckets.push({
        key: `${yyyy}-${mm}`,
        label,
        fullDateLabel,
        inflowKobo: 0,
        outflowKobo: 0,
      });
    }

    for (const payment of incomingPayments) {
      if (payment.status !== "confirmed") continue;
      const occurred = new Date(payment.occurred_at);
      if (Number.isNaN(occurred.getTime())) continue;
      const key = `${occurred.getFullYear()}-${String(
        occurred.getMonth() + 1
      ).padStart(2, "0")}`;
      const bucket = monthBuckets.find((b) => b.key === key);
      if (bucket) {
        bucket.inflowKobo += payment.amount_kobo;
      }
    }

    return monthBuckets;
  }, [incomingPayments, monthlyCashflow, rangeMode]);

  const defaultActiveIdx = useMemo(() => {
    for (let i = points.length - 1; i >= 0; i -= 1) {
      if (points[i].inflowKobo > 0 || points[i].outflowKobo > 0) {
        return i;
      }
    }
    return Math.max(0, points.length - 1);
  }, [points]);

  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const activeIdx = hoveredIdx ?? defaultActiveIdx;
  const activePoint = points[activeIdx] ?? points[points.length - 1];

  const totalConfirmedKobo = useMemo(
    () => points.reduce((sum, p) => sum + p.inflowKobo, 0),
    [points]
  );

  const displayHeadlineKobo =
    totalConfirmedKobo > 0 ? totalConfirmedKobo : availableBalanceKobo;

  const maxAbsKobo = useMemo(() => {
    const dataMax = points.reduce(
      (max, p) => Math.max(max, p.inflowKobo, p.outflowKobo),
      0
    );
    return Math.max(dataMax, 100_000_00);
  }, [points]);

  // SVG coordinate system
  const width = 660;
  const height = 276;
  const padLeft = 56;
  const padRight = 18;
  const padTop = 20;
  const padBottom = 34;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;
  const midY = padTop + chartH / 2;
  const maxHalfBarH = chartH / 2 - 8;

  const tickRatios = [0.9, 0.6, 0.3, 0, -0.3, -0.6, -0.9];
  const stepX = chartW / Math.max(points.length, 1);
  const barWidth = Math.min(44, Math.max(24, stepX * 0.62));

  return (
    <section
      aria-labelledby="cashflow-heading"
      className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-5 shadow-xs sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2
            id="cashflow-heading"
            className="m-0 text-[15px] font-medium text-[#101828]"
          >
            Salary Allocation &amp; Split Cash Flow
          </h2>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-2.5">
            <span className="text-[24px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums sm:text-[26px]">
              {hideBalances ? "••••••••" : formatFullNaira(displayHeadlineKobo)}
            </span>
            <span className="text-[12px] font-medium text-[#12B76A]">
              {totalConfirmedKobo > 0 ? "Confirmed inflow" : "+0%"}{" "}
              <span className="font-normal text-[#667085]">from last month</span>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <div className="flex items-center gap-4 text-[12.5px] font-medium text-[#475467]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#249AF3]" />
              Wallets
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#101828]" />
              Beneficiaries
            </span>
          </div>

          <button
            type="button"
            onClick={() => setRangeMode((prev) => (prev === "9m" ? "6m" : "9m"))}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] px-3 text-[12px] font-medium text-[#344054] transition-colors hover:bg-[#F9FAFB]"
          >
            <span>{rangeMode === "9m" ? "Last 9 Months" : "Last 6 Months"}</span>
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </div>
      </div>

      <div className="relative mt-5 overflow-x-auto">
        <div className="min-w-[460px]">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="h-auto w-full select-none overflow-visible"
            role="img"
            aria-label="Salary allocation and split cash flow chart"
          >
            <defs>
              <linearGradient id="walletsFadeUp" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#249AF3" stopOpacity="0.16" />
                <stop offset="100%" stopColor="#249AF3" stopOpacity="0.01" />
              </linearGradient>
              <linearGradient id="beneficiariesFadeDown" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#101828" stopOpacity="0.01" />
                <stop offset="100%" stopColor="#101828" stopOpacity="0.12" />
              </linearGradient>
            </defs>

            {/* Horizontal guides and Y-axis ticks */}
            {tickRatios.map((ratio) => {
              const y = midY - ratio * maxHalfBarH;
              const valKobo = Math.round(ratio * maxAbsKobo);
              const isZero = ratio === 0;
              return (
                <g key={ratio}>
                  <text
                    x={padLeft - 10}
                    y={y + 4}
                    textAnchor="end"
                    className="fill-[#667085] text-[10.5px] font-medium"
                  >
                    {isZero ? "₦0" : formatCompactNaira(valKobo)}
                  </text>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={width - padRight}
                    y2={y}
                    stroke={isZero ? "#98A2B3" : "#F2F4F7"}
                    strokeWidth={isZero ? "1.2" : "1"}
                    strokeDasharray={isZero ? "4 4" : undefined}
                  />
                </g>
              );
            })}

            {/* Bars & X-axis labels */}
            {points.map((point, idx) => {
              const cx = padLeft + stepX * idx + stepX / 2;
              const x = cx - barWidth / 2;
              const isActive = idx === activeIdx;

              const upRatio = Math.min(1, point.inflowKobo / maxAbsKobo);
              const downRatio = Math.min(1, point.outflowKobo / maxAbsKobo);
              // Give non-active empty bars subtle minimum baseline height matching editorial style when active or populated
              const upH =
                point.inflowKobo > 0
                  ? Math.max(14, upRatio * maxHalfBarH)
                  : isActive
                    ? 18
                    : 0;
              const downH =
                point.outflowKobo > 0
                  ? Math.max(12, downRatio * maxHalfBarH)
                  : isActive
                    ? 12
                    : 0;

              return (
                <g
                  key={point.key}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  onClick={() => setHoveredIdx(idx)}
                  className="cursor-pointer"
                >
                  {/* Vertical subtle gridline */}
                  <line
                    x1={cx}
                    y1={padTop}
                    x2={cx}
                    y2={height - padBottom}
                    stroke={isActive ? "#667085" : "#F2F4F7"}
                    strokeWidth={isActive ? "1.2" : "1"}
                    strokeDasharray="3 3"
                  />

                  {/* Upward bar (Wallets / Inflow) */}
                  {upH > 0 && (
                    <>
                      <path
                        d={`M ${x} ${midY} L ${x} ${midY - upH + 7} Q ${x} ${midY - upH} ${x + 7} ${midY - upH} L ${x + barWidth - 7} ${midY - upH} Q ${x + barWidth} ${midY - upH} ${x + barWidth} ${midY - upH + 7} L ${x + barWidth} ${midY} Z`}
                        fill={isActive ? "#249AF3" : "url(#walletsFadeUp)"}
                      />
                      {!isActive && (
                        <line
                          x1={x + 2}
                          y1={midY - upH}
                          x2={x + barWidth - 2}
                          y2={midY - upH}
                          stroke="#249AF3"
                          strokeWidth="2"
                          strokeLinecap="round"
                        />
                      )}
                    </>
                  )}

                  {/* Downward bar (Beneficiaries / Outflow) */}
                  {downH > 0 && (
                    <>
                      <path
                        d={`M ${x} ${midY} L ${x + barWidth} ${midY} L ${x + barWidth} ${midY + downH - 7} Q ${x + barWidth} ${midY + downH} ${x + barWidth - 7} ${midY + downH} L ${x + 7} ${midY + downH} Q ${x} ${midY + downH} ${x} ${midY + downH - 7} Z`}
                        fill={isActive ? "#101828" : "url(#beneficiariesFadeDown)"}
                      />
                      {!isActive && (
                        <line
                          x1={x + 2}
                          y1={midY + downH}
                          x2={x + barWidth - 2}
                          y2={midY + downH}
                          stroke="#101828"
                          strokeWidth="2"
                          strokeLinecap="round"
                        />
                      )}
                    </>
                  )}

                  {/* Active focal ring at ₦0 baseline */}
                  {isActive && (
                    <circle
                      cx={cx}
                      cy={midY}
                      r="4.5"
                      fill="#FFFFFF"
                      stroke="#249AF3"
                      strokeWidth="2.5"
                    />
                  )}

                  {/* X-axis label */}
                  <text
                    x={cx}
                    y={height - 10}
                    textAnchor="middle"
                    className={[
                      "text-[11px]",
                      isActive
                        ? "fill-[#101828] font-semibold"
                        : "fill-[#667085] font-normal",
                    ].join(" ")}
                  >
                    {point.label}
                  </text>
                </g>
              );
            })}
          </svg>

          {/* Interactive floating tooltip matching screenshot */}
          {activePoint && (
            <div
              className="pointer-events-none absolute top-11 z-10 w-[184px] rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF]/95 px-3.5 py-2.5 shadow-[0_12px_28px_rgba(16,24,40,0.1)] backdrop-blur-xs transition-all duration-150"
              style={{
                left: `clamp(58px, ${Math.min(
                  72,
                  Math.max(10, ((activeIdx + 0.75) / points.length) * 100)
                )}%, calc(100% - 196px))`,
              }}
            >
              <p className="m-0 text-[11px] font-medium text-[#667085]">
                {activePoint.fullDateLabel}
              </p>
              <div className="mt-1.5 flex items-center justify-between text-[12px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#101828]">
                  <span className="h-2 w-2 rounded-full bg-[#249AF3]" />
                  {hideBalances
                    ? "••••"
                    : `+${formatFullNaira(activePoint.inflowKobo)}`}
                </span>
                <span className="text-[11px] font-medium text-[#12B76A]">
                  Inflow
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between text-[12px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#101828]">
                  <span className="h-2 w-2 rounded-full bg-[#101828]" />
                  {hideBalances
                    ? "••••"
                    : `-${formatFullNaira(activePoint.outflowKobo)}`}
                </span>
                <span className="text-[11px] font-medium text-[#667085]">
                  Payouts
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
