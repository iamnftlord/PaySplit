import type { ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { DashboardPage } from "./pages/DashboardPage";
import { LandingPage } from "./pages/LandingPage";
import { LoginPage } from "./pages/LoginPage";
import { RegisterPage } from "./pages/RegisterPage";
import { VerifyEmailPage } from "./pages/VerifyEmailPage";

function RequireVerifiedAuth({ children }: { children: ReactNode }) {
  const { token, user, initializing } = useAuth();

  if (initializing) {
    return (
      <main className="container">
        <section className="card auth-card">
          <p className="subtitle">Loading session...</p>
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
            path="/dashboard"
            element={
              <RequireVerifiedAuth>
                <DashboardPage />
              </RequireVerifiedAuth>
            }
          />
          <Route path="*" element={<DefaultRedirect />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
