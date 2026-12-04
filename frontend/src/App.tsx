import { useCallback, useEffect, useRef, useState } from "react";
import { fetchHealth } from "./api/health";

export default function App() {
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [lastChecked, setLastChecked] = useState<string | null>(null);

  const activeControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef<number>(0);

  const checkHealth = useCallback(async () => {
    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;
    const seq = ++requestSeqRef.current;

    setLoading(true);
    setError(null);

    try {
      const data = await fetchHealth(controller.signal);
      if (seq !== requestSeqRef.current) return;
      setStatus(data.status);
      setLastChecked(new Date().toLocaleTimeString());
    } catch (err) {
      if (controller.signal.aborted && seq !== requestSeqRef.current) return;
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (seq !== requestSeqRef.current) return;
      setStatus(null);
      setError(err instanceof Error ? err.message : "Failed to reach backend");
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void checkHealth();
    return () => {
      activeControllerRef.current?.abort();
    };
  }, [checkHealth]);

  return (
    <main className="container">
      <section className="card">
        <h1>PaySplit</h1>
        <p className="subtitle">Phase 0 — Project Setup &amp; Health Check</p>

        <div
          className="status-box"
          role="status"
          aria-live="polite"
          aria-busy={loading}
        >
          <span className="label">Backend status</span>
          {loading && <span className="badge pending">Checking...</span>}
          {!loading && status && <span className="badge ok">{status}</span>}
          {!loading && error && <span className="badge error">Error: {error}</span>}
        </div>

        {lastChecked && !error && (
          <p className="meta">Last checked at {lastChecked}</p>
        )}

        <button
          type="button"
          onClick={() => void checkHealth()}
          disabled={loading}
        >
          {loading ? "Checking..." : "Re-check /health"}
        </button>
      </section>
    </main>
  );
}
