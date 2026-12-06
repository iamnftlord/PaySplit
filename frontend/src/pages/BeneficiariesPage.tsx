import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  BENEFICIARY_CATEGORIES,
  fetchBeneficiaries,
  type BeneficiaryCategory,
  type BeneficiaryListResponse,
} from "../api/beneficiaries";
import { AppTopNav } from "../components/AppTopNav";
import { useAuth } from "../context/AuthContext";
import { BENEFICIARY_CATEGORY_STYLE } from "../utils/beneficiary";

interface BeneficiariesLocationState {
  notice?: string;
}

export function BeneficiariesPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { token } = useAuth();

  const initialNotice =
    (location.state as BeneficiariesLocationState | null)?.notice ?? null;

  const [selectedCategory, setSelectedCategory] = useState<BeneficiaryCategory | "All">(
    "All"
  );
  const [data, setData] = useState<BeneficiaryListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(initialNotice);

  useEffect(() => {
    const controller = new AbortController();
    if (!token) {
      setLoading(false);
      return () => controller.abort();
    }

    setLoading(true);
    fetchBeneficiaries(
      token,
      selectedCategory === "All" ? null : selectedCategory,
      controller.signal
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError ? err.message : "Unable to load beneficiaries."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [token, selectedCategory]);

  const beneficiaries = data?.beneficiaries ?? [];
  const uniqueBanksCount = new Set(beneficiaries.map((b) => b.bank_code)).size;
  const uniqueCategoriesCount = new Set(beneficiaries.map((b) => b.category)).size;

  return (
    <div className="min-h-screen bg-[#F8FAFC] font-sans text-[#101828]">
      <AppTopNav activeTab="Beneficiaries" />

      {/* Atmospheric Dark Header */}
      <section
        aria-label="Beneficiaries overview header"
        className="relative overflow-hidden text-[#FFFFFF]"
        style={{
          background:
            "radial-gradient(50% 130% at 50% 45%, #072844 0%, #041525 58%, #020810 100%)",
        }}
      >
        <div className="mx-auto flex max-w-[1200px] flex-col gap-5 px-4 py-7 sm:px-8 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="m-0 text-[12px] font-medium tracking-wide text-[#7DD3FC] uppercase">
              External Recipients
            </p>
            <h1 className="mt-1 mb-0 text-[26px] font-semibold tracking-[-0.02em] text-[#FFFFFF] sm:text-[30px]">
              Beneficiaries
            </h1>
            <p className="mt-1.5 mb-0 max-w-[560px] text-[13.5px] leading-relaxed text-[#98A2B3]">
              Verify and save external bank recipients for landlords, family support, and bills.
              Saving a beneficiary never initiates a transfer.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => navigate("/dashboard")}
              className="inline-flex h-[42px] cursor-pointer items-center rounded-[12px] border border-white/20 bg-white/5 px-4 text-[13.5px] font-medium text-[#FFFFFF] transition-colors hover:bg-white/10"
            >
              Back to Dashboard
            </button>
            <button
              type="button"
              onClick={() => navigate("/beneficiaries/new")}
              className="inline-flex h-[42px] cursor-pointer items-center gap-1.5 rounded-[12px] border-0 bg-[#249AF3] px-4 text-[13.5px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3]"
            >
              <span>+ Add Beneficiary</span>
            </button>
          </div>
        </div>
      </section>

      {/* Summary Metrics Strip */}
      <section aria-label="Beneficiary summary" className="border-b border-[#EAECF0] bg-[#FFFFFF]">
        <div className="mx-auto grid max-w-[1200px] grid-cols-1 gap-4 px-4 py-5 sm:grid-cols-3 sm:px-8">
          <div className="rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
            <p className="m-0 text-[12.5px] font-medium text-[#667085]">
              {selectedCategory === "All"
                ? "Saved Beneficiaries"
                : `${selectedCategory} Beneficiaries`}
            </p>
            <p className="mt-2 mb-0 text-[26px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums">
              {data?.beneficiary_count ?? 0}
            </p>
          </div>

          <div className="rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
            <p className="m-0 text-[12.5px] font-medium text-[#667085]">
              Destination Banks
            </p>
            <p className="mt-2 mb-0 text-[26px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums">
              {uniqueBanksCount}
            </p>
          </div>

          <div className="rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
            <p className="m-0 text-[12.5px] font-medium text-[#667085]">
              Categories Used
            </p>
            <p className="mt-2 mb-0 text-[26px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums">
              {uniqueCategoriesCount}
            </p>
          </div>
        </div>
      </section>

      {/* Main Content */}
      <main className="mx-auto max-w-[1200px] space-y-5 px-4 py-6 sm:px-8">
        {notice && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#ABEFC6] bg-[#ECFDF3] px-4 py-3 text-[13.5px] text-[#067647]"
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-semibold text-[#067647] hover:underline"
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

        {/* Category Filter Tabs */}
        <div
          role="tablist"
          aria-label="Filter beneficiaries by category"
          className="flex flex-wrap items-center gap-2"
        >
          {(["All", ...BENEFICIARY_CATEGORIES] as const).map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedCategory(cat)}
                className={[
                  "cursor-pointer rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors",
                  active
                    ? "border-[#249AF3] bg-[#249AF3] text-[#FFFFFF]"
                    : "border-[#EAECF0] bg-[#FFFFFF] text-[#475467] hover:border-[#D0D5DD] hover:text-[#101828]",
                ].join(" ")}
              >
                {cat}
              </button>
            );
          })}
        </div>

        {/* Loading State */}
        {loading ? (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((slot) => (
              <div
                key={slot}
                className="h-[195px] animate-pulse rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6"
              />
            ))}
          </div>
        ) : beneficiaries.length === 0 ? (
          /* Empty State */
          <section
            aria-label="No beneficiaries empty state"
            className="rounded-[22px] border border-dashed border-[#D0D5DD] bg-[#FFFFFF] px-6 py-12 text-center shadow-xs"
          >
            <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F0F9FF] text-[20px] font-semibold text-[#249AF3]">
              ⇄
            </div>
            <h2 className="mt-4 mb-0 text-[19px] font-semibold text-[#101828]">
              {selectedCategory === "All"
                ? "No Beneficiaries Saved Yet"
                : `No ${selectedCategory} Beneficiaries Found`}
            </h2>
            <p className="mx-auto mt-2 mb-0 max-w-[460px] text-[14px] leading-relaxed text-[#475467]">
              {selectedCategory === "All"
                ? "Add verified external recipients such as family, landlords, or service providers so they are ready when setting up automated split rules."
                : `You haven't saved any ${selectedCategory} beneficiaries yet. Add one now or switch category filters.`}
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              {selectedCategory !== "All" && (
                <button
                  type="button"
                  onClick={() => setSelectedCategory("All")}
                  className="h-[42px] cursor-pointer rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[13.5px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
                >
                  Show All Categories
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate("/beneficiaries/new")}
                className="h-[42px] cursor-pointer rounded-[12px] border-0 bg-[#249AF3] px-5 text-[13.5px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3]"
              >
                + Add First Beneficiary
              </button>
            </div>
          </section>
        ) : (
          /* Responsive Beneficiaries Cards Grid */
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {beneficiaries.map((ben) => {
              const style = BENEFICIARY_CATEGORY_STYLE[ben.category];
              return (
                <article
                  key={ben.id}
                  className="flex flex-col justify-between rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-5 shadow-xs transition-all hover:border-[#D0D5DD] hover:shadow-md sm:p-6"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] text-[15px] font-semibold text-[#FFFFFF] ${style.badgeBg}`}
                        >
                          {style.glyph}
                        </span>
                        <div className="min-w-0">
                          <h2 className="m-0 truncate text-[16px] font-semibold text-[#101828]">
                            {ben.name}
                          </h2>
                          <span
                            className={`mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${style.pillClass}`}
                          >
                            {ben.category}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 space-y-2 rounded-[14px] bg-[#F8FAFC] p-3.5 text-[13px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#667085]">Bank</span>
                        <span className="font-medium text-[#101828]">{ben.bank_name}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#667085]">Account</span>
                        <span className="font-mono font-medium text-[#101828]">
                          {ben.account_number_masked}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#667085]">Holder</span>
                        <span className="truncate font-medium text-[#101828]">
                          {ben.account_name}
                        </span>
                      </div>
                    </div>

                    {ben.narration && (
                      <p className="mt-3 mb-0 truncate text-[12.5px] text-[#667085]">
                        Note: {ben.narration}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-[#F2F4F7] pt-3.5 text-[13px]">
                    <span className="text-[12px] text-[#667085]">Verified recipient</span>
                    <button
                      type="button"
                      onClick={() => navigate(`/beneficiaries/${ben.id}`)}
                      className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-[#249AF3] hover:text-[#1A8CE3]"
                    >
                      View Details →
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
