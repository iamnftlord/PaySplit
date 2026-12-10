import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  fetchAdminMe,
  type AdminLoginResponse,
  type AdminPublic,
} from "../api/admin";
import { ApiError } from "../api/client";

const ADMIN_TOKEN_STORAGE_KEY = "paysplit_admin_token";

interface AdminAuthContextValue {
  token: string | null;
  admin: AdminPublic | null;
  initializing: boolean;
  setAdminSession: (session: AdminLoginResponse, remember?: boolean) => void;
  updateAdmin: (admin: AdminPublic) => void;
  clearAdminSession: () => void;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

function readStoredAdminToken(): string | null {
  return (
    window.localStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) ||
    window.sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY)
  );
}

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(readStoredAdminToken);
  const [admin, setAdmin] = useState<AdminPublic | null>(null);
  const [initializing, setInitializing] = useState<boolean>(() =>
    Boolean(readStoredAdminToken())
  );

  const clearAdminSession = useCallback(() => {
    window.localStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    window.sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    setToken(null);
    setAdmin(null);
  }, []);

  const setAdminSession = useCallback(
    (session: AdminLoginResponse, remember = true) => {
      if (remember) {
        window.sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
        window.localStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, session.access_token);
      } else {
        window.localStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
        window.sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, session.access_token);
      }
      setToken(session.access_token);
      setAdmin(session.admin);
    },
    []
  );

  const updateAdmin = useCallback((nextAdmin: AdminPublic) => {
    setAdmin(nextAdmin);
  }, []);

  useEffect(() => {
    if (!token) {
      setInitializing(false);
      return;
    }

    const controller = new AbortController();
    setInitializing(true);

    fetchAdminMe(token, controller.signal)
      .then((loaded) => {
        setAdmin(loaded);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (err instanceof ApiError && err.status === 401) {
          clearAdminSession();
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setInitializing(false);
        }
      });

    return () => controller.abort();
  }, [token, clearAdminSession]);

  return (
    <AdminAuthContext.Provider
      value={{
        token,
        admin,
        initializing,
        setAdminSession,
        updateAdmin,
        clearAdminSession,
      }}
    >
      {children}
    </AdminAuthContext.Provider>
  );
}

export function useAdminAuth(): AdminAuthContextValue {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) {
    throw new Error("useAdminAuth must be used within an AdminAuthProvider.");
  }
  return ctx;
}
