import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  FALLBACK_COUNTRIES,
  fetchSupportedCountries,
  setupProfile,
  type CountryOption,
} from "../api/profile";
import { AppTopNav } from "../components/AppTopNav";
import { useAuth } from "../context/AuthContext";
import { toLocalDisplayPhone, validatePhoneForCountry } from "../utils/phone";

type KycStepKey = "profile_basics" | "identity_verification" | "biometrics_liveness";

const KYC_STEPS: Array<{ key: KycStepKey; label: string }> = [
  { key: "profile_basics", label: "Profile Basics" },
  { key: "identity_verification", label: "Identity Verification" },
  { key: "biometrics_liveness", label: "Biometrics Liveness" },
];

function IdCardStackIllustration() {
  return (
    <svg
      width="92"
      height="104"
      viewBox="0 0 92 104"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="select-none"
    >
      {/* Back stacked card */}
      <rect
        x="21"
        y="4"
        width="50"
        height="72"
        rx="10"
        fill="#FFFFFF"
        fillOpacity="0.65"
        stroke="#E4E7EC"
        strokeWidth="0.8"
      />
      {/* Middle stacked card */}
      <rect
        x="17"
        y="10"
        width="58"
        height="76"
        rx="11"
        fill="#FFFFFF"
        fillOpacity="0.85"
        stroke="#E4E7EC"
        strokeWidth="0.8"
      />
      {/* Front ID card */}
      <g filter="url(#id-card-shadow)">
        <rect
          x="13"
          y="16"
          width="66"
          height="80"
          rx="12"
          fill="url(#id-card-surface)"
        />
        <rect
          x="13.4"
          y="16.4"
          width="65.2"
          height="79.2"
          rx="11.6"
          stroke="#E4E7EC"
          strokeWidth="0.8"
        />
      </g>
      {/* Avatar head + shoulders */}
      <circle cx="46" cy="36" r="6.5" fill="#475467" />
      <path
        d="M35.5 52C35.5 46.8 40.2 43.5 46 43.5C51.8 43.5 56.5 46.8 56.5 52C56.5 52.8 55.9 53.4 55.1 53.4H36.9C36.1 53.4 35.5 52.8 35.5 52Z"
        fill="#475467"
      />
      {/* Profile lines */}
      <rect x="27" y="61" width="38" height="4.5" rx="2.25" fill="#98A2B3" />
      <rect x="24" y="70" width="44" height="4.5" rx="2.25" fill="#98A2B3" />
      <rect x="33" y="79" width="26" height="4.5" rx="2.25" fill="#D0D5DD" />
      <defs>
        <linearGradient
          id="id-card-surface"
          x1="46"
          y1="16"
          x2="46"
          y2="96"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#F2F4F7" />
        </linearGradient>
        <filter
          id="id-card-shadow"
          x="7"
          y="14"
          width="78"
          height="92"
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feFlood floodOpacity="0" result="BackgroundImageFix" />
          <feColorMatrix
            in="SourceAlpha"
            type="matrix"
            values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0"
            result="hardAlpha"
          />
          <feOffset dy="4" />
          <feGaussianBlur stdDeviation="3" />
          <feColorMatrix
            type="matrix"
            values="0 0 0 0 0.0627451 0 0 0 0 0.0941176 0 0 0 0 0.156863 0 0 0 0.08 0"
          />
          <feBlend mode="normal" in2="BackgroundImageFix" result="effect1_dropShadow" />
          <feBlend mode="normal" in="SourceGraphic" in2="effect1_dropShadow" result="shape" />
        </filter>
      </defs>
    </svg>
  );
}

function StepCircleIcon({ state }: { state: "active" | "completed" | "upcoming" }) {
  if (state === "active" || state === "completed") {
    return (
      <span
        className={[
          "inline-flex h-[18px] w-[18px] items-center justify-center rounded-full text-[#FFFFFF]",
          state === "completed" ? "bg-[#12B76A]" : "bg-[#249AF3]",
        ].join(" ")}
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </span>
    );
  }

  return (
    <span className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-full border border-[#98A2B3] text-[#98A2B3]">
      <svg
        width="10"
        height="10"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <polyline points="20 6 9 17 4 12" />
      </svg>
    </span>
  );
}

export function KycPage() {
  const navigate = useNavigate();
  const { token, user, updateUser } = useAuth();

  const [countries, setCountries] = useState<CountryOption[]>(FALLBACK_COUNTRIES);
  const [countryCode, setCountryCode] = useState<string>(user?.country || "NG");
  const [activeStep, setActiveStep] = useState<KycStepKey>(() =>
    user?.profile_completed ? "identity_verification" : "profile_basics"
  );

  const initialCountry = useMemo(
    () =>
      FALLBACK_COUNTRIES.find((c) => c.code === (user?.country || "NG")) ??
      FALLBACK_COUNTRIES[0],
    [user?.country]
  );

  const [phoneInput, setPhoneInput] = useState<string>(() =>
    toLocalDisplayPhone(user?.phone_number, initialCountry.dial_code)
  );
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchSupportedCountries(controller.signal)
      .then((loaded) => {
        if (loaded.length > 0) {
          setCountries(loaded);
        }
      })
      .catch(() => {
        // Keep FALLBACK_COUNTRIES if lookup is unavailable.
      });
    return () => controller.abort();
  }, []);

  const selectedCountry = useMemo(
    () => countries.find((c) => c.code === countryCode) ?? countries[0],
    [countries, countryCode]
  );

  const placeholderText =
    selectedCountry.code === "NG" ? "803 456 7890" : selectedCountry.example;

  async function handleProfileContinue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (!token) {
      setError("Your session has expired. Please sign in again.");
      return;
    }

    const validationError = validatePhoneForCountry(selectedCountry, phoneInput);
    if (validationError) {
      setError(validationError);
      return;
    }

    const rawTrimmed = phoneInput.trim();
    const payloadPhone = rawTrimmed.startsWith("+")
      ? rawTrimmed
      : `${selectedCountry.dial_code}${rawTrimmed.replace(/^0+/, "")}`;

    setSubmitting(true);
    try {
      const response = await setupProfile(token, {
        country: selectedCountry.code,
        phone_number: payloadPhone,
      });
      updateUser(response.user);
      setPhoneInput(
        toLocalDisplayPhone(response.user.phone_number, selectedCountry.dial_code)
      );
      setActiveStep("identity_verification");
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to save profile basics."
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handlePrevious() {
    setError(null);
    if (activeStep === "identity_verification") {
      setActiveStep("profile_basics");
      return;
    }
    navigate("/welcome");
  }

  function handleSkipStep() {
    setError(null);
    if (activeStep === "profile_basics" && user?.profile_completed) {
      setActiveStep("identity_verification");
      return;
    }
    navigate("/dashboard");
  }

  return (
    <div className="min-h-screen bg-[#FFFFFF] font-sans text-[#101828]">
      <AppTopNav activeTab="Dashboard" />

      <main className="mx-auto w-full max-w-[1200px] px-4 pt-6 pb-10 sm:px-8">
        <div>
          <h1 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[24px]">
            Complete KYC
          </h1>
          <nav aria-label="Breadcrumb" className="mt-1 text-[13px]">
            <Link
              to="/dashboard"
              className="font-medium text-[#249AF3] hover:text-[#1A8CE3]"
            >
              Dashboard
            </Link>
            <span aria-hidden="true" className="mx-1.5 text-[#98A2B3]">
              /
            </span>
            <span className="text-[#667085]">Onboarding</span>
          </nav>
        </div>

        <section
          aria-label="KYC Onboarding"
          className="mt-5 rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.03)] sm:p-5"
        >
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[360px_1fr] lg:gap-5 xl:grid-cols-[390px_1fr]">
            {/* Left vertical stepper panel */}
            <aside
              aria-label="Verification steps"
              className="flex min-h-[420px] flex-col items-center justify-between rounded-[16px] px-6 py-9 text-center sm:min-h-[540px] sm:py-11"
              style={{
                background:
                  "linear-gradient(180deg, #E8F4FE 0%, #F1F8FE 58%, #FFFFFF 100%)",
              }}
            >
              <IdCardStackIllustration />

              <ol className="m-0 my-8 flex list-none flex-col items-center gap-6 p-0">
                {KYC_STEPS.map((step) => {
                  const isActive = step.key === activeStep;
                  const isCompleted =
                    step.key === "profile_basics" &&
                    Boolean(user?.profile_completed) &&
                    activeStep !== "profile_basics";

                  const state: "active" | "completed" | "upcoming" = isActive
                    ? "active"
                    : isCompleted
                      ? "completed"
                      : "upcoming";

                  const canClick =
                    step.key === "profile_basics" ||
                    (step.key === "identity_verification" &&
                      Boolean(user?.profile_completed));

                  return (
                    <li key={step.key} className="flex flex-col items-center">
                      <button
                        type="button"
                        disabled={!canClick}
                        onClick={() => {
                          if (canClick) {
                            setError(null);
                            setActiveStep(step.key);
                          }
                        }}
                        className={[
                          "flex flex-col items-center gap-1.5 border-0 bg-transparent p-0",
                          canClick ? "cursor-pointer" : "cursor-default",
                        ].join(" ")}
                      >
                        <StepCircleIcon state={state} />
                        <span
                          className={[
                            "text-[14.5px] leading-snug",
                            state === "active"
                              ? "font-medium text-[#249AF3]"
                              : state === "completed"
                                ? "font-medium text-[#101828]"
                                : "font-normal text-[#667085]",
                          ].join(" ")}
                        >
                          {step.label}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>

              <p className="m-0 max-w-[245px] text-[12.5px] leading-[1.45] text-[#344054]">
                We&apos;ll use this number for verification and messages about your account.
              </p>
            </aside>

            {/* Right onboarding form panel */}
            <div className="flex flex-col rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 sm:p-5">
              <div className="flex items-center justify-between px-1">
                <button
                  type="button"
                  onClick={handlePrevious}
                  className={[
                    "inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-[13.5px] font-normal transition-colors",
                    activeStep === "profile_basics"
                      ? "text-[#98A2B3] hover:text-[#475467]"
                      : "text-[#475467] hover:text-[#101828]",
                  ].join(" ")}
                >
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="15 18 9 12 15 6" />
                  </svg>
                  <span>Previous</span>
                </button>

                <button
                  type="button"
                  onClick={handleSkipStep}
                  className="inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-[13.5px] font-medium text-[#249AF3] transition-colors hover:text-[#1A8CE3]"
                >
                  <span>Skip step</span>
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
              </div>

              <div className="mt-4 flex flex-1 flex-col rounded-[14px] border border-[#F2F4F7] bg-[#FFFFFF] px-5 py-7 sm:px-12 sm:py-11 lg:px-16">
                {activeStep === "profile_basics" ? (
                  <form
                    onSubmit={handleProfileContinue}
                    noValidate
                    className="mx-auto flex w-full max-w-[480px] flex-1 flex-col justify-between"
                  >
                    <div>
                      <h2 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[24px]">
                        Profile Basics
                      </h2>
                      <p className="mt-1.5 mb-0 text-[14px] text-[#475467]">
                        Select your operating region and default currency for salary processing.
                      </p>

                      {error && (
                        <div
                          className="mt-5 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] text-[#991B1B]"
                          role="alert"
                        >
                          {error}
                        </div>
                      )}

                      <div className="mt-7 space-y-5">
                        <div>
                          <label
                            htmlFor="kyc_country"
                            className="mb-1.5 block text-[13px] font-medium text-[#344054]"
                          >
                            Country
                          </label>
                          <div className="relative">
                            <select
                              id="kyc_country"
                              name="country"
                              value={selectedCountry.code}
                              onChange={(e) => {
                                setCountryCode(e.target.value);
                                setError(null);
                              }}
                              className="h-[48px] w-full appearance-none rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] pl-3.5 pr-10 text-[14px] text-[#101828] transition focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                            >
                              {countries.map((country) => (
                                <option key={country.code} value={country.code}>
                                  {country.name}
                                </option>
                              ))}
                            </select>
                            <svg
                              width="16"
                              height="16"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="#475467"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                              className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2"
                            >
                              <polyline points="6 9 12 15 18 9" />
                            </svg>
                          </div>
                        </div>

                        <div>
                          <label
                            htmlFor="kyc_phone"
                            className="mb-1.5 block text-[13px] font-medium text-[#344054]"
                          >
                            Mobile Phone Number
                          </label>
                          <div className="flex h-[48px] items-stretch overflow-hidden rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] transition focus-within:border-[#249AF3] focus-within:ring-2 focus-within:ring-[#249AF3]/20">
                            <div className="relative flex items-center border-r border-[#EAECF0]">
                              <select
                                aria-label="Country dial code"
                                value={selectedCountry.code}
                                onChange={(e) => {
                                  setCountryCode(e.target.value);
                                  setError(null);
                                }}
                                className="h-full cursor-pointer appearance-none bg-transparent pl-3.5 pr-7 text-[14px] text-[#475467] focus:outline-none"
                              >
                                {countries.map((country) => (
                                  <option key={country.code} value={country.code}>
                                    {country.dial_code}
                                  </option>
                                ))}
                              </select>
                              <svg
                                width="14"
                                height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="#667085"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                                className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"
                              >
                                <polyline points="6 9 12 15 18 9" />
                              </svg>
                            </div>

                            <input
                              id="kyc_phone"
                              name="phone_number"
                              type="tel"
                              autoComplete="tel-national"
                              required
                              value={phoneInput}
                              onChange={(e) => setPhoneInput(e.target.value)}
                              placeholder={placeholderText}
                              className="h-full w-full border-0 bg-transparent px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] focus:outline-none"
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="mt-12 pt-4 sm:mt-16">
                      <button
                        type="submit"
                        disabled={submitting}
                        className="h-[48px] w-full cursor-pointer rounded-[12px] bg-[#249AF3] text-[15px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {submitting ? "Saving..." : "Continue"}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="mx-auto flex w-full max-w-[480px] flex-1 flex-col justify-between">
                    <div>
                      <span className="inline-flex items-center rounded-full bg-[#ECFDF3] px-2.5 py-1 text-[12px] font-medium text-[#067647]">
                        Profile Basics Saved ({user?.country} • {user?.phone_number})
                      </span>
                      <h2 className="mt-3 mb-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[24px]">
                        Identity Verification
                      </h2>
                      <p className="mt-1.5 mb-0 text-[14px] text-[#475467]">
                        {user?.country === "NG"
                          ? "Choose BVN or NIN verification in Phase 3 to unlock your dedicated Nigerian salary collection account."
                          : "Regional identity verification for your selected jurisdiction will be enabled in Phase 3."}
                      </p>

                      <div className="mt-6 rounded-[14px] border border-[#EAECF0] bg-[#F9FAFB] p-4">
                        <p className="m-0 text-[13.5px] font-semibold text-[#101828]">
                          Upcoming KYC & Biometrics Liveness (Phase 3)
                        </p>
                        <ul className="mt-2 mb-0 list-disc space-y-1.5 pl-5 text-[13px] text-[#475467]">
                          <li>
                            {user?.country === "NG"
                              ? "Submit either your BVN or NIN (masked and encrypted)."
                              : "Submit applicable regional identity details."}
                          </li>
                          <li>Complete your biometric liveness check.</li>
                          <li>Provision your dedicated PaySplit salary collection account.</li>
                        </ul>
                      </div>
                    </div>

                    <div className="mt-12 grid grid-cols-1 gap-3 pt-4 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => setActiveStep("profile_basics")}
                        className="h-[48px] w-full cursor-pointer rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] text-[14px] font-medium text-[#344054] transition-colors hover:bg-[#F9FAFB]"
                      >
                        Edit Profile Basics
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate("/dashboard")}
                        className="h-[48px] w-full cursor-pointer rounded-[12px] bg-[#249AF3] text-[14px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3]"
                      >
                        Go to Dashboard
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
