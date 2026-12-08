import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  BENEFICIARY_CATEGORIES,
  deleteBeneficiary,
  fetchBanks,
  fetchBeneficiaryDetail,
  lookupBeneficiaryAccount,
  updateBeneficiary,
  type BankOption,
  type BeneficiaryCategory,
  type BeneficiaryDetailResponse,
  type BeneficiaryLookupResponse,
} from "../api/beneficiaries";
import { AppTopNav } from "../components/AppTopNav";
import { useAuth } from "../context/AuthContext";
import { BENEFICIARY_CATEGORY_STYLE } from "../utils/beneficiary";

interface BeneficiaryDetailLocationState {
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

export function BeneficiaryDetailPage() {
  const { beneficiaryId } = useParams<{ beneficiaryId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { token } = useAuth();

  const initialNotice =
    (location.state as BeneficiaryDetailLocationState | null)?.notice ?? null;

  const [detail, setDetail] = useState<BeneficiaryDetailResponse | null>(null);
  const [banks, setBanks] = useState<BankOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(initialNotice);

  // Edit panel state
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editCategory, setEditCategory] = useState<BeneficiaryCategory>("Family");
  const [editNarration, setEditNarration] = useState("");
  const [changeAccount, setChangeAccount] = useState(false);
  const [editBankCode, setEditBankCode] = useState("");
  const [editAccountNumber, setEditAccountNumber] = useState("");
  const [editLookup, setEditLookup] = useState<BeneficiaryLookupResponse | null>(
    null
  );
  const [editConfirmed, setEditConfirmed] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  // Soft-delete modal
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Selected transfer receipt modal (FR-13)
  const [selectedTransfer, setSelectedTransfer] =
    useState<BeneficiaryDetailResponse["recent_transfers"][number] | null>(null);

  const hydrateEditFields = useCallback((res: BeneficiaryDetailResponse) => {
    setEditName(res.beneficiary.name);
    setEditCategory(res.beneficiary.category);
    setEditNarration(res.beneficiary.narration ?? "");
    setEditBankCode(res.beneficiary.bank_code);
    setEditAccountNumber("");
    setChangeAccount(false);
    setEditLookup(null);
    setEditConfirmed(false);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    if (!token || !beneficiaryId) {
      setLoading(false);
      return () => controller.abort();
    }

    setLoading(true);
    Promise.all([
      fetchBeneficiaryDetail(token, beneficiaryId, controller.signal),
      fetchBanks(controller.signal),
    ])
      .then(([res, bankList]) => {
        if (!controller.signal.aborted) {
          setDetail(res);
          setBanks(bankList.banks);
          hydrateEditFields(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Unable to load beneficiary details."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [token, beneficiaryId, hydrateEditFields]);

  async function handleVerifyChangedAccount() {
    if (!token) return;
    setError(null);
    if (!editBankCode || !/^\d{10}$/.test(editAccountNumber.trim())) {
      setError("Select a bank and enter a valid 10-digit NUBAN account number.");
      return;
    }

    setLookingUp(true);
    try {
      const res = await lookupBeneficiaryAccount(token, {
        bank_code: editBankCode,
        account_number: editAccountNumber.trim(),
      });
      setEditLookup(res);
      setEditConfirmed(false);
    } catch (err) {
      setEditLookup(null);
      setEditConfirmed(false);
      setError(
        err instanceof ApiError
          ? err.message
          : "Account verification failed."
      );
    } finally {
      setLookingUp(false);
    }
  }

  async function handleSaveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !beneficiaryId) return;
    setError(null);

    const cleanName = editName.trim();
    if (!cleanName) {
      setError("Beneficiary name is required.");
      return;
    }

    if (changeAccount) {
      if (!editLookup || !editConfirmed) {
        setError(
          "Verify and confirm the new bank account details before saving."
        );
        return;
      }
    }

    setSavingEdit(true);
    try {
      const updated = await updateBeneficiary(token, beneficiaryId, {
        name: cleanName,
        category: editCategory,
        narration: editNarration.trim() || null,
        ...(changeAccount && editLookup
          ? {
              bank_code: editBankCode,
              account_number: editAccountNumber.trim(),
              confirmed_account_name: editLookup.account_name,
            }
          : {}),
      });
      setDetail(updated);
      hydrateEditFields(updated);
      setEditing(false);
      setNotice("Beneficiary details updated.");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not update beneficiary details."
      );
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleConfirmDelete() {
    if (!token || !beneficiaryId) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await deleteBeneficiary(token, beneficiaryId);
      navigate("/destinations?tab=beneficiary", { state: { notice: res.message } });
    } catch (err) {
      setConfirmDeleteOpen(false);
      setError(
        err instanceof ApiError ? err.message : "Could not remove beneficiary."
      );
    } finally {
      setDeleting(false);
    }
  }

  const beneficiary = detail?.beneficiary ?? null;
  const style = beneficiary
    ? BENEFICIARY_CATEGORY_STYLE[beneficiary.category]
    : null;

  return (
    <div className="min-h-screen bg-[#F8FAFC] font-sans text-[#101828]">
      <AppTopNav activeTab="Beneficiaries" />

      <main className="mx-auto max-w-[1120px] space-y-5 px-4 py-7 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[13px] text-[#667085]">
            <Link
              to="/destinations?tab=beneficiary"
              className="text-[#475467] no-underline hover:text-[#101828]"
            >
              Beneficiaries
            </Link>
            <span>/</span>
            <span className="font-medium text-[#101828]">
              {beneficiary?.name ?? "Beneficiary Details"}
            </span>
          </div>

          <button
            type="button"
            onClick={() => navigate("/destinations?tab=beneficiary")}
            className="cursor-pointer rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] px-3 py-1.5 text-[13px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
          >
            ← All Beneficiaries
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
          <div className="h-[300px] animate-pulse rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF]" />
        ) : !beneficiary || !style ? (
          <section className="rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF] p-8 text-center">
            <h1 className="m-0 text-[20px] font-semibold text-[#101828]">
              Beneficiary not found
            </h1>
            <p className="mt-2 mb-0 text-[14px] text-[#475467]">
              This beneficiary may have been removed or is unavailable.
            </p>
            <button
              type="button"
              onClick={() => navigate("/destinations?tab=beneficiary")}
              className="mt-5 h-[42px] cursor-pointer rounded-[12px] border-0 bg-[#249AF3] px-5 text-[14px] font-medium text-[#FFFFFF]"
            >
              Return to Beneficiaries
            </button>
          </section>
        ) : (
          <>
            {/* Top Beneficiary Summary Card (FR-13 — no wallet balance displayed) */}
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
                        {beneficiary.name}
                      </h1>
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-medium ${style.pillClass}`}
                      >
                        {beneficiary.category}
                      </span>
                    </div>
                    <p className="mt-1.5 mb-0 text-[12.5px] text-[#667085]">
                      Added on {formatDateTime(beneficiary.created_at)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      hydrateEditFields(detail!);
                      setEditing((prev) => !prev);
                    }}
                    className="h-[40px] cursor-pointer rounded-[11px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[13.5px] font-medium text-[#344054] transition-colors hover:bg-[#F9FAFB]"
                  >
                    {editing ? "Close Editor" : "Edit Beneficiary"}
                  </button>

                  <button
                    type="button"
                    onClick={() => setConfirmDeleteOpen(true)}
                    className="h-[40px] cursor-pointer rounded-[11px] border border-[#FECACA] bg-[#FEF2F2] px-4 text-[13.5px] font-medium text-[#B42318] transition-colors hover:bg-[#FEE2E2]"
                  >
                    Remove Beneficiary
                  </button>
                </div>
              </div>

              {/* Recipient Bank Details Grid (Masked Account Number by default) */}
              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">Bank Name</p>
                  <p className="mt-1.5 mb-0 text-[17px] font-semibold text-[#101828]">
                    {beneficiary.bank_name}
                  </p>
                </div>

                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">
                    Account Number
                  </p>
                  <p className="mt-1.5 mb-0 font-mono text-[17px] font-semibold text-[#101828]">
                    {beneficiary.account_number_masked}
                  </p>
                </div>

                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">
                    Verified Account Name
                  </p>
                  <p className="mt-1.5 mb-0 text-[17px] font-semibold text-[#101828]">
                    {beneficiary.account_name}
                  </p>
                </div>

                <div className="rounded-[16px] border border-[#EAECF0] bg-[#F8FAFC] p-4">
                  <p className="m-0 text-[12px] font-medium text-[#667085]">
                    Default Narration
                  </p>
                  <p className="mt-1.5 mb-0 text-[15px] font-medium text-[#101828]">
                    {beneficiary.narration || "None provided"}
                  </p>
                </div>
              </div>

              {/* Inline Edit Panel (FR-12) */}
              {editing && (
                <form
                  onSubmit={handleSaveEdit}
                  className="mt-6 space-y-4 rounded-[16px] border border-[#EAECF0] bg-[#F9FAFB] p-5"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="m-0 text-[16px] font-semibold text-[#101828]">
                      Edit Beneficiary Details
                    </h2>
                    <button
                      type="button"
                      onClick={() => setEditing(false)}
                      className="cursor-pointer border-0 bg-transparent text-[13px] text-[#667085] hover:text-[#101828]"
                    >
                      Cancel
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label
                        htmlFor="edit-ben-name"
                        className="block text-[13px] font-medium text-[#344054]"
                      >
                        Beneficiary Name
                      </label>
                      <input
                        id="edit-ben-name"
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
                        htmlFor="edit-ben-category"
                        className="block text-[13px] font-medium text-[#344054]"
                      >
                        Category
                      </label>
                      <select
                        id="edit-ben-category"
                        value={editCategory}
                        onChange={(e) =>
                          setEditCategory(e.target.value as BeneficiaryCategory)
                        }
                        className="mt-1 h-[42px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3 text-[13.5px] text-[#101828] focus:border-[#249AF3] focus:outline-none"
                      >
                        {BENEFICIARY_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="edit-ben-narration"
                        className="block text-[13px] font-medium text-[#344054]"
                      >
                        Narration / Reference
                      </label>
                      <input
                        id="edit-ben-narration"
                        type="text"
                        maxLength={255}
                        value={editNarration}
                        onChange={(e) => setEditNarration(e.target.value)}
                        placeholder="Optional reference"
                        className="mt-1 h-[42px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3 text-[13.5px] text-[#101828] focus:border-[#249AF3] focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Optional Revalidated Bank/Account Change */}
                  <div className="border-t border-[#EAECF0] pt-3">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium text-[#344054]">
                      <input
                        type="checkbox"
                        checked={changeAccount}
                        onChange={(e) => {
                          setChangeAccount(e.target.checked);
                          setEditLookup(null);
                          setEditConfirmed(false);
                        }}
                        className="h-4 w-4 accent-[#249AF3]"
                      />
                      <span>Change bank or account number (requires re-verification)</span>
                    </label>

                    {changeAccount && (
                      <div className="mt-3 space-y-3 rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] p-4">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label
                              htmlFor="edit-ben-bank"
                              className="block text-[12.5px] font-medium text-[#344054]"
                            >
                              New Bank
                            </label>
                            <select
                              id="edit-ben-bank"
                              value={editBankCode}
                              onChange={(e) => {
                                setEditBankCode(e.target.value);
                                setEditLookup(null);
                                setEditConfirmed(false);
                              }}
                              className="mt-1 h-[40px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3 text-[13px]"
                            >
                              {banks.map((b) => (
                                <option key={b.bank_code} value={b.bank_code}>
                                  {b.bank_name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label
                              htmlFor="edit-ben-acc"
                              className="block text-[12.5px] font-medium text-[#344054]"
                            >
                              New Account Number (10 digits)
                            </label>
                            <div className="mt-1 flex gap-2">
                              <input
                                id="edit-ben-acc"
                                type="text"
                                inputMode="numeric"
                                maxLength={10}
                                value={editAccountNumber}
                                onChange={(e) => {
                                  setEditAccountNumber(
                                    e.target.value.replace(/\D/g, "").slice(0, 10)
                                  );
                                  setEditLookup(null);
                                  setEditConfirmed(false);
                                }}
                                placeholder="0123456789"
                                className="h-[40px] min-w-0 flex-1 rounded-[10px] border border-[#D0D5DD] px-3 font-mono text-[13px]"
                              />
                              <button
                                type="button"
                                disabled={lookingUp || editAccountNumber.length !== 10}
                                onClick={() => void handleVerifyChangedAccount()}
                                className="h-[40px] cursor-pointer rounded-[10px] border border-[#249AF3] bg-[#F0F9FF] px-3 text-[12.5px] font-semibold text-[#026AA2] disabled:opacity-50"
                              >
                                {lookingUp ? "Checking..." : "Verify"}
                              </button>
                            </div>
                          </div>
                        </div>

                        {editLookup && (
                          <div className="rounded-[10px] border border-[#ABEFC6] bg-[#ECFDF3] p-3">
                            <p className="m-0 text-[13px] font-semibold text-[#101828]">
                              Resolved: {editLookup.account_name} ({editLookup.bank_name})
                            </p>
                            <label className="mt-2 flex cursor-pointer items-center gap-2 text-[12.5px] font-medium text-[#067647]">
                              <input
                                type="checkbox"
                                checked={editConfirmed}
                                onChange={(e) => setEditConfirmed(e.target.checked)}
                                className="h-4 w-4 accent-[#067647]"
                              />
                              <span>Confirm updated recipient account name</span>
                            </label>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex justify-end gap-2.5 pt-1">
                    <button
                      type="submit"
                      disabled={savingEdit || (changeAccount && !editConfirmed)}
                      className="h-[40px] cursor-pointer rounded-[10px] border-0 bg-[#249AF3] px-4 text-[13.5px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3] disabled:opacity-60"
                    >
                      {savingEdit ? "Saving..." : "Save Changes"}
                    </button>
                  </div>
                </form>
              )}
            </section>

            {/* Bottom Grid: Linked Rule + Recent Transfers */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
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
                      Each beneficiary supports one automatic salary split rule.
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        navigate(
                          `/split-rules/new?destinationType=beneficiary&destinationId=${encodeURIComponent(beneficiary.id)}`
                        )
                      }
                      className="mt-3 h-[36px] cursor-pointer rounded-[10px] border-0 bg-[#249AF3] px-3.5 text-[12.5px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3]"
                    >
                      + Create Split Rule
                    </button>
                  </div>
                )}
              </section>

              <section className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs lg:col-span-8">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="m-0 text-[16px] font-semibold text-[#101828]">
                    Recent Transfers
                  </h2>
                  <span className="text-[12.5px] text-[#667085]">
                    {detail?.transfer_count ?? 0} total transfers
                  </span>
                </div>

                {!detail || detail.recent_transfers.length === 0 ? (
                  <div className="mt-4 rounded-[14px] border border-dashed border-[#EAECF0] py-10 text-center text-[13.5px] text-[#667085]">
                    No transfers sent to this beneficiary yet.
                  </div>
                ) : (
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full border-collapse text-left text-[13px]">
                      <thead>
                        <tr className="border-y border-[#EAECF0] bg-[#F9FAFB] text-[12px] font-medium text-[#667085]">
                          <th className="py-2.5 pl-3 pr-4">Reference</th>
                          <th className="py-2.5 pr-4">Description</th>
                          <th className="py-2.5 pr-4">Date</th>
                          <th className="py-2.5 pr-4">Status</th>
                          <th className="py-2.5 pr-3 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F2F4F7]">
                        {detail.recent_transfers.map((item) => (
                          <tr
                            key={item.transaction_id}
                            onClick={() => setSelectedTransfer(item)}
                            className="cursor-pointer transition-colors hover:bg-[#F9FAFB]"
                          >
                            <td className="py-3 pl-3 pr-4 font-mono text-[12px] text-[#249AF3]">
                              {item.reference}
                            </td>
                            <td className="py-3 pr-4 text-[#475467]">
                              {item.description || "Beneficiary Transfer"}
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
                            <td className="py-3 pr-3 text-right font-semibold whitespace-nowrap text-[#101828] tabular-nums">
                              {item.formatted_amount}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </main>

      {/* Soft-Delete Confirmation Modal */}
      {confirmDeleteOpen && beneficiary && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-ben-heading"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1523]/40 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleting) {
              setConfirmDeleteOpen(false);
            }
          }}
        >
          <div className="w-full max-w-[420px] rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xl">
            <h2
              id="delete-ben-heading"
              className="m-0 text-[18px] font-semibold text-[#101828]"
            >
              Remove "{beneficiary.name}"?
            </h2>
            <p className="mt-2 mb-0 text-[13.5px] leading-relaxed text-[#475467]">
              This beneficiary will no longer appear in your active recipients list. Existing
              historical transfer records and ledger entries remain safely preserved.
            </p>
            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeleteOpen(false)}
                className="h-[40px] cursor-pointer rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[13.5px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="h-[40px] cursor-pointer rounded-[10px] border-0 bg-[#E11D48] px-4 text-[13.5px] font-medium text-[#FFFFFF] hover:bg-[#BE123C] disabled:opacity-60"
              >
                {deleting ? "Removing..." : "Remove Beneficiary"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Transfer Receipt Modal (FR-13) */}
      {selectedTransfer && beneficiary && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="transfer-receipt-heading"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1523]/40 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedTransfer(null);
            }
          }}
        >
          <div className="w-full max-w-[440px] rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-[#EAECF0] pb-4">
              <div>
                <p className="m-0 text-[12px] font-medium text-[#667085]">
                  Transfer Receipt
                </p>
                <h2
                  id="transfer-receipt-heading"
                  className="mt-1 mb-0 text-[22px] font-semibold text-[#101828] tabular-nums"
                >
                  {selectedTransfer.formatted_amount}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTransfer(null)}
                aria-label="Close receipt"
                className="h-8 w-8 cursor-pointer rounded-lg border-0 bg-transparent text-[#667085] hover:bg-[#F2F4F7] hover:text-[#101828]"
              >
                ×
              </button>
            </div>

            <dl className="mt-4 space-y-2.5 text-[13px]">
              <div className="flex justify-between gap-3">
                <dt className="text-[#667085]">Status</dt>
                <dd className="m-0 font-medium capitalize text-[#101828]">
                  {selectedTransfer.status}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#667085]">Recipient</dt>
                <dd className="m-0 font-medium text-[#101828]">
                  {beneficiary.account_name} ({beneficiary.bank_name})
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#667085]">Account</dt>
                <dd className="m-0 font-mono text-[#101828]">
                  {beneficiary.account_number_masked}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#667085]">Reference</dt>
                <dd className="m-0 font-mono text-[#101828]">
                  {selectedTransfer.reference}
                </dd>
              </div>
              {selectedTransfer.provider_reference && (
                <div className="flex justify-between gap-3">
                  <dt className="text-[#667085]">Provider Ref</dt>
                  <dd className="m-0 font-mono text-[#101828]">
                    {selectedTransfer.provider_reference}
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-[#667085]">Date</dt>
                <dd className="m-0 text-[#101828]">
                  {formatDateTime(selectedTransfer.occurred_at)}
                </dd>
              </div>
              {selectedTransfer.description && (
                <div className="flex justify-between gap-3">
                  <dt className="text-[#667085]">Description</dt>
                  <dd className="m-0 text-right text-[#101828]">
                    {selectedTransfer.description}
                  </dd>
                </div>
              )}
            </dl>

            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedTransfer(null)}
                className="h-[40px] cursor-pointer rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[13.5px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
