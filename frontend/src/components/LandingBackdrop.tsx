import type { ReactNode } from "react";
import landingPageBg from "../assets/Landing Page.png";

interface LandingBackdropProps {
  children: ReactNode;
}

/** Full-viewport backdrop rendering Landing Page.png behind centered modal views. */
export function LandingBackdrop({ children }: LandingBackdropProps) {
  return (
    <main className="relative min-h-screen w-full overflow-x-hidden font-sans">
      <div aria-hidden="true" className="fixed inset-0 z-0 select-none">
        <img
          src={landingPageBg}
          alt=""
          className="h-full w-full object-cover object-center"
        />
        <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]" />
      </div>

      <div className="relative z-10 flex min-h-screen w-full items-center justify-center px-3.5 py-6 sm:px-6 sm:py-10">
        {children}
      </div>
    </main>
  );
}
