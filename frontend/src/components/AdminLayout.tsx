import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { useAdminAuth } from "../context/AdminAuthContext";

const PRIMARY_ADMIN_TABS = [
  { to: "/admin", label: "Overview", end: true },
  { to: "/admin/users", label: "Manage Users", end: false },
  { to: "/admin/settings", label: "Settings", end: false },
] as const;

const ADMIN_TOOL_LINKS = [
  { to: "/admin/transactions", label: "Salary Transactions" },
  { to: "/admin/pay-in", label: "Pay-In Test Tool" },
  { to: "/admin/audit-logs", label: "Audit Logs" },
] as const;

function PaySplitAdminBrand() {
  return (
    <Link
      to="/admin"
      className="inline-flex items-center gap-2.5 no-underline select-none"
    >
      <svg
        width="26"
        height="26"
        viewBox="0 0 30 30"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <path
          d="M21.275 3.6C20.675 3 19.475 2.5 18.625 2.5H11.375C10.525 2.5 9.325 3 8.725 3.6L3.6 8.725C3 9.325 2.5 10.525 2.5 11.375V18.625C2.5 19.475 3 20.675 3.6 21.275L5.5125 23.1875L23.1875 5.5125L21.275 3.6Z"
          fill="#249AF3"
        />
        <path
          d="M26.4 8.725L24.5125 6.8375L6.8375 24.5125L8.725 26.4C9.325 27 10.525 27.5 11.375 27.5H18.625C19.475 27.5 20.675 27 21.275 26.4L26.4 21.275C27 20.675 27.5 19.475 27.5 18.625V11.375C27.5 10.525 27 9.325 26.4 8.725Z"
          fill="#249AF3"
        />
        <path
          d="M3.1125 25.5875C2.75 25.95 2.75 26.55 3.1125 26.9125C3.3 27.1 3.5375 27.1875 3.775 27.1875C4.0125 27.1875 4.25 27.1 4.4375 26.9125L6.8375 24.5125L5.5125 23.1875L3.1125 25.5875Z"
          fill="#249AF3"
        />
        <path
          d="M26.9125 4.4375C27.275 4.075 27.275 3.475 26.9125 3.1125C26.55 2.75 25.95 2.75 25.5875 3.1125L23.1875 5.5125L24.5125 6.8375L26.9125 4.4375Z"
          fill="#249AF3"
        />
      </svg>
      <span className="text-[16px] font-semibold tracking-[-0.02em] text-[#101828]">
        Paysplit
      </span>
    </Link>
  );
}

function HeaderSearchIcon() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7.5" />
      <path d="M21 21l-4.35-4.35" />
    </svg>
  );
}

function HeaderBellIcon() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

function HamburgerIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  );
}

export function AdminLayout({
  title,
  subtitle,
  actions,
  hidePageHeader = false,
  onHeaderSearchClick,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  hidePageHeader?: boolean;
  onHeaderSearchClick?: () => void;
  children: ReactNode;
}) {
  const { admin, clearAdminSession } = useAdminAuth();
  const navigate = useNavigate();

  const [alertsMenuOpen, setAlertsMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const alertsRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      const target = event.target as Node;
      if (alertsRef.current && !alertsRef.current.contains(target)) {
        setAlertsMenuOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(target)) {
        setProfileMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  function handleLogout() {
    clearAdminSession();
    navigate("/admin/login", { replace: true });
  }

  const firstName = admin?.first_name?.trim() || "Admin";
  const initials = `${admin?.first_name?.[0] ?? "A"}${admin?.last_name?.[0] ?? ""}`.toUpperCase();

  return (
    <div className="min-h-screen bg-[#FAFBFC] font-sans text-[#101828]">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-[#EAECF0] bg-[#FFFFFF]">
        <div className="mx-auto flex h-[64px] max-w-[1320px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          {/* Left: Brand */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label="Toggle admin navigation"
              aria-expanded={mobileMenuOpen}
              className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] text-[#344054] hover:bg-[#F9FAFB] md:hidden"
            >
              <HamburgerIcon />
            </button>
            <PaySplitAdminBrand />
          </div>

          {/* Center: Navigation Tabs */}
          <nav
            aria-label="Admin navigation"
            className="hidden h-full items-center gap-7 md:flex"
          >
            {PRIMARY_ADMIN_TABS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  [
                    "relative inline-flex h-full items-center px-1 text-[13.5px] no-underline transition-colors",
                    isActive
                      ? "font-medium text-[#101828] after:absolute after:right-0 after:bottom-0 after:left-0 after:h-[2px] after:bg-[#249AF3]"
                      : "font-normal text-[#667085] hover:text-[#101828]",
                  ].join(" ")
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          {/* Right: Search, Bell, Profile Pill */}
          <div className="flex items-center gap-2 sm:gap-2.5">
            <button
              type="button"
              aria-label="Search users"
              onClick={() => {
                if (onHeaderSearchClick) {
                  onHeaderSearchClick();
                } else {
                  navigate("/admin/users");
                }
              }}
              className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] text-[#344054] transition-colors hover:bg-[#F9FAFB]"
            >
              <HeaderSearchIcon />
            </button>

            <div className="relative" ref={alertsRef}>
              <button
                type="button"
                aria-label="Admin activity and tools"
                aria-expanded={alertsMenuOpen}
                onClick={() => setAlertsMenuOpen((prev) => !prev)}
                className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] text-[#344054] transition-colors hover:bg-[#F9FAFB]"
              >
                <HeaderBellIcon />
              </button>

              {alertsMenuOpen && (
                <div className="absolute right-0 mt-2 w-60 rounded-[14px] border border-[#EAECF0] bg-[#FFFFFF] p-2 shadow-lg">
                  <p className="m-0 px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#667085]">
                    Operations Tools
                  </p>
                  <div className="mt-1 flex flex-col gap-0.5">
                    {ADMIN_TOOL_LINKS.map((tool) => (
                      <Link
                        key={tool.to}
                        to={tool.to}
                        onClick={() => setAlertsMenuOpen(false)}
                        className="rounded-[8px] px-2.5 py-2 text-[13px] font-medium text-[#344054] no-underline transition-colors hover:bg-[#F9FAFB] hover:text-[#101828]"
                      >
                        {tool.label}
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="relative" ref={profileRef}>
              <button
                type="button"
                onClick={() => setProfileMenuOpen((prev) => !prev)}
                aria-expanded={profileMenuOpen}
                className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] pr-3 pl-1.5 text-[13px] font-medium text-[#101828] transition-colors hover:bg-[#F9FAFB]"
              >
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#101828] text-[10.5px] font-semibold text-[#FFFFFF]">
                  {initials}
                </span>
                <span className="hidden max-w-[110px] truncate sm:inline">
                  {firstName}
                </span>
              </button>

              {profileMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 rounded-[14px] border border-[#EAECF0] bg-[#FFFFFF] p-2 shadow-lg">
                  <div className="border-b border-[#F2F4F7] px-2.5 py-2">
                    <p className="m-0 truncate text-[13px] font-semibold text-[#101828]">
                      {admin ? `${admin.first_name} ${admin.last_name}` : "Administrator"}
                    </p>
                    <p className="mt-0.5 mb-0 truncate text-[11.5px] text-[#667085]">
                      {admin?.email}
                    </p>
                  </div>
                  <div className="mt-1.5 flex flex-col gap-0.5">
                    {ADMIN_TOOL_LINKS.map((tool) => (
                      <Link
                        key={tool.to}
                        to={tool.to}
                        onClick={() => setProfileMenuOpen(false)}
                        className="rounded-[8px] px-2.5 py-1.5 text-[13px] text-[#344054] no-underline hover:bg-[#F9FAFB]"
                      >
                        {tool.label}
                      </Link>
                    ))}
                    <Link
                      to="/admin/settings"
                      onClick={() => setProfileMenuOpen(false)}
                      className="rounded-[8px] px-2.5 py-1.5 text-[13px] text-[#344054] no-underline hover:bg-[#F9FAFB]"
                    >
                      Admin Settings
                    </Link>
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="mt-1 w-full cursor-pointer rounded-[8px] border-0 bg-transparent px-2.5 py-1.5 text-left text-[13px] font-medium text-[#B42318] hover:bg-[#FEF2F2]"
                    >
                      Sign Out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Mobile Nav Drawer */}
        {mobileMenuOpen && (
          <nav
            aria-label="Mobile admin navigation"
            className="border-t border-[#EAECF0] bg-[#FFFFFF] px-4 py-3 md:hidden"
          >
            <div className="flex flex-col gap-1">
              {[...PRIMARY_ADMIN_TABS, ...ADMIN_TOOL_LINKS].map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === "/admin"}
                  onClick={() => setMobileMenuOpen(false)}
                  className={({ isActive }) =>
                    [
                      "rounded-[10px] px-3 py-2 text-[13.5px] no-underline",
                      isActive
                        ? "bg-[#F0F9FF] font-medium text-[#249AF3]"
                        : "text-[#475467] hover:bg-[#F9FAFB]",
                    ].join(" ")
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </div>
          </nav>
        )}
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-[1320px] px-4 py-6 sm:px-6 lg:px-8">
        {!hidePageHeader && (
          <header className="mb-6 flex flex-col gap-3 border-b border-[#EAECF0] pb-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="m-0 text-[24px] font-semibold tracking-[-0.02em] text-[#101828]">
                {title}
              </h1>
              {subtitle ? (
                <p className="mt-1 mb-0 text-[13.5px] text-[#667085]">
                  {subtitle}
                </p>
              ) : null}
            </div>
            {actions ? (
              <div className="flex flex-wrap items-center gap-2.5">{actions}</div>
            ) : null}
          </header>
        )}
        {children}
      </main>
    </div>
  );
}
