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
  setAdminSession: (session: AdminLoginResponse) => void;
  updateAdmin: (admin: AdminPublic) => void;
  clearAdminSession: () => void;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() =>
    window.localStorage.getItem(ADMIN_TOKEN_STORAGE_KEY)
  );
  const [admin, setAdmin] = useState<AdminPublic | null>(null);
  const [initializing, setInitializing] = useState<boolean>(() =>
    Boolean(window.localStorage.getItem(ADMIN_TOKEN_STORAGE_KEY))
  );

  const clearAdminSession = useCallback(() => {
    window.localStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    setToken(null);
    setAdmin(null);
  }, []);

  const setAdminSession = useCallback((session: AdminLoginResponse) => {
    window.localStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, session.access_token);
    setToken(session.access_token);
    setAdmin(session.admin);
  }, []);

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
