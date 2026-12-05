const RAY_ANGLES = Array.from({ length: 12 }, (_, idx) => idx * 30 + 15);

function createRayPath(
  center: number,
  radius: number,
  angleDeg: number,
  halfWidthDeg: number
): string {
  const startRad = ((angleDeg - halfWidthDeg - 90) * Math.PI) / 180;
  const endRad = ((angleDeg + halfWidthDeg - 90) * Math.PI) / 180;
  const x1 = center + radius * Math.cos(startRad);
  const y1 = center + radius * Math.sin(startRad);
  const x2 = center + radius * Math.cos(endRad);
  const y2 = center + radius * Math.sin(endRad);
  return `M ${center} ${center} L ${x1.toFixed(2)} ${y1.toFixed(2)} L ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
}

interface SuccessBadgeWithRaysProps {
  size?: "md" | "lg";
}

/** Dark-to-blue gradient checkmark badge backed by soft radial sunburst rays. */
export function SuccessBadgeWithRays({ size = "md" }: SuccessBadgeWithRaysProps) {
  const combinedPath = RAY_ANGLES.map((angle) => createRayPath(210, 205, angle, 7.2)).join(
    " "
  );

  const circleClasses =
    size === "lg"
      ? "h-[84px] w-[84px] sm:h-[98px] sm:w-[98px]"
      : "h-[72px] w-[72px] sm:h-[76px] sm:w-[76px]";

  const raysClasses =
    size === "lg"
      ? "h-[320px] w-[320px] sm:h-[380px] sm:w-[380px]"
      : "h-[280px] w-[280px] sm:h-[320px] sm:w-[320px]";

  const iconSize = size === "lg" ? 42 : 34;

  return (
    <div
      className={`relative mx-auto flex items-center justify-center ${circleClasses}`}
    >
      <svg
        viewBox="0 0 420 420"
        aria-hidden="true"
        className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 select-none ${raysClasses}`}
      >
        <defs>
          <radialGradient
            id="paysplit-sunburst-fade"
            gradientUnits="userSpaceOnUse"
            cx="210"
            cy="210"
            r="205"
          >
            <stop offset="0%" stopColor="#E4E7EC" stopOpacity="0.6" />
            <stop offset="45%" stopColor="#E4E7EC" stopOpacity="0.4" />
            <stop offset="78%" stopColor="#F2F4F7" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </radialGradient>
        </defs>
        <path d={combinedPath} fill="url(#paysplit-sunburst-fade)" />
      </svg>

      <div
        className="relative z-10 flex h-full w-full items-center justify-center rounded-full shadow-[0_8px_20px_rgba(14,75,120,0.18)]"
        style={{
          background:
            "linear-gradient(180deg, #040910 0%, #0A375B 46%, #239CF5 100%)",
        }}
      >
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 24 24"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="3.3"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polyline points="5.5 12.5 9.8 16.8 18.5 7.5" />
        </svg>
      </div>
    </div>
  );
}
