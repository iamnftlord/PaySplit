import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import {
  FALLBACK_COUNTRIES,
  fetchSupportedCountries,
  setupProfile,
  type CountryOption,
  type ProfileSetupResponse,
} from "../api/profile";
import { useAuth } from "../context/AuthContext";
import { validatePhoneForCountry } from "../utils/phone";

interface ProfileSetupFormProps {
  onSaved?: (response: ProfileSetupResponse) => void;
  submitLabel?: string;
  secondaryAction?: {
    label: string;
    onClick: () => void;
  };
}

export function ProfileSetupForm({
  onSaved,
  submitLabel = "Save profile & continue",
  secondaryAction,
}: ProfileSetupFormProps) {
  const { token, user, updateUser } = useAuth();
  const [countries, setCountries] = useState<CountryOption[]>(FALLBACK_COUNTRIES);
  const [countryCode, setCountryCode] = useState<string>(user?.country || "NG");
  const [phoneNumber, setPhoneNumber] = useState<string>(user?.phone_number || "");
  const [error, setError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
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
        // Keep FALLBACK_COUNTRIES if the lookup fails or aborts.
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (user?.country) {
      setCountryCode(user.country);
    }
    if (user?.phone_number) {
      setPhoneNumber(user.phone_number);
    }
  }, [user?.country, user?.phone_number]);

  const selectedCountry = useMemo(
    () => countries.find((c) => c.code === countryCode) ?? countries[0],
    [countries, countryCode]
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccessNotice(null);

    if (!token) {
      setError("Your session has expired. Please sign in again.");
      return;
    }

    const clientError = validatePhoneForCountry(selectedCountry, phoneNumber);
    if (clientError) {
      setError(clientError);
      return;
    }

    setSubmitting(true);
    try {
      const response = await setupProfile(token, {
        country: selectedCountry.code,
        phone_number: phoneNumber.trim(),
      });
      updateUser(response.user);
      setPhoneNumber(response.user.phone_number ?? phoneNumber.trim());
      setSuccessNotice(response.message);
      onSaved?.(response);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save profile details.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-5">
      {successNotice && (
        <div
          className="rounded-[12px] border border-[#ABEFC6] bg-[#ECFDF3] px-3.5 py-2.5 text-[13px] text-[#067647]"
          role="status"
        >
          {successNotice}
        </div>
      )}

      {error && (
        <div
          className="rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] text-[#991B1B]"
          role="alert"
        >
          {error}
        </div>
      )}

      <div>
        <label
          htmlFor="profile_country"
          className="mb-1.5 block text-[13px] font-medium text-[#344054]"
        >
          Country of residence
        </label>
        <select
          id="profile_country"
          name="country"
          value={selectedCountry.code}
          onChange={(e) => {
            setCountryCode(e.target.value);
            setError(null);
          }}
          className="h-[46px] w-full rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] transition focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
        >
          {countries.map((country) => (
            <option key={country.code} value={country.code}>
              {country.name} ({country.dial_code})
            </option>
          ))}
        </select>
        <p className="mt-1.5 mb-0 text-[12px] text-[#667085]">
          {selectedCountry.kyc_flow === "nigeria"
            ? "Launch market: Nigeria uses BVN or NIN verification plus biometric liveness in Step 3."
            : "International jurisdiction: regional identity fields will apply in Step 3."}
        </p>
      </div>

      <div>
        <label
          htmlFor="profile_phone"
          className="mb-1.5 block text-[13px] font-medium text-[#344054]"
        >
          Phone number
        </label>
        <div className="flex items-stretch overflow-hidden rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] transition focus-within:border-[#249AF3] focus-within:ring-2 focus-within:ring-[#249AF3]/20">
          <span className="inline-flex items-center border-r border-[#EAECF0] bg-[#F9FAFB] px-3.5 text-[14px] font-medium text-[#344054] select-none">
            {selectedCountry.dial_code}
          </span>
          <input
            id="profile_phone"
            name="phone_number"
            type="tel"
            autoComplete="tel"
            required
            value={phoneNumber}
            onChange={(e) => setPhoneNumber(e.target.value)}
            placeholder={selectedCountry.example}
            className="h-[46px] w-full border-0 bg-transparent px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] focus:outline-none"
          />
        </div>
        <p className="mt-1.5 mb-0 text-[12px] text-[#667085]">
          Format example for {selectedCountry.name}: <span className="font-medium text-[#344054]">{selectedCountry.example}</span>
        </p>
      </div>

      <div className="flex flex-col-reverse gap-3 border-t border-[#EAECF0] pt-5 sm:flex-row sm:justify-end">
        {secondaryAction && (
          <button
            type="button"
            onClick={secondaryAction.onClick}
            className="h-[46px] cursor-pointer rounded-[12px] border border-[#D0D5DD] bg-[#FFFFFF] px-5 text-[14px] font-medium text-[#344054] transition-colors hover:bg-[#F9FAFB]"
          >
            {secondaryAction.label}
          </button>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="h-[46px] cursor-pointer rounded-[12px] bg-[#249AF3] px-6 text-[14px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1A8CE3] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? "Saving..." : submitLabel}
        </button>
      </div>
    </form>
  );
}
