import type { ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { useAdminAuth } from "../context/AdminAuthContext";

const ADMIN_NAV_ITEMS = [
  { to: "/admin", label: "Overview", end: true },
  { to: "/admin/users", label: "Users & KYC", end: false },
  { to: "/admin/transactions", label: "Salary Transactions", end: false },
  { to: "/admin/pay-in", label: "Pay-In Test Tool", end: false },
  { to: "/admin/audit-logs", label: "Audit Logs", end: false },
  { to: "/admin/settings", label: "Admin Settings", end: false },
];

export function AdminLayout({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { admin, clearAdminSession } = useAdminAuth();
  const navigate = useNavigate();

  function handleLogout() {
    clearAdminSession();
    navigate("/admin/login", { replace: true });
  }

  return (
    <div className="min-h-screen bg-[#0F172A] text-[#0F172A] font-sans">
      <div className="mx-auto flex min-h-screen max-w-[1440px] flex-col lg:flex-row">
        <aside className="flex w-full shrink-0 flex-col justify-between border-b border-[#1E293B] bg-[#0B1120] p-5 text-[#F8FAFC] lg:w-[260px] lg:border-b-0 lg:border-r">
          <div className="flex flex-col gap-6">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] bg-[#16A34A] text-[13px] font-bold text-white">
                    PS
                  </span>
                  <span className="text-[16px] font-bold tracking-tight text-white">
                    PaySplit Admin
                  </span>
                </div>
                <p className="mt-1 mb-0 text-[11px] font-medium uppercase tracking-wider text-[#94A3B8]">
                  Isolated Ops Console
                </p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="rounded-[8px] border border-[#334155] bg-[#1E293B] px-3 py-1.5 text-[12px] font-semibold text-[#E2E8F0] transition hover:bg-[#334155] lg:hidden cursor-pointer"
              >
                Sign out
              </button>
            </div>

            <nav className="flex flex-wrap gap-1.5 lg:flex-col" aria-label="Admin navigation">
              {ADMIN_NAV_ITEMS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    [
                      "rounded-[10px] px-3.5 py-2.5 text-[13px] font-semibold no-underline transition",
                      isActive
                        ? "bg-[#16A34A] text-white shadow-xs"
                        : "text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white",
                    ].join(" ")
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="mt-6 hidden flex-col gap-3 rounded-[12px] border border-[#1E293B] bg-[#111827] p-3.5 lg:flex">
            <div>
              <p className="m-0 text-[13px] font-semibold text-white">
                {admin ? `${admin.first_name} ${admin.last_name}` : "Administrator"}
              </p>
              <p className="m-0 truncate text-[12px] text-[#94A3B8]">{admin?.email}</p>
              <span className="mt-2 inline-flex rounded-full bg-[#1E293B] px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#86EFAC]">
                {admin?.role ?? "admin"}
              </span>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full rounded-[8px] border border-[#334155] bg-[#1E293B] px-3 py-2 text-[12px] font-semibold text-[#E2E8F0] transition hover:bg-[#334155] cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </aside>

        <main className="flex-1 bg-[#F8FAFC] px-4 py-6 sm:px-8 sm:py-8">
          <div className="mx-auto max-w-[1140px]">
            <header className="mb-6 flex flex-col gap-3 border-b border-[#E2E8F0] pb-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h1 className="m-0 text-[24px] font-bold tracking-tight text-[#0F172A]">
                  {title}
                </h1>
                {subtitle ? (
                  <p className="mt-1 mb-0 text-[14px] text-[#475569]">{subtitle}</p>
                ) : null}
              </div>
              {actions ? <div className="flex flex-wrap items-center gap-2.5">{actions}</div> : null}
            </header>
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
