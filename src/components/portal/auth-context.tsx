'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

/**
 * AuthContext — a SHARED auth state across the entire client app.
 *
 * ROOT CAUSE FIX (sign-in redirect loop):
 * The previous `useApiClient` hook created a SEPARATE state instance per
 * component that called it. The layout (mounted on /shop/login) and the
 * login page each had their own instance. When the login page called
 * `setAuth(token, role, email)`, it updated ITS OWN state + localStorage,
 * but the layout's instance still had `token=null` from its initial mount.
 * After `router.replace('/shop/dashboard')`, the layout's stale instance
 * (token=null) redirected back to /shop/login. The login page's instance
 * (token=set) redirected back to /shop/dashboard. → infinite loop.
 *
 * FIX: convert to a React Context. All components consume the SAME state.
 * When the login page calls `setAuth`, the layout's `useApiClient()` sees
 * the new token immediately (same state object) → no stale state → no loop.
 *
 * ALSO ADDED: automatic token refresh on 401. The login API returns a
 * `refreshToken` but the old `setAuth` only stored the access token — after
 * 15 minutes the access token expired and the user got 401s with no way to
 * refresh. Now `setAuth` stores BOTH tokens, and `request()` auto-refreshes
 * on 401 (one retry; if refresh fails, clearAuth + the caller handles it).
 */

const TOKEN_KEY = 'printshop_token';
const REFRESH_TOKEN_KEY = 'printshop_refresh_token';
const ROLE_KEY = 'printshop_role';
const EMAIL_KEY = 'printshop_email';

export interface AuthState {
  token: string | null;
  refreshToken: string | null;
  role: string | null;
  email: string | null;
}

export interface ApiResponse<T = unknown> {
  status: number;
  data: T | null;
  raw?: Blob | string | null;
  error?: string;
}

interface AuthContextValue extends AuthState {
  ready: boolean;
  setAuth: (token: string, refreshToken: string, role: string, email: string) => void;
  /**
   * Server-side logout: POST the refresh token to /api/v1/auth/logout so the
   * server can revoke its jti. Then clearAuth(). Best-effort — if the network
   * call fails, we still clearAuth() so the user is logged out client-side.
   *
   * H16 fix: previously clearAuth() was the ONLY logout, which left the
   * refresh-token jti live in the server cache for up to 30 days. A stolen
   * refresh token continued to work after "logout". Now we revoke server-side
   * first, then clearAuth().
   */
  logout: () => Promise<void>;
  clearAuth: () => void;
  request: <T = unknown>(
    method: string,
    path: string,
    opts?: { body?: unknown; raw?: 'bytes' | 'json' | 'text'; headers?: Record<string, string> },
  ) => Promise<ApiResponse<T>>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setTokenState] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  // Read persisted auth on mount.
  // Inside the Printelyx Companion Android app, tokens are stored via the
  // native storage bridge (window.NativeApp.storage — Capacitor Preferences,
  // app-sandboxed). In a regular browser, localStorage is used. The bridge
  // is async, so the read is async when it's present.
  useEffect(() => {
    void (async () => {
      try {
        const native = typeof window !== 'undefined' ? window.NativeApp?.storage : undefined;
        if (native) {
          // Companion app — use native secure storage (async).
          const [t, rt, r, e] = await Promise.all([
            native.get(TOKEN_KEY),
            native.get(REFRESH_TOKEN_KEY),
            native.get(ROLE_KEY),
            native.get(EMAIL_KEY),
          ]);
          if (t) setTokenState(t);
          if (rt) setRefreshToken(rt);
          if (r) setRole(r);
          if (e) setEmail(e);
        } else {
          // Regular browser — localStorage (sync).
          const t = localStorage.getItem(TOKEN_KEY);
          const rt = localStorage.getItem(REFRESH_TOKEN_KEY);
          const r = localStorage.getItem(ROLE_KEY);
          const e = localStorage.getItem(EMAIL_KEY);
          if (t) setTokenState(t);
          if (rt) setRefreshToken(rt);
          if (r) setRole(r);
          if (e) setEmail(e);
          // BE-001 migration: a refresh token here is a LEGACY session
          // (logged in before the cookie change). Pull it into memory (the
          // first 401-refresh will rotate it and establish the HttpOnly
          // cookie) and remove it from localStorage immediately — the
          // 30-day credential must not stay readable to JavaScript.
          if (rt) {
            try { localStorage.removeItem(REFRESH_TOKEN_KEY); } catch { /* ignore */ }
          }
        }
      } catch {
        /* SSR or storage failure — ignore */
      }
      setReady(true);
    })();
  }, []);

  const setAuth = useCallback((t: string, rt: string, r: string, e: string) => {
    setTokenState(t);
    setRefreshToken(rt);
    setRole(r);
    setEmail(e);
    // Persist to the active storage backend (native bridge inside the
    // companion app, localStorage in a regular browser). The native calls
    // are async + best-effort — the React state is already set, so a
    // storage failure doesn't block the user.
    //
    // BE-001: in a regular BROWSER the refresh token is no longer written
    // to localStorage — the login/register response sets it as an HttpOnly
    // cookie (path /api/v1/auth) that JavaScript can never read, so an XSS
    // cannot exfiltrate the 30-day credential. The in-memory copy (state)
    // serves same-session operations only; the Android companion keeps the
    // native-storage copy (app-sandboxed).
    try {
      const native = typeof window !== 'undefined' ? window.NativeApp?.storage : undefined;
      if (native) {
        // CL-004: the writes are SEQUENCED (not fire-and-forget parallel
        // promises) so token/role/email land in a deterministic order and
        // a mid-sequence failure is logged instead of vanishing.
        void [TOKEN_KEY, REFRESH_TOKEN_KEY, ROLE_KEY, EMAIL_KEY]
          .reduce(
            (chain, key, i) =>
              chain.then(() =>
                native.set(key, [t, rt, r, e][i]).catch((err: unknown) => {
                  // eslint-disable-next-line no-console
                  console.warn('[auth] native storage write failed for', key, err);
                }),
              ),
            Promise.resolve(),
          );
      } else {
        localStorage.setItem(TOKEN_KEY, t);
        localStorage.removeItem(REFRESH_TOKEN_KEY); // cookie is the store now
        localStorage.setItem(ROLE_KEY, r);
        localStorage.setItem(EMAIL_KEY, e);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const clearAuth = useCallback(() => {
    setTokenState(null);
    setRefreshToken(null);
    setRole(null);
    setEmail(null);
    try {
      const native = typeof window !== 'undefined' ? window.NativeApp?.storage : undefined;
      if (native) {
        void native.remove(TOKEN_KEY).catch(() => {});
        void native.remove(REFRESH_TOKEN_KEY).catch(() => {});
        void native.remove(ROLE_KEY).catch(() => {});
        void native.remove(EMAIL_KEY).catch(() => {});
      } else {
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(REFRESH_TOKEN_KEY);
        localStorage.removeItem(ROLE_KEY);
        localStorage.removeItem(EMAIL_KEY);
      }
    } catch {
      /* ignore */
    }
  }, []);

  // ── Server-side logout (H16) ───────────────────────────────────────
  // POST the refresh token to /api/v1/auth/logout so the server can revoke
  // its jti (delete `refresh:${jti}` from the cache). Then clearAuth().
  //
  // Best-effort: if the network call fails (offline, server down, expired
  // token already), we still clearAuth() so the user is logged out
  // client-side. The refresh token is no longer in localStorage, so the
  // auto-refresh path can't use it — the session is effectively dead even
  // if the server-side jti lingers (it'll expire naturally within 30 days).
  const logout = useCallback(async () => {
    const rt = refreshToken;
    try {
      // BE-001: browser sessions carry the refresh token in the HttpOnly
      // cookie — the endpoint revokes whichever source it finds. The call
      // is made even when the in-memory token is absent (browser reload
      // cleared state; the cookie still holds the live credential).
      await fetch('/api/v1/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: rt ? JSON.stringify({ refreshToken: rt }) : '{}',
        // Use keepalive so the request survives the page navigation that
        // the caller is about to perform (logout → redirect to /login).
        keepalive: true,
      });
    } catch {
      // Network failure / server down — proceed with clearAuth() anyway.
    } finally {
      clearAuth();
    }
  }, [refreshToken, clearAuth]);

  // ── Auto-refresh on 401 ────────────────────────────────────────────
  // When a request returns 401, try to refresh the access token using the
  // stored refresh token. If refresh succeeds, retry the original request
  // ONCE with the new token. If refresh fails (or no refresh token), return
  // the 401 to the caller (the caller decides whether to clearAuth/redirect).
  const refreshTokens = useCallback(async (): Promise<string | null> => {
    // BE-001: two carriage modes. The Android companion (native storage)
    // sends its stored token in the body. A BROWSER (no in-memory token
    // after a reload) relies on the HttpOnly cookie the login/register
    // response set — the same-origin POST carries it automatically, and
    // the route prefers the cookie over the body. Either way the rotated
    // refresh token is NEVER written to localStorage: the cookie (re-set
    // by the route on rotation) is the browser's store.
    const useBody = refreshToken != null;
    if (!useBody && typeof window !== 'undefined' && window.NativeApp?.storage) {
      return null; // native bridge present but no token — nothing to refresh
    }
    try {
      const res = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: useBody ? JSON.stringify({ refreshToken }) : '{}',
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        success?: boolean;
        data?: { accessToken?: string; refreshToken?: string };
      };
      const newAccess = json.data?.accessToken;
      const newRefresh = json.data?.refreshToken;
      if (!newAccess || !newRefresh) return null;
      setTokenState(newAccess);
      setRefreshToken(newRefresh);
      try {
        localStorage.setItem(TOKEN_KEY, newAccess);
        localStorage.removeItem(REFRESH_TOKEN_KEY); // cookie is the store now
        const native = typeof window !== 'undefined' ? window.NativeApp?.storage : undefined;
        if (native) void native.set(REFRESH_TOKEN_KEY, newRefresh).catch(() => {});
      } catch {
        /* ignore */
      }
      return newAccess;
    } catch {
      return null;
    }
  }, [refreshToken]);

  const request = useCallback(
    async <T = unknown,>(
      method: string,
      path: string,
      opts?: { body?: unknown; raw?: 'bytes' | 'json' | 'text'; headers?: Record<string, string> },
    ): Promise<ApiResponse<T>> => {
      const doFetch = async (authToken: string | null): Promise<Response> => {
        return fetch(path, {
          method,
          // 30s cap: without a timeout a stalled request leaves every
          // caller on its skeleton/error-less state forever. Healthy API
          // calls answer in ~1s; dashboard loads take 4-7s. File uploads
          // use XHR, not this path, so they are unaffected.
          signal: AbortSignal.timeout(30000),
          headers: {
            ...(opts?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
            // Custom per-request headers (e.g. X-Order-Token for the
            // customer-facing order-access middleware — see
            // src/lib/api/with-order-access.ts). Merged LAST so callers
            // can't accidentally override the auth/content-type headers.
            ...(opts?.headers ?? {}),
          },
          body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
        });
      };

      let res = await doFetch(token);

      // ── Auto-refresh on 401 (single retry) ──
      if (res.status === 401 && refreshToken) {
        const newToken = await refreshTokens();
        if (newToken) {
          // Retry the original request with the new token.
          res = await doFetch(newToken);
        }
      }

      let data: T | null = null;
      let raw: Blob | string | null = null;
      const ct = res.headers.get('content-type') ?? '';
      if (opts?.raw === 'bytes' || ct.includes('application/pdf')) {
        raw = await res.blob();
      } else if (ct.includes('application/json')) {
        try {
          data = (await res.json()) as T;
        } catch {
          data = null;
        }
      } else {
        raw = await res.text();
      }

      return { status: res.status, data, raw };
    },
    [token, refreshToken, refreshTokens],
  );

  // Memoize so consumers' useEffect deps are stable across renders (unless
  // the actual state values change).
  const value = useMemo<AuthContextValue>(
    () => ({ token, refreshToken, role, email, ready, setAuth, logout, clearAuth, request }),
    [token, refreshToken, role, email, ready, setAuth, logout, clearAuth, request],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * useApiClient — consume the shared AuthContext. Must be used inside an
 * `<AuthProvider>`. Throws if used outside (dev-time assertion).
 *
 * Backward-compatible with the previous hook's API:
 *   { token, role, email, ready, setAuth, clearAuth, request }
 *
 * NOTE: `setAuth` now takes 4 args (token, refreshToken, role, email) instead
 * of 3. Callers that pass 3 args need to be updated. The login + register
 * pages are the only callers — both are updated in this change.
 */
export function useApiClient(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error(
      'useApiClient must be used inside an <AuthProvider>. Wrap the app (or the /shop/* route group) in <AuthProvider>.',
    );
  }
  return ctx;
}
