import type { WalletCategory } from "../api/wallets";

/** Parse an optional Naira string (e.g. "₦1,500,000" or "150,000.50") to exact integer kobo without float drift. */
export function parseOptionalNairaToKobo(raw: string): {
  kobo: number | null;
  error: string | null;
} {
  const cleaned = raw.replace(/[₦,\s]/g, "").trim();
  if (!cleaned) {
    return { kobo: null, error: null };
  }

  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return {
      kobo: null,
      error: "Enter a valid positive amount in Naira (up to 2 decimal places).",
    };
  }

  const [wholePart, fracPart = ""] = cleaned.split(".");
  const naira = Number.parseInt(wholePart, 10);
  const koboPart = Number.parseInt(fracPart.padEnd(2, "0"), 10);
  const totalKobo = naira * 100 + koboPart;

  if (!Number.isSafeInteger(totalKobo) || totalKobo <= 0) {
    return { kobo: null, error: "Target amount must be greater than ₦0." };
  }

  return { kobo: totalKobo, error: null };
}

/** Format integer kobo cleanly back to editable Naira input string (e.g. "250000" or "250000.50"). */
export function formatKoboForInput(kobo: number | null): string {
  if (kobo === null) return "";
  const whole = Math.floor(kobo / 100);
  const frac = kobo % 100;
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, "0")}`;
}

export interface WalletCategoryVisual {
  badgeBg: string;
  softGradient: string;
  pillClass: string;
  glyph: string;
}

export const WALLET_CATEGORY_STYLE: Record<WalletCategory, WalletCategoryVisual> = {
  Savings: {
    badgeBg: "bg-[#249AF3]",
    softGradient: "from-[#F0F9FF] via-[#F7FBFF] to-[#FFFFFF]",
    pillClass: "bg-[#E0F2FE] text-[#0369A1]",
    glyph: "₦",
  },
  Emergency: {
    badgeBg: "bg-[#12B76A]",
    softGradient: "from-[#ECFDF3] via-[#F6FEF9] to-[#FFFFFF]",
    pillClass: "bg-[#ECFDF3] text-[#067647]",
    glyph: "+",
  },
  Rent: {
    badgeBg: "bg-[#F04438]",
    softGradient: "from-[#FEF3F2] via-[#FFF8F7] to-[#FFFFFF]",
    pillClass: "bg-[#FEF2F2] text-[#B42318]",
    glyph: "R",
  },
  Bills: {
    badgeBg: "bg-[#F79009]",
    softGradient: "from-[#FFFAEB] via-[#FFFDF5] to-[#FFFFFF]",
    pillClass: "bg-[#FFFAEB] text-[#B54708]",
    glyph: "B",
  },
  Education: {
    badgeBg: "bg-[#6172F3]",
    softGradient: "from-[#EEF4FF] via-[#F7FAFF] to-[#FFFFFF]",
    pillClass: "bg-[#EEF4FF] text-[#3538CD]",
    glyph: "E",
  },
  Travel: {
    badgeBg: "bg-[#06AED4]",
    softGradient: "from-[#ECFDFF] via-[#F6FEFF] to-[#FFFFFF]",
    pillClass: "bg-[#ECFDFF] text-[#0E7090]",
    glyph: "T",
  },
  Investment: {
    badgeBg: "bg-[#7A5AF8]",
    softGradient: "from-[#F4F3FF] via-[#F9F8FF] to-[#FFFFFF]",
    pillClass: "bg-[#F4F3FF] text-[#5925DC]",
    glyph: "↗",
  },
  Other: {
    badgeBg: "bg-[#475467]",
    softGradient: "from-[#F2F4F7] via-[#F9FAFB] to-[#FFFFFF]",
    pillClass: "bg-[#F2F4F7] text-[#344054]",
    glyph: "•",
  },
};
