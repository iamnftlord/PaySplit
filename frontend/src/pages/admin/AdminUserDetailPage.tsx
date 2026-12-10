import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  fetchAdminUserDetail,
  type AdminCustomerDetailResponse,
} from "../../api/admin";
import { ApiError } from "../../api/client";
import { AdminLayout } from "../../components/AdminLayout";
import { useAdminAuth } from "../../context/AdminAuthContext";

type DetailTab = "transactions" | "split" | "wallets" | "beneficiary" | "profile";
type ActivityTypeFilter = "all" | "wallet" | "beneficiary";

const PAGE_SIZE = 10;

const COUNTRY_NAME_MAP: Record<string, string> = {
  NG: "Nigeria",
  GH: "Ghana",
  KE: "Kenya",
  ZA: "South Africa",
  GB: "United Kingdom",
  UK: "United Kingdom",
  US: "United States",
  CA: "Canada",
};

function getCountryLabel(code?: string | null): string {
  if (!code) return "—";
  const upper = code.trim().toUpperCase();
  if (COUNTRY_NAME_MAP[upper]) return COUNTRY_NAME_MAP[upper];
  try {
    const dn = new Intl.DisplayNames(["en"], { type: "region" });
    return dn.of(upper) || upper;
  } catch {
    return upper;
  }
}

function getDayOrdinal(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

function formatIsoDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(0, 10);
}

function formatDateWithTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  const datePart = parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const timePart = parsed
    .toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
    .replace(/\s+/g, "");
  return `${datePart} | ${timePart}`;
}

function formatCompactNaira(formatted: string): string {
  return formatted.endsWith(".00") ? formatted.slice(0, -3) : formatted;
}

function formatKoboAsNgnDecimal(kobo: number): string {
  const naira = kobo / 100;
  return `NGN ${naira.toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function ChevronRightIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

function ChevronLeftIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

function TableSearchIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="text-[#667085]"
    >
      <circle cx="11" cy="11" r="7.5" />
      <path d="M21 21l-4.35-4.35" />
    </svg>
  );
}

function ActivityKindBadge({
  kind,
}: {
  kind: "wallet" | "beneficiary" | "salary";
}) {
  if (kind === "salary") {
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#ECFDF3] text-[#15803D]"
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 2v20" />
          <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
        </svg>
      </span>
    );
  }
  if (kind === "beneficiary") {
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#FEF2F2] text-[#F04438]"
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <line x1="7" y1="17" x2="17" y2="7" />
          <polyline points="7 7 17 7 17 17" />
        </svg>
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#EFF8FF] text-[#249AF3]"
    >
      <svg
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <polyline points="23 4 23 10 17 10" />
        <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
      </svg>
    </span>
  );
}

function formatMaskedPhone(raw?: string | null): string {
  if (!raw) return "Not set";
  const cleaned = raw.trim();
  if (cleaned.length <= 4) return cleaned;
  const digitsOnly = cleaned.replace(/[^\d+]/g, "");
  if (digitsOnly.startsWith("+234") && digitsOnly.length >= 10) {
    return `+234 ${digitsOnly.slice(4, 7)} ••• ${digitsOnly.slice(-4)}`;
  }
  return `${digitsOnly.slice(0, Math.min(4, digitsOnly.length))} ••• ${digitsOnly.slice(-4)}`;
}

function SolidCopyIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M16 1H4a2 2 0 0 0-2 2v14h2V3h12V1zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z" />
    </svg>
  );
}

interface PastelWalletTheme {
  gradientBg: string;
  borderClass: string;
  iconBgClass: string;
}

const WALLET_GREEN_THEME: PastelWalletTheme = {
  gradientBg: "linear-gradient(180deg, #E8FAEE 0%, #FFFFFF 100%)",
  borderClass: "border-[#D1FADF]",
  iconBgClass: "bg-[#16A34A]",
};

const WALLET_CORAL_THEME: PastelWalletTheme = {
  gradientBg: "linear-gradient(180deg, #FFF0EC 0%, #FFFFFF 100%)",
  borderClass: "border-[#FEE4E2]",
  iconBgClass: "bg-[#F94D2F]",
};

const WALLET_VIOLET_THEME: PastelWalletTheme = {
  gradientBg: "linear-gradient(180deg, #F3EEFF 0%, #FFFFFF 100%)",
  borderClass: "border-[#E9D7FE]",
  iconBgClass: "bg-[#7F1DFF]",
};

const WALLET_BLUE_THEME: PastelWalletTheme = {
  gradientBg: "linear-gradient(180deg, #EFF8FF 0%, #FFFFFF 100%)",
  borderClass: "border-[#D1E9FF]",
  iconBgClass: "bg-[#249AF3]",
};

const WALLET_ROTATING_THEMES = [
  WALLET_GREEN_THEME,
  WALLET_CORAL_THEME,
  WALLET_VIOLET_THEME,
] as const;

function resolveAdminWalletTheme(
  accentColor: string | null | undefined,
  category: string,
  index: number
): PastelWalletTheme {
  if (accentColor === "green") return WALLET_GREEN_THEME;
  if (accentColor === "coral") return WALLET_CORAL_THEME;
  if (accentColor === "violet") return WALLET_VIOLET_THEME;
  if (accentColor === "blue") return WALLET_BLUE_THEME;
  if (category === "Travel" || category === "Savings") return WALLET_GREEN_THEME;
  if (category === "Emergency" || category === "Rent") return WALLET_CORAL_THEME;
  if (category === "Investment" || category === "Education") return WALLET_VIOLET_THEME;
  return WALLET_ROTATING_THEMES[index % WALLET_ROTATING_THEMES.length];
}

function WalletCategoryGlyph({ category }: { category: string }) {
  if (category === "Travel") {
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z" />
      </svg>
    );
  }
  if (category === "Emergency" || category === "Rent") {
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="4" />
        <path d="M7 12h2.5l1.5-3 2 6 1.5-3H17" />
      </svg>
    );
  }
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" />
      <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
    </svg>
  );
}

function StripedTargetProgress({
  progressPct,
  hasTarget,
}: {
  progressPct: number;
  hasTarget: boolean;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(progressPct)));
  const fillWidth = hasTarget ? Math.max(clamped > 0 ? 12 : 10, clamped) : 10;

  return (
    <div className="relative flex h-[22px] w-full items-center rounded-full border border-[#E4E7EC] bg-[#F2F4F7]">
      <div
        className="h-full rounded-full transition-all duration-300"
        style={{
          width: `${fillWidth}%`,
          background:
            "repeating-linear-gradient(-45deg, #090D16 0px, #090D16 4px, #1F2633 4px, #1F2633 8px)",
        }}
      />
      <span
        aria-hidden="true"
        className="absolute top-1/2 h-[28px] w-[28px] -translate-y-1/2 rounded-full border border-[#98A2B3] shadow-[0_2px_6px_rgba(16,24,40,0.22)] transition-all duration-300"
        style={{
          left: `calc(${fillWidth}% - ${Math.round((fillWidth / 100) * 28)}px)`,
          background:
            "linear-gradient(135deg, #D0D5DD 0%, #FFFFFF 48%, #98A2B3 100%)",
        }}
      />
    </div>
  );
}

function formatCreatedShortNoComma(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  const month = parsed.toLocaleDateString("en-US", { month: "short" });
  return `${month} ${parsed.getDate()} ${parsed.getFullYear()}`;
}

function formatNextSplitLabel(
  expectedSalaryDay?: number | null,
  linkedRuleStatus?: string | null
): { label: string; muted: boolean } {
  if (linkedRuleStatus && linkedRuleStatus !== "active") {
    return {
      label: linkedRuleStatus === "paused" ? "Paused" : "Inactive",
      muted: true,
    };
  }
  if (!linkedRuleStatus) {
    return { label: "No rule", muted: true };
  }
  if (!expectedSalaryDay || expectedSalaryDay < 1 || expectedSalaryDay > 31) {
    return { label: "On deposit", muted: false };
  }

  const now = new Date();
  let year = now.getFullYear();
  let month = now.getMonth();
  const daysInCurrent = new Date(year, month + 1, 0).getDate();
  const effectiveThisMonth = Math.min(expectedSalaryDay, daysInCurrent);

  if (now.getDate() > effectiveThisMonth) {
    month += 1;
    if (month > 11) {
      month = 0;
      year += 1;
    }
  }
  const daysInTarget = new Date(year, month + 1, 0).getDate();
  const targetDay = Math.min(expectedSalaryDay, daysInTarget);
  const targetDate = new Date(year, month, targetDay);
  const monthLabel = targetDate.toLocaleDateString("en-US", { month: "short" });
  return {
    label: `${monthLabel} ${getDayOrdinal(targetDay)}`,
    muted: false,
  };
}

function InspectEyeIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function TrashOutlineIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </svg>
  );
}

interface UnifiedFinancialActivityRow {
  id: string;
  reference: string;
  destination: string;
  category: string;
  occurredAt: string;
  status: string;
  formattedAmount: string;
  kind: "wallet" | "beneficiary" | "salary";
  linkTo: string | null;
}

export function AdminUserDetailPage() {
  const { userId } = useParams<{ userId: string }>();
  const { token } = useAdminAuth();

  const [detail, setDetail] = useState<AdminCustomerDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<DetailTab>("transactions");
  const [activitySearch, setActivitySearch] = useState("");
  const [activityFilter, setActivityFilter] = useState<ActivityTypeFilter>("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [walletSearch, setWalletSearch] = useState("");
  const [walletFlowFilter, setWalletFlowFilter] = useState<"all" | "money_in" | "money_out">("all");
  const [walletPage, setWalletPage] = useState(1);
  const [selectedWalletRowIds, setSelectedWalletRowIds] = useState<Record<string, boolean>>({});
  const [beneficiarySearch, setBeneficiarySearch] = useState("");
  const [beneficiaryStatusFilter, setBeneficiaryStatusFilter] = useState<"all" | "active" | "paused">("all");
  const [beneficiaryPage, setBeneficiaryPage] = useState(1);
  const [selectedBeneficiaryIds, setSelectedBeneficiaryIds] = useState<Record<string, boolean>>({});
  const [inspectedBeneficiaryId, setInspectedBeneficiaryId] = useState<string | null>(null);
  const [beneficiaryActionNotice, setBeneficiaryActionNotice] = useState<string | null>(null);
  const [accountCopied, setAccountCopied] = useState(false);
  const activitySearchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!token || !userId) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchAdminUserDetail(token, userId, controller.signal)
      .then((res) => setDetail(res))
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError ? err.message : "Unable to load customer details."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [token, userId]);

  const user = detail?.user;

  const activityRows = useMemo<UnifiedFinancialActivityRow[]>(() => {
    if (!detail) return [];

    const walletCategoryMap = new Map<string, string>();
    for (const w of detail.wallets) {
      walletCategoryMap.set(w.id, w.category);
    }
    const beneficiaryCategoryMap = new Map<string, string>();
    for (const b of detail.beneficiaries) {
      beneficiaryCategoryMap.set(b.id, b.category);
    }

    const rows: UnifiedFinancialActivityRow[] = [];

    for (const tx of detail.salary_transactions) {
      rows.push({
        id: `tx-${tx.id}`,
        reference: tx.provider_ref,
        destination: tx.sender_name
          ? `Transfer from ${tx.sender_name}`
          : "Salary Collection Deposit",
        category: "Salary",
        occurredAt: tx.occurred_at,
        status: tx.status,
        formattedAmount: formatCompactNaira(tx.formatted_amount),
        kind: "salary",
        linkTo: `/admin/transactions/${tx.id}`,
      });
    }

    for (const ex of detail.split_executions) {
      for (const item of ex.items) {
        const isWallet = item.destination_type === "wallet";
        const cat = isWallet
          ? walletCategoryMap.get(item.wallet_id ?? "") || "Savings"
          : beneficiaryCategoryMap.get(item.beneficiary_id ?? "") || "Transfer";
        const destLabel = isWallet
          ? item.destination_name.toLowerCase().includes("wallet")
            ? item.destination_name
            : `${item.destination_name} Wallet`
          : `Transfer to ${item.destination_name}`;

        rows.push({
          id: `item-${item.id}`,
          reference: item.transaction_reference || ex.execution_ref,
          destination: destLabel,
          category: cat.charAt(0).toUpperCase() + cat.slice(1),
          occurredAt: item.created_at,
          status: item.status,
          formattedAmount: `-${formatCompactNaira(item.formatted_actual_amount)}`,
          kind: isWallet ? "wallet" : "beneficiary",
          linkTo: ex.source_payment_id
            ? `/admin/transactions/${ex.source_payment_id}`
            : null,
        });
      }
    }

    rows.sort(
      (a, b) =>
        new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()
    );
    return rows;
  }, [detail]);

  const filteredActivities = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    return activityRows.filter((row) => {
      if (activityFilter === "wallet" && row.kind !== "wallet") return false;
      if (activityFilter === "beneficiary" && row.kind !== "beneficiary") return false;
      if (!q) return true;
      return (
        row.reference.toLowerCase().includes(q) ||
        row.destination.toLowerCase().includes(q) ||
        row.category.toLowerCase().includes(q)
      );
    });
  }, [activityRows, activityFilter, activitySearch]);

  const totalPages = Math.max(1, Math.ceil(filteredActivities.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const visibleActivities = filteredActivities.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE
  );

  const pageNumbers = useMemo(() => {
    const nums: number[] = [];
    for (let i = 1; i <= totalPages; i += 1) nums.push(i);
    return nums;
  }, [totalPages]);

  const filteredWalletActivity = useMemo(() => {
    const items = detail?.wallet_activity ?? [];
    const q = walletSearch.trim().toLowerCase();
    return items.filter((item) => {
      if (walletFlowFilter === "money_in" && item.direction !== "credit") return false;
      if (walletFlowFilter === "money_out" && item.direction !== "debit") return false;
      if (!q) return true;
      return (
        item.reference.toLowerCase().includes(q) ||
        item.wallet_name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [detail?.wallet_activity, walletSearch, walletFlowFilter]);

  const walletTotalPages = Math.max(
    1,
    Math.ceil(filteredWalletActivity.length / PAGE_SIZE)
  );
  const safeWalletPage = Math.min(walletPage, walletTotalPages);
  const visibleWalletActivity = filteredWalletActivity.slice(
    (safeWalletPage - 1) * PAGE_SIZE,
    safeWalletPage * PAGE_SIZE
  );
  const walletPageNumbers = useMemo(() => {
    const nums: number[] = [];
    for (let i = 1; i <= walletTotalPages; i += 1) nums.push(i);
    return nums;
  }, [walletTotalPages]);

  const allWalletRowsSelected =
    visibleWalletActivity.length > 0 &&
    visibleWalletActivity.every((r) => Boolean(selectedWalletRowIds[`${r.transaction_id}-${r.wallet_id}`]));

  function toggleAllWalletRows() {
    if (allWalletRowsSelected) {
      setSelectedWalletRowIds({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const r of visibleWalletActivity) {
      next[`${r.transaction_id}-${r.wallet_id}`] = true;
    }
    setSelectedWalletRowIds(next);
  }

  const filteredBeneficiaries = useMemo(() => {
    const items = detail?.beneficiaries ?? [];
    const q = beneficiarySearch.trim().toLowerCase();
    return items.filter((b) => {
      const ruleStatus = b.linked_rule_status?.toLowerCase() ?? "";
      if (beneficiaryStatusFilter === "active" && ruleStatus !== "active") {
        return false;
      }
      if (beneficiaryStatusFilter === "paused" && ruleStatus === "active") {
        return false;
      }
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.bank_name.toLowerCase().includes(q) ||
        b.account_name.toLowerCase().includes(q) ||
        b.category.toLowerCase().includes(q) ||
        b.account_number_masked.toLowerCase().includes(q)
      );
    });
  }, [detail?.beneficiaries, beneficiarySearch, beneficiaryStatusFilter]);

  const beneficiaryTotalPages = Math.max(
    1,
    Math.ceil(filteredBeneficiaries.length / PAGE_SIZE)
  );
  const safeBeneficiaryPage = Math.min(beneficiaryPage, beneficiaryTotalPages);
  const visibleBeneficiaries = filteredBeneficiaries.slice(
    (safeBeneficiaryPage - 1) * PAGE_SIZE,
    safeBeneficiaryPage * PAGE_SIZE
  );
  const beneficiaryPageNumbers = useMemo(() => {
    const nums: number[] = [];
    for (let i = 1; i <= beneficiaryTotalPages; i += 1) nums.push(i);
    return nums;
  }, [beneficiaryTotalPages]);

  const allBeneficiariesSelected =
    visibleBeneficiaries.length > 0 &&
    visibleBeneficiaries.every((b) => Boolean(selectedBeneficiaryIds[b.id]));

  function toggleAllBeneficiaries() {
    if (allBeneficiariesSelected) {
      setSelectedBeneficiaryIds({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const b of visibleBeneficiaries) next[b.id] = true;
    setSelectedBeneficiaryIds(next);
  }

  const inspectedBeneficiary = useMemo(
    () =>
      detail?.beneficiaries.find((b) => b.id === inspectedBeneficiaryId) ?? null,
    [detail?.beneficiaries, inspectedBeneficiaryId]
  );

  const allVisibleSelected =
    visibleActivities.length > 0 &&
    visibleActivities.every((r) => Boolean(selectedIds[r.id]));

  function toggleAllVisible() {
    if (allVisibleSelected) {
      setSelectedIds({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const r of visibleActivities) next[r.id] = true;
    setSelectedIds(next);
  }

  const cumulativeWalletKobo = useMemo(
    () =>
      detail?.wallets.reduce((sum, w) => sum + w.available_balance_kobo, 0) ?? 0,
    [detail]
  );

  const uniqueBeneficiaryCategories = useMemo(
    () =>
      new Set((detail?.beneficiaries ?? []).map((b) => b.category.toLowerCase())).size,
    [detail]
  );

  const activeRuleCount = useMemo(
    () =>
      (detail?.split_rules ?? []).filter(
        (r) => !r.is_deleted && r.status === "active"
      ).length,
    [detail]
  );

  const fullName = user ? `${user.first_name} ${user.last_name}`.trim() : "Customer";
  const initials = user
    ? `${user.first_name[0] ?? ""}${user.last_name[0] ?? ""}`.toUpperCase()
    : "U";

  return (
    <AdminLayout
      title={fullName}
      hidePageHeader
      onHeaderSearchClick={() => {
        setActiveTab("transactions");
        setTimeout(() => activitySearchRef.current?.focus(), 0);
      }}
    >
      {/* Page Title & Breadcrumb */}
      <div className="mb-5">
        <h1 className="m-0 text-[24px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[26px]">
          Users
        </h1>
        <nav aria-label="Breadcrumb" className="mt-1 flex flex-wrap items-center text-[13px]">
          <Link
            to="/admin"
            className="font-medium text-[#249AF3] no-underline hover:text-[#1A8CE3]"
          >
            Dashboard
          </Link>
          <span aria-hidden="true" className="mx-1.5 text-[#98A2B3]">
            /
          </span>
          <Link
            to="/admin/users"
            className="font-medium text-[#249AF3] no-underline hover:text-[#1A8CE3]"
          >
            Manage Users
          </Link>
          <span aria-hidden="true" className="mx-1.5 text-[#98A2B3]">
            /
          </span>
          <span className="text-[#667085]">{fullName}</span>
        </nav>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-5 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] font-medium text-[#B91C1C]"
        >
          {error}
        </div>
      )}

      {loading || !detail || !user ? (
        <div className="space-y-4">
          <div className="h-[104px] animate-pulse rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF]" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((slot) => (
              <div
                key={slot}
                className="h-[130px] animate-pulse rounded-[14px] border border-[#E6F1FC] bg-[#F4FAFF]/60"
              />
            ))}
          </div>
          <div className="h-[380px] animate-pulse rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF]" />
        </div>
      ) : (
        <div>
          {/* User Hero Header Card */}
          <section
            aria-label="Employee profile header"
            className="flex flex-col gap-4 rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.03)] sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-center gap-4">
              {detail.profile_photo_data_url ? (
                <img
                  src={detail.profile_photo_data_url}
                  alt={fullName}
                  className="h-14 w-14 shrink-0 rounded-full border border-[#EAECF0] object-cover"
                />
              ) : (
                <div className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[#101828] text-[18px] font-semibold text-[#FFFFFF]">
                  {initials}
                </div>
              )}

              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="m-0 text-[18px] font-semibold tracking-[-0.015em] text-[#101828] sm:text-[20px]">
                    {fullName}
                  </h2>
                  {user.is_verified ? (
                    <span className="inline-flex items-center rounded-full border border-[#ABEFC6] bg-[#ECFDF3] px-2.5 py-0.5 text-[11px] font-medium text-[#067647]">
                      Verified
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full border border-[#FEDF89] bg-[#FFFAEB] px-2.5 py-0.5 text-[11px] font-medium text-[#B54708]">
                      Pending Verification
                    </span>
                  )}
                </div>

                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
                  <span className="text-[#667085]">{user.email}</span>
                  <span className="text-[#667085]">
                    Country:{" "}
                    <span className="text-[#101828]">
                      {getCountryLabel(detail.country ?? user.country)}
                    </span>
                  </span>
                  <span className="text-[#667085]">
                    Joined:{" "}
                    <span className="text-[#101828]">
                      {formatIsoDate(user.created_at)}
                    </span>
                  </span>
                </div>
              </div>
            </div>

            {user.payin_eligible && (
              <Link
                to={`/admin/pay-in?userId=${user.id}`}
                className="inline-flex h-9 shrink-0 items-center justify-center rounded-[10px] bg-[#249AF3] px-4 text-[13px] font-medium text-[#FFFFFF] no-underline transition-colors hover:bg-[#1A8CE3]"
              >
                Pay salary
              </Link>
            )}
          </section>

          {/* 4 KPI Summary Cards */}
          <section
            aria-label="Employee metrics"
            className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
          >
            <button
              type="button"
              onClick={() => setActiveTab("wallets")}
              className="group flex cursor-pointer flex-col justify-between rounded-[14px] border border-[#E6F1FC] bg-gradient-to-b from-[#F4FAFF] to-[#FFFFFF] p-5 text-left transition hover:border-[#BAE6FD]"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-[#344054]">
                  Active Wallet
                </span>
                <ChevronRightIcon className="text-[#475467] transition-transform group-hover:translate-x-0.5" />
              </div>
              <div className="mt-5">
                <p className="m-0 text-[28px] leading-tight font-semibold tracking-[-0.02em] text-[#101828]">
                  {detail.wallets.length}
                </p>
                <p className="mt-1.5 mb-0 text-[12px] text-[#667085]">
                  Cumulative balance: {formatKoboAsNgnDecimal(cumulativeWalletKobo)}
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("beneficiary")}
              className="group flex cursor-pointer flex-col justify-between rounded-[14px] border border-[#E6F1FC] bg-gradient-to-b from-[#F4FAFF] to-[#FFFFFF] p-5 text-left transition hover:border-[#BAE6FD]"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-[#344054]">
                  Saved Beneficiaries
                </span>
                <ChevronRightIcon className="text-[#475467] transition-transform group-hover:translate-x-0.5" />
              </div>
              <div className="mt-5">
                <p className="m-0 text-[28px] leading-tight font-semibold tracking-[-0.02em] text-[#101828]">
                  {detail.beneficiaries.length}
                </p>
                <p className="mt-1.5 mb-0 text-[12px] text-[#667085]">
                  Across {uniqueBeneficiaryCategories}{" "}
                  {uniqueBeneficiaryCategories === 1 ? "category" : "categories"}
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("split")}
              className="group flex cursor-pointer flex-col justify-between rounded-[14px] border border-[#E6F1FC] bg-gradient-to-b from-[#F4FAFF] to-[#FFFFFF] p-5 text-left transition hover:border-[#BAE6FD]"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-[#344054]">
                  Active Split Rule
                </span>
                <ChevronRightIcon className="text-[#475467] transition-transform group-hover:translate-x-0.5" />
              </div>
              <div className="mt-5">
                <p className="m-0 text-[28px] leading-tight font-semibold tracking-[-0.02em] text-[#101828]">
                  {activeRuleCount}
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("profile")}
              className="group flex cursor-pointer flex-col justify-between rounded-[14px] border border-[#E6F1FC] bg-gradient-to-b from-[#F4FAFF] to-[#FFFFFF] p-5 text-left transition hover:border-[#BAE6FD]"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-[#344054]">
                  Expected Salary Date
                </span>
                <ChevronRightIcon className="text-[#475467] transition-transform group-hover:translate-x-0.5" />
              </div>
              <div className="mt-5">
                <p className="m-0 text-[22px] leading-tight font-semibold tracking-[-0.02em] text-[#101828] sm:text-[24px]">
                  {user.expected_salary_day
                    ? `${getDayOrdinal(user.expected_salary_day)} of month`
                    : "Not configured"}
                </p>
              </div>
            </button>
          </section>

          {/* 5 Segmented Section Tabs */}
          <div className="mt-5 overflow-x-auto pb-1">
            <div
              role="tablist"
              aria-label="Employee inspection sections"
              className="inline-flex items-center gap-1 rounded-[12px] border border-[#EAECF0] bg-[#F9FAFB] p-1"
            >
              {(
                [
                  { key: "transactions", label: "Transactions" },
                  { key: "split", label: "Split" },
                  { key: "wallets", label: "Wallets" },
                  { key: "beneficiary", label: "Beneficiary" },
                  { key: "profile", label: "Profile & Verification" },
                ] as const
              ).map((tab) => {
                const isActive = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveTab(tab.key)}
                    className={[
                      "cursor-pointer rounded-[8px] border-0 px-3.5 py-2 text-[13px] whitespace-nowrap transition",
                      isActive
                        ? "bg-[#FFFFFF] font-medium text-[#101828] shadow-xs"
                        : "bg-transparent font-normal text-[#667085] hover:text-[#101828]",
                    ].join(" ")}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active Section Content */}
          {activeTab === "wallets" ? (
            <div className="mt-4 space-y-5">
              {/* Top Pastel Wallet Cards Container */}
              <section
                aria-label="Employee wallets"
                className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)] sm:p-5"
              >
                {detail.wallets.length === 0 ? (
                  <p className="m-0 py-8 text-center text-[13.5px] text-[#667085]">
                    No internal wallets created yet.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                    {detail.wallets.map((w, idx) => {
                      const theme = resolveAdminWalletTheme(
                        w.accent_color,
                        w.category,
                        idx
                      );
                      const hasTarget =
                        w.target_amount_kobo !== null &&
                        w.target_amount_kobo !== undefined &&
                        w.target_progress_pct !== null &&
                        w.target_progress_pct !== undefined;
                      const pct = hasTarget
                        ? Math.round(w.target_progress_pct ?? 0)
                        : 0;

                      return (
                        <article
                          key={w.id}
                          style={{ background: theme.gradientBg }}
                          className={`flex flex-col justify-between rounded-[16px] border p-5 transition hover:shadow-sm ${theme.borderClass}`}
                        >
                          <div>
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex min-w-0 items-center gap-3">
                                <span
                                  className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-[#FFFFFF] shadow-xs ${theme.iconBgClass}`}
                                >
                                  <WalletCategoryGlyph category={w.category} />
                                </span>
                                <div className="min-w-0">
                                  <h3 className="m-0 truncate text-[15px] font-semibold text-[#101828]">
                                    {w.name}
                                  </h3>
                                  <p className="m-0 mt-0.5 text-[12px] text-[#667085]">
                                    {w.category === "Travel"
                                      ? "Vacation"
                                      : w.category}
                                  </p>
                                </div>
                              </div>

                              <p className="m-0 shrink-0 text-[20px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums sm:text-[22px]">
                                {formatCompactNaira(w.formatted_available_balance)}
                              </p>
                            </div>

                            <div className="mt-6">
                              <div className="mb-2 flex items-center justify-between text-[12px]">
                                <span className="text-[#475467]">
                                  {hasTarget && w.formatted_target_amount
                                    ? `Target: ${formatCompactNaira(
                                        w.formatted_target_amount
                                      )}`
                                    : "Goal: Flexible"}
                                </span>
                                <span className="font-semibold text-[#101828] tabular-nums">
                                  {hasTarget ? `${pct}%` : "Active"}
                                </span>
                              </div>

                              <StripedTargetProgress
                                progressPct={pct}
                                hasTarget={hasTarget}
                              />
                            </div>
                          </div>

                          <div className="mt-5 border-t border-dashed border-[#D0D5DD]/70 pt-3.5 text-center text-[12px] text-[#667085]">
                            Created:{" "}
                            <span className="text-[#475467]">
                              {formatCreatedShortNoComma(w.created_at)}
                            </span>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Bottom All Wallet Activity Container */}
              <section
                aria-label="All Wallet Activity"
                className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)] sm:p-5"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <h2 className="m-0 text-[16px] font-medium text-[#101828]">
                    All Wallet Activity
                  </h2>

                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                    <div className="relative w-full sm:w-[210px]">
                      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2">
                        <TableSearchIcon />
                      </span>
                      <input
                        type="search"
                        value={walletSearch}
                        onChange={(e) => {
                          setWalletSearch(e.target.value);
                          setWalletPage(1);
                        }}
                        placeholder="Search"
                        aria-label="Search wallet activity"
                        className="h-[38px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] pr-3 pl-9 text-[13px] text-[#101828] placeholder:text-[#667085] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                      />
                    </div>

                    <div
                      role="group"
                      aria-label="Filter wallet activity flow"
                      className="inline-flex h-[38px] items-center rounded-[10px] border border-[#EAECF0] bg-[#F9FAFB] p-1"
                    >
                      {(
                        [
                          { key: "all", label: "All" },
                          { key: "money_in", label: "Money in" },
                          { key: "money_out", label: "Money out" },
                        ] as const
                      ).map((opt) => {
                        const active = walletFlowFilter === opt.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => {
                              setWalletFlowFilter(opt.key);
                              setWalletPage(1);
                            }}
                            className={[
                              "h-full cursor-pointer rounded-[7px] border-0 px-3 text-[12.5px] transition",
                              active
                                ? "bg-[#FFFFFF] font-medium text-[#101828] shadow-xs"
                                : "bg-transparent font-normal text-[#667085] hover:text-[#101828]",
                            ].join(" ")}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {visibleWalletActivity.length === 0 ? (
                  <div className="mt-4 rounded-[12px] border border-dashed border-[#EAECF0] py-12 text-center text-[13.5px] text-[#667085]">
                    No wallet activity entries match your current filter.
                  </div>
                ) : (
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full min-w-[760px] border-collapse text-left">
                      <thead>
                        <tr className="bg-[#F9FAFB] text-[11.5px] font-medium text-[#667085]">
                          <th className="w-10 rounded-l-[8px] py-2.5 pl-3">
                            <input
                              type="checkbox"
                              checked={allWalletRowsSelected}
                              onChange={toggleAllWalletRows}
                              aria-label="Select all visible wallet entries"
                              className="h-3.5 w-3.5 cursor-pointer rounded-[4px] border border-[#D0D5DD] accent-[#249AF3]"
                            />
                          </th>
                          <th className="py-2.5 pr-3">Reference</th>
                          <th className="py-2.5 pr-3">Destination</th>
                          <th className="py-2.5 pr-3">Category</th>
                          <th className="py-2.5 pr-3">Date</th>
                          <th className="py-2.5 pr-3">Status</th>
                          <th className="py-2.5 pr-3">Amount</th>
                          <th className="w-9 rounded-r-[8px] py-2.5 pr-3" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F2F4F7] text-[12.5px]">
                        {visibleWalletActivity.map((item) => {
                          const rowKey = `${item.transaction_id}-${item.wallet_id}`;
                          const isCredit = item.direction === "credit";
                          const isSalarySplitInflow =
                            isCredit && item.transaction_type === "wallet_allocation";
                          const destDisplay = isSalarySplitInflow
                            ? "Split from Salary"
                            : item.wallet_name.toLowerCase().includes("wallet")
                              ? item.wallet_name
                              : `${item.wallet_name} Wallet`;
                          const amountDisplay = isCredit
                            ? formatCompactNaira(item.formatted_amount)
                            : `-${formatCompactNaira(item.formatted_amount)}`;

                          return (
                            <tr
                              key={rowKey}
                              className="transition-colors hover:bg-[#F9FAFB]/70"
                            >
                              <td className="py-3.5 pl-3">
                                <input
                                  type="checkbox"
                                  checked={Boolean(selectedWalletRowIds[rowKey])}
                                  onChange={() =>
                                    setSelectedWalletRowIds((prev) => ({
                                      ...prev,
                                      [rowKey]: !prev[rowKey],
                                    }))
                                  }
                                  aria-label={`Select ${item.reference}`}
                                  className="h-3.5 w-3.5 cursor-pointer rounded-[4px] border border-[#D0D5DD] accent-[#249AF3]"
                                />
                              </td>
                              <td className="py-3.5 pr-3 font-mono text-[12px] whitespace-nowrap text-[#344054]">
                                {item.reference}
                              </td>
                              <td className="py-3.5 pr-3">
                                <div className="flex items-center gap-2.5">
                                  <ActivityKindBadge
                                    kind={isSalarySplitInflow ? "salary" : "wallet"}
                                  />
                                  <span className="font-medium text-[#101828]">
                                    {destDisplay}
                                  </span>
                                </div>
                              </td>
                              <td className="py-3.5 pr-3 whitespace-nowrap">
                                <span className="inline-flex items-center rounded-[6px] border border-[#EAECF0] bg-[#FFFFFF] px-2.5 py-0.5 text-[11.5px] font-medium text-[#344054]">
                                  {isSalarySplitInflow
                                    ? "Salary"
                                    : item.category === "Travel"
                                      ? "Vacation"
                                      : item.category}
                                </span>
                              </td>
                              <td className="py-3.5 pr-3 whitespace-nowrap text-[#344054]">
                                {formatDateWithTime(item.occurred_at)}
                              </td>
                              <td className="py-3.5 pr-3 whitespace-nowrap">
                                {item.status === "settled" ||
                                item.status === "confirmed" ||
                                item.status === "successful" ? (
                                  <span className="inline-flex items-center rounded-full border border-[#ABEFC6] bg-[#ECFDF3] px-2.5 py-0.5 text-[11px] font-medium text-[#067647]">
                                    Success
                                  </span>
                                ) : item.status === "pending" ? (
                                  <span className="inline-flex items-center rounded-full border border-[#FEDF89] bg-[#FFFAEB] px-2.5 py-0.5 text-[11px] font-medium text-[#B54708]">
                                    Pending
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center rounded-full border border-[#FECDCA] bg-[#FEF2F2] px-2.5 py-0.5 text-[11px] font-medium text-[#B42318]">
                                    {item.status}
                                  </span>
                                )}
                              </td>
                              <td
                                className={[
                                  "py-3.5 pr-3 font-medium whitespace-nowrap",
                                  isSalarySplitInflow
                                    ? "text-[#15803D]"
                                    : "text-[#249AF3]",
                                ].join(" ")}
                              >
                                {amountDisplay}
                              </td>
                              <td className="py-3.5 pr-3 text-right">
                                <span className="inline-flex h-7 w-7 items-center justify-center text-[#667085]">
                                  <ChevronRightIcon />
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="mt-4 flex flex-col items-center justify-between gap-3 border-t border-[#F2F4F7] pt-4 text-[12.5px] sm:flex-row">
                  <span className="text-[#667085]">
                    Showing {visibleWalletActivity.length} of{" "}
                    {filteredWalletActivity.length} activity entries
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeWalletPage <= 1}
                      onClick={() => setWalletPage((p) => Math.max(1, p - 1))}
                      aria-label="Previous wallet activity page"
                      className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[#475467] hover:bg-[#F2F4F7] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ChevronLeftIcon />
                    </button>

                    {walletPageNumbers.map((pageNum) => {
                      const isCurrent = pageNum === safeWalletPage;
                      return (
                        <button
                          key={pageNum}
                          type="button"
                          onClick={() => setWalletPage(pageNum)}
                          className={[
                            "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 text-[12.5px] font-medium transition-colors",
                            isCurrent
                              ? "bg-[#101828] text-[#FFFFFF]"
                              : "bg-transparent text-[#475467] hover:bg-[#F2F4F7]",
                          ].join(" ")}
                        >
                          {pageNum}
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      disabled={safeWalletPage >= walletTotalPages}
                      onClick={() =>
                        setWalletPage((p) => Math.min(walletTotalPages, p + 1))
                      }
                      aria-label="Next wallet activity page"
                      className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[#475467] hover:bg-[#F2F4F7] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ChevronRightIcon />
                    </button>
                  </div>
                </div>
              </section>
            </div>
          ) : (
            <section className="mt-4 rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)] sm:p-5">
            {activeTab === "transactions" && (
              <>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <h2 className="m-0 text-[16px] font-medium text-[#101828]">
                    Financial Activity
                  </h2>

                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                    <div className="relative w-full sm:w-[210px]">
                      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2">
                        <TableSearchIcon />
                      </span>
                      <input
                        ref={activitySearchRef}
                        type="search"
                        value={activitySearch}
                        onChange={(e) => {
                          setActivitySearch(e.target.value);
                          setCurrentPage(1);
                        }}
                        placeholder="Search"
                        aria-label="Search financial activity"
                        className="h-[38px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] pr-3 pl-9 text-[13px] text-[#101828] placeholder:text-[#667085] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                      />
                    </div>

                    <div
                      role="group"
                      aria-label="Filter financial activity type"
                      className="inline-flex h-[38px] items-center rounded-[10px] border border-[#EAECF0] bg-[#F9FAFB] p-1"
                    >
                      {(
                        [
                          { key: "all", label: "All" },
                          { key: "wallet", label: "Wallet" },
                          { key: "beneficiary", label: "Beneficiary" },
                        ] as const
                      ).map((opt) => {
                        const active = activityFilter === opt.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => {
                              setActivityFilter(opt.key);
                              setCurrentPage(1);
                            }}
                            className={[
                              "h-full cursor-pointer rounded-[7px] border-0 px-3 text-[12.5px] transition",
                              active
                                ? "bg-[#FFFFFF] font-medium text-[#101828] shadow-xs"
                                : "bg-transparent font-normal text-[#667085] hover:text-[#101828]",
                            ].join(" ")}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {visibleActivities.length === 0 ? (
                  <div className="mt-4 rounded-[12px] border border-dashed border-[#EAECF0] py-12 text-center text-[13.5px] text-[#667085]">
                    No financial activity entries match your filter.
                  </div>
                ) : (
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full min-w-[780px] border-collapse text-left">
                      <thead>
                        <tr className="bg-[#F9FAFB] text-[11.5px] font-medium text-[#667085]">
                          <th className="w-10 rounded-l-[8px] py-2.5 pl-3">
                            <input
                              type="checkbox"
                              checked={allVisibleSelected}
                              onChange={toggleAllVisible}
                              aria-label="Select all visible activity entries"
                              className="h-3.5 w-3.5 cursor-pointer rounded-[4px] border border-[#D0D5DD] accent-[#249AF3]"
                            />
                          </th>
                          <th className="py-2.5 pr-3">Reference</th>
                          <th className="py-2.5 pr-3">Destination</th>
                          <th className="py-2.5 pr-3">Category</th>
                          <th className="py-2.5 pr-3">Date</th>
                          <th className="py-2.5 pr-3">Status</th>
                          <th className="py-2.5 pr-3">Amount</th>
                          <th className="w-9 rounded-r-[8px] py-2.5 pr-3" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F2F4F7] text-[12.5px]">
                        {visibleActivities.map((row) => (
                          <tr
                            key={row.id}
                            className="transition-colors hover:bg-[#F9FAFB]/70"
                          >
                            <td className="py-3.5 pl-3">
                              <input
                                type="checkbox"
                                checked={Boolean(selectedIds[row.id])}
                                onChange={() =>
                                  setSelectedIds((prev) => ({
                                    ...prev,
                                    [row.id]: !prev[row.id],
                                  }))
                                }
                                aria-label={`Select ${row.reference}`}
                                className="h-3.5 w-3.5 cursor-pointer rounded-[4px] border border-[#D0D5DD] accent-[#249AF3]"
                              />
                            </td>
                            <td className="py-3.5 pr-3 font-mono text-[12px] whitespace-nowrap text-[#344054]">
                              {row.reference}
                            </td>
                            <td className="py-3.5 pr-3">
                              <div className="flex items-center gap-2.5">
                                <ActivityKindBadge kind={row.kind} />
                                <span className="font-medium text-[#101828]">
                                  {row.destination}
                                </span>
                              </div>
                            </td>
                            <td className="py-3.5 pr-3 whitespace-nowrap">
                              <span className="inline-flex items-center rounded-[6px] border border-[#EAECF0] bg-[#FFFFFF] px-2.5 py-0.5 text-[11.5px] font-medium text-[#344054]">
                                {row.category}
                              </span>
                            </td>
                            <td className="py-3.5 pr-3 whitespace-nowrap text-[#344054]">
                              {formatDateWithTime(row.occurredAt)}
                            </td>
                            <td className="py-3.5 pr-3 whitespace-nowrap">
                              {row.status === "confirmed" ||
                              row.status === "successful" ? (
                                <span className="inline-flex items-center rounded-full border border-[#ABEFC6] bg-[#ECFDF3] px-2.5 py-0.5 text-[11px] font-medium text-[#067647]">
                                  Success
                                </span>
                              ) : row.status === "pending" ||
                                row.status === "received" ? (
                                <span className="inline-flex items-center rounded-full border border-[#FEDF89] bg-[#FFFAEB] px-2.5 py-0.5 text-[11px] font-medium text-[#B54708]">
                                  Pending
                                </span>
                              ) : (
                                <span className="inline-flex items-center rounded-full border border-[#FECDCA] bg-[#FEF2F2] px-2.5 py-0.5 text-[11px] font-medium text-[#B42318]">
                                  {row.status}
                                </span>
                              )}
                            </td>
                            <td
                              className={[
                                "py-3.5 pr-3 font-medium whitespace-nowrap",
                                row.kind === "salary"
                                  ? "text-[#15803D]"
                                  : row.kind === "beneficiary"
                                    ? "text-[#F04438]"
                                    : "text-[#249AF3]",
                              ].join(" ")}
                            >
                              {row.formattedAmount}
                            </td>
                            <td className="py-3.5 pr-3 text-right">
                              {row.linkTo ? (
                                <Link
                                  to={row.linkTo}
                                  aria-label={`Inspect ${row.reference}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#667085] hover:bg-[#F2F4F7] hover:text-[#101828]"
                                >
                                  <ChevronRightIcon />
                                </Link>
                              ) : (
                                <span className="inline-flex h-7 w-7 items-center justify-center text-[#D0D5DD]">
                                  <ChevronRightIcon />
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Pagination */}
                <div className="mt-4 flex flex-col items-center justify-between gap-3 border-t border-[#F2F4F7] pt-4 text-[12.5px] sm:flex-row">
                  <span className="text-[#667085]">
                    Showing {visibleActivities.length} of{" "}
                    {filteredActivities.length} activity entries
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      aria-label="Previous page"
                      className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[#475467] hover:bg-[#F2F4F7] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ChevronLeftIcon />
                    </button>

                    {pageNumbers.map((pageNum) => {
                      const isCurrent = pageNum === safePage;
                      return (
                        <button
                          key={pageNum}
                          type="button"
                          onClick={() => setCurrentPage(pageNum)}
                          className={[
                            "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 text-[12.5px] font-medium transition-colors",
                            isCurrent
                              ? "bg-[#101828] text-[#FFFFFF]"
                              : "bg-transparent text-[#475467] hover:bg-[#F2F4F7]",
                          ].join(" ")}
                        >
                          {pageNum}
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() =>
                        setCurrentPage((p) => Math.min(totalPages, p + 1))
                      }
                      aria-label="Next page"
                      className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[#475467] hover:bg-[#F2F4F7] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ChevronRightIcon />
                    </button>
                  </div>
                </div>
              </>
            )}

            {activeTab === "split" && (
              <div>
                <h2 className="m-0 mb-4 text-[16px] font-medium text-[#101828]">
                  Configured Split Rules ({detail.split_rules.length})
                </h2>
                {detail.split_rules.length === 0 ? (
                  <p className="m-0 text-[13.5px] text-[#667085]">
                    No split rules configured for this employee.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[620px] border-collapse text-left text-[13px]">
                      <thead>
                        <tr className="bg-[#F9FAFB] text-[11.5px] font-medium text-[#667085]">
                          <th className="rounded-l-[8px] py-2.5 pr-4 pl-3">Priority</th>
                          <th className="py-2.5 pr-4">Rule Name</th>
                          <th className="py-2.5 pr-4">Destination</th>
                          <th className="py-2.5 pr-4">Allocation</th>
                          <th className="rounded-r-[8px] py-2.5 pr-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F2F4F7]">
                        {detail.split_rules.map((r) => (
                          <tr key={r.id}>
                            <td className="py-3 pr-4 pl-3 font-medium text-[#344054]">
                              #{r.priority}
                            </td>
                            <td className="py-3 pr-4 font-medium text-[#101828]">
                              {r.name}
                            </td>
                            <td className="py-3 pr-4 text-[#475467]">
                              {r.destination_type}: {r.destination_name}
                            </td>
                            <td className="py-3 pr-4 font-semibold text-[#101828]">
                              {r.formatted_allocation}
                            </td>
                            <td className="py-3 pr-3">
                              <span className="inline-flex items-center rounded-full border border-[#EAECF0] bg-[#F9FAFB] px-2.5 py-0.5 text-[11.5px] font-medium capitalize text-[#344054]">
                                {r.is_deleted ? "deleted" : r.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {activeTab === "beneficiary" && (
              <>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <h2 className="m-0 text-[16px] font-medium text-[#101828]">
                    All Beneficiary
                  </h2>

                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                    <div className="relative w-full sm:w-[210px]">
                      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2">
                        <TableSearchIcon />
                      </span>
                      <input
                        type="search"
                        value={beneficiarySearch}
                        onChange={(e) => {
                          setBeneficiarySearch(e.target.value);
                          setBeneficiaryPage(1);
                        }}
                        placeholder="Search"
                        aria-label="Search beneficiaries"
                        className="h-[38px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] pr-3 pl-9 text-[13px] text-[#101828] placeholder:text-[#667085] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                      />
                    </div>

                    <div
                      role="group"
                      aria-label="Filter beneficiaries by rule status"
                      className="inline-flex h-[38px] items-center rounded-[10px] border border-[#EAECF0] bg-[#F9FAFB] p-1"
                    >
                      {(
                        [
                          { key: "all", label: "All" },
                          { key: "active", label: "Active" },
                          { key: "paused", label: "Paused" },
                        ] as const
                      ).map((opt) => {
                        const active = beneficiaryStatusFilter === opt.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => {
                              setBeneficiaryStatusFilter(opt.key);
                              setBeneficiaryPage(1);
                            }}
                            className={[
                              "h-full cursor-pointer rounded-[7px] border-0 px-3 text-[12.5px] transition",
                              active
                                ? "bg-[#FFFFFF] font-medium text-[#101828] shadow-xs"
                                : "bg-transparent font-normal text-[#667085] hover:text-[#101828]",
                            ].join(" ")}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {beneficiaryActionNotice && (
                  <div
                    role="status"
                    className="mt-3 flex items-center justify-between gap-2 rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] px-3.5 py-2 text-[12.5px] text-[#026AA2]"
                  >
                    <span>{beneficiaryActionNotice}</span>
                    <button
                      type="button"
                      onClick={() => setBeneficiaryActionNotice(null)}
                      aria-label="Dismiss notice"
                      className="cursor-pointer border-0 bg-transparent p-0 text-[14px] font-semibold text-[#026AA2]"
                    >
                      ×
                    </button>
                  </div>
                )}

                {visibleBeneficiaries.length === 0 ? (
                  <div className="mt-4 rounded-[12px] border border-dashed border-[#EAECF0] py-12 text-center text-[13.5px] text-[#667085]">
                    {detail.beneficiaries.length === 0
                      ? "No saved external beneficiaries."
                      : "No beneficiaries match your filter."}
                  </div>
                ) : (
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full min-w-[740px] border-collapse text-left">
                      <thead>
                        <tr className="bg-[#F9FAFB] text-[11.5px] font-medium text-[#667085]">
                          <th className="w-10 rounded-l-[8px] py-2.5 pl-3">
                            <input
                              type="checkbox"
                              checked={allBeneficiariesSelected}
                              onChange={toggleAllBeneficiaries}
                              aria-label="Select all visible beneficiaries"
                              className="h-3.5 w-3.5 cursor-pointer rounded-[4px] border border-[#D0D5DD] accent-[#249AF3]"
                            />
                          </th>
                          <th className="py-2.5 pr-3">Recipient / Entity</th>
                          <th className="py-2.5 pr-3">Bank Name</th>
                          <th className="py-2.5 pr-3">Account Number</th>
                          <th className="py-2.5 pr-3">Category</th>
                          <th className="py-2.5 pr-3">Next split</th>
                          <th className="rounded-r-[8px] py-2.5 pr-3 text-right">
                            Action
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F2F4F7] text-[12.5px]">
                        {visibleBeneficiaries.map((b) => {
                          const nextSplit = formatNextSplitLabel(
                            user.expected_salary_day,
                            b.linked_rule_status
                          );
                          return (
                            <tr
                              key={b.id}
                              className="transition-colors hover:bg-[#F9FAFB]/70"
                            >
                              <td className="py-3.5 pl-3">
                                <input
                                  type="checkbox"
                                  checked={Boolean(selectedBeneficiaryIds[b.id])}
                                  onChange={() =>
                                    setSelectedBeneficiaryIds((prev) => ({
                                      ...prev,
                                      [b.id]: !prev[b.id],
                                    }))
                                  }
                                  aria-label={`Select ${b.name}`}
                                  className="h-3.5 w-3.5 cursor-pointer rounded-[4px] border border-[#D0D5DD] accent-[#249AF3]"
                                />
                              </td>
                              <td className="py-3.5 pr-3 font-medium text-[#101828]">
                                {b.name}
                              </td>
                              <td className="py-3.5 pr-3 whitespace-nowrap text-[#344054]">
                                {b.bank_name}
                              </td>
                              <td className="py-3.5 pr-3 font-mono text-[12px] whitespace-nowrap text-[#344054]">
                                {b.account_number_masked}
                              </td>
                              <td className="py-3.5 pr-3 whitespace-nowrap">
                                <span className="inline-flex items-center rounded-[6px] border border-[#EAECF0] bg-[#FFFFFF] px-2.5 py-0.5 text-[11.5px] font-medium text-[#344054]">
                                  {b.category}
                                </span>
                              </td>
                              <td
                                className={[
                                  "py-3.5 pr-3 whitespace-nowrap",
                                  nextSplit.muted
                                    ? "font-medium text-[#667085]"
                                    : "font-semibold text-[#101828]",
                                ].join(" ")}
                              >
                                {nextSplit.label}
                              </td>
                              <td className="py-3.5 pr-3 text-right whitespace-nowrap">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setInspectedBeneficiaryId(b.id)}
                                    aria-label={`Inspect ${b.name}`}
                                    className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-[#475467] transition-colors hover:bg-[#F2F4F7] hover:text-[#101828]"
                                  >
                                    <InspectEyeIcon />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setBeneficiaryActionNotice(
                                        `${b.name} (${b.bank_name}): Admin inspection view is read-only; beneficiary deletion is restricted to the customer account owner.`
                                      )
                                    }
                                    aria-label={`Read-only notice for ${b.name}`}
                                    className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-[#F04438] transition-colors hover:bg-[#FEF2F2]"
                                  >
                                    <TrashOutlineIcon />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="mt-4 flex flex-col items-center justify-between gap-3 border-t border-[#F2F4F7] pt-4 text-[12.5px] sm:flex-row">
                  <span className="text-[#667085]">
                    Showing {visibleBeneficiaries.length} of{" "}
                    {filteredBeneficiaries.length} activity entries
                  </span>

                  {beneficiaryTotalPages > 1 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeBeneficiaryPage <= 1}
                        onClick={() =>
                          setBeneficiaryPage((p) => Math.max(1, p - 1))
                        }
                        aria-label="Previous beneficiary page"
                        className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[#475467] hover:bg-[#F2F4F7] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <ChevronLeftIcon />
                      </button>

                      {beneficiaryPageNumbers.map((pageNum) => {
                        const isCurrent = pageNum === safeBeneficiaryPage;
                        return (
                          <button
                            key={pageNum}
                            type="button"
                            onClick={() => setBeneficiaryPage(pageNum)}
                            className={[
                              "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 text-[12.5px] font-medium transition-colors",
                              isCurrent
                                ? "bg-[#101828] text-[#FFFFFF]"
                                : "bg-transparent text-[#475467] hover:bg-[#F2F4F7]",
                            ].join(" ")}
                          >
                            {pageNum}
                          </button>
                        );
                      })}

                      <button
                        type="button"
                        disabled={safeBeneficiaryPage >= beneficiaryTotalPages}
                        onClick={() =>
                          setBeneficiaryPage((p) =>
                            Math.min(beneficiaryTotalPages, p + 1)
                          )
                        }
                        aria-label="Next beneficiary page"
                        className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[#475467] hover:bg-[#F2F4F7] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <ChevronRightIcon />
                      </button>
                    </div>
                  )}
                </div>

                {inspectedBeneficiary && (
                  <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="inspect-beneficiary-title"
                    className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/35 px-4 backdrop-blur-[2px]"
                    onClick={() => setInspectedBeneficiaryId(null)}
                  >
                    <div
                      className="w-full max-w-[440px] rounded-[18px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xl"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <h3
                          id="inspect-beneficiary-title"
                          className="m-0 text-[17px] font-semibold text-[#101828]"
                        >
                          {inspectedBeneficiary.name}
                        </h3>
                        <button
                          type="button"
                          onClick={() => setInspectedBeneficiaryId(null)}
                          aria-label="Close beneficiary inspection"
                          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-[#EAECF0] bg-[#FFFFFF] text-[15px] text-[#475467] hover:bg-[#F9FAFB]"
                        >
                          ×
                        </button>
                      </div>

                      <dl className="mt-4 mb-0 grid grid-cols-2 gap-3 rounded-[12px] border border-[#F2F4F7] bg-[#F9FAFB] p-4 text-[13px]">
                        <div>
                          <dt className="text-[#667085]">Bank Name</dt>
                          <dd className="m-0 mt-0.5 font-medium text-[#101828]">
                            {inspectedBeneficiary.bank_name}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#667085]">Account Number</dt>
                          <dd className="m-0 mt-0.5 font-mono font-medium text-[#101828]">
                            {inspectedBeneficiary.account_number_masked}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#667085]">Verified Account Name</dt>
                          <dd className="m-0 mt-0.5 font-medium text-[#101828]">
                            {inspectedBeneficiary.account_name}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#667085]">Category</dt>
                          <dd className="m-0 mt-0.5 font-medium text-[#101828]">
                            {inspectedBeneficiary.category}
                          </dd>
                        </div>
                        <div className="col-span-2">
                          <dt className="text-[#667085]">Linked Split Rule</dt>
                          <dd className="m-0 mt-0.5 font-medium text-[#101828]">
                            {inspectedBeneficiary.linked_rule_name
                              ? `${inspectedBeneficiary.linked_rule_name} (${inspectedBeneficiary.linked_rule_status})`
                              : "No linked split rule"}
                          </dd>
                        </div>
                      </dl>

                      <div className="mt-5 flex justify-end">
                        <button
                          type="button"
                          onClick={() => setInspectedBeneficiaryId(null)}
                          className="h-[38px] cursor-pointer rounded-[10px] bg-[#249AF3] px-4 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3]"
                        >
                          Close
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}

            {activeTab === "profile" && (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                {/* Left Column: Account Details & Other Details */}
                <div className="rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 sm:p-5 lg:col-span-4">
                  <h2 className="m-0 mb-3 text-[15.5px] font-medium text-[#101828]">
                    Account Details
                  </h2>

                  <div className="rounded-[14px] border border-[#EAECF0] bg-[#FFFFFF] p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] text-[#667085]">
                        Account Number:
                      </span>
                      {detail.salary_account?.account_number && (
                        <button
                          type="button"
                          onClick={() => {
                            const num = detail.salary_account?.account_number;
                            if (!num) return;
                            void navigator.clipboard?.writeText(num);
                            setAccountCopied(true);
                            window.setTimeout(() => setAccountCopied(false), 2000);
                          }}
                          aria-label="Copy salary account number"
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent px-1 text-[#101828] transition-colors hover:bg-[#F2F4F7]"
                        >
                          <SolidCopyIcon />
                          {accountCopied && (
                            <span className="text-[11px] font-medium text-[#067647]">
                              Copied
                            </span>
                          )}
                        </button>
                      )}
                    </div>

                    <p className="mt-1.5 mb-0 font-mono text-[24px] leading-tight font-semibold tracking-tight text-[#101828] sm:text-[26px]">
                      {detail.salary_account?.account_number ?? "Not provisioned"}
                    </p>

                    <div className="mt-3.5 space-y-2.5">
                      <div>
                        <p className="m-0 text-[11.5px] text-[#667085]">
                          Account Name:
                        </p>
                        <p className="mt-0.5 mb-0 text-[13.5px] font-medium text-[#101828]">
                          {detail.salary_account?.account_name ?? fullName}
                        </p>
                      </div>
                      <div>
                        <p className="m-0 text-[11.5px] text-[#667085]">
                          Bank Name:
                        </p>
                        <p className="mt-0.5 mb-0 text-[13.5px] font-medium text-[#101828]">
                          {detail.salary_account?.bank_name ?? "Not provisioned"}
                        </p>
                      </div>
                    </div>
                  </div>

                  <h2 className="mt-5 mb-3 text-[15.5px] font-medium text-[#101828]">
                    Other Details
                  </h2>

                  <div className="space-y-3 rounded-[14px] border border-[#EAECF0] bg-[#F9FAFB]/70 p-4">
                    <div>
                      <p className="m-0 text-[11.5px] text-[#667085]">
                        Salary Amount
                      </p>
                      <p className="mt-0.5 mb-0 text-[13.5px] font-medium text-[#101828]">
                        {user.formatted_monthly_salary_baseline
                          ? formatCompactNaira(user.formatted_monthly_salary_baseline)
                          : "Not set"}
                      </p>
                    </div>
                    <div>
                      <p className="m-0 text-[11.5px] text-[#667085]">
                        Phone Number:
                      </p>
                      <p className="mt-0.5 mb-0 text-[13.5px] font-medium text-[#101828]">
                        {formatMaskedPhone(detail.phone_number)}
                      </p>
                    </div>
                    <div>
                      <p className="m-0 text-[11.5px] text-[#667085]">
                        Government ID / BVN / NIN:
                      </p>
                      <p className="mt-0.5 mb-0 font-mono text-[13.5px] font-medium text-[#101828]">
                        {detail.kyc_masked_id_number ?? "Not submitted"}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Right Column: KYC Verification Checklist */}
                <div className="rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 sm:p-5 lg:col-span-8">
                  <h2 className="m-0 mb-3.5 text-[15.5px] font-medium text-[#101828]">
                    KYC Verification Checklist:
                  </h2>

                  <div className="divide-y divide-[#F2F4F7] rounded-[14px] border border-[#EAECF0] bg-[#FFFFFF]">
                    {/* Item 1: Biometric Selfie */}
                    <div className="flex flex-wrap items-start justify-between gap-3 p-4">
                      <div>
                        <p className="m-0 text-[14px] font-medium text-[#101828]">
                          Biometric Selfie
                        </p>
                        <p className="mt-1 mb-0 text-[12px] text-[#667085]">
                          {detail.kyc_liveness_submitted_at || detail.kyc_approved_at
                            ? `Submitted: ${formatIsoDate(
                                detail.kyc_liveness_submitted_at ?? detail.kyc_approved_at
                              )}`
                            : "Not submitted yet"}
                        </p>
                      </div>

                      <div className="text-right">
                        {detail.kyc_liveness_status === "approved" ||
                        user.kyc_status === "approved" ? (
                          <span className="inline-flex items-center rounded-full border border-[#ABEFC6] bg-[#ECFDF3] px-2.5 py-0.5 text-[11px] font-medium text-[#067647]">
                            Approved
                          </span>
                        ) : detail.kyc_liveness_status === "pending_review" ? (
                          <span className="inline-flex items-center rounded-full border border-[#FEDF89] bg-[#FFFAEB] px-2.5 py-0.5 text-[11px] font-medium text-[#B54708]">
                            Pending Review
                          </span>
                        ) : detail.kyc_liveness_status === "rejected" ? (
                          <span className="inline-flex items-center rounded-full border border-[#FECDCA] bg-[#FEF2F2] px-2.5 py-0.5 text-[11px] font-medium text-[#B42318]">
                            Rejected
                          </span>
                        ) : detail.kyc_liveness_status === "action_required" ? (
                          <span className="inline-flex items-center rounded-full border border-[#FEDF89] bg-[#FFFAEB] px-2.5 py-0.5 text-[11px] font-medium text-[#B54708]">
                            Action Required
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full border border-[#EAECF0] bg-[#F2F4F7] px-2.5 py-0.5 text-[11px] font-medium text-[#475467]">
                            Not Started
                          </span>
                        )}

                        <p className="mt-1 mb-0 text-[11.5px] text-[#667085]">
                          by:{" "}
                          {detail.kyc_provider === "dojah"
                            ? "Automated Liveness AI (Dojah)"
                            : "Automated Liveness AI"}
                        </p>
                      </div>
                    </div>

                    {/* Item 2: BVN / NIN */}
                    <div className="flex flex-wrap items-start justify-between gap-3 p-4">
                      <div>
                        <p className="m-0 text-[14px] font-medium text-[#101828]">
                          {detail.kyc_id_type
                            ? detail.kyc_id_type.toUpperCase()
                            : "BVN"}
                        </p>
                        <p className="mt-1 mb-0 text-[12px] text-[#667085]">
                          {detail.kyc_identity_verified_at || detail.kyc_approved_at
                            ? `Submitted: ${formatIsoDate(
                                detail.kyc_identity_verified_at ?? detail.kyc_approved_at
                              )}`
                            : "Not submitted yet"}
                        </p>
                      </div>

                      <div className="text-right">
                        {detail.kyc_identity_status === "passed" ||
                        user.is_verified ? (
                          <span className="inline-flex items-center rounded-full border border-[#ABEFC6] bg-[#ECFDF3] px-2.5 py-0.5 text-[11px] font-medium text-[#067647]">
                            Approved
                          </span>
                        ) : detail.kyc_identity_status === "code_required" ? (
                          <span className="inline-flex items-center rounded-full border border-[#FEDF89] bg-[#FFFAEB] px-2.5 py-0.5 text-[11px] font-medium text-[#B54708]">
                            Code Required
                          </span>
                        ) : detail.kyc_identity_status === "failed" ? (
                          <span className="inline-flex items-center rounded-full border border-[#FECDCA] bg-[#FEF2F2] px-2.5 py-0.5 text-[11px] font-medium text-[#B42318]">
                            Failed
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full border border-[#EAECF0] bg-[#F2F4F7] px-2.5 py-0.5 text-[11px] font-medium text-[#475467]">
                            Not Started
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
            </section>
          )}
        </div>
      )}
    </AdminLayout>
  );
}
