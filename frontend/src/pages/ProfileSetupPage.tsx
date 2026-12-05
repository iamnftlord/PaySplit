import { useNavigate } from "react-router-dom";
import { DashboardLayout } from "../components/DashboardLayout";
import { ProfileSetupForm } from "../components/ProfileSetupForm";
import { useAuth } from "../context/AuthContext";

export function ProfileSetupPage() {
  const navigate = useNavigate();
  const { user } = useAuth();

  return (
    <DashboardLayout
      title="Profile Setup"
      subtitle="Select your country and mobile number so PaySplit can apply the right verification flow."
    >
      <div className="mx-auto max-w-[640px] space-y-5">
        {user?.profile_completed && (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] border border-[#BAE6FD] bg-[#F0F9FF] px-5 py-4"
            role="status"
          >
            <div>
              <p className="m-0 text-[14px] font-semibold text-[#026AA2]">
                Profile setup already completed
              </p>
              <p className="mt-0.5 mb-0 text-[13px] text-[#075985]">
                You can update your country or phone number below, or continue directly to KYC.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate("/kyc")}
              className="h-[38px] cursor-pointer rounded-[10px] bg-[#249AF3] px-4 text-[13px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3]"
            >
              Continue to KYC
            </button>
          </div>
        )}

        <section className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-xs sm:p-8">
          <header className="mb-6 border-b border-[#EAECF0] pb-4">
            <span className="inline-flex items-center rounded-full bg-[#F2F4F7] px-2.5 py-1 text-[12px] font-medium text-[#475467]">
              Step 2 of 3 • Onboarding
            </span>
            <h2 className="mt-3 mb-0 text-[18px] font-semibold text-[#101828]">
              Country & Phone Details
            </h2>
            <p className="mt-1 mb-0 text-[13.5px] text-[#475467]">
              Your phone number is validated for your selected country and stored in international E.164 format.
            </p>
          </header>

          <ProfileSetupForm
            submitLabel={user?.profile_completed ? "Update profile" : "Save & continue to KYC"}
            onSaved={() => {
              if (!user?.profile_completed) {
                navigate("/kyc");
              }
            }}
            secondaryAction={{
              label: "Back to Dashboard",
              onClick: () => navigate("/dashboard"),
            }}
          />
        </section>
      </div>
    </DashboardLayout>
  );
}
