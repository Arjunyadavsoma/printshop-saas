/**
 * Printelyx auth context — secure token storage + auto-refresh.
 *
 * Tokens live in expo-secure-store (Keychain/Keystore), NEVER in AsyncStorage
 * or plain RAM beyond the live session. The access token is short-lived
 * (backend default 15 min); the refresh token is single-use and rotated on
 * every /auth/refresh call (the backend's DB-backed rotation store rejects
 * replayed jtis). This provider:
 *
 *  - persists { accessToken, refreshToken, role, user } on login/register
 *  - exposes a refresh() that does the single-flight rotation + persists
 *  - boots by reading secure-store on mount (no flash-of-logged-out)
 *  - wires the api-client's auth accessor so 401s auto-refresh
 *
 * Shopkeeper and consumer apps share this provider; they differ only in
 * which login/register routes they call (passed to the provider as the
 * `endpoints` config).
 */

import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  type ReactNode,
} from 'react';
import * as SecureStore from 'expo-secure-store';
import { api, ApiError, setAuthAccessor } from './api-client';
import { fullApiBase } from './config';
import type { AuthSession, Role } from './types';

const KEY_SESSION = 'printelyx.session';
const KEY_ROLE = 'printelyx.role';

export interface AuthEndpoints {
  /** 'customer' uses /auth/customer/* ; 'owner' uses /auth/*. */
  kind: 'customer' | 'owner';
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface RegisterInput {
  name?: string;
  email: string;
  password: string;
  phone?: string;
  // shopkeeper-only:
  shopName?: string;
  slug?: string;
  upiId?: string;
}

interface AuthContextValue {
  session: AuthSession | null;
  role: Role | null;
  loading: boolean;
  error: string | null;
  login: (input: LoginInput) => Promise<AuthSession>;
  register: (input: RegisterInput) => Promise<AuthSession>;
  logout: () => Promise<void>;
  refresh: () => Promise<AuthSession | null>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readJSON<T>(key: string): T | null {
  try {
    const raw = SecureStore.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJSON(key: string, value: unknown): void {
  try {
    SecureStore.setItem(key, JSON.stringify(value));
  } catch {
    // secure-store can fail on simulator keychain issues — non-fatal.
  }
}

function deleteKey(key: string): void {
  try {
    SecureStore.deleteItemAsync(key);
  } catch {
    /* idempotent */
  }
}

export function AuthProvider({
  children,
  endpoints,
}: {
  children: ReactNode;
  endpoints: AuthEndpoints;
}): ReactNode {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const sessionRef = useRef<AuthSession | null>(null);
  const refreshing = useRef<Promise<AuthSession | null> | null>(null);

  const persist = useCallback((next: AuthSession | null) => {
    sessionRef.current = next;
    setSession(next);
    if (next) {
      writeJSON(KEY_SESSION, next);
      SecureStore.setItem(KEY_ROLE, String(next.role));
      setRole(next.role);
    } else {
      deleteKey(KEY_SESSION);
      deleteKey(KEY_ROLE);
      setRole(null);
    }
  }, []);

  // Boot: hydrate from secure-store.
  useEffect(() => {
    const stored = readJSON<AuthSession>(KEY_SESSION);
    if (stored) {
      sessionRef.current = stored;
      setSession(stored);
      setRole(stored.role);
    }
    setLoading(false);
  }, []);

  // Wire the api-client auth accessor (once).
  useEffect(() => {
    setAuthAccessor({
      getSession: () => sessionRef.current,
      refresh: async () => {
        if (refreshing.current) return refreshing.current;
        const p = (async (): Promise<AuthSession | null> => {
          const current = sessionRef.current;
          if (!current?.refreshToken) return null;
          try {
            const next = await api.post<AuthSession>(
              '/auth/refresh',
              { refreshToken: current.refreshToken },
              { noAuth: true },
            );
            // Preserve the user object if the backend omits it on refresh.
            if (!next.user && current.user) next.user = current.user;
            persist(next);
            return next;
          } catch (err) {
            if (err instanceof ApiError && err.status === 401) {
              persist(null);
            }
            return null;
          } finally {
            refreshing.current = null;
          }
        })();
        refreshing.current = p;
        return p;
      },
      clear: () => persist(null),
    });
    return () => setAuthAccessor({
      getSession: () => null,
      refresh: async () => null,
      clear: () => {},
    });
  }, [persist]);

  const login = useCallback(
    async (input: LoginInput): Promise<AuthSession> => {
      setError(null);
      const path = endpoints.kind === 'customer' ? '/auth/customer/login' : '/auth/login';
      try {
        const next = await api.post<AuthSession>(path, input, { noAuth: true });
        persist(next);
        return next;
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : 'Sign in failed. Please retry.';
        setError(msg);
        throw err;
      }
    },
    [endpoints.kind, persist],
  );

  const register = useCallback(
    async (input: RegisterInput): Promise<AuthSession> => {
      setError(null);
      const path =
        endpoints.kind === 'customer' ? '/auth/customer/register' : '/auth/register';
      try {
        const next = await api.post<AuthSession>(path, input, { noAuth: true });
        persist(next);
        return next;
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : 'Sign up failed. Please retry.';
        setError(msg);
        throw err;
      }
    },
    [endpoints.kind, persist],
  );

  const logout = useCallback(async (): Promise<void> => {
    const current = sessionRef.current;
    if (current?.refreshToken) {
      try {
        await api.post('/auth/logout', { refreshToken: current.refreshToken }, { noAuth: true });
      } catch {
        // best-effort — clear locally regardless
      }
    }
    persist(null);
  }, [persist]);

  const refresh = useCallback(async (): Promise<AuthSession | null> => {
    const current = sessionRef.current;
    if (!current?.refreshToken) return null;
    if (refreshing.current) return refreshing.current;
    try {
      const next = await api.post<AuthSession>(
        '/auth/refresh',
        { refreshToken: current.refreshToken },
        { noAuth: true },
      );
      if (!next.user && current.user) next.user = current.user;
      persist(next);
      return next;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) persist(null);
      return null;
    }
  }, [persist]);

  const clearError = useCallback(() => setError(null), []);

  const value = useMemo<AuthContextValue>(
    () => ({ session, role, loading, error, login, register, logout, refresh, clearError }),
    [session, role, loading, error, login, register, logout, refresh, clearError],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within <AuthProvider>');
  return ctx;
}

/** Expiry check — is the access token within 30s of expiring? */
export function tokenExpiringSoon(session: AuthSession | null): boolean {
  if (!session) return false;
  const issuedAt = Date.now();
  const expiresAt = issuedAt + session.expiresIn * 1000;
  return expiresAt - issuedAt < 30_000;
}
