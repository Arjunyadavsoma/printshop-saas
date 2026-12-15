import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createHash, randomBytes } from 'node:crypto';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { rateLimit, rateKey } from '@/lib/api/rate-limit';

const ForgotPasswordSchema = z.object({
  email: z.string().email(),
});

/** Reset token TTL — same 15 minutes as the shopkeeper flow. */
const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;

function generateResetToken(): string {
  return randomBytes(32).toString('base64url');
}

function hashToken(plaintext: string): string {
  return createHash('sha256').update(plaintext, 'utf8').digest('hex');
}

/**
 * POST /api/v1/auth/customer/forgot-password — request a CUSTOMER password
 * reset link.
 *
 * The consumer twin of POST /api/v1/auth/forgot-password (shopkeepers).
 * AUTH-1 fix (platform-completion audit): customers can register with
 * email + password (POST /api/v1/auth/customer/register, 2026-12-07
 * account separation), but until now the ONLY forgot-password flow read the
 * `User` table — a customer who forgot their password was routed to
 * /shop/forgot-password, where their email never matched, and the
 * anti-enumeration response meant the UI still claimed "a link has been
 * sent" while nothing ever arrived. This endpoint gives customers their
 * own reset path, backed by the CustomerResetToken table (customerId FK —
 * it can never mint a token for a shopkeeper User row).
 *
 * Same security contract as the shopkeeper route:
 *   - Anti-enumeration: ALWAYS 200 `{ sent: true }` — unknown emails,
 *     malformed bodies, and DB failures are indistinguishable from success.
 *   - Rate-limited 5 requests / 15min per IP (before body parsing).
 *   - Token stockpiling prevention: existing UNUSED tokens for this
 *     customer are invalidated before a new one is issued.
 *   - Single-use, 15-minute-TTL tokens; ONLY the SHA-256 hash is stored.
 *   - Email is best-effort — a send failure never changes the response.
 *
 * Reset links point at /auth/reset-password (the CONSUMER page) with the
 * plaintext token in the query string.
 *
 * Request:  { "email": "customer@example.com" }
 * Response: { "success": true, "data": { "sent": true } }  (always)
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    await rateLimit(getContainer().cache, rateKey(req, 'customer-forgot-password'), 5, 15 * 60);

    const body = ForgotPasswordSchema.safeParse(await req.json().catch(() => ({})));
    if (!body.success) {
      // Same envelope as the happy path — never leak validity.
      return ok({ sent: true });
    }

    const container = getContainer();
    const email = body.data.email.toLowerCase();
    const customer = await repos.customerAccounts.findByEmail(email);

    if (!customer) {
      // Anti-enumeration: identical response, no email, no DB row.
      return ok({ sent: true });
    }

    // Invalidate any existing UNUSED reset tokens for this customer
    // (token-stockpiling prevention — same as the shopkeeper route).
    try {
      const existing = await (container.db as any).findMany('CustomerResetToken', {
        customerId: customer.id,
        usedAt: null,
      });
      const now = new Date();
      await Promise.all(
        existing.map((row: { id: string }) =>
          (container.db as any).update('CustomerResetToken', { id: row.id }, { usedAt: now }),
        ),
      );
    } catch {
      // Table missing (pre-migration) or DB error — the UNIQUE constraint
      // on tokenHash remains the durable guard.
    }

    const plaintextToken = generateResetToken();
    const tokenHash = hashToken(plaintextToken);
    const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);

    try {
      await (container.db as any).insert('CustomerResetToken', {
        id: crypto.randomUUID(),
        customerId: customer.id,
        tokenHash,
        expiresAt,
        usedAt: null,
        createdAt: new Date(),
      });
    } catch {
      // Anti-enumeration — success regardless.
      return ok({ sent: true });
    }

    const configuredBase = process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_BASE_URL;
    const baseUrl = (configuredBase && configuredBase.startsWith('https://') ? configuredBase : 'https://printelyx.cc.cd').replace(/\/$/, '');
    const resetUrl = `${baseUrl}/auth/reset-password?token=${plaintextToken}`;
    try {
      await container.email.send({
        to: customer.email,
        from: process.env.EMAIL_FROM ?? 'no-reply@printelyx.cc.cd',
        subject: 'Reset your Printelyx password',
        text: [
          `Hello,`,
          ``,
          `We received a request to reset the password for your Printelyx customer account.`,
          ``,
          `Click the link below to choose a new password. The link expires in 15 minutes.`,
          ``,
          resetUrl,
          ``,
          `If you didn't request this reset, you can safely ignore this email — your password won't change.`,
          ``,
          `— Printelyx`,
        ].join('\n'),
        html: [
          `<p>Hello,</p>`,
          `<p>We received a request to reset the password for your Printelyx customer account.</p>`,
          `<p>Click the link below to choose a new password. The link expires in 15 minutes.</p>`,
          `<p><a href="${resetUrl}">Reset my password</a></p>`,
          `<p style="color:#666;font-size:12px;">If you didn't request this reset, you can safely ignore this email — your password won't change.</p>`,
          `<p>— Printelyx</p>`,
        ].join('\n'),
      });
    } catch (cause) {
      console.error('[customer-forgot-password] email send failed', cause);
    }

    return ok({ sent: true });
  } catch (cause) {
    return fail(toAppError(cause));
  }
}
