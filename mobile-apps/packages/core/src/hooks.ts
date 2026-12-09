/**
 * React hooks for data fetching against the Printelyx API.
 *
 *  - useApi: one-shot GET with loading/error/refresh
 *  - usePaginated: offset-paginated GET with load-more
 *  - usePolling: recurring GET for real-time order/queue updates
 *  - useMutation: POST/PATCH/DELETE with pending state
 *
 * All hooks auto-discard stale responses and surface ApiError.message.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, isAuthError } from './api-client';

export interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export function useApi<T>(path: string | null, opts?: {
  intervalMs?: number;
  skip?: boolean;
}): AsyncState<T> {
  const { intervalMs, skip } = opts ?? {};
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(!skip);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!path) return;
    const my = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const result = await api.get<T>(path);
      if (my === seq.current) {
        setData(result);
        setLoading(false);
      }
    } catch (err) {
      if (my === seq.current) {
        const msg = err instanceof ApiError ? err.message : 'Something went wrong';
        setError(msg);
        setLoading(false);
        if (isAuthError(err)) {
          // AuthContext will clear the session; navigation will redirect.
        }
      }
    }
  }, [path]);

  useEffect(() => {
    if (skip) return;
    load();
  }, [load, skip]);

  useEffect(() => {
    if (!intervalMs || skip) return;
    const id = setInterval(load, intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, load, skip]);

  return { data, loading, error, refresh: load };
}

export interface PaginatedState<T> {
  items: T[];
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  hasMore: boolean;
  total: number;
  refresh: () => Promise<void>;
  loadMore: () => Promise<void>;
}

export function usePaginated<T>(
  path: string | null,
  pageSize: number,
  opts?: { skip?: boolean; intervalMs?: number },
): PaginatedState<T> {
  const { skip, intervalMs } = opts ?? {};
  const [items, setItems] = useState<T[]>([]);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(!skip);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const fetchPage = useCallback(
    async (off: number, append: boolean) => {
      if (!path) return;
      const my = ++seq.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const sep = path.includes('?') ? '&' : '?';
        const url = `${path}${sep}limit=${pageSize}&offset=${off}`;
        const result = await api.get<{ items?: T[]; orders?: T[]; pagination?: { total: number; hasNext?: boolean } } | T[]>(url);
        if (my !== seq.current) return;
        const list = Array.isArray(result)
          ? result
          : (result as { items?: T[]; orders?: T[] }).items ?? (result as { orders?: T[] }).orders ?? [];
        const meta = Array.isArray(result) ? null : (result as { pagination?: { total: number; hasNext?: boolean } }).pagination;
        if (append) {
          setItems((prev) => [...prev, ...list]);
        } else {
          setItems(list);
        }
        if (meta) {
          setTotal(meta.total);
        }
        setOffset(off + list.length);
      } catch (err) {
        if (my !== seq.current) return;
        setError(err instanceof ApiError ? err.message : 'Failed to load');
      } finally {
        if (my === seq.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [path, pageSize],
  );

  const refresh = useCallback(async () => {
    setOffset(0);
    await fetchPage(0, false);
  }, [fetchPage]);

  const loadMore = useCallback(async () => {
    await fetchPage(offset, true);
  }, [fetchPage, offset]);

  useEffect(() => {
    if (skip) return;
    refresh();
  }, [refresh, skip]);

  useEffect(() => {
    if (!intervalMs || skip) return;
    const id = setInterval(() => refresh(), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, refresh, skip]);

  const hasMore = items.length < total;
  return { items, loading, loadingMore, error, hasMore, total, refresh, loadMore };
}

export function useMutation<T, B = unknown>() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mutate = useCallback(
    async (
      method: 'POST' | 'PATCH' | 'DELETE',
      path: string,
      body?: B,
      headers?: Record<string, string>,
    ): Promise<T> => {
      setPending(true);
      setError(null);
      try {
        const result =
          method === 'POST'
            ? await api.post<T>(path, body, { headers })
            : method === 'PATCH'
              ? await api.patch<T>(path, body, { headers })
              : await api.delete<T>(path, { headers });
        setPending(false);
        return result;
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : 'Request failed';
        setError(msg);
        setPending(false);
        throw err;
      }
    },
    [],
  );

  return { mutate, pending, error, setError };
}
