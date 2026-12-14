/**
 * Printelyx API client — typed fetch wrapper for the { success, data } /
 * { success:false, error:{code,message} } envelope.
 *
 * Responsibilities:
 *  - inject Authorization: Bearer <accessToken>
 *  - unwrap the envelope (throw ApiError on success:false)
 *  - 401 → single-flight refresh-token rotation, then replay the call ONCE
 *  - timeout + network-failure → OFFLINE error (caller decides retry)
 *  - never logs secrets; never puts the refreshToken in a URL
 *
 * The client is transport-only: it knows nothing about React. AuthContext
 * wires the token getters/setters via setAuthAccessor() at app boot.
 */

import { fullApiBase, publicApiBase } from './config';
import type { ApiErrorBody, AuthSession } from './types';

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;
  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const OFFLINE_ERROR = 'OFFLINE';
export const TIMEOUT_ERROR = 'TIMEOUT';

// ── Reachability telemetry (Phase 5 offline detection) ──────────────────
//
// The client is the ONE place in both apps that talks to the network, so it
// is the natural reachability sensor: no new native dependency is needed.
// net.ts subscribes here and keeps a rolling failure counter:
//   - fetch throws / aborts (no HTTP response at all) → offline tick
//   - ANY HTTP response arrives (2xx, 4xx, 5xx — the server was reached)
//     → online tick
// Listeners are module-global because the counter must be shared by every
// useOffline() subscriber in both apps.

export type ReachabilityListener = (fail: boolean) => void;

const reachabilityListeners = new Set<ReachabilityListener>();

/** Subscribe to reachability ticks. Returns an unsubscribe function. */
export function onApiReachability(listener: ReachabilityListener): () => void {
  reachabilityListeners.add(listener);
  return () => {
    reachabilityListeners.delete(listener);
  };
}

function emitReachability(fail: boolean): void {
  for (const listener of reachabilityListeners) listener(fail);
}

/** The auth accessor — set once at boot by AuthProvider. */
interface AuthAccessor {
  getSession(): AuthSession | null;
  refresh(): Promise<AuthSession | null>;
  clear(): void;
}

let accessor: AuthAccessor | null = null;
export function setAuthAccessor(a: AuthAccessor): void {
  accessor = a;
}

type Query = Record<string, string | number | boolean | null | undefined>;

function buildUrl(
  path: string,
  query?: Query,
  publicRoute = false,
): string {
  const base = publicRoute ? publicApiBase() : fullApiBase();
  const url = `${base}${path}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === null || v === undefined || v === '') continue;
    params.append(k, String(v));
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

interface FetchOpts {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Query;
  publicRoute?: boolean;
  /** Extra headers (e.g. X-Order-Token for customer order-access routes). */
  headers?: Record<string, string>;
  /** Skip auth entirely (login/register/health). */
  noAuth?: boolean;
  timeoutMs?: number;
}

async function doFetch<T>(path: string, opts: FetchOpts): Promise<T> {
  const url = buildUrl(path, opts.query, opts.publicRoute);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(opts.headers ?? {}),
  };
  let body: BodyInit | undefined;
  if (opts.body !== undefined && opts.method && opts.method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }

  const session = accessor?.getSession() ?? null;
  if (!opts.noAuth && session) {
    headers.Authorization = `Bearer ${session.accessToken}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 30000);
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? 'GET',
      headers,
      body,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const aborted = err instanceof DOMException && err.name === 'AbortError';
    // No HTTP response at all — the one signal that genuinely means "the
    // server is unreachable from here". net.ts counts these.
    emitReachability(true);
    throw new ApiError(
      aborted ? TIMEOUT_ERROR : OFFLINE_ERROR,
      aborted ? 'Request timed out. Check your connection and retry.' : 'No network connection. Please retry.',
      0,
    );
  }
  clearTimeout(timer);
  // Any status line back means the network path is alive — even a 4xx/5xx
  // proves reachability (only fetch-rejection is a transport failure).
  emitReachability(false);

  // Empty / non-JSON (e.g. a binary download route) — return as-is for 2xx.
  const ct = res.headers.get('content-type') ?? '';
  if (!ct.includes('application/json')) {
    if (!res.ok) {
      throw new ApiError('HTTP_ERROR', `Request failed (${res.status})`, res.status);
    }
    return undefined as unknown as T;
  }

  const json = await res.json();
  if (json && json.success === true) {
    return json.data as T;
  }
  if (json && json.success === false && json.error) {
    const e = json.error as ApiErrorBody;
    // 401 → attempt a single-flight refresh + replay.
    if (res.status === 401 && !opts.noAuth && accessor) {
      const refreshed = await accessor.refresh();
      if (refreshed) {
        // Replay ONCE with the fresh token (the opts already carry noAuth=false).
        return doFetch<T>(path, { ...opts });
      }
      accessor.clear();
    }
    throw new ApiError(e.code, e.message, res.status, e.details);
  }
  throw new ApiError('HTTP_ERROR', `Unexpected response (${res.status})`, res.status);
}

/** Public typed request helpers. */
export const api = {
  get: <T>(path: string, opts?: Omit<FetchOpts, 'method' | 'body'>) =>
    doFetch<T>(path, { ...opts, method: 'GET' }),
  post: <T>(path: string, body?: unknown, opts?: Omit<FetchOpts, 'method' | 'body'>) =>
    doFetch<T>(path, { ...opts, method: 'POST', body }),
  patch: <T>(path: string, body?: unknown, opts?: Omit<FetchOpts, 'method' | 'body'>) =>
    doFetch<T>(path, { ...opts, method: 'PATCH', body }),
  delete: <T>(path: string, opts?: Omit<FetchOpts, 'method' | 'body'>) =>
    doFetch<T>(path, { ...opts, method: 'DELETE' }),
};

/** Is this an auth error (401 that survived a refresh attempt)? */
export const isAuthError = (e: unknown): boolean =>
  e instanceof ApiError && (e.status === 401 || e.code === 'UNAUTHORIZED' || e.code === 'INVALID_CREDENTIALS');

/** Is this a network/offline error (retryable)? */
export const isRetryable = (e: unknown): boolean =>
  e instanceof ApiError && (e.code === OFFLINE_ERROR || e.code === TIMEOUT_ERROR || e.status >= 500);
