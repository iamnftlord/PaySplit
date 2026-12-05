import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import forbiddenLogo from "../assets/forbidden.svg";
import { LandingBackdrop } from "./LandingBackdrop";

interface AuthModalLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
}

export function AuthModalLayout({
  title,
  subtitle,
  children,
}: AuthModalLayoutProps) {
  return (
    <LandingBackdrop>
      <section className="relative w-full max-w-[460px] rounded-[20px] border border-[#F2F4F7] bg-[#FFFFFF] px-5 pt-7 pb-6 shadow-[0_24px_60px_rgba(0,0,0,0.45)] sm:rounded-[24px] sm:px-9 sm:pt-9 sm:pb-7">
          <Link
            to="/"
            aria-label="Close and return home"
            className="absolute right-4 top-4 inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#667085] hover:bg-[#F2F4F7] hover:text-[#101828] transition-colors sm:right-6 sm:top-6"
          >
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
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </Link>

          <header className="flex flex-col items-center text-center">
            <img
              src={forbiddenLogo}
              alt="PaySplit"
              className="mb-4 h-10 w-10 select-none sm:mb-5"
            />
            <h1 className="m-0 text-[24px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[26px]">
              {title}
            </h1>
            <p className="mt-1.5 mb-0 text-[14px] text-[#475467]">{subtitle}</p>
          </header>

        {children}
      </section>
    </LandingBackdrop>
  );
}
