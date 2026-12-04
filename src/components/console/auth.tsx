'use client';

/**
 * PRINTELYX operator console — authentication client.
 *
 * Phase 2: the console API is locked behind server-verified JWT sessions
 * (withConsoleAuth). This module is the client half:
 *   - login(email, password) via the REAL platform endpoint
 *     POST /api/v1/auth/login (same credential store as the web app).
 *   - Tokens persisted in localStorage; access token attached to every
 *     console request by authFetch.
 *   - Transparent single-retry refresh on 401 via POST /api/v1/auth/refresh
 *     (rotation: the new refresh token replaces the stored one).
 *   - logout() calls POST /api/v1/auth/logout then clears local state.
 *
 * The login/refresh/logout endpoints are the platform's existing,
 * production-authenticated routes — no console-specific auth exists.
 */

import {
  createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode,
} from 'react';

const STORAGE_KEY = 'px.console.session.v1';

export interface ConsoleUser {
  id: string;
  email: string;
  role: string;
  shopId: string | null;
}

interface StoredSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // epoch ms
  user: ConsoleUser;
}

export type AuthStatus = 'loading' | 'unauthenticated' | 'authenticated';

function loadSession(): StoredSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as StoredSession;
    if (!s.accessToken || !s.refreshToken || !s.user) return null;
    return s;
  } catch {
    return null;
  }
}

function saveSession(s: StoredSession | null) {
  if (typeof window === 'undefined') return;
  if (s) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  else window.localStorage.removeItem(STORAGE_KEY);
}

let refreshInFlight: Promise<boolean> | null = null;

/** Try to refresh the stored session. Single-flight: concurrent 401s share one rotation. */
async function tryRefresh(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const s = loadSession();
    if (!s?.refreshToken) return false;
    try {
      const res = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: s.refreshToken }),
      });
      const body = (await res.json()) as {
        success?: boolean;
        data?: { accessToken: string; refreshToken: string; expiresIn: number };
      };
      if (!res.ok || !body.success || !body.data?.accessToken) {
        // Refresh token dead (revoked/replayed/expired) — session is over.
        saveSession(null);
        return false;
      }
      saveSession({
        accessToken: body.data.accessToken,
        refreshToken: body.data.refreshToken,
        expiresAt: Date.now() + (body.data.expiresIn ?? 900) * 1000,
        user: s.user,
      });
      return true;
    } catch {
      // Network failure — keep the session; the next request retries.
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

/**
 * Authenticated fetch for /api/console/* (and any same-origin API).
 * Attaches the Bearer token; on 401 tries ONE silent refresh and retries
 * the original request once. Mutation bodies are passed through unchanged.
 */
export async function authFetch(url: string, init?: RequestInit): Promise<Response> {
  const s = loadSession();
  const doFetch = (token: string) =>
    fetch(url, {
      ...init,
      headers: {
        ...(init?.headers ?? {}),
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        Authorization: `Bearer ${token}`,
      },
    });
  if (!s) {
    // Not signed in — still perform the request so the caller receives the
    // proper 401 (rather than guessing), matching API semantics.
    return fetch(url, init);
  }
  let res = await doFetch(s.accessToken);
  if (res.status === 401) {
    const refreshed = await tryRefresh();
    if (refreshed) {
      const fresh = loadSession();
      if (fresh) res = await doFetch(fresh.accessToken);
    }
  }
  return res;
}

/** POST/PATCH/PUT JSON helper returning the console envelope. */
export async function authMutate<T = unknown>(
  url: string,
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  body?: unknown,
): Promise<T> {
  const res = await authFetch(url, {
    method,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json().catch(() => ({ ok: false, error: 'Invalid response' }))) as {
    ok: boolean; data?: T; error?: string; code?: string;
  };
  if (!res.ok || !json.ok) {
    const err = new Error(json.error ?? `Request failed (${res.status})`) as Error & { code?: string; status?: number };
    err.code = json.code;
    err.status = res.status;
    throw err;
  }
  return json.data as T;
}

export async function login(email: string, password: string): Promise<ConsoleUser> {
  const res = await fetch('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = (await res.json().catch(() => ({ success: false }))) as {
    success?: boolean;
    data?: { accessToken: string; refreshToken: string; expiresIn: number; user: ConsoleUser };
    error?: { message?: string } | string;
  };
  if (!res.ok || !body.success || !body.data) {
    const msg =
      typeof body.error === 'string'
        ? body.error
        : body.error?.message ?? 'Sign-in failed — check your email and password.';
    throw new Error(msg);
  }
  const user = body.data.user;
  if (!user.shopId || !['owner', 'operator', 'staff', 'admin'].includes(user.role)) {
    throw new Error('This account has no shop console access.');
  }
  saveSession({
    accessToken: body.data.accessToken,
    refreshToken: body.data.refreshToken,
    expiresAt: Date.now() + (body.data.expiresIn ?? 900) * 1000,
    user,
  });
  return user;
}

export async function logout(): Promise<void> {
  const s = loadSession();
  saveSession(null);
  if (s?.refreshToken) {
    // Best-effort server-side revocation; local state is already cleared.
    await fetch('/api/v1/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: s.refreshToken }),
    }).catch(() => {});
  }
}

// ─── React binding ─────────────────────────────────────────────────────

interface AuthContextValue {
  status: AuthStatus;
  user: ConsoleUser | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Fire when authFetch detected a dead session (e.g. in useConsoleFetch). */
  onSessionExpired: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<ConsoleUser | null>(null);

  useEffect(() => {
    const s = loadSession();
    if (s && s.expiresAt > Date.now() - 30_000) {
      setUser(s.user);
      setStatus('authenticated');
    } else if (s?.refreshToken) {
      // Access token expired but refresh may still be live.
      void tryRefresh().then((ok) => {
        if (ok) {
          const fresh = loadSession();
          setUser(fresh?.user ?? null);
          setStatus(fresh ? 'authenticated' : 'unauthenticated');
        } else {
          setStatus('unauthenticated');
        }
      });
    } else {
      setStatus('unauthenticated');
    }
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const u = await login(email, password);
    setUser(u);
    setStatus('authenticated');
  }, []);

  const signOut = useCallback(async () => {
    await logout();
    setUser(null);
    setStatus('unauthenticated');
  }, []);

  const onSessionExpired = useCallback(() => {
    setUser(null);
    setStatus('unauthenticated');
  }, []);

  const value = useMemo(
    () => ({ status, user, signIn, signOut, onSessionExpired }),
    [status, user, signIn, signOut, onSessionExpired],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
