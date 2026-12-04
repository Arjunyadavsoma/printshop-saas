'use client';

/**
 * PRINTELYX operator console — data layer.
 *
 * Small fetch hooks with stale-while-revalidate caching, background
 * polling for live badges, and online/offline detection. No global state
 * library needed: the provider holds bootstrap data + view routing, and
 * each view owns its endpoint via useConsoleFetch.
 */

import {
  createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode,
} from 'react';
import type { BootstrapData, ViewId } from './types';

interface CacheEntry<T> { data: T | null; error: string | null; loading: boolean; fetchedAt: number }

interface ConsoleContextValue {
  bootstrap: BootstrapData | null;
  bootstrapError: string | null;
  bootstrapLoading: boolean;
  lastSyncedAt: Date | null;
  online: boolean;
  refreshBootstrap: () => Promise<void>;
  view: ViewId;
  setView: (v: ViewId) => void;
  ordersSearchSeed: string;
  setOrdersSearchSeed: (q: string) => void;
}

const ConsoleContext = createContext<ConsoleContextValue | null>(null);

export function useConsole(): ConsoleContextValue {
  const ctx = useContext(ConsoleContext);
  if (!ctx) throw new Error('useConsole must be used within ConsoleProvider');
  return ctx;
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: 'no-store' });
  const body = (await res.json()) as { ok: boolean; data?: T; error?: string };
  if (!res.ok || !body.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body.data as T;
}

export { fetchJson };

/**
 * Fetch hook with stale-while-revalidate cache per URL. While a view
 * remounts (view switching), cached data renders instantly and refreshes
 * in the background.
 */
export function useConsoleFetch<T>(url: string | null) {
  const cacheRef = useRef<Map<string, CacheEntry<unknown>>>(globalThis.__pxCache ??= new Map());
  const cached = url ? (cacheRef.current.get(url) as CacheEntry<T> | undefined) : undefined;
  const [state, setState] = useState<CacheEntry<T>>(
    cached ?? { data: null, error: null, loading: url != null, fetchedAt: 0 },
  );

  // Start with cache when the URL changes.
  useEffect(() => {
    if (!url) return;
    const hit = cacheRef.current.get(url) as CacheEntry<T> | undefined;
    setState(hit ?? { data: null, error: null, loading: true, fetchedAt: 0 });
  }, [url]);

  const load = useCallback(
    async (silent = false) => {
      if (!url) return;
      if (!silent) setState((s) => ({ ...s, loading: s.data == null, error: null }));
      try {
        const data = await fetchJson<T>(url);
        const entry: CacheEntry<T> = { data, error: null, loading: false, fetchedAt: Date.now() };
        cacheRef.current.set(url, entry);
        setState(entry);
      } catch (e) {
        const entry: CacheEntry<T> = { data: null, error: e instanceof Error ? e.message : 'Failed to load', loading: false, fetchedAt: Date.now() };
        cacheRef.current.set(url, entry);
        setState(entry);
      }
    },
    [url],
  );

  useEffect(() => {
    if (url) void load();
  }, [url, load]);

  const refetch = useCallback(() => load(false), [load]);
  return { ...state, refetch };
}

declare global {
  var __pxCache: Map<string, CacheEntry<unknown>> | undefined;
}

export function ConsoleProvider({ children }: { children: ReactNode }) {
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [bootstrapLoading, setBootstrapLoading] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [online, setOnline] = useState(true);
  const [view, setView] = useState<ViewId>('overview');
  const [ordersSearchSeed, setOrdersSearchSeed] = useState('');

  const loadBootstrap = useCallback(async (silent = false) => {
    if (!silent) setBootstrapLoading(true);
    try {
      const data = await fetchJson<BootstrapData>('/api/console/bootstrap');
      setBootstrap(data);
      setBootstrapError(null);
      setLastSyncedAt(new Date());
    } catch (e) {
      setBootstrapError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setBootstrapLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  // Live badge refresh: poll bootstrap every 20s (paused when hidden).
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void loadBootstrap(true);
    }, 20_000);
    return () => clearInterval(id);
  }, [loadBootstrap]);

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    setOnline(navigator.onLine);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  const refreshBootstrap = useCallback(async () => {
    await loadBootstrap();
  }, [loadBootstrap]);

  const goto = useCallback((v: ViewId) => {
    setView(v);
  }, []);

  return (
    <ConsoleContext.Provider
      value={{
        bootstrap,
        bootstrapError,
        bootstrapLoading,
        lastSyncedAt,
        online,
        refreshBootstrap,
        view,
        setView: goto,
        ordersSearchSeed,
        setOrdersSearchSeed,
      }}
    >
      {children}
    </ConsoleContext.Provider>
  );
}
