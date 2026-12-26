'use client';

/**
 * Legacy import path for the Task 3 net layer. The canonical implementation
 * of `apiFetch` (in-flight dedupe, TTL cache + stale-while-revalidate,
 * retry with exponential backoff/jitter, AbortSignal.timeout) now lives in
 * `./api-client`; this module re-exports it unchanged so the earlier
 * `@/lib/net/client-fetch` import sites keep working. New code should
 * import from `@/lib/net/api-client`.
 */

export {
  apiFetch,
  clearApiCache,
} from './api-client';
export type {
  ApiFetchInit,
  ApiFetchResponse,
} from './api-client';
