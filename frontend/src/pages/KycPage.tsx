import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  fetchKycStatus,
  submitKycIdentity,
  submitKycLiveness,
  syncKycLiveness,
  verifyKycIdentityCode,
  type KycIdentityMethod,
  type KycStatusResponse,
  type PaySplitKycStatus,
  type SimulatedLivenessOutcome,
} from "../api/kyc";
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
type VerificationRegion = "nigeria" | "international";
type InternationalMethod = "passport" | "drivers_license";

const KYC_STEPS: Array<{ key: KycStepKey; label: string }> = [
  { key: "profile_basics", label: "Profile Basics" },
  { key: "identity_verification", label: "Identity Verification" },
  { key: "biometrics_liveness", label: "Biometrics Liveness" },
];

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg"]);

const STATUS_BADGE_MAP: Record<
  PaySplitKycStatus,
  { label: string; className: string }
> = {
  not_started: {
    label: "Not started",
    className: "border-[#EAECF0] bg-[#F2F4F7] text-[#475467]",
  },
  in_progress: {
    label: "In progress",
    className: "border-[#BAE6FD] bg-[#F0F9FF] text-[#026AA2]",
  },
  pending_review: {
    label: "Pending review",
    className: "border-[#FEDF89] bg-[#FFFAEB] text-[#B54708]",
  },
  action_required: {
    label: "Action required",
    className: "border-[#FECDCA] bg-[#FEF3F2] text-[#B42318]",
  },
  approved: {
    label: "Approved",
    className: "border-[#ABEFC6] bg-[#ECFDF3] text-[#067647]",
  },
  rejected: {
    label: "Rejected",
    className: "border-[#FECDCA] bg-[#FEF2F2] text-[#991B1B]",
  },
  re_verification_required: {
    label: "Re-verification required",
    className: "border-[#FEDF89] bg-[#FFFAEB] text-[#B54708]",
  },
};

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
      <circle cx="46" cy="36" r="6.5" fill="#475467" />
      <path
        d="M35.5 52C35.5 46.8 40.2 43.5 46 43.5C51.8 43.5 56.5 46.8 56.5 52C56.5 52.8 55.9 53.4 55.1 53.4H36.9C36.1 53.4 35.5 52.8 35.5 52Z"
        fill="#475467"
      />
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
          state === "completed" ? "bg-[#101828]" : "bg-[#249AF3]",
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

function RadioIndicator({ selected }: { selected: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={[
        "inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border",
        selected ? "border-[#101828]" : "border-[#D0D5DD]",
      ].join(" ")}
    >
      {selected && <span className="h-2.5 w-2.5 rounded-full bg-[#101828]" />}
    </span>
  );
}

export interface KycPageProps {
  backgroundPreview?: boolean;
  initialStatus?: KycStatusResponse | null;
}

export function KycPage({
  backgroundPreview = false,
  initialStatus = null,
}: KycPageProps = {}) {
  const navigate = useNavigate();
  const { token, user, updateUser } = useAuth();

  const [countries, setCountries] = useState<CountryOption[]>(FALLBACK_COUNTRIES);
  const [countryCode, setCountryCode] = useState<string>(user?.country || "NG");
  const [activeStep, setActiveStep] = useState<KycStepKey>(() => {
    if (backgroundPreview) {
      return "biometrics_liveness";
    }
    return user?.profile_completed ? "identity_verification" : "profile_basics";
  });

  const initialCountry = useMemo(
    () =>
      FALLBACK_COUNTRIES.find((c) => c.code === (user?.country || "NG")) ??
      FALLBACK_COUNTRIES[0],
    [user?.country]
  );

  const [phoneInput, setPhoneInput] = useState<string>(() =>
    toLocalDisplayPhone(user?.phone_number, initialCountry.dial_code)
  );

  // Step 2: Verification region & identity state
  const [kycStatus, setKycStatus] = useState<KycStatusResponse | null>(initialStatus);
  const [region, setRegion] = useState<VerificationRegion>(() =>
    user?.country && user.country !== "NG" ? "international" : "nigeria"
  );
  const [idType, setIdType] = useState<KycIdentityMethod>("bvn");
  const [idNumber, setIdNumber] = useState("");
  const [otpInput, setOtpInput] = useState("");
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);

  // International ID upload placeholder state
  const [intlMethod, setIntlMethod] = useState<InternationalMethod>("passport");
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [intlNotice, setIntlNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Step 3: Biometric Liveness state
  const [cameraState, setCameraState] = useState<
    "idle" | "requesting" | "ready" | "fallback"
  >("idle");
  const [cameraMessage, setCameraMessage] = useState<string | null>(null);
  const [capturedPhotoUrl, setCapturedPhotoUrl] = useState<string | null>(null);
  const [simulatedOutcome, setSimulatedOutcome] =
    useState<SimulatedLivenessOutcome>("approved");
  const bgVideoRef = useRef<HTMLVideoElement | null>(null);
  const ovalVideoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const selfieFileInputRef = useRef<HTMLInputElement | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (bgVideoRef.current) {
      bgVideoRef.current.srcObject = null;
    }
    if (ovalVideoRef.current) {
      ovalVideoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(async () => {
    setCameraMessage(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraState("fallback");
      setCameraMessage(
        "Camera preview is unavailable in this browser. Upload a clear JPG/PNG selfie photo below to continue."
      );
      return;
    }

    setCameraState("requesting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
      });
      streamRef.current = stream;
      setCameraState("ready");
    } catch {
      setCameraState("fallback");
      setCameraMessage(
        "Camera access was unavailable. Allow camera access or upload a clear JPG/PNG selfie photo below."
      );
    }
  }, []);

  // Attach active MediaStream to both background & oval <video> elements when ready.
  useEffect(() => {
    if (cameraState === "ready" && streamRef.current) {
      if (bgVideoRef.current) {
        bgVideoRef.current.srcObject = streamRef.current;
      }
      if (ovalVideoRef.current) {
        ovalVideoRef.current.srcObject = streamRef.current;
      }
    }
  }, [cameraState]);

  useEffect(() => {
    if (backgroundPreview) {
      setKycStatus(initialStatus);
      setActiveStep("biometrics_liveness");
      return;
    }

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

    if (token) {
      fetchKycStatus(token, controller.signal)
        .then((status) => {
          if (status.status === "approved") {
            navigate("/kyc/approved", {
              replace: true,
              state: { idType: status.id_type },
            });
            return;
          }
          setKycStatus(status);
          if (status.id_type) {
            setIdType(status.id_type);
          }
          if (status.country && status.country !== "NG") {
            setRegion("international");
          }
          if (user?.profile_completed) {
            if (status.identity_status === "passed") {
              setActiveStep("biometrics_liveness");
            } else {
              setActiveStep("identity_verification");
            }
          }
        })
        .catch(() => {
          // Non-fatal: page renders from AuthContext state.
        });
    }

    return () => {
      controller.abort();
      stopCameraStream();
    };
  }, [backgroundPreview, initialStatus, token, user?.profile_completed, navigate, stopCameraStream]);

  // Automatically request camera when entering Biometrics Liveness (if not pending/approved).
  useEffect(() => {
    if (backgroundPreview) {
      return;
    }
    const status = kycStatus?.status ?? "not_started";
    if (
      activeStep === "biometrics_liveness" &&
      status !== "pending_review" &&
      status !== "approved" &&
      !capturedPhotoUrl &&
      cameraState === "idle"
    ) {
      void startCamera();
    }
    if (activeStep !== "biometrics_liveness") {
      stopCameraStream();
      setCameraState("idle");
    }
  }, [
    backgroundPreview,
    activeStep,
    kycStatus?.status,
    capturedPhotoUrl,
    cameraState,
    startCamera,
    stopCameraStream,
  ]);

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
      setRegion(response.user.country === "NG" ? "nigeria" : "international");
      const refreshed = await fetchKycStatus(token);
      setKycStatus(refreshed);
      setActiveStep("identity_verification");
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to save profile basics."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleNigeriaIdentitySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setIntlNotice(null);
    setDevOtpHint(null);

    if (!token) {
      setError("Your session has expired. Please sign in again.");
      return;
    }

    const cleanedDigits = idNumber.replace(/\D/g, "");
    if (cleanedDigits.length !== 11) {
      setError(`${idType.toUpperCase()} must be an 11-digit number.`);
      return;
    }

    setSubmitting(true);
    try {
      const result = await submitKycIdentity(token, {
        id_type: idType,
        id_number: cleanedDigits,
      });
      setKycStatus(result);
      setIdNumber("");
      if (result.dev_verification_code) {
        setDevOtpHint(result.dev_verification_code);
      }
      if (result.identity_status === "passed") {
        setCapturedPhotoUrl(null);
        setActiveStep("biometrics_liveness");
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Identity verification failed. Please check your details and try again."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyIdentityOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (!token) {
      setError("Your session has expired. Please sign in again.");
      return;
    }

    const cleanedCode = otpInput.replace(/\D/g, "");
    if (cleanedCode.length !== 6) {
      setError("Enter the 6-digit verification code.");
      return;
    }

    setSubmitting(true);
    try {
      const result = await verifyKycIdentityCode(token, cleanedCode);
      setKycStatus(result);
      setOtpInput("");
      setDevOtpHint(null);
      if (result.identity_status === "passed") {
        setCapturedPhotoUrl(null);
        setActiveStep("biometrics_liveness");
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Invalid or expired verification code."
      );
    } finally {
      setSubmitting(false);
    }
  }

  function validateAndSetUploadFile(file: File | null) {
    setError(null);
    setIntlNotice(null);
    if (!file) return;
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setError("Only PNG or JPG image files are accepted.");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError("Document image must be 2MB or smaller.");
      return;
    }
    setUploadedFile(file);
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    validateAndSetUploadFile(file);
  }

  function handleFileDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files?.[0] ?? null;
    validateAndSetUploadFile(file);
  }

  function handleInternationalSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setIntlNotice(null);

    if (!uploadedFile) {
      setError(
        `Please upload a PNG or JPG image of your ${
          intlMethod === "passport" ? "Passport" : "Driver's License"
        } (up to 2MB).`
      );
      return;
    }

    const placeholder =
      kycStatus?.jurisdiction?.placeholder_message ??
      "International ID verification is configured as a placeholder in PaySplit v1 (launch market: Nigeria). Select Nigeria Identity (BVN or NIN) to complete verification now, or skip to your Dashboard.";
    setIntlNotice(placeholder);
  }

  function handleSelfieFileUpload(event: ChangeEvent<HTMLInputElement>) {
    setError(null);
    const file = event.target.files?.[0] ?? null;
    if (!file) return;
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setError("Selfie photo must be a PNG or JPG image.");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError("Selfie photo must be 2MB or smaller.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setCapturedPhotoUrl(reader.result);
        stopCameraStream();
        setCameraState("idle");
        setCameraMessage(null);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleTakeShotAndSubmit() {
    setError(null);
    if (!token) {
      setError("Your session has expired. Please sign in again.");
      return;
    }

    let snapshotDataUrl: string | null = capturedPhotoUrl;
    if (
      cameraState === "ready" &&
      ovalVideoRef.current &&
      ovalVideoRef.current.videoWidth > 0
    ) {
      const video = ovalVideoRef.current;
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        snapshotDataUrl = canvas.toDataURL("image/jpeg", 0.85);
      }
    }

    const simulationAllowed = Boolean(kycStatus?.simulation_allowed);
    if (!snapshotDataUrl && !simulationAllowed) {
      setError(
        "Please take a camera selfie or upload a clear JPG/PNG selfie photo for verification."
      );
      return;
    }

    setSubmitting(true);
    try {
      let result = await submitKycLiveness(token, {
        selfie_token: `selfie_${Date.now()}`,
        image_base64: snapshotDataUrl ?? undefined,
        simulated_outcome: simulationAllowed ? simulatedOutcome : undefined,
      });
      if (snapshotDataUrl) {
        setCapturedPhotoUrl(snapshotDataUrl);
      }
      stopCameraStream();
      setCameraState("idle");

      if (result.status === "pending_review" && !result.simulation_allowed) {
        result = await syncKycLiveness(token);
      }

      setKycStatus(result);
      if (result.status === "approved") {
        navigate("/kyc/approved", {
          replace: true,
          state: { idType: result.id_type },
        });
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not submit biometric liveness check."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSyncLivenessResult() {
    setError(null);
    if (!token) {
      setError("Your session has expired. Please sign in again.");
      return;
    }

    setSubmitting(true);
    try {
      const result = await syncKycLiveness(token, simulatedOutcome);
      setKycStatus(result);
      if (result.status === "approved") {
        navigate("/kyc/approved", {
          replace: true,
          state: { idType: result.id_type },
        });
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not retrieve provider liveness result."
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handlePrevious() {
    setError(null);
    setIntlNotice(null);
    stopCameraStream();
    if (activeStep === "biometrics_liveness") {
      setActiveStep("identity_verification");
      return;
    }
    if (activeStep === "identity_verification") {
      setActiveStep("profile_basics");
      return;
    }
    navigate("/welcome");
  }

  function handleSkipStep() {
    setError(null);
    setIntlNotice(null);
    stopCameraStream();
    if (activeStep === "profile_basics" && user?.profile_completed) {
      setActiveStep("identity_verification");
      return;
    }
    if (
      activeStep === "identity_verification" &&
      kycStatus?.identity_status === "passed"
    ) {
      setActiveStep("biometrics_liveness");
      return;
    }
    navigate("/dashboard");
  }

  const currentStatus: PaySplitKycStatus = kycStatus?.status ?? "not_started";
  const statusBadge = STATUS_BADGE_MAP[currentStatus];

  return (
    <div className="min-h-screen bg-[#FFFFFF] font-sans text-[#101828]">
      <AppTopNav activeTab="Dashboard" />

      <main className="mx-auto w-full max-w-[1200px] px-4 pt-6 pb-10 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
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

          {currentStatus !== "not_started" && (
            <span
              className={[
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium",
                statusBadge.className,
              ].join(" ")}
            >
              KYC Status: {statusBadge.label}
            </span>
          )}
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
                  const isProfileDone = Boolean(user?.profile_completed);
                  const isIdentityDone = kycStatus?.identity_status === "passed";
                  const isLivenessDone = kycStatus?.liveness_status === "approved";

                  const isCompleted =
                    (step.key === "profile_basics" && isProfileDone && !isActive) ||
                    (step.key === "identity_verification" &&
                      isIdentityDone &&
                      !isActive) ||
                    (step.key === "biometrics_liveness" &&
                      isLivenessDone &&
                      !isActive);

                  const state: "active" | "completed" | "upcoming" = isActive
                    ? "active"
                    : isCompleted
                      ? "completed"
                      : "upcoming";

                  const canClick =
                    step.key === "profile_basics" ||
                    (step.key === "identity_verification" && isProfileDone) ||
                    (step.key === "biometrics_liveness" && isIdentityDone);

                  return (
                    <li key={step.key} className="flex flex-col items-center">
                      <button
                        type="button"
                        disabled={!canClick}
                        onClick={() => {
                          if (canClick) {
                            setError(null);
                            setIntlNotice(null);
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
                      : "text-[#344054] hover:text-[#101828]",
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
                {/* STEP 1: PROFILE BASICS */}
                {activeStep === "profile_basics" && (
                  <form
                    onSubmit={handleProfileContinue}
                    noValidate
                    className="mx-auto flex w-full max-w-[520px] flex-1 flex-col justify-between"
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
                )}

                {/* STEP 2: IDENTITY VERIFICATION */}
                {activeStep === "identity_verification" && (
                  <div className="mx-auto flex w-full max-w-[520px] flex-1 flex-col justify-between">
                    {kycStatus?.identity_status === "code_required" &&
                    region === "nigeria" ? (
                      <form
                        onSubmit={handleVerifyIdentityOtp}
                        noValidate
                        className="flex flex-1 flex-col justify-between"
                      >
                        <div>
                          <span className="inline-flex items-center rounded-full bg-[#FFFAEB] px-2.5 py-1 text-[12px] font-medium text-[#B54708]">
                            Verification Code Required
                          </span>
                          <h2 className="mt-3 mb-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[24px]">
                            Confirm your {kycStatus.id_type?.toUpperCase()}
                          </h2>
                          <p className="mt-1.5 mb-0 text-[14px] text-[#475467]">
                            Enter the 6-digit verification code sent for{" "}
                            <span className="font-medium text-[#101828]">
                              {kycStatus.masked_identifier}
                            </span>
                            .
                          </p>

                          {devOtpHint && (
                            <div
                              className="mt-4 rounded-[12px] border border-[#BAE6FD] bg-[#F0F9FF] px-3.5 py-2.5 text-[13px] text-[#075985]"
                              role="status"
                            >
                              Sandbox verification code:{" "}
                              <span className="font-semibold tracking-wider">
                                {devOtpHint}
                              </span>
                            </div>
                          )}

                          {error && (
                            <div
                              className="mt-4 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] text-[#991B1B]"
                              role="alert"
                            >
                              {error}
                            </div>
                          )}

                          <div className="mt-6">
                            <label
                              htmlFor="kyc_identity_otp"
                              className="mb-1.5 block text-[13px] font-medium text-[#344054]"
                            >
                              6-digit verification code
                            </label>
                            <input
                              id="kyc_identity_otp"
                              type="text"
                              inputMode="numeric"
                              maxLength={6}
                              value={otpInput}
                              onChange={(e) =>
                                setOtpInput(e.target.value.replace(/\D/g, ""))
                              }
                              placeholder="Enter 6-digit code"
                              className="h-[48px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-center text-[18px] font-medium tracking-[0.25em] text-[#101828] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                            />
                          </div>
                        </div>

                        <div className="mt-10 grid grid-cols-1 gap-3 pt-4 sm:grid-cols-2">
                          <button
                            type="button"
                            onClick={() => {
                              setError(null);
                              setKycStatus((prev) =>
                                prev
                                  ? { ...prev, identity_status: "not_started" }
                                  : null
                              );
                            }}
                            className="h-[48px] w-full cursor-pointer rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] text-[14px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
                          >
                            Change BVN / NIN
                          </button>
                          <button
                            type="submit"
                            disabled={submitting}
                            className="h-[48px] w-full cursor-pointer rounded-[12px] bg-[#249AF3] text-[15px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3] disabled:opacity-60"
                          >
                            {submitting ? "Verifying..." : "Verify Code"}
                          </button>
                        </div>
                      </form>
                    ) : (
                      <form
                        onSubmit={
                          region === "nigeria"
                            ? handleNigeriaIdentitySubmit
                            : handleInternationalSubmit
                        }
                        noValidate
                        className="flex flex-1 flex-col justify-between"
                      >
                        <div>
                          <h2 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[24px]">
                            Select Verification Region
                          </h2>
                          <p className="mt-1.5 mb-0 text-[14px] text-[#475467]">
                            Provide government identification credentials corresponding to your country.
                          </p>

                          {/* Region radio cards */}
                          <div
                            role="radiogroup"
                            aria-label="Verification region"
                            className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2"
                          >
                            <button
                              type="button"
                              role="radio"
                              aria-checked={region === "nigeria"}
                              onClick={() => {
                                setRegion("nigeria");
                                setError(null);
                                setIntlNotice(null);
                              }}
                              className={[
                                "flex cursor-pointer items-center justify-between gap-3 rounded-[12px] border px-4 py-3 text-left transition-colors",
                                region === "nigeria"
                                  ? "border-[#101828] bg-[#FFFFFF]"
                                  : "border-[#EAECF0] bg-[#FFFFFF] hover:border-[#D0D5DD]",
                              ].join(" ")}
                            >
                              <div>
                                <span
                                  className={[
                                    "block text-[13.5px] font-medium",
                                    region === "nigeria"
                                      ? "text-[#101828]"
                                      : "text-[#344054]",
                                  ].join(" ")}
                                >
                                  Nigeria Identity
                                </span>
                                <span className="mt-0.5 block text-[12px] text-[#667085]">
                                  BVN + NIN
                                </span>
                              </div>
                              <RadioIndicator selected={region === "nigeria"} />
                            </button>

                            <button
                              type="button"
                              role="radio"
                              aria-checked={region === "international"}
                              onClick={() => {
                                setRegion("international");
                                setError(null);
                                setIntlNotice(null);
                              }}
                              className={[
                                "flex cursor-pointer items-center justify-between gap-3 rounded-[12px] border px-4 py-3 text-left transition-colors",
                                region === "international"
                                  ? "border-[#101828] bg-[#FFFFFF]"
                                  : "border-[#EAECF0] bg-[#FFFFFF] hover:border-[#D0D5DD]",
                              ].join(" ")}
                            >
                              <div>
                                <span
                                  className={[
                                    "block text-[13.5px] font-medium",
                                    region === "international"
                                      ? "text-[#101828]"
                                      : "text-[#344054]",
                                  ].join(" ")}
                                >
                                  International ID
                                </span>
                                <span className="mt-0.5 block text-[12px] text-[#667085]">
                                  Passport / Driver&apos;s License
                                </span>
                              </div>
                              <RadioIndicator selected={region === "international"} />
                            </button>
                          </div>

                          {/* Method segmented control */}
                          <div className="mt-5">
                            <p className="m-0 text-[13px] font-medium text-[#344054]">
                              Select Identity Verification Method{" "}
                              <span className="text-[#475467]">*</span>
                            </p>

                            {region === "nigeria" ? (
                              <div className="mt-2 inline-flex flex-wrap rounded-[10px] bg-[#F2F4F7] p-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIdType("bvn");
                                    setError(null);
                                  }}
                                  className={[
                                    "cursor-pointer rounded-[8px] border-0 px-3.5 py-2 text-[13px] transition-all",
                                    idType === "bvn"
                                      ? "bg-[#FFFFFF] font-medium text-[#101828] shadow-xs"
                                      : "bg-transparent font-normal text-[#667085] hover:text-[#101828]",
                                  ].join(" ")}
                                >
                                  Bank Verification Number (BVN)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIdType("nin");
                                    setError(null);
                                  }}
                                  className={[
                                    "cursor-pointer rounded-[8px] border-0 px-3.5 py-2 text-[13px] transition-all",
                                    idType === "nin"
                                      ? "bg-[#FFFFFF] font-medium text-[#101828] shadow-xs"
                                      : "bg-transparent font-normal text-[#667085] hover:text-[#101828]",
                                  ].join(" ")}
                                >
                                  National ID (NIN)
                                </button>
                              </div>
                            ) : (
                              <div className="mt-2 inline-flex flex-wrap rounded-[10px] bg-[#F2F4F7] p-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIntlMethod("passport");
                                    setError(null);
                                  }}
                                  className={[
                                    "cursor-pointer rounded-[8px] border-0 px-3.5 py-2 text-[13px] transition-all",
                                    intlMethod === "passport"
                                      ? "bg-[#FFFFFF] font-medium text-[#101828] shadow-xs"
                                      : "bg-transparent font-normal text-[#667085] hover:text-[#101828]",
                                  ].join(" ")}
                                >
                                  Passport
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIntlMethod("drivers_license");
                                    setError(null);
                                  }}
                                  className={[
                                    "cursor-pointer rounded-[8px] border-0 px-3.5 py-2 text-[13px] transition-all",
                                    intlMethod === "drivers_license"
                                      ? "bg-[#FFFFFF] font-medium text-[#101828] shadow-xs"
                                      : "bg-transparent font-normal text-[#667085] hover:text-[#101828]",
                                  ].join(" ")}
                                >
                                  Driver&apos;s License
                                </button>
                              </div>
                            )}
                          </div>

                          {error && (
                            <div
                              className="mt-4 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] text-[#991B1B]"
                              role="alert"
                            >
                              {error}
                            </div>
                          )}

                          {kycStatus?.failure_reason &&
                            kycStatus.identity_status === "failed" &&
                            region === "nigeria" && (
                              <div
                                className="mt-4 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] text-[#991B1B]"
                                role="alert"
                              >
                                {kycStatus.failure_reason}
                              </div>
                            )}

                          {intlNotice && region === "international" && (
                            <div
                              className="mt-4 rounded-[12px] border border-[#BAE6FD] bg-[#F0F9FF] px-3.5 py-2.5 text-[13px] text-[#075985]"
                              role="status"
                            >
                              {intlNotice}
                            </div>
                          )}

                          {/* Dynamic Region Input Area */}
                          {region === "nigeria" ? (
                            <div className="mt-3.5">
                              <input
                                id="kyc_id_number"
                                aria-label={
                                  idType === "bvn"
                                    ? "Bank Verification Number (BVN)"
                                    : "National Identification Number (NIN)"
                                }
                                type="text"
                                inputMode="numeric"
                                maxLength={11}
                                required
                                value={idNumber}
                                onChange={(e) =>
                                  setIdNumber(e.target.value.replace(/\D/g, ""))
                                }
                                placeholder={
                                  idType === "bvn"
                                    ? "e.g,. 22234918239"
                                    : "e.g,. 12345678901"
                                }
                                className="h-[48px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                              />
                              <p className="mt-2.5 mb-0 text-[12px] leading-[1.5] text-[#667085]">
                                {idType === "bvn"
                                  ? "Dial *565*0# on your registered mobile number to check BVN. Your identifier is strictly encrypted and transmitted via secure TLS to the approved verification provider. It is never logged in plaintext."
                                  : "Dial *346# on your registered mobile number to check NIN. Your identifier is strictly encrypted and transmitted via secure TLS to the approved verification provider. It is never logged in plaintext."}
                              </p>
                              {kycStatus?.provider === "dojah" && (
                                <p className="mt-2 mb-0 text-[11.5px] text-[#026AA2]">
                                  Dojah sandbox test {idType.toUpperCase()}:{" "}
                                  <span className="font-medium">
                                    {idType === "bvn" ? "22222222222" : "70123456789"}
                                  </span>
                                </p>
                              )}
                            </div>
                          ) : (
                            <div className="mt-3.5">
                              <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/png,image/jpeg"
                                onChange={handleFileInputChange}
                                className="hidden"
                                aria-label="Upload identification document"
                              />
                              <div
                                role="button"
                                tabIndex={0}
                                onClick={() => fileInputRef.current?.click()}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    fileInputRef.current?.click();
                                  }
                                }}
                                onDragOver={(e) => {
                                  e.preventDefault();
                                  setDragActive(true);
                                }}
                                onDragLeave={() => setDragActive(false)}
                                onDrop={handleFileDrop}
                                className={[
                                  "flex cursor-pointer flex-col items-center justify-center rounded-[12px] border px-5 py-6 text-center transition-colors",
                                  dragActive
                                    ? "border-[#249AF3] bg-[#F0F9FF]"
                                    : "border-[#EAECF0] bg-[#FFFFFF] hover:border-[#D0D5DD]",
                                ].join(" ")}
                              >
                                <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#F2F4F7] text-[#475467]">
                                  <svg
                                    width="18"
                                    height="18"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.9"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-hidden="true"
                                  >
                                    <path d="M4 14.9A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
                                    <path d="M12 12v9" />
                                    <path d="m16 16-4-4-4 4" />
                                  </svg>
                                </span>

                                {uploadedFile ? (
                                  <div className="mt-2.5">
                                    <p className="m-0 text-[13px] font-semibold text-[#101828]">
                                      {uploadedFile.name}
                                    </p>
                                    <p className="mt-0.5 mb-0 text-[12px] text-[#667085]">
                                      {(uploadedFile.size / 1024).toFixed(0)} KB • Click to replace
                                    </p>
                                  </div>
                                ) : (
                                  <div className="mt-2.5">
                                    <p className="m-0 text-[13px] text-[#475467]">
                                      <span className="font-semibold text-[#101828]">
                                        Click to upload
                                      </span>{" "}
                                      or drag and drop
                                    </p>
                                    <p className="mt-0.5 mb-0 text-[12px] text-[#667085]">
                                      PNG, JPG (up to 2MB)
                                    </p>
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="mt-10 pt-4">
                          <button
                            type="submit"
                            disabled={submitting}
                            className="h-[48px] w-full cursor-pointer rounded-[12px] bg-[#249AF3] text-[15px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3] disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {submitting
                              ? "Submitting..."
                              : region === "nigeria"
                                ? idType === "bvn"
                                  ? "Verify BVN"
                                  : "Verify NIN"
                                : "Submit for verification"}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}

                {/* STEP 3: BIOMETRIC LIVENESS VERIFICATION */}
                {activeStep === "biometrics_liveness" && (
                  <div className="mx-auto flex w-full max-w-[520px] flex-1 flex-col justify-between">
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[24px]">
                          Biometric Liveness Verification
                        </h2>
                        {currentStatus !== "in_progress" &&
                          currentStatus !== "not_started" && (
                            <span
                              className={[
                                "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium",
                                statusBadge.className,
                              ].join(" ")}
                            >
                              {statusBadge.label}
                            </span>
                          )}
                      </div>
                      <p className="mt-1.5 mb-0 text-[14px] text-[#475467]">
                        Ensure you are in good lighting. Look directly into the camera frame.
                      </p>

                      {error && (
                        <div
                          className="mt-4 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] text-[#991B1B]"
                          role="alert"
                        >
                          {error}
                        </div>
                      )}

                      {currentStatus === "approved" ? (
                        <div className="mt-6 rounded-[14px] border border-[#ABEFC6] bg-[#ECFDF3] p-5">
                          <p className="m-0 text-[15px] font-semibold text-[#067647]">
                            KYC Verification Approved
                          </p>
                          <p className="mt-1.5 mb-0 text-[13.5px] text-[#067647]">
                            All mandatory checks passed ({kycStatus?.id_type?.toUpperCase()} •{" "}
                            {kycStatus?.masked_identifier}). Your dedicated salary account and automated split rules are now unlocked.
                          </p>
                        </div>
                      ) : currentStatus === "pending_review" ? (
                        <div className="mt-6 space-y-4">
                          <div className="rounded-[14px] border border-[#FEDF89] bg-[#FFFAEB] p-5">
                            <p className="m-0 text-[15px] font-semibold text-[#B54708]">
                              Pending provider review
                            </p>
                            <p className="mt-1.5 mb-0 text-[13.5px] text-[#B54708]">
                              Your biometric liveness capture has been submitted and remains{" "}
                              <strong>Pending review</strong> until the verification provider returns a result.
                            </p>
                          </div>

                          {kycStatus?.simulation_allowed && (
                            <div className="rounded-[12px] border border-[#EAECF0] bg-[#F9FAFB] p-4">
                              <label
                                htmlFor="sync_liveness_outcome"
                                className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                              >
                                Sandbox provider result
                              </label>
                              <select
                                id="sync_liveness_outcome"
                                value={simulatedOutcome}
                                onChange={(e) =>
                                  setSimulatedOutcome(
                                    e.target.value as SimulatedLivenessOutcome
                                  )
                                }
                                className="h-[42px] w-full rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-3 text-[13.5px] text-[#101828]"
                              >
                                <option value="approved">
                                  Provider approves (Approved)
                                </option>
                                <option value="action_required">
                                  Unclear capture (Action required — Retry)
                                </option>
                                <option value="rejected">
                                  Identity mismatch (Rejected)
                                </option>
                              </select>
                            </div>
                          )}
                        </div>
                      ) : (
                        <>
                          {kycStatus?.failure_reason && (
                            <div
                              className="mt-4 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] text-[#991B1B]"
                              role="alert"
                            >
                              {kycStatus.failure_reason}
                              {kycStatus.next_action
                                ? ` ${kycStatus.next_action}`
                                : ""}
                            </div>
                          )}

                          {/* Camera frame with centered green oval */}
                          <div className="relative mt-6 flex h-[230px] w-full items-center justify-center overflow-hidden rounded-[12px] bg-[#E5E7EB] sm:h-[260px]">
                            {cameraState === "ready" && (
                              <video
                                ref={bgVideoRef}
                                autoPlay
                                muted
                                playsInline
                                aria-hidden="true"
                                className="absolute inset-0 h-full w-full scale-105 object-cover opacity-35 blur-[2px]"
                              />
                            )}
                            <div
                              aria-hidden="true"
                              className="absolute inset-0 bg-[#101828]/15"
                            />

                            {/* Crisp circular/oval viewport with green border */}
                            <div className="relative z-10 flex h-[184px] w-[184px] items-center justify-center overflow-hidden rounded-full border-[3px] border-[#15803D] bg-[#D1D5DB] shadow-inner sm:h-[208px] sm:w-[208px]">
                              {capturedPhotoUrl ? (
                                <img
                                  src={capturedPhotoUrl}
                                  alt="Captured biometric liveness frame"
                                  className="h-full w-full object-cover"
                                />
                              ) : cameraState === "ready" ? (
                                <video
                                  ref={ovalVideoRef}
                                  autoPlay
                                  muted
                                  playsInline
                                  className="h-full w-full -scale-x-100 object-cover"
                                />
                              ) : (
                                <div className="flex flex-col items-center justify-center px-4 text-center text-[#344054]">
                                  <svg
                                    width="46"
                                    height="46"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.5"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-hidden="true"
                                    className="text-[#475467]"
                                  >
                                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                                    <circle cx="12" cy="7" r="4" />
                                  </svg>
                                  <span className="mt-2 text-[11.5px] font-medium text-[#475467]">
                                    {cameraState === "requesting"
                                      ? "Starting camera..."
                                      : "Camera preview"}
                                  </span>
                                  {cameraState === "fallback" && (
                                    <button
                                      type="button"
                                      onClick={() => void startCamera()}
                                      className="mt-1.5 cursor-pointer border-0 bg-transparent p-0 text-[11px] font-semibold text-[#249AF3] underline"
                                    >
                                      Retry camera
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>

                          <p className="mt-3 mb-0 text-center text-[12.5px] font-medium text-[#101828]">
                            Position your face inside the oval
                          </p>

                          {cameraMessage && (
                            <p className="mt-1.5 mb-0 text-center text-[12px] text-[#667085]">
                              {cameraMessage}
                            </p>
                          )}

                          <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
                            <input
                              ref={selfieFileInputRef}
                              type="file"
                              accept="image/png,image/jpeg"
                              onChange={handleSelfieFileUpload}
                              className="hidden"
                              aria-label="Upload selfie photo"
                            />
                            <button
                              type="button"
                              onClick={() => selfieFileInputRef.current?.click()}
                              className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-medium text-[#249AF3] hover:text-[#1A8CE3] hover:underline"
                            >
                              {capturedPhotoUrl
                                ? "Choose a different selfie photo"
                                : "Or upload a selfie photo (JPG/PNG)"}
                            </button>
                            {capturedPhotoUrl && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCapturedPhotoUrl(null);
                                  if (selfieFileInputRef.current) {
                                    selfieFileInputRef.current.value = "";
                                  }
                                  void startCamera();
                                }}
                                className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-medium text-[#667085] hover:text-[#101828] hover:underline"
                              >
                                Retake with camera
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>

                    <div className="mt-6 pt-2">
                      {currentStatus === "approved" ? (
                        <button
                          type="button"
                          onClick={() => navigate("/dashboard")}
                          className="h-[48px] w-full cursor-pointer rounded-[12px] bg-[#249AF3] text-[15px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3]"
                        >
                          Go to Dashboard
                        </button>
                      ) : currentStatus === "pending_review" ? (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <button
                            type="button"
                            onClick={() => navigate("/dashboard")}
                            className="h-[48px] w-full cursor-pointer rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] text-[14px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
                          >
                            Go to Dashboard
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleSyncLivenessResult()}
                            className="h-[48px] w-full cursor-pointer rounded-[12px] bg-[#249AF3] text-[14px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3] disabled:opacity-60"
                          >
                            {submitting ? "Checking..." : "Check Provider Result"}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleTakeShotAndSubmit()}
                          className="h-[48px] w-full cursor-pointer rounded-[12px] bg-[#249AF3] text-[15px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3] disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {submitting
                            ? "Submitting..."
                            : capturedPhotoUrl
                              ? "Submit selfie"
                              : "Take shot"}
                        </button>
                      )}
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
