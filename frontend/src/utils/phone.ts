import type { CountryOption } from "../api/profile";

/** Strip the selected country's leading dial code for clean local display in phone inputs. */
export function toLocalDisplayPhone(
  phone: string | null | undefined,
  dialCode: string
): string {
  if (!phone) return "";
  const cleaned = phone.trim();
  if (cleaned.startsWith(dialCode)) {
    return cleaned.slice(dialCode.length).trim();
  }
  return cleaned;
}

/** Validate a user-entered phone number against the selected country's rules. */
export function validatePhoneForCountry(
  country: CountryOption,
  rawPhone: string
): string | null {
  const trimmed = rawPhone.trim();
  if (!trimmed) {
    return "Mobile phone number is required.";
  }
  if (/[^\d\s\-()+.]/.test(trimmed)) {
    return `Enter a valid ${country.name} phone number (e.g. ${country.example}).`;
  }

  const digits = trimmed.replace(/\D/g, "");
  const dialDigits = country.dial_code.replace("+", "");
  let national = digits;

  if (trimmed.startsWith("+")) {
    if (!digits.startsWith(dialDigits)) {
      return `Phone number must start with ${country.dial_code} for ${country.name}.`;
    }
    national = digits.slice(dialDigits.length);
    if (national.startsWith("0") && ["NG", "GH", "KE", "GB"].includes(country.code)) {
      national = national.slice(1);
    }
  } else {
    if (national.startsWith(dialDigits) && national.length > dialDigits.length) {
      const candidate = national.slice(dialDigits.length).replace(/^0/, "");
      if (candidate.length >= 9) {
        national = candidate;
      }
    }
    if (national.startsWith("0") && ["NG", "GH", "KE", "GB"].includes(country.code)) {
      national = national.slice(1);
    }
  }

  if (country.code === "NG" && !/^[789][01]\d{8}$/.test(national)) {
    return "Enter a valid Nigerian mobile number (e.g. 803 456 7890 or +234 803 456 7890).";
  }
  if (country.code !== "NG" && (national.length < 9 || national.length > 10)) {
    return `Enter a valid ${country.name} phone number (e.g. ${country.example}).`;
  }
  return null;
}
