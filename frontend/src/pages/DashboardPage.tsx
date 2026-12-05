import { useEffect, useState } from "react";
import { fetchHealth } from "../api/health";
import { useAuth } from "../context/AuthContext";

export function DashboardPage() {
  const { user, clearSession } = useAuth();
  const [backendStatus, setBackendStatus] = useState<string>("Checking...");

  useEffect(() => {
    const controller = new AbortController();
    fetchHealth(controller.signal)
      .then((res) => setBackendStatus(res.status))
      .catch(() => setBackendStatus("unavailable"));
    return () => controller.abort();
  }, []);

  return (
    <main className="container">
      <section className="card auth-card">
        <header className="card-header">
          <span className="brand-pill">PaySplit</span>
          <h1>Welcome, {user?.first_name}</h1>
          <p className="subtitle">Your email is verified and your account is active.</p>
        </header>

        <div className="status-box" role="status">
          <span className="label">Email status</span>
          <span className="badge ok">Verified</span>
        </div>

        <div className="status-box" role="status">
          <span className="label">API status</span>
          <span className={backendStatus === "ok" ? "badge ok" : "badge pending"}>
            {backendStatus}
          </span>
        </div>

        <div className="alert alert-info">
          Next up (Phase 2): complete your country and phone profile setup.
        </div>

        <button type="button" className="btn-secondary" onClick={clearSession}>
          Sign out
        </button>
      </section>
    </main>
  );
}
