import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { fetchCurrentUser, type LoginResponse, type UserPublic } from "../api/auth";
import { ApiError } from "../api/client";

const TOKEN_STORAGE_KEY = "paysplit_access_token";

interface AuthContextValue {
  token: string | null;
  user: UserPublic | null;
  initializing: boolean;
  setSession: (session: LoginResponse) => void;
  updateUser: (user: UserPublic) => void;
  clearSession: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() =>
    window.localStorage.getItem(TOKEN_STORAGE_KEY)
  );
  const [user, setUser] = useState<UserPublic | null>(null);
  const [initializing, setInitializing] = useState<boolean>(() =>
    Boolean(window.localStorage.getItem(TOKEN_STORAGE_KEY))
  );

  const clearSession = useCallback(() => {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken(null);
    setUser(null);
  }, []);

  const setSession = useCallback((session: LoginResponse) => {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, session.access_token);
    setToken(session.access_token);
    setUser(session.user);
  }, []);

  const updateUser = useCallback((nextUser: UserPublic) => {
    setUser(nextUser);
  }, []);

  useEffect(() => {
    if (!token) {
      setInitializing(false);
      return;
    }

    const controller = new AbortController();
    setInitializing(true);

    fetchCurrentUser(token, controller.signal)
      .then((loadedUser) => {
        setUser(loadedUser);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (err instanceof ApiError && err.status === 401) {
          clearSession();
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setInitializing(false);
        }
      });

    return () => controller.abort();
  }, [token, clearSession]);

  return (
    <AuthContext.Provider
      value={{ token, user, initializing, setSession, updateUser, clearSession }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider.");
  }
  return ctx;
}
