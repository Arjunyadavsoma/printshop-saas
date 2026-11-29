/**
 * Resolve a presigned storage URL to a fully-qualified download URL.
 *
 * Storage adapters return EITHER an absolute URL (Supabase/R2/S3 presigned —
 * `https://...`) OR a relative path (the in-memory dev adapter —
 * `/api/v1/storage/get?...`). Concatenating `${base}${url}` unconditionally
 * produces broken URLs like `https://vercel.apphttps://r2.dev/...` on
 * production storage adapters. This helper only prepends the base for
 * relative paths.
 *
 * (Extracted from agents/jobs/pending so claim-service resolves the same way.)
 */
export function resolveDownloadUrl(presignedUrl: string, base: string): string {
  if (/^https?:\/\//i.test(presignedUrl)) return presignedUrl; // already absolute
  if (presignedUrl.startsWith('/')) return `${base}${presignedUrl}`;
  return `${base}/${presignedUrl}`;
}

/** Default presign TTL for device downloads (15 minutes, matches the pending route). */
export const DEVICE_DOWNLOAD_TTL_SECONDS = 900;
