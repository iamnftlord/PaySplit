import type { ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AdminAuthProvider, useAdminAuth } from "./context/AdminAuthContext";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { AdminAuditLogsPage } from "./pages/admin/AdminAuditLogsPage";
import { AdminLoginPage } from "./pages/admin/AdminLoginPage";
import { AdminOverviewPage } from "./pages/admin/AdminOverviewPage";
import { AdminPayinToolPage } from "./pages/admin/AdminPayinToolPage";
import { AdminSettingsPage } from "./pages/admin/AdminSettingsPage";
import { AdminTransactionsPage } from "./pages/admin/AdminTransactionsPage";
import { AdminUserDetailPage } from "./pages/admin/AdminUserDetailPage";
import { AdminUsersPage } from "./pages/admin/AdminUsersPage";
import { DashboardPage } from "./pages/DashboardPage";
import { BeneficiaryDetailPage } from "./pages/BeneficiaryDetailPage";
import { DestinationsPage } from "./pages/DestinationsPage";
import { KycApprovedPage } from "./pages/KycApprovedPage";
import { KycPage } from "./pages/KycPage";
import { LandingPage } from "./pages/LandingPage";
import { LoginPage } from "./pages/LoginPage";
import { ProfileSetupPage } from "./pages/ProfileSetupPage";
import { RegisterPage } from "./pages/RegisterPage";
import { SalaryAccountPage } from "./pages/SalaryAccountPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SplitExecutionDetailPage } from "./pages/SplitExecutionDetailPage";
import { SplitRuleDetailPage } from "./pages/SplitRuleDetailPage";
import { SplitRuleFormPage } from "./pages/SplitRuleFormPage";
import { SplitRulesPage } from "./pages/SplitRulesPage";
import { TransactionDetailPage } from "./pages/TransactionDetailPage";
import { TransactionsPage } from "./pages/TransactionsPage";
import { VerifyEmailPage } from "./pages/VerifyEmailPage";
import { WalletDetailPage } from "./pages/WalletDetailPage";
import { WelcomePage } from "./pages/WelcomePage";

function RequireVerifiedAuth({ children }: { children: ReactNode }) {
  const { token, user, initializing } = useAuth();

  if (initializing) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F8FAFC] px-4 font-sans">
        <section className="w-full max-w-[400px] rounded-[20px] border border-[#EAECF0] bg-[#FFFFFF] p-6 text-center shadow-xs">
          <p className="m-0 text-[14px] font-medium text-[#475467]">
            Loading your PaySplit session...
          </p>
        </section>
      </main>
    );
  }

  if (!token || !user) {
    return <Navigate to="/login" replace />;
  }

  if (!user.email_verified) {
    return (
      <Navigate
        to="/verify-email"
        replace
        state={{
          email: user.email,
          notice: "Please verify your email address before continuing.",
        }}
      />
    );
  }

  return <>{children}</>;
}

function RequireAdminAuth({ children }: { children: ReactNode }) {
  const { token, admin, initializing } = useAdminAuth();

  if (initializing) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#0B1120] px-4 font-sans">
        <section className="w-full max-w-[400px] rounded-[20px] border border-[#1E293B] bg-[#FFFFFF] p-6 text-center shadow-xs">
          <p className="m-0 text-[14px] font-medium text-[#475467]">
            Loading PaySplit Admin Console...
          </p>
        </section>
      </main>
    );
  }

  if (!token || !admin) {
    return <Navigate to="/admin/login" replace />;
  }

  return <>{children}</>;
}

function DefaultRedirect() {
  const { token, user, initializing } = useAuth();
  if (initializing) return null;
  if (token && user?.email_verified) {
    return <Navigate to="/dashboard" replace />;
  }
  return <Navigate to="/login" replace />;
}

export default function App() {
  return (
    <BrowserRouter>
      <AdminAuthProvider>
        <AuthProvider>
          <Routes>
            <Route path="/admin/login" element={<AdminLoginPage />} />
            <Route
              path="/admin"
              element={
                <RequireAdminAuth>
                  <AdminOverviewPage />
                </RequireAdminAuth>
              }
            />
            <Route
              path="/admin/users"
              element={
                <RequireAdminAuth>
                  <AdminUsersPage />
                </RequireAdminAuth>
              }
            />
            <Route
              path="/admin/users/:userId"
              element={
                <RequireAdminAuth>
                  <AdminUserDetailPage />
                </RequireAdminAuth>
              }
            />
            <Route
              path="/admin/transactions"
              element={
                <RequireAdminAuth>
                  <AdminTransactionsPage />
                </RequireAdminAuth>
              }
            />
            <Route
              path="/admin/pay-in"
              element={
                <RequireAdminAuth>
                  <AdminPayinToolPage />
                </RequireAdminAuth>
              }
            />
            <Route
              path="/admin/audit-logs"
              element={
                <RequireAdminAuth>
                  <AdminAuditLogsPage />
                </RequireAdminAuth>
              }
            />
            <Route
              path="/admin/settings"
              element={
                <RequireAdminAuth>
                  <AdminSettingsPage />
                </RequireAdminAuth>
              }
            />

            <Route path="/" element={<LandingPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/welcome"
            element={
              <RequireVerifiedAuth>
                <WelcomePage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/profile-setup"
            element={
              <RequireVerifiedAuth>
                <ProfileSetupPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/kyc"
            element={
              <RequireVerifiedAuth>
                <KycPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/kyc/approved"
            element={
              <RequireVerifiedAuth>
                <KycApprovedPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/dashboard"
            element={
              <RequireVerifiedAuth>
                <DashboardPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/salary-account"
            element={
              <RequireVerifiedAuth>
                <SalaryAccountPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/destinations"
            element={
              <RequireVerifiedAuth>
                <DestinationsPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/wallets"
            element={
              <RequireVerifiedAuth>
                <DestinationsPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/wallets/new"
            element={
              <RequireVerifiedAuth>
                <DestinationsPage initialModal="create-wallet" />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/wallets/:walletId"
            element={
              <RequireVerifiedAuth>
                <WalletDetailPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/beneficiaries"
            element={
              <RequireVerifiedAuth>
                <DestinationsPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/beneficiaries/new"
            element={
              <RequireVerifiedAuth>
                <DestinationsPage initialModal="add-beneficiary" />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/beneficiaries/:beneficiaryId"
            element={
              <RequireVerifiedAuth>
                <BeneficiaryDetailPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/split-rules"
            element={
              <RequireVerifiedAuth>
                <SplitRulesPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/split-rules/new"
            element={
              <RequireVerifiedAuth>
                <SplitRulesPage initialCreateOpen />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/split-rules/:ruleId"
            element={
              <RequireVerifiedAuth>
                <SplitRuleDetailPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/split-rules/:ruleId/edit"
            element={
              <RequireVerifiedAuth>
                <SplitRuleFormPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/split-executions/:executionId"
            element={
              <RequireVerifiedAuth>
                <SplitExecutionDetailPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/transactions"
            element={
              <RequireVerifiedAuth>
                <TransactionsPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/transactions/:transactionId"
            element={
              <RequireVerifiedAuth>
                <TransactionDetailPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/settings"
            element={
              <RequireVerifiedAuth>
                <SettingsPage />
              </RequireVerifiedAuth>
            }
          />
            <Route path="*" element={<DefaultRedirect />} />
          </Routes>
        </AuthProvider>
      </AdminAuthProvider>
    </BrowserRouter>
  );
}
