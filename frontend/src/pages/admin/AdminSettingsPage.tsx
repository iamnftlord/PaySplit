import { useState, type FormEvent } from "react";
import { changeAdminPassword, updateAdminProfile } from "../../api/admin";
import { ApiError } from "../../api/client";
import { AdminLayout } from "../../components/AdminLayout";
import { useAdminAuth } from "../../context/AdminAuthContext";

export function AdminSettingsPage() {
  const { token, admin, updateAdmin } = useAdminAuth();

  const [firstName, setFirstName] = useState(admin?.first_name ?? "");
  const [lastName, setLastName] = useState(admin?.last_name ?? "");
  const [phoneNumber, setPhoneNumber] = useState(admin?.phone_number ?? "");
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

  const phoneChangedFromExisting =
    Boolean(admin?.phone_number) &&
    phoneNumber.trim() !== (admin?.phone_number ?? "").trim();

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
        phone_number: phoneNumber.trim() || null,
        current_password: profileCurrentPassword || undefined,
      });
      updateAdmin(updated);
      setProfileCurrentPassword("");
      setProfileNotice("Administrator profile updated and audit logged.");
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
    setPasswordBusy(true);
    setPasswordError(null);
    setPasswordNotice(null);

    try {
      const res = await changeAdminPassword(token, {
        current_password: currentPassword,
        new_password: newPassword,
        confirm_password: confirmPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordNotice(res.message);
    } catch (err) {
      setPasswordError(
        err instanceof ApiError ? err.message : "Unable to change admin password."
      );
    } finally {
      setPasswordBusy(false);
    }
  }

  return (
    <AdminLayout
      title="Admin Settings"
      subtitle="Manage your administrator profile and security credentials."
    >
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-6 shadow-xs">
          <h2 className="m-0 mb-1 text-[17px] font-bold text-[#0F172A]">
            Administrator Profile
          </h2>
          <p className="m-0 mb-4 text-[13px] text-[#64748B]">
            Role: <strong className="uppercase">{admin?.role ?? "admin"}</strong> •{" "}
            {admin?.email}
          </p>

          {profileError ? (
            <div className="mb-4 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] text-[#B91C1C]">
              {profileError}
            </div>
          ) : null}
          {profileNotice ? (
            <div className="mb-4 rounded-[10px] border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 text-[13px] text-[#15803D]">
              {profileNotice}
            </div>
          ) : null}

          <form onSubmit={handleProfileSubmit} className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#334155]">
              First Name
              <input
                type="text"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="rounded-[10px] border border-[#CBD5E1] px-3.5 py-2 text-[14px] text-[#0F172A] outline-none focus:border-[#16A34A]"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#334155]">
              Last Name
              <input
                type="text"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="rounded-[10px] border border-[#CBD5E1] px-3.5 py-2 text-[14px] text-[#0F172A] outline-none focus:border-[#16A34A]"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#334155]">
              Phone Number
              <input
                type="text"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="+2348012345678"
                className="rounded-[10px] border border-[#CBD5E1] px-3.5 py-2 text-[14px] text-[#0F172A] outline-none focus:border-[#16A34A]"
              />
            </label>

            {phoneChangedFromExisting ? (
              <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#B45309]">
                Current Password (required to update existing phone number)
                <input
                  type="password"
                  required
                  value={profileCurrentPassword}
                  onChange={(e) => setProfileCurrentPassword(e.target.value)}
                  className="rounded-[10px] border border-[#F59E0B] px-3.5 py-2 text-[14px] text-[#0F172A] outline-none focus:border-[#D97706]"
                />
              </label>
            ) : null}

            <button
              type="submit"
              disabled={profileBusy}
              className="rounded-[10px] bg-[#0F172A] px-4 py-2.5 text-[13px] font-semibold text-white hover:bg-[#1E293B] disabled:opacity-60 cursor-pointer"
            >
              {profileBusy ? "Saving..." : "Save Profile Changes"}
            </button>
          </form>
        </section>

        <section className="rounded-[16px] border border-[#E2E8F0] bg-white p-6 shadow-xs">
          <h2 className="m-0 mb-1 text-[17px] font-bold text-[#0F172A]">
            Change Admin Password
          </h2>
          <p className="m-0 mb-4 text-[13px] text-[#64748B]">
            Password rotation requires your current password and is logged to the audit
            trail.
          </p>

          {passwordError ? (
            <div className="mb-4 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] text-[#B91C1C]">
              {passwordError}
            </div>
          ) : null}
          {passwordNotice ? (
            <div className="mb-4 rounded-[10px] border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 text-[13px] text-[#15803D]">
              {passwordNotice}
            </div>
          ) : null}

          <form onSubmit={handlePasswordSubmit} className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#334155]">
              Current Password
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="rounded-[10px] border border-[#CBD5E1] px-3.5 py-2 text-[14px] text-[#0F172A] outline-none focus:border-[#16A34A]"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#334155]">
              New Password (8+ chars, upper/lower/digit)
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="rounded-[10px] border border-[#CBD5E1] px-3.5 py-2 text-[14px] text-[#0F172A] outline-none focus:border-[#16A34A]"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#334155]">
              Confirm New Password
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="rounded-[10px] border border-[#CBD5E1] px-3.5 py-2 text-[14px] text-[#0F172A] outline-none focus:border-[#16A34A]"
              />
            </label>

            <button
              type="submit"
              disabled={passwordBusy}
              className="rounded-[10px] bg-[#16A34A] px-4 py-2.5 text-[13px] font-semibold text-white hover:bg-[#15803D] disabled:opacity-60 cursor-pointer"
            >
              {passwordBusy ? "Updating Password..." : "Update Admin Password"}
            </button>
          </form>
        </section>
      </div>
    </AdminLayout>
  );
}
