import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  fetchKycStatus,
  type KycIdentityMethod,
  type KycStatusResponse,
} from "../api/kyc";
import { SuccessBadgeWithRays } from "../components/SuccessBadgeWithRays";
import { useAuth } from "../context/AuthContext";
import { KycPage } from "./KycPage";

interface KycApprovedLocationState {
  idType?: KycIdentityMethod | null;
}

function getMethodLabel(idType: KycIdentityMethod | null): string {
  if (idType === "bvn") return "BVN";
  if (idType === "nin") return "NIN";
  return "identity";
}

export function KycApprovedPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { token } = useAuth();
  const routeState = location.state as KycApprovedLocationState | null;

  const [kycStatus, setKycStatus] = useState<KycStatusResponse | null>(null);
  const [idType, setIdType] = useState<KycIdentityMethod | null>(
    routeState?.idType ?? null
  );
  const [checking, setChecking] = useState(true);
  const [confirmedApproved, setConfirmedApproved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const verifyApprovalStatus = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) {
        navigate("/login", { replace: true });
        return;
      }

      setChecking(true);
      setError(null);

      try {
        const status = await fetchKycStatus(token, signal);
        if (signal?.aborted) return;

        if (status.status !== "approved") {
          navigate("/kyc", { replace: true });
          return;
        }

        setKycStatus(status);
        setIdType(status.id_type);
        setConfirmedApproved(true);
      } catch (err) {
        if (signal?.aborted) return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Unable to verify your KYC status right now."
        );
      } finally {
        if (!signal?.aborted) {
          setChecking(false);
        }
      }
    },
    [token, navigate]
  );

  useEffect(() => {
    const controller = new AbortController();
    void verifyApprovalStatus(controller.signal);
    return () => controller.abort();
  }, [verifyApprovalStatus]);

  const methodLabel = getMethodLabel(idType);

  return (
    <div className="relative min-h-screen overflow-hidden">
      {/* Live KYC Onboarding Page rendered as the background layer */}
      <div
        aria-hidden="true"
        inert={true}
        className="pointer-events-none select-none"
      >
        <KycPage backgroundPreview initialStatus={kycStatus} />
      </div>

      {/* Centered Approval Overlay */}
      <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#101828]/25 px-4 py-6 backdrop-blur-[2px]">
        {checking && !confirmedApproved ? (
          <section
            aria-live="polite"
            className="relative w-full max-w-[440px] rounded-[20px] border border-[#F2F4F7] bg-[#FFFFFF] px-5 py-10 text-center shadow-[0_24px_60px_rgba(0,0,0,0.45)] sm:max-w-[460px] sm:rounded-[24px] sm:px-9 sm:py-12"
          >
            <div className="mx-auto h-9 w-9 animate-spin rounded-full border-3 border-[#E4E7EC] border-t-[#249AF3]" />
            <p className="mt-4 mb-0 text-[14px] font-medium text-[#475467]">
              Confirming your identity verification...
            </p>
          </section>
        ) : error && !confirmedApproved ? (
          <section
            role="dialog"
            aria-modal="true"
            aria-live="assertive"
            className="relative w-full max-w-[440px] overflow-hidden rounded-[20px] border border-[#F2F4F7] bg-[#FFFFFF] px-5 pt-8 pb-6 text-center shadow-[0_24px_60px_rgba(0,0,0,0.45)] sm:max-w-[460px] sm:rounded-[24px] sm:px-9 sm:pt-10 sm:pb-7"
          >
            <h1 className="m-0 text-[20px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[22px]">
              Unable to confirm status
            </h1>
            <p className="mx-auto mt-2 mb-0 max-w-[340px] text-[14px] leading-[1.55] text-[#667085]">
              {error}
            </p>
            <footer className="-mx-5 mt-7 grid grid-cols-1 gap-3 border-t border-[#EAECF0] px-5 pt-5 min-[400px]:grid-cols-2 sm:-mx-9 sm:px-9 sm:pt-6">
              <button
                type="button"
                onClick={() => navigate("/kyc")}
                className="h-[46px] w-full cursor-pointer rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] text-[14px] font-medium text-[#344054] transition-colors hover:border-[#98A2B3] hover:bg-[#F9FAFB] sm:h-[48px] sm:text-[15px]"
              >
                Back to KYC
              </button>
              <button
                type="button"
                onClick={() => void verifyApprovalStatus()}
                className="h-[46px] w-full cursor-pointer rounded-[12px] bg-[#249AF3] text-[14px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3] sm:h-[48px] sm:text-[15px]"
              >
                Try Again
              </button>
            </footer>
          </section>
        ) : (
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="kyc-approved-heading"
            className="relative w-full max-w-[440px] overflow-hidden rounded-[20px] border border-[#F2F4F7] bg-[#FFFFFF] px-5 pt-9 pb-6 shadow-[0_24px_60px_rgba(0,0,0,0.45)] sm:max-w-[460px] sm:rounded-[24px] sm:px-9 sm:pt-11 sm:pb-7"
          >
            <div className="relative pt-2 text-center sm:pt-3">
              <SuccessBadgeWithRays size="lg" />

              <h1
                id="kyc-approved-heading"
                className="relative z-10 mt-6 mb-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] sm:mt-7 sm:text-[26px]"
              >
                Identity Approved
              </h1>

              <p className="relative z-10 mx-auto mt-2.5 mb-0 max-w-[330px] text-[14px] leading-[1.55] text-[#667085] sm:text-[15px]">
                Your {methodLabel} and liveness check have been authenticated by the
                provider.
              </p>
            </div>

            <footer className="-mx-5 mt-7 border-t border-[#EAECF0] px-5 pt-5 sm:-mx-9 sm:mt-8 sm:px-9 sm:pt-6">
              <button
                type="button"
                onClick={() => navigate("/dashboard")}
                className="h-[46px] w-full cursor-pointer rounded-[12px] bg-[#249AF3] text-[14px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3] sm:h-[48px] sm:text-[15px]"
              >
                Continue to Setup Checklist
              </button>
            </footer>
          </section>
        )}
      </div>
    </div>
  );
}
