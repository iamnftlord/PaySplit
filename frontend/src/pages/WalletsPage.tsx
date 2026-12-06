import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  WALLET_CATEGORIES,
  fetchWallets,
  type WalletCategory,
  type WalletListResponse,
} from "../api/wallets";
import { AppTopNav } from "../components/AppTopNav";
import { useAuth } from "../context/AuthContext";
import { WALLET_CATEGORY_STYLE } from "../utils/wallet";

interface WalletsLocationState {
  notice?: string;
}

export function WalletsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { token } = useAuth();

  const initialNotice =
    (location.state as WalletsLocationState | null)?.notice ?? null;

  const [selectedCategory, setSelectedCategory] = useState<WalletCategory | "All">("All");
  const [data, setData] = useState<WalletListResponse | null>(null);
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
    fetchWallets(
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
          err instanceof ApiError ? err.message : "Unable to load your wallets."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [token, selectedCategory]);

  const wallets = data?.wallets ?? [];

  return (
    <div className="min-h-screen bg-[#F8FAFC] font-sans text-[#101828]">
      <AppTopNav activeTab="Wallets" />

      {/* Dark Atmospheric Header */}
      <section
        aria-label="Wallets overview header"
        className="relative overflow-hidden text-[#FFFFFF]"
        style={{
          background:
            "radial-gradient(50% 130% at 50% 45%, #072844 0%, #041525 58%, #020810 100%)",
        }}
      >
        <div className="mx-auto flex max-w-[1200px] flex-col gap-5 px-4 py-7 sm:px-8 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="m-0 text-[12px] font-medium tracking-wide text-[#7DD3FC] uppercase">
              Goal Vaults
            </p>
            <h1 className="mt-1 mb-0 text-[26px] font-semibold tracking-[-0.02em] text-[#FFFFFF] sm:text-[30px]">
              Purpose Wallets
            </h1>
            <p className="mt-1.5 mb-0 max-w-[560px] text-[13.5px] leading-relaxed text-[#98A2B3]">
              Organize your salary goals into dedicated internal PaySplit wallets with optional
              targets. Targets track progress only and never lock your funds.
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
              onClick={() => navigate("/wallets/new")}
              className="inline-flex h-[42px] cursor-pointer items-center gap-1.5 rounded-[12px] border-0 bg-[#249AF3] px-4 text-[13.5px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3]"
            >
              <span>+ Create Wallet</span>
            </button>
          </div>
        </div>
      </section>

      {/* Summary Strip */}
      <section aria-label="Wallet metrics" className="border-b border-[#EAECF0] bg-[#FFFFFF]">
        <div className="mx-auto grid max-w-[1200px] grid-cols-1 gap-4 px-4 py-5 sm:grid-cols-3 sm:px-8">
          <div className="rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
            <p className="m-0 text-[12.5px] font-medium text-[#667085]">
              Total Balance in Wallets
            </p>
            <p className="mt-2 mb-0 text-[26px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums">
              {data?.formatted_total_balance ?? "₦0.00"}
            </p>
          </div>

          <div className="rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
            <p className="m-0 text-[12.5px] font-medium text-[#667085]">
              {selectedCategory === "All" ? "Active Wallets" : `${selectedCategory} Wallets`}
            </p>
            <p className="mt-2 mb-0 text-[26px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums">
              {data?.wallet_count ?? 0}
            </p>
          </div>

          <div className="rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
            <p className="m-0 text-[12.5px] font-medium text-[#667085]">
              Wallets With Targets
            </p>
            <p className="mt-2 mb-0 text-[26px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums">
              {data?.target_wallet_count ?? 0}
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
          aria-label="Filter wallets by category"
          className="flex flex-wrap items-center gap-2"
        >
          {(["All", ...WALLET_CATEGORIES] as const).map((cat) => {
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
                className="h-[210px] animate-pulse rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6"
              />
            ))}
          </div>
        ) : wallets.length === 0 ? (
          /* Empty State */
          <section
            aria-label="No wallets empty state"
            className="rounded-[22px] border border-dashed border-[#D0D5DD] bg-[#FFFFFF] px-6 py-12 text-center shadow-xs"
          >
            <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F0F9FF] text-[24px] font-semibold text-[#249AF3]">
              ₦
            </div>
            <h2 className="mt-4 mb-0 text-[19px] font-semibold text-[#101828]">
              {selectedCategory === "All"
                ? "No Wallets Created Yet"
                : `No ${selectedCategory} Wallets Found`}
            </h2>
            <p className="mx-auto mt-2 mb-0 max-w-[440px] text-[14px] leading-relaxed text-[#475467]">
              {selectedCategory === "All"
                ? "Create internal Purpose Wallets for savings, rent, emergencies, or tuition so PaySplit can automatically fund each goal on payday."
                : `You haven't created any ${selectedCategory} wallets yet. Create one now or switch category filters.`}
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
                onClick={() => navigate("/wallets/new")}
                className="h-[42px] cursor-pointer rounded-[12px] border-0 bg-[#249AF3] px-5 text-[13.5px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3]"
              >
                + Create First Wallet
              </button>
            </div>
          </section>
        ) : (
          /* Responsive Wallet Cards Grid */
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {wallets.map((wallet) => {
              const style = WALLET_CATEGORY_STYLE[wallet.category];
              const hasTarget =
                wallet.target_amount_kobo !== null &&
                wallet.target_progress_pct !== null;

              return (
                <article
                  key={wallet.id}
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
                            {wallet.name}
                          </h2>
                          <span
                            className={`mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${style.pillClass}`}
                          >
                            {wallet.category}
                          </span>
                        </div>
                      </div>
                    </div>

                    {wallet.description && (
                      <p className="mt-3 mb-0 line-clamp-2 text-[13px] leading-relaxed text-[#667085]">
                        {wallet.description}
                      </p>
                    )}

                    <div className="mt-5">
                      <p className="m-0 text-[12px] font-medium text-[#667085]">
                        Available Balance
                      </p>
                      <p className="mt-1 mb-0 text-[24px] font-semibold tracking-[-0.02em] text-[#101828] tabular-nums">
                        {wallet.formatted_available_balance}
                      </p>
                    </div>

                    {/* Target Progress shown strictly only when target is configured (FR-10) */}
                    {hasTarget && (
                      <div className="mt-4 rounded-[12px] bg-[#F8FAFC] p-3">
                        <div className="flex items-center justify-between text-[12px]">
                          <span className="font-medium text-[#475467]">
                            Target: {wallet.formatted_target_amount}
                          </span>
                          <span className="font-semibold text-[#249AF3] tabular-nums">
                            {wallet.target_progress_pct}%
                          </span>
                        </div>
                        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#EAECF0]">
                          <div
                            className="h-full rounded-full bg-[#249AF3] transition-all"
                            style={{
                              width: `${Math.min(100, wallet.target_progress_pct ?? 0)}%`,
                            }}
                          />
                        </div>
                        <p className="mt-1.5 mb-0 text-[11.5px] text-[#667085]">
                          {wallet.target_reached
                            ? "Target reached • Funds remain flexible"
                            : `${wallet.formatted_remaining_to_target} remaining to goal`}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="mt-5 flex items-center justify-between border-t border-[#F2F4F7] pt-3.5 text-[13px]">
                    <span className="text-[#667085] tabular-nums">
                      Allocated: {wallet.formatted_total_allocated}
                    </span>
                    <button
                      type="button"
                      onClick={() => navigate(`/wallets/${wallet.id}`)}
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
