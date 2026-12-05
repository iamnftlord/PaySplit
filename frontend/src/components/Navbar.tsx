import { Link } from "react-router-dom";
import arrowRightIcon from "../assets/arrow-right.svg";
import brandLogo from "../assets/Brand.svg";

const NAV_LINKS = [
  { label: "About PaySplit", href: "#about" },
  { label: "Blog", href: "#blog" },
  { label: "Contact", href: "#contact" },
] as const;

export function Navbar() {
  return (
    <header className="w-full px-4 pt-4 sm:px-8 sm:pt-6 lg:px-[clamp(20px,3.94vw,95px)] lg:pt-[clamp(18px,1.5vw,36px)]">
      <nav
        aria-label="Primary navigation"
        className="flex w-full items-center justify-between gap-3 md:grid md:grid-cols-[1fr_auto_1fr]"
      >
        <Link
          to="/"
          aria-label="Paysplit home"
          className="inline-flex w-[84px] shrink-0 items-center overflow-hidden hover:opacity-85 transition-opacity sm:w-[98px] md:w-[106px] md:justify-self-start lg:w-auto lg:overflow-visible"
        >
          <img
            src={brandLogo}
            alt="Paysplit"
            className="h-6 w-auto max-w-none select-none sm:h-7 md:h-[30px] lg:h-[clamp(26px,2.05vw,50px)]"
          />
        </Link>

        <div className="hidden md:flex items-center justify-self-center md:gap-6 lg:gap-[clamp(24px,3vw,72px)]">
          {NAV_LINKS.map((item) => (
            <a
              key={item.label}
              href={item.href}
              className="text-[#FFFFFF] font-normal md:text-sm lg:text-[clamp(14px,1.08vw,26px)] leading-none tracking-[-0.01em] whitespace-nowrap hover:opacity-75 transition-opacity"
            >
              {item.label}
            </a>
          ))}
        </div>

        <div className="flex shrink-0 items-center gap-3.5 sm:gap-5 md:justify-self-end lg:gap-[clamp(16px,1.9vw,46px)]">
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-[#FFFFFF] font-normal text-sm leading-none whitespace-nowrap hover:opacity-75 transition-opacity sm:text-[15px] lg:gap-[clamp(6px,0.5vw,12px)] lg:text-[clamp(14px,1.08vw,26px)]"
          >
            <span>Login</span>
            <img
              src={arrowRightIcon}
              alt=""
              aria-hidden="true"
              className="h-3.5 w-3.5 lg:h-[clamp(14px,0.95vw,23px)] lg:w-[clamp(14px,0.95vw,23px)]"
            />
          </Link>

          <Link
            to="/register"
            className="inline-flex h-9 w-[112px] items-center justify-center gap-1.5 rounded-[10px] bg-[#33A7F5] text-[#FFFFFF] font-medium text-xs leading-none whitespace-nowrap hover:brightness-110 transition-all sm:h-11 sm:w-[132px] sm:text-sm sm:rounded-xl lg:h-[clamp(44px,4.15vw,100px)] lg:w-[clamp(124px,9.2vw,222px)] lg:gap-[clamp(8px,0.55vw,14px)] lg:rounded-[clamp(10px,0.75vw,18px)] lg:text-[clamp(14px,1.05vw,25px)]"
          >
            <span>Get Started</span>
            <img
              src={arrowRightIcon}
              alt=""
              aria-hidden="true"
              className="h-3.5 w-3.5 lg:h-[clamp(14px,0.95vw,23px)] lg:w-[clamp(14px,0.95vw,23px)]"
            />
          </Link>
        </div>
      </nav>
    </header>
  );
}
