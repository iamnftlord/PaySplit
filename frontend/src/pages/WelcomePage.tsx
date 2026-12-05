import { useNavigate } from "react-router-dom";
import { LandingBackdrop } from "../components/LandingBackdrop";
import { SuccessBadgeWithRays } from "../components/SuccessBadgeWithRays";
import { useAuth } from "../context/AuthContext";

const ONBOARDING_STEPS = [
  {
    badge: "Step 1",
    title: "Profile & Identity Verification",
    description: "Biometric liveness",
  },
  {
    badge: "Step 2",
    title: "Setup Checklist",
    description: "Income, vaults & rules",
  },
] as const;

function StepStarIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className="shrink-0 text-[#98A2B3]"
    >
      <path d="M12 2.25l2.89 5.86 6.47.94-4.68 4.56 1.1 6.44L12 17.01l-5.78 3.04 1.1-6.44L2.64 9.05l6.47-.94L12 2.25z" />
    </svg>
  );
}

export function WelcomePage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const firstName = user?.first_name?.trim() || "there";

  return (
    <LandingBackdrop>
      <section
        aria-labelledby="welcome-heading"
        className="relative w-full max-w-[460px] overflow-hidden rounded-[20px] border border-[#F2F4F7] bg-[#FFFFFF] px-5 pt-7 pb-6 shadow-[0_24px_60px_rgba(0,0,0,0.45)] sm:rounded-[24px] sm:px-9 sm:pt-9 sm:pb-7"
      >
        <div className="relative pt-2 text-center">
          <SuccessBadgeWithRays size="md" />

          <h1
            id="welcome-heading"
            className="relative z-10 mt-5 mb-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[24px]"
          >
            Welcome to PaySplit, {firstName}
          </h1>

          <p className="relative z-10 mx-auto mt-2 mb-0 text-[13.5px] leading-[1.55] text-[#475467] sm:text-[14px]">
            Your account and security credentials are confirmed. Let&apos;s personalise your profile and set up your salary partitions in under 3 minutes.
          </p>

          <ol
            aria-label="Onboarding steps"
            className="relative z-10 m-0 mt-6 grid list-none grid-cols-1 gap-3 p-0 min-[420px]:grid-cols-2"
          >
            {ONBOARDING_STEPS.map((step) => (
              <li
                key={step.badge}
                className="rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 py-3.5 text-left"
              >
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F2F4F7] px-2.5 py-1 text-[11px] font-medium leading-none text-[#667085]">
                  <StepStarIcon />
                  <span>{step.badge}</span>
                </span>
                <h2 className="mt-2.5 mb-0 text-[13.5px] font-semibold leading-[1.35] tracking-[-0.01em] text-[#101828]">
                  {step.title}
                </h2>
                <p className="mt-1 mb-0 text-[12px] leading-[1.4] text-[#475467]">
                  {step.description}
                </p>
              </li>
            ))}
          </ol>
        </div>

        <footer className="-mx-5 mt-6 border-t border-[#EAECF0] px-5 pt-5 sm:-mx-9 sm:px-9">
          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
            <button
              type="button"
              onClick={() => navigate("/dashboard")}
              className="h-[46px] w-full cursor-pointer rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] text-[14px] font-medium text-[#344054] transition-colors hover:border-[#98A2B3] hover:bg-[#F9FAFB] sm:h-[48px] sm:text-[15px]"
            >
              Go to Dashboard
            </button>

            <button
              type="button"
              onClick={() => navigate("/kyc")}
              className="h-[46px] w-full cursor-pointer rounded-[12px] bg-[#249AF3] text-[14px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3] sm:h-[48px] sm:text-[15px]"
            >
              Continue to KYC
            </button>
          </div>
        </footer>
      </section>
    </LandingBackdrop>
  );
}
