import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  WALLET_CATEGORIES,
  deleteWallet,
  fetchWalletDetail,
  updateWallet,
  type WalletCategory,
  type WalletDetailResponse,
} from "../api/wallets";
import { AppTopNav } from "../components/AppTopNav";
import { MoveToSalaryModal } from "../components/MoveToSalaryModal";
import { useAuth } from "../context/AuthContext";
import {
  WALLET_CATEGORY_STYLE,
  formatKoboForInput,
  parseOptionalNairaToKobo,
} from "../utils/wallet";

interface WalletDetailLocationState {
  createRuleRequested?: boolean;
  notice?: string;
}

function formatDateTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString("en-NG", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatTransactionType(txType: string): string {
  switch (txType) {
    case "wallet_allocation":
      return "Salary Allocation";
    case "wallet_to_salary":
      return "Move to Salary Account";
    case "reversal":
      return "Reversal";
    case "adjustment":
      return "Adjustment";
    default:
      return txType.replace(/_/g, " ");
  }
}

export function WalletDetailPage() {
  const { walletId } = useParams<{ walletId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { token } = useAuth();

  const initialState = (location.state as WalletDetailLocationState | null) ?? null;

  const [detail, setDetail] = useState<WalletDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(initialState?.notice ?? null);

  // Edit state
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editCategory, setEditCategory] = useState<WalletCategory>("Savings");
  const [editTargetNaira, setEditTargetNaira] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete state
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Move to Salary Account state (feature-flagged FR-11)
  const [moveModalOpen, setMoveModalOpen] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const hydrateEditFields = useCallback((res: WalletDetailResponse) => {
    setEditName(res.wallet.name);
    setEditCategory(res.wallet.category);
    setEditTargetNaira(formatKoboForInput(res.wallet.target_amount_kobo));
    setEditDescription(res.wallet.description ?? "");
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    if (!token || !walletId) {
      setLoading(false);
      return () => controller.abort();
    }

    setLoading(true);
    fetchWalletDetail(token, walletId, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setDetail(res);
          hydrateEditFields(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError ? err.message : "Unable to load wallet details."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [token, walletId, hydrateEditFields, refreshTick]);

  async function handleSaveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !walletId) return;
    setError(null);

    const cleanedName = editName.trim();
    if (!cleanedName) {
      setError("Wallet name cannot be empty.");
      return;
    }

    const { kobo: targetKobo, error: targetError } =
      parseOptionalNairaToKobo(editTargetNaira);
    if (targetError) {
      setError(targetError);
      return;
    }

    setSavingEdit(true);
    try {
      const updated = await updateWallet(token, walletId, {
        name: cleanedName,
        category: editCategory,
        target_amount_kobo: targetKobo,
        description: editDescription.trim() || null,
      });
      setDetail(updated);
      hydrateEditFields(updated);
      setEditing(false);
      setNotice("Wallet details updated.");
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not update wallet settings."
      );
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleRemoveTarget() {
    if (!token || !walletId) return;
    setError(null);
    setSavingEdit(true);
    try {
      const updated = await updateWallet(token, walletId, {
        target_amount_kobo: null,
      });
      setDetail(updated);
      hydrateEditFields(updated);
      setNotice("Goal target removed from wallet.");
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not remove wallet target."
      );
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleConfirmDelete() {
    if (!token || !walletId) return;
    setError(null);
    setDeleting(true);
    try {
      const res = await deleteWallet(token, walletId);
      navigate("/wallets", {
        state: { notice: res.message },
      });
    } catch (err) {
      setConfirmDeleteOpen(false);
      setError(
        err instanceof ApiError ? err.message : "Could not delete wallet."
      );
    } finally {
      setDeleting(false);
    }
  }

  const wallet = detail?.wallet ?? null;
  const style = wallet ? WALLET_CATEGORY_STYLE[wallet.category] : null;
  const hasTarget = Boolean(
    wallet && wallet.target_amount_kobo !== null && wallet.target_progress_pct !== null
  );
  const pendingTotalKobo = wallet
    ? wallet.pending_inflow_kobo + wallet.pending_outflow_kobo
    : 0;

  return (
    <div className="min-h-screen bg-[#F8FAFC] font-sans text-[#101828]">
      <AppTopNav activeTab="Wallets" />

      <main className="mx-auto max-w-[1120px] space-y-5 px-4 py-7 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[13px] text-[#667085]">
            <Link to="/wallets" className="text-[#475467] no-underline hover:text-[#101828]">
              Wallets
            </Link>
            <span>/</span>
            <span className="font-medium text-[#101828]">
              {wallet?.name ?? "Wallet Details"}
            </span>
          </div>

          <button
            type="button"
            onClick={() => navigate("/wallets")}
            className="cursor-pointer rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] px-3 py-1.5 text-[13px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
          >
            ← All Wallets
          </button>
        </div>

        {notice && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#BAE6FD] bg-[#F0F9FF] px-4 py-3 text-[13.5px] text-[#075985]"
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-semibold text-[#026AA2] hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-[14px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13.5px] text-[#991B1B]"
          >
            {error}
          </div>
        )}

        {loading ? (
          <div className="h-[320px] animate-pulse rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF]" />
        ) : !wallet || !style ? (
          <section className="rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF] p-8 text-center">
            <h1 className="m-0 text-[20px] font-semibold text-[#101828]">
              Wallet not found
            </h1>
            <p className="mt-2 mb-0 text-[14px] text-[#475467]">
              This wallet may have been deleted or is unavailable for your account.
            </p>
            <button
              type="button"
              onClick={() => navigate("/wallets")}
              className="mt-5 h-[42px] cursor-pointer rounded-[12px] border-0 bg-[#249AF3] px-5 text-[14px] font-medium text-[#FFFFFF]"
            >
              Return to Wallets
            </button>
          </section>
        ) : (
          <>
            {/* Top Summary Card */}
            <section className="rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs sm:p-7">
              <div className="flex flex-col justify-between gap-5 border-b border-[#EAECF0] pb-6 md:flex-row md:items-start">
                <div className="flex items-start gap-4">
                  <span
                    className={`inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] text-[18px] font-semibold text-[#FFFFFF] ${style.badgeBg}`}
                  >
                    {style.glyph}
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h1 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[24px]">
                        {wallet.name}
                      </h1>
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-medium ${style.pillClass}`}
                      >
                        {wallet.category}
                      </span>
                    </div>
                    {wallet.description && (
                      <p className="mt-1.5 mb-0 max-w-[600px] text-[13.5px] text-[#475467]">
                        {wallet.description}
                      </p>
                    )}
                    <p className="mt-1.5 mb-0 text-[12px] text-[#667085]">
                      Created {formatDateTime(wallet.created_at)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {detail?.move_to_salary_supported && (
                    <button
                      type="button"
                      disabled={!detail.move_to_salary_eligible}
                      title={
                        detail.move_to_salary_blocked_reason ??
                        "Move funds internally back to your Salary Account"
                      }
                      onClick={() => setMoveModalOpen(true)}
                      className="h-[40px] cursor-pointer rounded-[11px] border-0 bg-[#249AF3] px-4 text-[13.5px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Move to Salary Account
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      hydrateEditFields(detail!);
                      setEditing((prev) => !prev);
                    }}
                    className="h-[40px] cursor-pointer rounded-[11px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[13.5px] font-medium text-[#344054] transition-colors hover:bg-[#F9FAFB]"
                  >
                    {editing ? "Close Editor" : "Edit Wallet"}
                  </button>

                  <button
                    type="button"
                    onClick={() => setConfirmDeleteOpen(true)}
                    className="h-[40px] cursor-pointer rounded-[11px] border border-[#FECACA] bg-[#FEF2F2] px-4 text-[13.5px] font-medium text-[#B42318] transition-colors hover:bg-[#FEE2E2]"
                  >
                    Delete Wallet
                  </button>
                </div>
              </div>

              {detail?.move_to_salary_supported &&
                !detail.move_to_salary_eligible &&
                detail.move_to_salary_blocked_reason && (
                  <p className="mt-3 mb-0 text-[12px] text-[#667085]">
                    Move to Salary Account: {detail.move_to_salary_blocked_reason}
                  </p>
                )}

              {/* Financial KPIs (FR-10) */}
              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">
                    Available Balance
                  </p>
                  <p className="mt-1.5 mb-0 text-[24px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums">
                    {wallet.formatted_available_balance}
                  </p>
                </div>

                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">
                    Total Allocated to Wallet
                  </p>
                  <p className="mt-1.5 mb-0 text-[24px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums">
                    {wallet.formatted_total_allocated}
                  </p>
                </div>

                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">
                    Moved to Salary Account
                  </p>
                  <p className="mt-1.5 mb-0 text-[24px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums">
                    {wallet.formatted_total_moved_to_salary}
                  </p>
                </div>

                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">
                    Pending / Unavailable
                  </p>
                  <p className="mt-1.5 mb-0 text-[24px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums">
                    {pendingTotalKobo > 0
                      ? wallet.pending_inflow_kobo > 0
                        ? wallet.formatted_pending_inflow
                        : wallet.formatted_pending_outflow
                      : "₦0.00"}
                  </p>
                </div>
              </div>

              {/* Target Amount Progress — ONLY rendered when target is configured (FR-10) */}
              {hasTarget && (
                <div className="mt-6 rounded-[16px] border border-[#BAE6FD] bg-gradient-to-r from-[#F0F9FF] via-[#FFFFFF] to-[#FFFFFF] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="m-0 text-[13px] font-medium text-[#026AA2]">
                        Goal Target Progress
                      </p>
                      <p className="mt-1 mb-0 text-[20px] font-semibold text-[#101828] tabular-nums">
                        {wallet.formatted_available_balance}{" "}
                        <span className="text-[14px] font-normal text-[#667085]">
                          of {wallet.formatted_target_amount} ({wallet.target_progress_pct}%)
                        </span>
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEditing(true)}
                        className="h-[34px] cursor-pointer rounded-[9px] border border-[#BAE6FD] bg-[#FFFFFF] px-3 text-[12.5px] font-medium text-[#026AA2] hover:bg-[#F0F9FF]"
                      >
                        Edit Target
                      </button>
                      <button
                        type="button"
                        disabled={savingEdit}
                        onClick={() => void handleRemoveTarget()}
                        className="h-[34px] cursor-pointer rounded-[9px] border border-[#EAECF0] bg-[#FFFFFF] px-3 text-[12.5px] font-medium text-[#475467] hover:bg-[#F9FAFB] disabled:opacity-60"
                      >
                        Remove Target
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-[#E0F2FE]">
                    <div
                      className="h-full rounded-full bg-[#249AF3] transition-all"
                      style={{
                        width: `${Math.min(100, wallet.target_progress_pct ?? 0)}%`,
                      }}
                    />
                  </div>

                  <p className="mt-2.5 mb-0 text-[12.5px] text-[#475467]">
                    {wallet.target_reached
                      ? "Goal target reached! PaySplit targets are informational only — funds are never locked."
                      : `${wallet.formatted_remaining_to_target} left to reach this target. Targets are informational only and do not lock funds.`}
                  </p>
                </div>
              )}

              {/* Inline Edit Panel (FR-09 PUT /wallets/{id}) */}
              {editing && (
                <form
                  onSubmit={handleSaveEdit}
                  className="mt-6 space-y-4 rounded-[16px] border border-[#EAECF0] bg-[#F9FAFB] p-5"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="m-0 text-[16px] font-semibold text-[#101828]">
                      Edit Wallet Settings
                    </h2>
                    <button
                      type="button"
                      onClick={() => setEditing(false)}
                      className="cursor-pointer border-0 bg-transparent text-[13px] text-[#667085] hover:text-[#101828]"
                    >
                      Cancel
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="edit-wallet-name"
                        className="block text-[13px] font-medium text-[#344054]"
                      >
                        Wallet Name
                      </label>
                      <input
                        id="edit-wallet-name"
                        type="text"
                        required
                        maxLength={100}
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="mt-1 h-[42px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3 text-[13.5px] text-[#101828] focus:border-[#249AF3] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="edit-wallet-category"
                        className="block text-[13px] font-medium text-[#344054]"
                      >
                        Category
                      </label>
                      <select
                        id="edit-wallet-category"
                        value={editCategory}
                        onChange={(e) =>
                          setEditCategory(e.target.value as WalletCategory)
                        }
                        className="mt-1 h-[42px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3 text-[13.5px] text-[#101828] focus:border-[#249AF3] focus:outline-none"
                      >
                        {WALLET_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="edit-wallet-target"
                        className="block text-[13px] font-medium text-[#344054]"
                      >
                        Target Amount (₦) — clear to remove
                      </label>
                      <input
                        id="edit-wallet-target"
                        type="text"
                        inputMode="decimal"
                        value={editTargetNaira}
                        onChange={(e) => setEditTargetNaira(e.target.value)}
                        placeholder="Leave blank for no target"
                        className="mt-1 h-[42px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3 text-[13.5px] text-[#101828] tabular-nums focus:border-[#249AF3] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="edit-wallet-description"
                        className="block text-[13px] font-medium text-[#344054]"
                      >
                        Description
                      </label>
                      <input
                        id="edit-wallet-description"
                        type="text"
                        maxLength={500}
                        value={editDescription}
                        onChange={(e) => setEditDescription(e.target.value)}
                        placeholder="Optional description"
                        className="mt-1 h-[42px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3 text-[13.5px] text-[#101828] focus:border-[#249AF3] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end gap-2.5 pt-1">
                    <button
                      type="submit"
                      disabled={savingEdit}
                      className="h-[40px] cursor-pointer rounded-[10px] border-0 bg-[#249AF3] px-4 text-[13.5px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3] disabled:opacity-60"
                    >
                      {savingEdit ? "Saving..." : "Save Changes"}
                    </button>
                  </div>
                </form>
              )}
            </section>

            {/* Bottom Grid: Linked Rule + Recent Activity */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Linked Split Rule Card (FR-10 + Phase 8 ready) */}
              <section className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs lg:col-span-4">
                <h2 className="m-0 text-[16px] font-semibold text-[#101828]">
                  Linked Split Rule
                </h2>
                {detail?.linked_rule ? (
                  <div className="mt-4 space-y-3 rounded-[14px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                    <div>
                      <p className="m-0 text-[14px] font-semibold text-[#101828]">
                        {detail.linked_rule.name}
                      </p>
                      <p className="mt-1 mb-0 text-[13px] text-[#475467]">
                        {detail.linked_rule.formatted_allocation ?? detail.linked_rule.method} •
                        Priority {detail.linked_rule.priority} •{" "}
                        <span className="capitalize">{detail.linked_rule.status}</span>
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => navigate(`/split-rules/${detail.linked_rule!.id}/edit`)}
                        className="h-[36px] cursor-pointer rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3 text-[12.5px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
                      >
                        Reconfigure Rule
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate(`/split-rules/${detail.linked_rule!.id}`)}
                        className="h-[36px] cursor-pointer rounded-[10px] border-0 bg-transparent px-2 text-[12.5px] font-medium text-[#249AF3] hover:underline"
                      >
                        Review →
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 rounded-[14px] border border-dashed border-[#D0D5DD] bg-[#F9FAFB] p-4">
                    <p className="m-0 text-[13.5px] font-medium text-[#344054]">
                      No split rule linked yet
                    </p>
                    <p className="mt-1.5 mb-0 text-[12.5px] leading-relaxed text-[#667085]">
                      Each wallet supports one automatic salary split rule.
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        navigate(
                          `/split-rules/new?destinationType=wallet&destinationId=${encodeURIComponent(wallet.id)}`
                        )
                      }
                      className="mt-3 h-[36px] cursor-pointer rounded-[10px] border-0 bg-[#249AF3] px-3.5 text-[12.5px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3]"
                    >
                      + Create Split Rule
                    </button>
                  </div>
                )}
              </section>

              {/* Recent Wallet Activity (FR-10) */}
              <section className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs lg:col-span-8">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="m-0 text-[16px] font-semibold text-[#101828]">
                    Recent Wallet Activity
                  </h2>
                  <span className="text-[12.5px] text-[#667085]">
                    {detail?.activity_count ?? 0} total ledger entries
                  </span>
                </div>

                {!detail || detail.recent_activity.length === 0 ? (
                  <div className="mt-4 rounded-[14px] border border-dashed border-[#EAECF0] py-10 text-center text-[13.5px] text-[#667085]">
                    No allocations or movements recorded on this wallet yet.
                  </div>
                ) : (
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full border-collapse text-left text-[13px]">
                      <thead>
                        <tr className="border-y border-[#EAECF0] bg-[#F9FAFB] text-[12px] font-medium text-[#667085]">
                          <th className="py-2.5 pl-3 pr-4">Activity</th>
                          <th className="py-2.5 pr-4">Reference</th>
                          <th className="py-2.5 pr-4">Date</th>
                          <th className="py-2.5 pr-4">Status</th>
                          <th className="py-2.5 pr-3 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F2F4F7]">
                        {detail.recent_activity.map((item) => {
                          const isCredit = item.direction === "credit";
                          return (
                            <tr
                              key={`${item.transaction_id}-${item.direction}`}
                              onClick={() => navigate(`/transactions/${item.transaction_id}`)}
                              className="cursor-pointer transition-colors hover:bg-[#F9FAFB]"
                            >
                              <td className="py-3 pl-3 pr-4">
                                <p className="m-0 font-medium text-[#101828]">
                                  {formatTransactionType(item.transaction_type)}
                                </p>
                                {item.description && (
                                  <p className="m-0 text-[11.5px] text-[#667085]">
                                    {item.description}
                                  </p>
                                )}
                              </td>
                              <td className="py-3 pr-4 font-mono text-[12px] text-[#475467]">
                                {item.reference}
                              </td>
                              <td className="py-3 pr-4 whitespace-nowrap text-[#475467]">
                                {formatDateTime(item.occurred_at)}
                              </td>
                              <td className="py-3 pr-4">
                                <span
                                  className={[
                                    "inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-medium capitalize",
                                    item.status === "successful"
                                      ? "bg-[#ECFDF3] text-[#067647]"
                                      : item.status === "pending"
                                        ? "bg-[#FFFAEB] text-[#B54708]"
                                        : "bg-[#FEF2F2] text-[#B42318]",
                                  ].join(" ")}
                                >
                                  {item.status}
                                </span>
                              </td>
                              <td
                                className={[
                                  "py-3 pr-3 text-right font-semibold whitespace-nowrap tabular-nums",
                                  isCredit ? "text-[#067647]" : "text-[#101828]",
                                ].join(" ")}
                              >
                                {isCredit ? "+" : "-"}
                                {item.formatted_amount}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </main>

      {/* Delete Wallet Confirmation / Guard Modal */}
      {confirmDeleteOpen && wallet && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-wallet-heading"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1523]/40 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleting) {
              setConfirmDeleteOpen(false);
            }
          }}
        >
          <div className="w-full max-w-[420px] rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xl">
            <h2
              id="delete-wallet-heading"
              className="m-0 text-[18px] font-semibold text-[#101828]"
            >
              Delete "{wallet.name}"?
            </h2>

            {wallet.can_delete ? (
              <p className="mt-2 mb-0 text-[13.5px] leading-relaxed text-[#475467]">
                This wallet has a zero balance and no pending transactions. Removing it will
                not delete historical ledger records.
              </p>
            ) : (
              <div className="mt-3 rounded-[12px] border border-[#FEDF89] bg-[#FFFAEB] p-3.5 text-[13px] text-[#B54708]">
                {wallet.delete_blocked_reason ||
                  "Wallets with a non-zero balance or pending transactions cannot be deleted."}
              </div>
            )}

            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeleteOpen(false)}
                className="h-[40px] cursor-pointer rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[13.5px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
              >
                Cancel
              </button>
              {wallet.can_delete && (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleConfirmDelete()}
                  className="h-[40px] cursor-pointer rounded-[10px] border-0 bg-[#E11D48] px-4 text-[13.5px] font-medium text-[#FFFFFF] hover:bg-[#BE123C] disabled:opacity-60"
                >
                  {deleting ? "Deleting..." : "Confirm Delete"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {detail?.move_to_salary_supported && wallet && (
        <MoveToSalaryModal
          open={moveModalOpen}
          wallet={wallet}
          onClose={() => setMoveModalOpen(false)}
          onCompleted={(moveResult) => {
            setNotice(moveResult.message);
            setRefreshTick((t) => t + 1);
          }}
        />
      )}
    </div>
  );
}
