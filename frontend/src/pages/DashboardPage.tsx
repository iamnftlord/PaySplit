import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import { fetchHealth } from "../api/health";
import { fetchKycStatus, type KycStatusResponse } from "../api/kyc";
import {
  fetchOnboardingStatus,
  type OnboardingStatusResponse,
  type OnboardingStepStatus,
} from "../api/profile";
import { DashboardLayout } from "../components/DashboardLayout";
import { useAuth } from "../context/AuthContext";

function StepBadge({ status }: { status: OnboardingStepStatus["status"] }) {
  if (status === "completed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF3] px-2.5 py-1 text-[11.5px] font-medium text-[#067647]">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polyline points="20 6 9 17 4 12" />
        </svg>
        Completed
      </span>
    );
  }
  if (status === "current") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#F0F9FF] px-2.5 py-1 text-[11.5px] font-medium text-[#026AA2]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#249AF3]" />
        Next step
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-[#F2F4F7] px-2.5 py-1 text-[11.5px] font-medium text-[#667085]">
      Pending
    </span>
  );
}

function LockIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

export function DashboardPage() {
  const navigate = useNavigate();
  const { token, user } = useAuth();
  const [onboarding, setOnboarding] = useState<OnboardingStatusResponse | null>(null);
  const [kycDetails, setKycDetails] = useState<KycStatusResponse | null>(null);
  const [loadingOnboarding, setLoadingOnboarding] = useState<boolean>(true);
  const [onboardingError, setOnboardingError] = useState<string | null>(null);
  const [backendStatus, setBackendStatus] = useState<string>("Checking...");

  useEffect(() => {
    const controller = new AbortController();

    fetchHealth(controller.signal)
      .then((res) => setBackendStatus(res.status))
      .catch(() => setBackendStatus("unavailable"));

    if (token) {
      setLoadingOnboarding(true);
      Promise.all([
        fetchOnboardingStatus(token, controller.signal),
        fetchKycStatus(token, controller.signal),
      ])
        .then(([onboardingData, kycData]) => {
          setOnboarding(onboardingData);
          setKycDetails(kycData);
          setOnboardingError(null);
        })
        .catch((err) => {
          if (err instanceof DOMException && err.name === "AbortError") return;
          setOnboardingError(
            err instanceof ApiError ? err.message : "Could not load onboarding status."
          );
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoadingOnboarding(false);
          }
        });
    } else {
      setLoadingOnboarding(false);
    }

    return () => controller.abort();
  }, [token, user?.profile_completed, user?.country, user?.phone_number]);

  const kycUnlocked = onboarding?.restricted_actions_unlocked ?? false;
  const completedCount = onboarding?.completed_steps_count ?? (user?.profile_completed ? 2 : 1);
  const totalCount = onboarding?.total_steps_count ?? 3;
  const progressPercent = Math.round((completedCount / totalCount) * 100);

  const primaryCta = (() => {
    if (onboarding?.next_step === "profile_setup" || !user?.profile_completed) {
      return {
        label: "Complete Profile Setup",
        onClick: () => navigate("/profile-setup"),
      };
    }
    if (onboarding?.next_step === "kyc_verification") {
      return {
        label: "Continue to KYC",
        onClick: () => navigate("/kyc"),
      };
    }
    return null;
  })();

  return (
    <DashboardLayout
      title={`Welcome, ${user?.first_name ?? "there"}`}
      subtitle="Manage your salary collection account, wallets, beneficiaries, and automated split rules."
      kycUnlocked={kycUnlocked}
    >
      <div className="space-y-6">
        {onboardingError && (
          <div
            className="rounded-[14px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13.5px] text-[#991B1B]"
            role="alert"
          >
            {onboardingError}
          </div>
        )}

        {/* Complete your setup banner & resumable checklist */}
        {!kycUnlocked && (
          <section
            aria-labelledby="onboarding-heading"
            className="overflow-hidden rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] shadow-xs"
          >
            <div className="flex flex-col justify-between gap-4 border-b border-[#EAECF0] bg-gradient-to-r from-[#F0F9FF] via-[#FFFFFF] to-[#FFFFFF] px-5 py-5 sm:flex-row sm:items-center sm:px-7">
              <div>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center rounded-full bg-[#249AF3]/12 px-2.5 py-0.5 text-[12px] font-semibold text-[#026AA2]">
                    {completedCount} of {totalCount} completed
                  </span>
                  <span className="text-[12px] font-medium text-[#475467]">
                    Resumable onboarding
                  </span>
                </div>
                <h2
                  id="onboarding-heading"
                  className="mt-2 mb-0 text-[18px] font-semibold tracking-[-0.015em] text-[#101828]"
                >
                  Complete your setup
                </h2>
                <p className="mt-1 mb-0 max-w-[620px] text-[13.5px] text-[#475467]">
                  {onboarding?.restricted_reason ??
                    "Finish your profile details and identity verification to unlock your dedicated virtual salary account and automated split execution."}
                </p>
              </div>

              {primaryCta && (
                <button
                  type="button"
                  onClick={primaryCta.onClick}
                  className="h-[44px] shrink-0 cursor-pointer rounded-[12px] bg-[#249AF3] px-5 text-[14px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3]"
                >
                  {primaryCta.label}
                </button>
              )}
            </div>

            <div className="px-5 pt-4 pb-5 sm:px-7 sm:pb-6">
              <div
                className="h-2 w-full overflow-hidden rounded-full bg-[#F2F4F7]"
                role="progressbar"
                aria-valuenow={progressPercent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Onboarding completion progress"
              >
                <div
                  className="h-full rounded-full bg-[#249AF3] transition-all duration-300"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>

              {loadingOnboarding && !onboarding ? (
                <p className="mt-4 mb-0 text-[13.5px] text-[#667085]">
                  Loading your onboarding checklist...
                </p>
              ) : (
                <ol className="m-0 mt-5 grid list-none grid-cols-1 gap-3.5 p-0 md:grid-cols-3">
                  {(onboarding?.steps ?? []).map((step, index) => (
                    <li
                      key={step.key}
                      className={[
                        "flex flex-col justify-between rounded-[14px] border p-4 transition-colors",
                        step.status === "current"
                          ? "border-[#7CD4FD] bg-[#F8FCFF]"
                          : "border-[#EAECF0] bg-[#FFFFFF]",
                      ].join(" ")}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-semibold text-[#667085]">
                            Step {index + 1}
                          </span>
                          <StepBadge status={step.status} />
                        </div>
                        <h3 className="mt-2.5 mb-0 text-[14.5px] font-semibold text-[#101828]">
                          {step.title}
                        </h3>
                        <p className="mt-1 mb-0 text-[13px] leading-[1.45] text-[#475467]">
                          {step.description}
                        </p>
                      </div>

                      <div className="mt-3.5 pt-2">
                        {step.key === "profile_setup" && (
                          <button
                            type="button"
                            onClick={() => navigate("/profile-setup")}
                            className="cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold text-[#249AF3] hover:text-[#1A8CE3]"
                          >
                            {step.status === "completed"
                              ? `Saved (${onboarding?.country} • ${onboarding?.phone_number}) — Edit`
                              : "Set country & phone →"}
                          </button>
                        )}
                        {step.key === "kyc_verification" && (
                          <button
                            type="button"
                            onClick={() => navigate("/kyc")}
                            className="cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold text-[#249AF3] hover:text-[#1A8CE3]"
                          >
                            {step.status === "current"
                              ? "Continue to KYC →"
                              : "Preview KYC requirements →"}
                          </button>
                        )}
                        {step.key === "email_verification" && (
                          <span className="text-[12.5px] font-medium text-[#067647]">
                            Verified ({user?.email})
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </section>
        )}

        {/* Financial summary strip (PRD 10.1) */}
        <section aria-label="Account summary" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-5">
            <div className="flex items-center justify-between text-[13px] font-medium text-[#475467]">
              <span>Salary Balance</span>
              {!kycUnlocked && (
                <span className="inline-flex items-center gap-1 text-[11.5px] text-[#667085]">
                  <LockIcon /> Locked
                </span>
              )}
            </div>
            <p className="mt-2.5 mb-0 text-[24px] font-semibold tracking-[-0.02em] text-[#101828]">
              ₦0.00
            </p>
            <p className="mt-1 mb-0 text-[12.5px] text-[#667085]">
              {kycUnlocked
                ? "Available in salary collection account"
                : "Available after KYC approval"}
            </p>
          </div>

          <div className="rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-5">
            <div className="flex items-center justify-between text-[13px] font-medium text-[#475467]">
              <span>Dedicated Salary Account</span>
              {!kycUnlocked && (
                <span className="inline-flex items-center gap-1 text-[11.5px] text-[#B54708]">
                  <LockIcon /> Restricted
                </span>
              )}
            </div>
            <p className="mt-2.5 mb-0 text-[16px] font-semibold text-[#101828]">
              {kycUnlocked ? "Ready to provision" : "Awaiting KYC approval"}
            </p>
            <p className="mt-1 mb-0 text-[12.5px] text-[#667085]">
              Virtual account numbers are issued once identity verification passes.
            </p>
          </div>

          <div className="rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-5">
            <div className="flex items-center justify-between text-[13px] font-medium text-[#475467]">
              <span>Wallets & Beneficiaries</span>
              <span className="rounded-full bg-[#ECFDF3] px-2 py-0.5 text-[11px] font-medium text-[#067647]">
                Permitted
              </span>
            </div>
            <p className="mt-2.5 mb-0 text-[24px] font-semibold tracking-[-0.02em] text-[#101828]">
              0
            </p>
            <p className="mt-1 mb-0 text-[12.5px] text-[#667085]">
              Configuration allowed pre-KYC; splits unlock after KYC.
            </p>
          </div>

          <div className="rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-5">
            <div className="flex items-center justify-between text-[13px] font-medium text-[#475467]">
              <span>Next Expected Salary</span>
              <span className="rounded-full bg-[#F2F4F7] px-2 py-0.5 text-[11px] font-medium text-[#667085]">
                Estimate
              </span>
            </div>
            <p className="mt-2.5 mb-0 text-[16px] font-semibold text-[#101828]">
              Not configured
            </p>
            <p className="mt-1 mb-0 text-[12.5px] text-[#667085]">
              Expected salary dates never trigger splits on their own.
            </p>
          </div>
        </section>

        {/* Permitted vs Restricted Eligibility Matrix (FR-02 & FR-06) */}
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-[18px] border border-[#EAECF0] bg-[#FFFFFF] p-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="m-0 text-[16px] font-semibold text-[#101828]">
                Your Profile & Account Status
              </h2>
              <button
                type="button"
                onClick={() => navigate("/profile-setup")}
                className="cursor-pointer rounded-[8px] border border-[#D0D5DD] bg-[#FFFFFF] px-3 py-1.5 text-[12.5px] font-medium text-[#344054] transition-colors hover:bg-[#F9FAFB]"
              >
                {user?.profile_completed ? "Edit profile" : "Set up profile"}
              </button>
            </div>

            <dl className="mt-4 mb-0 divide-y divide-[#F2F4F7] text-[13.5px]">
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[#475467]">Email verification</dt>
                <dd className="m-0 font-medium text-[#067647]">Verified</dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[#475467]">Country</dt>
                <dd className="m-0 font-medium text-[#101828]">
                  {user?.country ?? "Not selected yet"}
                </dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[#475467]">Phone number</dt>
                <dd className="m-0 font-medium text-[#101828]">
                  {user?.phone_number ?? "Not provided yet"}
                </dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[#475467]">KYC status</dt>
                <dd
                  className={[
                    "m-0 font-medium capitalize",
                    kycUnlocked ? "text-[#067647]" : "text-[#B54708]",
                  ].join(" ")}
                >
                  {(onboarding?.kyc_status ?? "not_started").replace(/_/g, " ")}
                </dd>
              </div>
              {kycDetails?.masked_identifier && (
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-[#475467]">Verified ID</dt>
                  <dd className="m-0 font-medium text-[#101828]">
                    {kycDetails.id_type?.toUpperCase()} • {kycDetails.masked_identifier}
                  </dd>
                </div>
              )}
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[#475467]">API health</dt>
                <dd className="m-0">
                  <span
                    className={[
                      "inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-medium",
                      backendStatus === "ok"
                        ? "bg-[#ECFDF3] text-[#067647]"
                        : "bg-[#F2F4F7] text-[#475467]",
                    ].join(" ")}
                  >
                    {backendStatus}
                  </span>
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-[18px] border border-[#EAECF0] bg-[#FFFFFF] p-6">
            <h2 className="m-0 text-[16px] font-semibold text-[#101828]">
              Action Eligibility
            </h2>
            <p className="mt-1 mb-0 text-[13px] text-[#475467]">
              Financial actions are guarded on the backend until required verification checks are approved.
            </p>

            <ul className="m-0 mt-4 list-none space-y-3 p-0 text-[13.5px]">
              <li className="flex items-start gap-2.5">
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#ECFDF3] text-[#067647]">
                  ✓
                </span>
                <div>
                  <p className="m-0 font-medium text-[#101828]">
                    Dashboard, profile setup & KYC onboarding
                  </p>
                  <p className="m-0 text-[12.5px] text-[#475467]">
                    Unlocked immediately after email verification.
                  </p>
                </div>
              </li>

              <li className="flex items-start gap-2.5">
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#FFFAEB] text-[#B54708]">
                  <LockIcon />
                </span>
                <div>
                  <p className="m-0 font-medium text-[#101828]">
                    Virtual salary account, split execution & transfers
                  </p>
                  <p className="m-0 text-[12.5px] text-[#475467]">
                    {kycUnlocked
                      ? "Unlocked — your KYC is approved."
                      : "Locked until profile setup and KYC verification are approved."}
                  </p>
                </div>
              </li>
            </ul>
          </div>
        </section>
      </div>
    </DashboardLayout>
  );
}
