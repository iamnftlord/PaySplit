import { useState, type ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import brandLogo from "../assets/Brand.svg";
import { useAuth } from "../context/AuthContext";

interface DashboardLayoutProps {
  title: string;
  subtitle?: string;
  kycUnlocked?: boolean;
  children: ReactNode;
}

interface NavItem {
  label: string;
  to?: string;
  locked?: boolean;
  badge?: string;
  icon: ReactNode;
}

function OverviewIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
    </svg>
  );
}

function ProfileIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function BankIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 21h18" />
      <path d="M3 10h18" />
      <path d="M5 6l7-3 7 3" />
      <path d="M4 10v11" />
      <path d="M20 10v11" />
      <path d="M8 14v3" />
      <path d="M12 14v3" />
      <path d="M16 14v3" />
    </svg>
  );
}

function WalletIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12V7H5a2 2 0 0 1 0-4h14v4" />
      <path d="M3 5v14a2 2 0 0 0 2 2h16v-5" />
      <path d="M18 12a2 2 0 0 0 0 4h4v-4Z" />
    </svg>
  );
}

function SplitIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M16 3h5v5" />
      <path d="M8 3H3v5" />
      <path d="M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3" />
      <path d="m15 9 6-6" />
    </svg>
  );
}

function LockMiniIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

export function DashboardLayout({
  title,
  subtitle,
  kycUnlocked = false,
  children,
}: DashboardLayoutProps) {
  const { user, clearSession } = useAuth();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const initials =
    `${user?.first_name?.trim().charAt(0) ?? ""}${user?.last_name?.trim().charAt(0) ?? ""}`.toUpperCase() ||
    "PS";

  const navItems: NavItem[] = [
    { label: "Overview", to: "/dashboard", icon: <OverviewIcon /> },
    {
      label: "Profile Setup",
      to: "/profile-setup",
      badge: user?.profile_completed ? "Done" : "Setup",
      icon: <ProfileIcon />,
    },
    {
      label: "Identity & KYC",
      to: "/kyc",
      badge: kycUnlocked ? "Approved" : "Next",
      icon: <ShieldIcon />,
    },
    {
      label: "Salary Account",
      locked: !kycUnlocked,
      badge: kycUnlocked ? undefined : "KYC",
      icon: <BankIcon />,
    },
    {
      label: "Wallets",
      badge: "Soon",
      icon: <WalletIcon />,
    },
    {
      label: "Split Rules",
      locked: !kycUnlocked,
      badge: "Soon",
      icon: <SplitIcon />,
    },
  ];

  const sidebarContent = (
    <div
      className="flex h-full flex-col justify-between px-4 py-5 text-[#FFFFFF]"
      style={{
        background: "linear-gradient(180deg, #060D14 0%, #0D283A 100%)",
      }}
    >
      <div>
        <div className="flex items-center justify-between px-2 pb-6">
          <Link to="/dashboard" className="inline-flex items-center" onClick={() => setMobileNavOpen(false)}>
            <img src={brandLogo} alt="PaySplit" className="h-7 w-auto select-none" />
          </Link>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation menu"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-white/70 hover:bg-white/10 hover:text-white lg:hidden"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <nav aria-label="Dashboard navigation" className="space-y-1">
          {navItems.map((item) => {
            if (item.to) {
              return (
                <NavLink
                  key={item.label}
                  to={item.to}
                  onClick={() => setMobileNavOpen(false)}
                  className={({ isActive }) =>
                    [
                      "flex items-center justify-between rounded-[11px] px-3 py-2.5 text-[14px] font-medium transition-colors",
                      isActive
                        ? "bg-[#249AF3] text-[#FFFFFF] shadow-sm"
                        : "text-white/75 hover:bg-white/10 hover:text-white",
                    ].join(" ")
                  }
                >
                  {({ isActive }) => (
                    <>
                      <span className="flex items-center gap-2.5">
                        {item.icon}
                        <span>{item.label}</span>
                      </span>
                      {item.badge && (
                        <span
                          className={[
                            "rounded-full px-2 py-0.5 text-[11px] font-medium",
                            isActive
                              ? "bg-white/20 text-white"
                              : item.badge === "Done" || item.badge === "Approved"
                                ? "bg-emerald-500/20 text-emerald-200"
                                : "bg-white/10 text-white/80",
                          ].join(" ")}
                        >
                          {item.badge}
                        </span>
                      )}
                    </>
                  )}
                </NavLink>
              );
            }

            return (
              <div
                key={item.label}
                aria-disabled="true"
                title={
                  item.locked
                    ? "Complete profile setup and KYC verification to unlock this section."
                    : "Available in an upcoming phase."
                }
                className="flex cursor-not-allowed items-center justify-between rounded-[11px] px-3 py-2.5 text-[14px] font-medium text-white/40"
              >
                <span className="flex items-center gap-2.5">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-white/50">
                  {item.locked && <LockMiniIcon />}
                  {item.badge}
                </span>
              </div>
            );
          })}
        </nav>
      </div>

      <div className="mt-6 border-t border-white/10 pt-4">
        <div className="flex items-center gap-3 px-2">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#249AF3]/25 text-[13px] font-semibold text-[#7DD3FC]">
            {initials}
          </div>
          <div className="min-w-0 flex-1">
            <p className="m-0 truncate text-[13px] font-semibold text-white">
              {user?.first_name} {user?.last_name}
            </p>
            <p className="m-0 truncate text-[12px] text-white/65">{user?.email}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={clearSession}
          className="mt-3.5 flex h-[38px] w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-white/15 bg-white/5 text-[13px] font-medium text-white/90 transition-colors hover:bg-white/10"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
            <polyline points="16 17 21 12 16 7" />
            <line x1="21" y1="12" x2="9" y2="12" />
          </svg>
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] font-sans text-[#101828] lg:flex">
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block lg:w-[260px]">
        {sidebarContent}
      </aside>

      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full w-[270px] max-w-[82vw] shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex min-h-screen flex-1 flex-col lg:pl-[260px]">
        <header className="sticky top-0 z-20 border-b border-[#EAECF0] bg-[#FFFFFF]/95 px-4 py-3.5 backdrop-blur sm:px-8 sm:py-4">
          <div className="mx-auto flex max-w-[1120px] items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] text-[#344054] hover:bg-[#F9FAFB] lg:hidden"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="18" x2="21" y2="18" />
                </svg>
              </button>

              <div>
                <h1 className="m-0 text-[18px] font-semibold tracking-[-0.015em] text-[#101828] sm:text-[20px]">
                  {title}
                </h1>
                {subtitle && (
                  <p className="mt-0.5 mb-0 text-[13px] text-[#475467]">{subtitle}</p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <span
                className={[
                  "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium",
                  kycUnlocked
                    ? "border border-[#ABEFC6] bg-[#ECFDF3] text-[#067647]"
                    : user?.profile_completed
                      ? "border border-[#BAE6FD] bg-[#F0F9FF] text-[#026AA2]"
                      : "border border-[#FEDF89] bg-[#FFFAEB] text-[#B54708]",
                ].join(" ")}
              >
                <span
                  className={[
                    "h-1.5 w-1.5 rounded-full",
                    kycUnlocked
                      ? "bg-[#12B76A]"
                      : user?.profile_completed
                        ? "bg-[#249AF3]"
                        : "bg-[#F79009]",
                  ].join(" ")}
                />
                {kycUnlocked
                  ? "KYC Approved"
                  : user?.profile_completed
                    ? "Profile Complete • KYC Pending"
                    : "Setup Incomplete"}
              </span>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1120px] flex-1 px-4 py-6 sm:px-8 sm:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
