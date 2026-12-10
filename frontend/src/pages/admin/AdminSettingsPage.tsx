import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { changeAdminPassword, updateAdminProfile } from "../../api/admin";
import { ApiError } from "../../api/client";
import { AdminLayout } from "../../components/AdminLayout";
import { useAdminAuth } from "../../context/AdminAuthContext";

const DIAL_CODES = ["+1", "+234", "+44", "+233", "+254", "+27"] as const;

function parsePhoneParts(raw?: string | null): { dial: string; local: string } {
  const cleaned = (raw ?? "").trim();
  if (!cleaned) return { dial: "+234", local: "" };
  for (const code of [...DIAL_CODES].sort((a, b) => b.length - a.length)) {
    if (cleaned.startsWith(code)) {
      return { dial: code, local: cleaned.slice(code.length).trim() };
    }
  }
  return { dial: "+234", local: cleaned };
}

function formatIsoDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(0, 10);
}

function formatDotDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  return `${day}.${month}.${d.getFullYear()}`;
}

function formatAdminRole(role?: string | null): string {
  if (!role) return "Administrator";
  const normalized = role.trim().toLowerCase();
  if (normalized === "super_admin" || normalized === "superadmin") {
    return "Super Admin";
  }
  if (normalized === "admin") return "Super Admin";
  return role
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

export function AdminSettingsPage() {
  const { token, admin, updateAdmin, clearAdminSession } = useAdminAuth();
  const navigate = useNavigate();

  const initialPhone = useMemo(
    () => parsePhoneParts(admin?.phone_number),
    [admin?.phone_number]
  );

  const [firstName, setFirstName] = useState(admin?.first_name ?? "");
  const [lastName, setLastName] = useState(admin?.last_name ?? "");
  const [dialCode, setDialCode] = useState(initialPhone.dial);
  const [localPhone, setLocalPhone] = useState(initialPhone.local);
  const [profileCurrentPassword, setProfileCurrentPassword] = useState("");
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);
  const [passwordUpdatedIso, setPasswordUpdatedIso] = useState<string | null>(null);

  useEffect(() => {
    if (!admin) return;
    setFirstName(admin.first_name);
    setLastName(admin.last_name);
    const parsed = parsePhoneParts(admin.phone_number);
    setDialCode(parsed.dial);
    setLocalPhone(parsed.local);
  }, [admin]);

  const combinedPhone = useMemo(() => {
    const trimmed = localPhone.replace(/\s+/g, "").trim();
    if (!trimmed) return "";
    return `${dialCode}${trimmed}`;
  }, [dialCode, localPhone]);

  const originalNormalizedPhone = (admin?.phone_number ?? "").replace(/\s+/g, "").trim();

  const phoneChangedFromExisting =
    Boolean(originalNormalizedPhone) && combinedPhone !== originalNormalizedPhone;

  const isProfileDirty =
    Boolean(admin) &&
    (firstName.trim() !== (admin?.first_name ?? "").trim() ||
      lastName.trim() !== (admin?.last_name ?? "").trim() ||
      combinedPhone !== originalNormalizedPhone);

  function handleSignOut() {
    clearAdminSession();
    navigate("/admin/login", { replace: true });
  }

  async function handleProfileSubmit(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setProfileBusy(true);
    setProfileError(null);
    setProfileNotice(null);

    try {
      const updated = await updateAdminProfile(token, {
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        phone_number: combinedPhone || null,
        current_password: profileCurrentPassword || undefined,
      });
      updateAdmin(updated);
      setProfileCurrentPassword("");
      setProfileNotice("Personal details updated and recorded in audit logs.");
    } catch (err) {
      setProfileError(
        err instanceof ApiError ? err.message : "Unable to update admin profile."
      );
    } finally {
      setProfileBusy(false);
    }
  }

  async function handlePasswordSubmit(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setPasswordError(null);
    setPasswordNotice(null);

    if (!currentPassword || !newPassword || !confirmPassword) {
      setPasswordError("Complete all password fields before submitting.");
      return;
    }

    setPasswordBusy(true);
    try {
      const res = await changeAdminPassword(token, {
        current_password: currentPassword,
        new_password: newPassword,
        confirm_password: confirmPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordUpdatedIso(new Date().toISOString());
      setPasswordNotice(res.message);
    } catch (err) {
      setPasswordError(
        err instanceof ApiError ? err.message : "Unable to change admin password."
      );
    } finally {
      setPasswordBusy(false);
    }
  }

  const fullName = admin
    ? `${admin.first_name} ${admin.last_name}`.trim()
    : "Administrator";
  const initials = admin
    ? `${admin.first_name?.[0] ?? "A"}${admin.last_name?.[0] ?? ""}`.toUpperCase()
    : "AD";

  return (
    <AdminLayout title="Setting" hidePageHeader>
      {/* Page Heading & Breadcrumb */}
      <div className="mb-5">
        <h1 className="m-0 text-[24px] font-semibold tracking-[-0.02em] text-[#101828] sm:text-[26px]">
          Setting
        </h1>
        <nav aria-label="Breadcrumb" className="mt-1 text-[13px]">
          <Link
            to="/admin"
            className="font-medium text-[#249AF3] no-underline hover:text-[#1A8CE3]"
          >
            Dashboard
          </Link>
          <span aria-hidden="true" className="mx-1.5 text-[#98A2B3]">
            /
          </span>
          <span className="text-[#667085]">Setting</span>
        </nav>
      </div>

      {/* Main White Container */}
      <div className="rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)] sm:p-5">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left Column: Soft Ice-Blue Admin Profile Summary Card */}
          <aside className="self-start rounded-[16px] border border-[#E6F1FC] bg-gradient-to-b from-[#EDF6FE] via-[#F7FBFF] to-[#FFFFFF] p-5 lg:col-span-4">
            <div className="flex items-center gap-4">
              <div className="inline-flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-[#D1E9FF] bg-[#101828] text-[20px] font-semibold text-[#FFFFFF]">
                {initials}
              </div>
              <div className="min-w-0">
                <h2 className="m-0 truncate text-[20px] font-medium tracking-[-0.015em] text-[#101828]">
                  {fullName}
                </h2>
                <p className="mt-0.5 mb-0 text-[13px] text-[#667085]">
                  {formatAdminRole(admin?.role)}
                </p>
              </div>
            </div>

            <div className="mt-6 space-y-3 border-t border-[#E6F1FC] pt-5 text-[13px]">
              <div className="flex items-center justify-between gap-3">
                <span className="shrink-0 text-[#667085]">Account ID:</span>
                <span className="truncate font-medium text-[#101828]">
                  {admin?.email ?? "—"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="shrink-0 text-[#667085]">Created:</span>
                <span className="font-medium text-[#101828]">
                  {formatIsoDate(admin?.created_at)}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleSignOut}
              className="mt-6 h-[42px] w-full cursor-pointer rounded-[10px] border border-[#38BDF8] bg-transparent text-[13.5px] font-medium text-[#249AF3] transition-colors hover:bg-[#F0F9FF]"
            >
              Sign Out
            </button>
          </aside>

          {/* Right Column: Personal Details & Security */}
          <div className="space-y-6 rounded-[16px] border border-[#EAECF0] bg-[#FFFFFF] p-4 sm:p-6 lg:col-span-8">
            {/* Personal Details Section */}
            <section aria-labelledby="admin-personal-details-heading">
              <h2
                id="admin-personal-details-heading"
                className="m-0 mb-3 text-[15.5px] font-medium text-[#101828]"
              >
                Personal details
              </h2>

              <form
                onSubmit={handleProfileSubmit}
                className="rounded-[14px] border border-[#EAECF0] bg-[#FFFFFF] p-4 sm:p-5"
              >
                {profileError && (
                  <div
                    role="alert"
                    className="mb-4 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] text-[#B91C1C]"
                  >
                    {profileError}
                  </div>
                )}
                {profileNotice && (
                  <div
                    role="status"
                    className="mb-4 rounded-[10px] border border-[#ABEFC6] bg-[#ECFDF3] px-3.5 py-2.5 text-[13px] text-[#067647]"
                  >
                    {profileNotice}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="admin_first_name"
                      className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                    >
                      First name
                    </label>
                    <input
                      id="admin_first_name"
                      type="text"
                      required
                      value={firstName}
                      onChange={(e) => {
                        setFirstName(e.target.value);
                        setProfileNotice(null);
                      }}
                      className="h-[44px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="admin_last_name"
                      className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                    >
                      Last name
                    </label>
                    <input
                      id="admin_last_name"
                      type="text"
                      required
                      value={lastName}
                      onChange={(e) => {
                        setLastName(e.target.value);
                        setProfileNotice(null);
                      }}
                      className="h-[44px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="admin_email_address"
                      className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                    >
                      Email address
                    </label>
                    <input
                      id="admin_email_address"
                      type="email"
                      readOnly
                      value={admin?.email ?? ""}
                      className="h-[44px] w-full rounded-[10px] border border-[#EAECF0] bg-[#F9FAFB]/70 px-3.5 text-[14px] text-[#475467] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="admin_phone_number"
                      className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                    >
                      Phone Number
                    </label>
                    <div className="flex h-[44px] w-full overflow-hidden rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] focus-within:border-[#249AF3] focus-within:ring-2 focus-within:ring-[#249AF3]/20">
                      <select
                        aria-label="Country dial code"
                        value={dialCode}
                        onChange={(e) => {
                          setDialCode(e.target.value);
                          setProfileNotice(null);
                        }}
                        className="h-full shrink-0 border-0 border-r border-[#EAECF0] bg-transparent pr-2 pl-3 text-[13.5px] font-medium text-[#101828] focus:outline-none"
                      >
                        {DIAL_CODES.map((code) => (
                          <option key={code} value={code}>
                            {code}
                          </option>
                        ))}
                      </select>
                      <input
                        id="admin_phone_number"
                        type="tel"
                        value={localPhone}
                        onChange={(e) => {
                          setLocalPhone(e.target.value);
                          setProfileNotice(null);
                        }}
                        placeholder="803 567 4567"
                        className="h-full w-full min-w-0 border-0 bg-transparent px-3 text-[14px] text-[#101828] placeholder:text-[#98A2B3] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {phoneChangedFromExisting && (
                  <div className="mt-4">
                    <label
                      htmlFor="admin_profile_reauth_password"
                      className="mb-1.5 block text-[12.5px] font-medium text-[#B54708]"
                    >
                      Current Password (required to confirm phone number change)
                    </label>
                    <input
                      id="admin_profile_reauth_password"
                      type="password"
                      required
                      value={profileCurrentPassword}
                      onChange={(e) => setProfileCurrentPassword(e.target.value)}
                      placeholder="Enter current password"
                      className="h-[44px] w-full rounded-[10px] border border-[#FEDF89] bg-[#FFFAEB]/40 px-3.5 text-[14px] text-[#101828] focus:border-[#249AF3] focus:outline-none"
                    />
                  </div>
                )}

                {isProfileDirty && (
                  <div className="mt-4 flex justify-end">
                    <button
                      type="submit"
                      disabled={profileBusy}
                      className="h-[38px] cursor-pointer rounded-[10px] border border-[#38BDF8] bg-[#FFFFFF] px-4 text-[13px] font-medium text-[#249AF3] transition-colors hover:bg-[#F0F9FF] disabled:opacity-60"
                    >
                      {profileBusy ? "Saving..." : "Save changes"}
                    </button>
                  </div>
                )}
              </form>
            </section>

            {/* Security Section */}
            <section aria-labelledby="admin-security-heading">
              <h2
                id="admin-security-heading"
                className="m-0 mb-3 text-[15.5px] font-medium text-[#101828]"
              >
                Security
              </h2>

              <form
                onSubmit={handlePasswordSubmit}
                noValidate
                className="rounded-[14px] border border-[#EAECF0] bg-[#FFFFFF] p-4 sm:p-5"
              >
                <div>
                  <p className="m-0 text-[14.5px] font-medium text-[#101828]">
                    Password
                  </p>
                  <p className="mt-0.5 mb-0 text-[12px] text-[#667085]">
                    Last updated{" "}
                    {formatDotDate(passwordUpdatedIso ?? admin?.created_at)}
                  </p>
                </div>

                {passwordError && (
                  <div
                    role="alert"
                    className="mt-4 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] text-[#B91C1C]"
                  >
                    {passwordError}
                  </div>
                )}
                {passwordNotice && (
                  <div
                    role="status"
                    className="mt-4 rounded-[10px] border border-[#ABEFC6] bg-[#ECFDF3] px-3.5 py-2.5 text-[13px] text-[#067647]"
                  >
                    {passwordNotice}
                  </div>
                )}

                <div className="mt-4 space-y-4">
                  <div>
                    <label
                      htmlFor="admin_current_password"
                      className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                    >
                      Current Password
                    </label>
                    <input
                      id="admin_current_password"
                      type="password"
                      autoComplete="current-password"
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Enter current password"
                      className="h-[44px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="admin_new_password"
                        className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                      >
                        New Password
                      </label>
                      <input
                        id="admin_new_password"
                        type="password"
                        autoComplete="new-password"
                        required
                        minLength={8}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Enter new password"
                        className="h-[44px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="admin_confirm_new_password"
                        className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                      >
                        Confirm New Password
                      </label>
                      <input
                        id="admin_confirm_new_password"
                        type="password"
                        autoComplete="new-password"
                        required
                        minLength={8}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter new password"
                        className="h-[44px] w-full rounded-[10px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] focus:border-[#249AF3] focus:outline-none focus:ring-2 focus:ring-[#249AF3]/20"
                      />
                    </div>
                  </div>
                </div>

                <div className="mt-4">
                  <button
                    type="submit"
                    disabled={passwordBusy}
                    className="h-[38px] cursor-pointer rounded-[10px] border border-[#38BDF8] bg-[#FFFFFF] px-4 text-[13px] font-medium text-[#249AF3] transition-colors hover:bg-[#F0F9FF] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {passwordBusy ? "Updating..." : "Change password"}
                  </button>
                </div>
              </form>
            </section>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
