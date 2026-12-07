import type { ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { DashboardPage } from "./pages/DashboardPage";
import { BeneficiariesPage } from "./pages/BeneficiariesPage";
import { BeneficiaryCreatePage } from "./pages/BeneficiaryCreatePage";
import { BeneficiaryDetailPage } from "./pages/BeneficiaryDetailPage";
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
import { WalletCreatePage } from "./pages/WalletCreatePage";
import { WalletDetailPage } from "./pages/WalletDetailPage";
import { WalletsPage } from "./pages/WalletsPage";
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
      <AuthProvider>
        <Routes>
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
            path="/wallets"
            element={
              <RequireVerifiedAuth>
                <WalletsPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/wallets/new"
            element={
              <RequireVerifiedAuth>
                <WalletCreatePage />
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
                <BeneficiariesPage />
              </RequireVerifiedAuth>
            }
          />
          <Route
            path="/beneficiaries/new"
            element={
              <RequireVerifiedAuth>
                <BeneficiaryCreatePage />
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
                <SplitRuleFormPage />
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
    </BrowserRouter>
  );
}
