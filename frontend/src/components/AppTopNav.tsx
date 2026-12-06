import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

interface AppTopNavProps {
  activeTab?: "Dashboard" | "Transactions" | "Destination" | "My Wallet" | "Split Rules";
}

function PaySplitWordmark() {
  return (
    <svg
      width="116"
      height="26"
      viewBox="0 0 112 30"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Paysplit"
      className="h-6 w-auto select-none sm:h-[26px]"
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
      <path
        d="M40.2784 20.5V8.86364H44.4261C45.3314 8.86364 46.0814 9.02841 46.6761 9.35795C47.2708 9.6875 47.7159 10.1383 48.0114 10.7102C48.3068 11.2784 48.4545 11.9186 48.4545 12.6307C48.4545 13.3466 48.3049 13.9905 48.0057 14.5625C47.7102 15.1307 47.2633 15.5814 46.6648 15.9148C46.0701 16.2443 45.322 16.4091 44.4205 16.4091H41.5682V14.9205H44.2614C44.8333 14.9205 45.2973 14.822 45.6534 14.625C46.0095 14.4242 46.2708 14.1515 46.4375 13.8068C46.6042 13.4621 46.6875 13.0701 46.6875 12.6307C46.6875 12.1913 46.6042 11.8011 46.4375 11.4602C46.2708 11.1193 46.0076 10.8523 45.6477 10.6591C45.2917 10.4659 44.822 10.3693 44.2386 10.3693H42.0341V20.5H40.2784ZM52.8381 20.6932C52.285 20.6932 51.785 20.5909 51.3381 20.3864C50.8911 20.178 50.5369 19.8769 50.2756 19.483C50.018 19.089 49.8892 18.6061 49.8892 18.0341C49.8892 17.5417 49.9839 17.1364 50.1733 16.8182C50.3627 16.5 50.6184 16.2481 50.9403 16.0625C51.2623 15.8769 51.6222 15.7367 52.0199 15.642C52.4176 15.5473 52.8229 15.4754 53.2358 15.4261C53.7585 15.3655 54.1828 15.3163 54.5085 15.2784C54.8343 15.2367 55.071 15.1705 55.2188 15.0795C55.3665 14.9886 55.4403 14.8409 55.4403 14.6364V14.5966C55.4403 14.1004 55.3002 13.7159 55.0199 13.4432C54.7434 13.1705 54.3305 13.0341 53.7812 13.0341C53.2093 13.0341 52.7585 13.161 52.429 13.4148C52.1032 13.6648 51.8778 13.9432 51.7528 14.25L50.1562 13.8864C50.3456 13.3561 50.6222 12.928 50.9858 12.6023C51.3532 12.2727 51.7756 12.0341 52.2528 11.8864C52.7301 11.7348 53.232 11.6591 53.7585 11.6591C54.107 11.6591 54.4763 11.7008 54.8665 11.7841C55.2604 11.8636 55.6278 12.0114 55.9688 12.2273C56.3134 12.4432 56.5956 12.7519 56.8153 13.1534C57.035 13.5511 57.1449 14.0682 57.1449 14.7045V20.5H55.4858V19.3068H55.4176C55.3078 19.5265 55.143 19.7424 54.9233 19.9545C54.7036 20.1667 54.4214 20.3428 54.0767 20.483C53.732 20.6231 53.3191 20.6932 52.8381 20.6932ZM53.2074 19.3295C53.6771 19.3295 54.0786 19.2367 54.4119 19.0511C54.7491 18.8655 55.0047 18.6231 55.179 18.3239C55.357 18.0208 55.446 17.697 55.446 17.3523V16.2273C55.3854 16.2879 55.268 16.3447 55.0938 16.3977C54.9233 16.447 54.7282 16.4905 54.5085 16.5284C54.2888 16.5625 54.0748 16.5947 53.8665 16.625C53.6581 16.6515 53.4839 16.6742 53.3438 16.6932C53.0142 16.7348 52.7131 16.8049 52.4403 16.9034C52.1714 17.0019 51.9555 17.1439 51.7926 17.3295C51.6335 17.5114 51.554 17.7538 51.554 18.0568C51.554 18.4773 51.7093 18.7955 52.0199 19.0114C52.3305 19.2235 52.7263 19.3295 53.2074 19.3295ZM60.169 23.7727C59.9152 23.7727 59.6842 23.7519 59.4759 23.7102C59.2675 23.6723 59.1122 23.6307 59.0099 23.5852L59.419 22.1932C59.7296 22.2765 60.0062 22.3125 60.2486 22.3011C60.491 22.2898 60.705 22.1989 60.8906 22.0284C61.08 21.858 61.2467 21.5795 61.3906 21.1932L61.6009 20.6136L58.4077 11.7727H60.2259L62.4361 18.5455H62.527L64.7372 11.7727H66.5611L62.9645 21.6648C62.7978 22.1193 62.5857 22.5038 62.3281 22.8182C62.0705 23.1364 61.7637 23.375 61.4077 23.5341C61.0516 23.6932 60.6387 23.7727 60.169 23.7727ZM74.6974 13.9034L73.1577 14.1761C73.0933 13.9792 72.991 13.7917 72.8509 13.6136C72.7145 13.4356 72.5289 13.2898 72.294 13.1761C72.0592 13.0625 71.7656 13.0057 71.4134 13.0057C70.9323 13.0057 70.5308 13.1136 70.2088 13.3295C69.8868 13.5417 69.7259 13.8163 69.7259 14.1534C69.7259 14.4451 69.8338 14.6799 70.0497 14.858C70.2656 15.036 70.6141 15.1818 71.0952 15.2955L72.4815 15.6136C73.2846 15.7992 73.883 16.0852 74.277 16.4716C74.6709 16.858 74.8679 17.3598 74.8679 17.9773C74.8679 18.5 74.7164 18.9659 74.4134 19.375C74.1141 19.7803 73.6955 20.0985 73.1577 20.3295C72.6236 20.5606 72.0043 20.6761 71.2997 20.6761C70.3224 20.6761 69.5251 20.4678 68.9077 20.0511C68.2902 19.6307 67.9115 19.0341 67.7713 18.2614L69.4134 18.0114C69.5156 18.4394 69.7259 18.7633 70.044 18.983C70.3622 19.1989 70.777 19.3068 71.2884 19.3068C71.8452 19.3068 72.2902 19.1913 72.6236 18.9602C72.9569 18.7254 73.1236 18.4394 73.1236 18.1023C73.1236 17.8295 73.0213 17.6004 72.8168 17.4148C72.616 17.2292 72.3073 17.089 71.8906 16.9943L70.4134 16.6705C69.599 16.4848 68.9967 16.1894 68.6065 15.7841C68.2202 15.3788 68.027 14.8655 68.027 14.2443C68.027 13.7292 68.1709 13.2784 68.4588 12.892C68.7467 12.5057 69.1444 12.2045 69.652 11.9886C70.1596 11.7689 70.741 11.6591 71.3963 11.6591C72.3395 11.6591 73.0819 11.8636 73.6236 12.2727C74.1652 12.678 74.5232 13.2216 74.6974 13.9034ZM76.7358 23.7727V11.7727H78.3949V13.1875H78.5369C78.6354 13.0057 78.7775 12.7955 78.9631 12.5568C79.1487 12.3182 79.4062 12.1098 79.7358 11.9318C80.0653 11.75 80.5009 11.6591 81.0426 11.6591C81.7472 11.6591 82.3759 11.8371 82.929 12.1932C83.482 12.5492 83.9157 13.0625 84.2301 13.733C84.5483 14.4034 84.7074 15.2102 84.7074 16.1534C84.7074 17.0966 84.5502 17.9053 84.2358 18.5795C83.9214 19.25 83.4896 19.767 82.9403 20.1307C82.3911 20.4905 81.7642 20.6705 81.0597 20.6705C80.5294 20.6705 80.0956 20.5814 79.7585 20.4034C79.4252 20.2254 79.1638 20.017 78.9744 19.7784C78.785 19.5398 78.6392 19.3277 78.5369 19.142H78.4347V23.7727H76.7358ZM78.4006 16.1364C78.4006 16.75 78.4896 17.2879 78.6676 17.75C78.8456 18.2121 79.1032 18.5739 79.4403 18.8352C79.7775 19.0928 80.1903 19.2216 80.679 19.2216C81.1866 19.2216 81.6108 19.0871 81.9517 18.8182C82.2926 18.5455 82.5502 18.1761 82.7244 17.7102C82.9025 17.2443 82.9915 16.7197 82.9915 16.1364C82.9915 15.5606 82.9044 15.0436 82.7301 14.5852C82.5597 14.1269 82.3021 13.7652 81.9574 13.5C81.6165 13.2348 81.1903 13.1023 80.679 13.1023C80.1866 13.1023 79.7699 13.2292 79.429 13.483C79.0919 13.7367 78.8362 14.0909 78.6619 14.5455C78.4877 15 78.4006 15.5303 78.4006 16.1364ZM88.3097 8.86364V20.5H86.6108V8.86364H88.3097ZM90.5952 20.5V11.7727H92.294V20.5H90.5952ZM91.4531 10.4261C91.1577 10.4261 90.9039 10.3277 90.6918 10.1307C90.4834 9.92992 90.3793 9.69129 90.3793 9.41477C90.3793 9.13447 90.4834 8.89583 90.6918 8.69886C90.9039 8.49811 91.1577 8.39773 91.4531 8.39773C91.7486 8.39773 92.0005 8.49811 92.2088 8.69886C92.4209 8.89583 92.527 9.13447 92.527 9.41477C92.527 9.69129 92.4209 9.92992 92.2088 10.1307C92.0005 10.3277 91.7486 10.4261 91.4531 10.4261ZM98.6534 11.7727V13.1364H93.8864V11.7727H98.6534ZM95.1648 9.68182H96.8636V17.9375C96.8636 18.267 96.9129 18.5152 97.0114 18.6818C97.1098 18.8447 97.2367 18.9564 97.392 19.017C97.5511 19.0739 97.7235 19.1023 97.9091 19.1023C98.0455 19.1023 98.1648 19.0928 98.267 19.0739C98.3693 19.0549 98.4489 19.0398 98.5057 19.0284L98.8125 20.4318C98.714 20.4697 98.5739 20.5076 98.392 20.5455C98.2102 20.5871 97.983 20.6098 97.7102 20.6136C97.2633 20.6212 96.8466 20.5417 96.4602 20.375C96.0739 20.2083 95.7614 19.9508 95.5227 19.6023C95.2841 19.2538 95.1648 18.8163 95.1648 18.2898V9.68182Z"
        fill="#101828"
      />
    </svg>
  );
}

const TOP_TABS = [
  { label: "Dashboard", to: "/dashboard" },
  { label: "Transactions", to: null },
  { label: "Destination", to: null },
  { label: "Split Rules", to: null },
] as const;

export function AppTopNav({ activeTab = "Dashboard" }: AppTopNavProps) {
  const navigate = useNavigate();
  const { user, clearSession } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const firstName = user?.first_name?.trim() || "User";
  const initial = firstName.charAt(0).toUpperCase();

  return (
    <header className="relative z-30 border-b border-[#EAECF0] bg-[#FFFFFF]">
      <div className="mx-auto flex h-[64px] max-w-[1200px] items-center justify-between gap-4 px-4 sm:px-8">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label="Toggle navigation menu"
            aria-expanded={mobileMenuOpen}
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] text-[#344054] transition-colors hover:bg-[#F9FAFB] md:hidden"
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {mobileMenuOpen ? (
                <>
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </>
              ) : (
                <>
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="18" x2="21" y2="18" />
                </>
              )}
            </svg>
          </button>

          <Link
            to="/dashboard"
            aria-label="PaySplit Dashboard"
            className="inline-flex shrink-0 items-center transition-opacity hover:opacity-85"
          >
            <PaySplitWordmark />
          </Link>
        </div>

        <nav
          aria-label="Primary app navigation"
          className="hidden h-full items-center gap-7 md:flex"
        >
          {TOP_TABS.map((tab) => {
            const isActive = tab.label === activeTab;
            if (tab.to) {
              return (
                <Link
                  key={tab.label}
                  to={tab.to}
                  className={[
                    "inline-flex h-full items-center border-b-2 px-1 text-[14px] transition-colors",
                    isActive
                      ? "border-[#249AF3] font-medium text-[#101828]"
                      : "border-transparent font-normal text-[#475467] hover:text-[#101828]",
                  ].join(" ")}
                >
                  {tab.label}
                </Link>
              );
            }

            return (
              <button
                key={tab.label}
                type="button"
                onClick={() =>
                  setStatusNotice(
                    `${tab.label} unlocks once onboarding is complete in upcoming phases.`
                  )
                }
                className="inline-flex h-full cursor-pointer items-center border-b-2 border-transparent bg-transparent px-1 text-[14px] font-normal text-[#475467] transition-colors hover:text-[#101828]"
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        <div className="relative flex items-center gap-2">
          <button
            type="button"
            aria-label="Search"
            onClick={() =>
              setStatusNotice("Quick search will be available once wallets and transactions are active.")
            }
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] text-[#344054] transition-colors hover:bg-[#F9FAFB]"
          >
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
              <circle cx="11" cy="11" r="7" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </button>

          <button
            type="button"
            aria-label="Notifications"
            onClick={() =>
              setStatusNotice(
                user?.profile_completed
                  ? "View your latest PaySplit setup and salary notices in the dashboard header."
                  : "Complete Profile Basics to proceed with identity verification."
              )
            }
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] text-[#344054] transition-colors hover:bg-[#F9FAFB]"
          >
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
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
          </button>

          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] pl-1.5 pr-3 text-[13.5px] font-medium text-[#101828] transition-colors hover:bg-[#F9FAFB]"
          >
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#0D283A] text-[11px] font-semibold text-[#FFFFFF]">
              {initial}
            </span>
            <span className="max-w-[100px] truncate">{firstName}</span>
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="absolute right-0 top-11 z-40 w-48 rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] p-1.5 shadow-lg"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  navigate("/dashboard");
                }}
                className="flex w-full cursor-pointer items-center rounded-[8px] px-3 py-2 text-left text-[13px] text-[#344054] hover:bg-[#F9FAFB]"
              >
                Dashboard
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  navigate("/salary-account");
                }}
                className="flex w-full cursor-pointer items-center rounded-[8px] px-3 py-2 text-left text-[13px] text-[#344054] hover:bg-[#F9FAFB]"
              >
                Salary Account
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  navigate("/profile-setup");
                }}
                className="flex w-full cursor-pointer items-center rounded-[8px] px-3 py-2 text-left text-[13px] text-[#344054] hover:bg-[#F9FAFB]"
              >
                Profile Setup
              </button>
              <div className="my-1 border-t border-[#F2F4F7]" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  clearSession();
                }}
                className="flex w-full cursor-pointer items-center rounded-[8px] px-3 py-2 text-left text-[13px] font-medium text-[#B42318] hover:bg-[#FEF2F2]"
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>

      {mobileMenuOpen && (
        <nav
          aria-label="Mobile app navigation"
          className="border-t border-[#EAECF0] bg-[#FFFFFF] px-4 py-3 md:hidden"
        >
          <div className="flex flex-col gap-1">
            {TOP_TABS.map((tab) => {
              const isActive = tab.label === activeTab;
              if (tab.to) {
                return (
                  <Link
                    key={tab.label}
                    to={tab.to}
                    onClick={() => setMobileMenuOpen(false)}
                    className={[
                      "rounded-[10px] px-3 py-2 text-[14px] transition-colors",
                      isActive
                        ? "bg-[#F0F9FF] font-medium text-[#249AF3]"
                        : "text-[#475467] hover:bg-[#F9FAFB] hover:text-[#101828]",
                    ].join(" ")}
                  >
                    {tab.label}
                  </Link>
                );
              }
              return (
                <button
                  key={tab.label}
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setStatusNotice(
                      `${tab.label} unlocks once upcoming setup modules are active.`
                    );
                  }}
                  className="cursor-pointer rounded-[10px] border-0 bg-transparent px-3 py-2 text-left text-[14px] text-[#475467] hover:bg-[#F9FAFB] hover:text-[#101828]"
                >
                  {tab.label}
                </button>
              );
            })}
            <Link
              to="/salary-account"
              onClick={() => setMobileMenuOpen(false)}
              className="rounded-[10px] px-3 py-2 text-[14px] text-[#475467] hover:bg-[#F9FAFB] hover:text-[#101828]"
            >
              Salary Account
            </Link>
          </div>
        </nav>
      )}

      {statusNotice && (
        <div className="border-t border-[#F2F4F7] bg-[#F8FAFC] px-4 py-2 text-center text-[12.5px] text-[#475467]">
          <span>{statusNotice}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="ml-3 cursor-pointer font-medium text-[#249AF3] hover:text-[#1A8CE3]"
          >
            Dismiss
          </button>
        </div>
      )}
    </header>
  );
}
