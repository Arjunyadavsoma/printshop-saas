import { z } from 'zod';
import { withAuth, withRateLimit } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { ValidationError, NotFoundError, AppError } from '@platform/core/errors';

/**
 * POST /api/v1/shops/me/payment-credentials/test
 *
 * Live connection test for a provider's SAVED credentials (the client's
 * "Test connection" button previously pointed at this path while no route
 * existed — it always 404-ed).
 *
 *   - razorpay: REAL API probe — GET https://api.razorpay.com/v1/payments?count=1
 *     with Basic auth from the decrypted keyId/keySecret, latency measured.
 *     200 → ok:true; 401/403 → ok:false with Razorpay's own message.
 *   - phonepe / paytm: a live probe requires partner endpoints that can
 *     move money, so the route answers honestly with 422 instead of
 *     pretending. Saved credentials were schema-validated on save.
 *
 * SECURITY:
 *   - Owner-only, rate-limited (the probe leaves our network).
 *   - Decrypted secrets never leave this handler and are never logged.
 */

const TestSchema = z.object({
  provider: z.enum(['phonepe', 'paytm', 'razorpay']),
});

export const POST = withRateLimit(
  'pay-creds-test',
  10,
  60,
  withAuth(async (req, _ctx, principal) => {
    const body = TestSchema.parse(await req.json());
    const shop = await repos.shops.getByOwner(principal.userId);

    const creds = shop.paymentCredentials as Record<string, unknown>;
    const providerCreds = creds[body.provider] as Record<string, unknown> | undefined;
    if (!providerCreds) {
      throw new NotFoundError(
        `No saved ${body.provider} credentials to test. Save credentials first.`,
      );
    }

    if (body.provider !== 'razorpay') {
      throw new AppError(
        `A live connection test for ${body.provider} isn't available yet — it would call partner endpoints that can move money. Your saved credentials were validated when you saved them.`,
        'TEST_NOT_SUPPORTED',
        422,
      );
    }

    const keyId = providerCreds.keyId as string | undefined;
    const keySecret = providerCreds.keySecret as string | undefined;
    if (!keyId || !keySecret) {
      throw new ValidationError(
        'The saved Razorpay credentials are incomplete (missing key id or secret). Re-save them and try again.',
      );
    }

    // Real probe — Razorpay's payments list is the cheapest authenticated
    // call (count=1). Basic auth, 8s timeout, latency measured.
    const started = Date.now();
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const res = await fetch('https://api.razorpay.com/v1/payments?count=1', {
        headers: {
          Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
        },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      const latencyMs = Date.now() - started;

      if (res.status === 200) {
        await repos.audit.log({
          shopId: shop.id,
          userId: principal.userId,
          action: 'payment.provider.tested',
          entityType: 'shop',
          entityId: shop.id,
          // No credential values — the action + provider only.
          metadata: { provider: body.provider, result: 'ok', latencyMs },
        });
        return ok({ ok: true, latencyMs, provider: body.provider });
      }

      // 401/403 → Razorpay rejected the keys; surface their message.
      const errBody = (await res.json().catch(() => null)) as {
        error?: { description?: string };
      } | null;
      const message =
        errBody?.error?.description ??
        (res.status === 401 || res.status === 403
          ? 'Razorpay rejected these keys — check the key id and secret, and that this key pair is active.'
          : `Razorpay answered HTTP ${res.status}.`);
      return ok({ ok: false, latencyMs, error: message, provider: body.provider });
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'AbortError'
          ? 'The request to Razorpay timed out after 8 seconds — check your network and try again.'
          : 'Could not reach Razorpay — check your network and try again.';
      return ok({ ok: false, latencyMs: Date.now() - started, error: message, provider: body.provider });
    }
  }, ['owner']),
);
