import type { BeneficiaryCategory } from "../api/beneficiaries";

export interface BeneficiaryCategoryVisual {
  badgeBg: string;
  pillClass: string;
  glyph: string;
}

export const BENEFICIARY_CATEGORY_STYLE: Record<
  BeneficiaryCategory,
  BeneficiaryCategoryVisual
> = {
  Emergency: {
    badgeBg: "bg-[#F94D2F]",
    pillClass: "bg-[#FEF2F2] text-[#B42318]",
    glyph: "!",
  },
  Family: {
    badgeBg: "bg-[#249AF3]",
    pillClass: "bg-[#E0F2FE] text-[#0369A1]",
    glyph: "F",
  },
  Personal: {
    badgeBg: "bg-[#6172F3]",
    pillClass: "bg-[#EEF4FF] text-[#3538CD]",
    glyph: "P",
  },
  Rent: {
    badgeBg: "bg-[#F04438]",
    pillClass: "bg-[#FEF2F2] text-[#B42318]",
    glyph: "R",
  },
  Utilities: {
    badgeBg: "bg-[#F79009]",
    pillClass: "bg-[#FFFAEB] text-[#B54708]",
    glyph: "U",
  },
  Education: {
    badgeBg: "bg-[#12B76A]",
    pillClass: "bg-[#ECFDF3] text-[#067647]",
    glyph: "E",
  },
  Bills: {
    badgeBg: "bg-[#7A5AF8]",
    pillClass: "bg-[#F4F3FF] text-[#5925DC]",
    glyph: "B",
  },
  Other: {
    badgeBg: "bg-[#475467]",
    pillClass: "bg-[#F2F4F7] text-[#344054]",
    glyph: "•",
  },
};
