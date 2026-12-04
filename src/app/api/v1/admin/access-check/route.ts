import { NextResponse, type NextRequest } from 'next/server';
import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * GET /api/v1/admin/access-check?key=<ADMIN_ACCESS_KEY>
 *
 * Lightweight endpoint that checks if the provided access key matches
 * the ADMIN_ACCESS_KEY env var. Returns 200 if valid, 404 if not.
 *
 * This is NOT an authentication endpoint — it only gates access to the
 * admin LOGIN PAGE (so the page shows a 404 without the key). The real
 * authentication is the email + password login (verified via env vars
 * with constant-time comparison).
 *
 * SECURITY: this is defense-in-depth (obscurity layer). The real security
 * is the admin email + password (set as Vercel secrets). Even if someone
 * finds the access key, they still can't log in without the credentials.
 *
 * Phase 0.6 fix: the previous implementation compared buffers with an
 * early `length !== length` return before `Buffer.equals()` — that leaks
 * the secret's LENGTH via response timing and `Buffer.equals` is not
 * guaranteed constant-time. Both sides are now hashed to a fixed 32-byte
 * SHA-256 digest and compared with `crypto.timingSafeEqual` (the same
 * pattern as the admin login route) — no length disclosure, no early
 * exit.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const key = req.nextUrl.searchParams.get('key');
  const adminAccessKey = process.env.ADMIN_ACCESS_KEY;

  // If no ADMIN_ACCESS_KEY env var is set, deny all access (fail-closed).
  if (!adminAccessKey) {
    return new NextResponse(null, { status: 404 });
  }

  // Constant-time comparison via fixed-length SHA-256 digests: hashing
  // both sides makes the buffers always 32 bytes regardless of input
  // length, so timingSafeEqual never throws on mismatch and no
  // length-based early return is possible.
  const digestA = createHash('sha256').update(key ?? '', 'utf8').digest();
  const digestB = createHash('sha256').update(adminAccessKey, 'utf8').digest();
  if (!timingSafeEqual(digestA, digestB)) {
    return new NextResponse(null, { status: 404 });
  }

  return NextResponse.json({ ok: true }, { status: 200 });
}
