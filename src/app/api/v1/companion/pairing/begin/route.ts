import { createHash, randomBytes } from 'node:crypto';
import { withAuth, withRateLimit } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';
import { requireQuota } from '@/lib/subscriptions/quota-gate';

/**
 * POST /api/v1/companion/pairing/begin — shopkeeper-authed.
 *
 * Mints a single-use, short-lived pairing ticket that the PrintEXE companion
 * app exchanges (via /api/v1/companion/pair) for a long-lived device token.
 *
 * Security model:
 *   - The plaintext ticket is returned ONCE to the authenticated shopkeeper
 *     (never stored). Only its SHA-256 hash is persisted.
 *   - The ticket lives for 5 minutes and can be consumed exactly once.
 *   - Rate-limited to 5 requests/minute per source IP to prevent ticket spam.
 *
 * The shopkeeper hands the ticket to the companion either by clicking a
 * `printelyx://pair?ticket=...&shop=...` deep link or by pasting the ticket
 * into the companion's pairing UI.
 */
export const POST = withRateLimit(
  'pairing-begin',
  5,
  60,
  withAuth(async (req, _ctx, principal) => {
    const shop = await repos.shops.getByOwner(principal.userId);

    // Phase H: numeric maxDevices quota (plan-driven) — the same gate as
    // /agents/register, so ticket minting and direct registration enforce
    // ONE number. A free-tier shop may pair exactly one Windows device
    // (legacy fallback maxDevices=1); the first device is always allowed
    // (never lock a shop out of the product entirely). Enforced here
    // (ticket creation) so the error surfaces in the Add Device dialog,
    // before any device-side action. Denial = 402 QUOTA_EXCEEDED with the
    // upsell payload (error.details), same as register.
    const shopDevices = await repos.printAgents.listByShop(shop.id);
    const enabledDeviceCount = shopDevices.filter((d) => d.isEnabled !== false).length;
    await requireQuota(shop.id, 'maxDevices', enabledDeviceCount);

    // 32 random bytes → 64-char hex string. Cryptographically random.
    const ticket = randomBytes(32).toString('hex');
    // Store ONLY the SHA-256 hash — the plaintext ticket is returned to the
    // caller exactly once and never persisted.
    const ticketHash = createHash('sha256').update(ticket).digest('hex');

    const now = Date.now();
    const expiresAt = new Date(now + 5 * 60 * 1000); // 5 minutes

    await getContainer().db.insert('pairingTicket', {
      id: crypto.randomUUID(),
      shopId: shop.id,
      agentId: null, // linked when the companion consumes the ticket
      createdByUserId: principal.userId,
      ticketHash,
      status: 'active', // active | consumed | expired | revoked
      expiresAt,
      consumedAt: null,
      createdAt: new Date(),
      deviceName: null,
      deviceMetadata: null,
    });

    // Best-effort audit — pairing ticket issued. Never log the ticket value.
    await repos.audit.log({
      shopId: shop.id,
      userId: principal.userId,
      action: 'pairing.ticket.issued',
      entityType: 'PairingTicket',
      entityId: ticketHash.slice(0, 12), // opaque, non-reversible prefix
      metadata: { expiresAt: expiresAt.toISOString(), shopId: shop.id },
      ip: req.headers.get('x-forwarded-for') ?? null,
    });

    // The deep-link scheme is `printelyx://` — the SAME scheme the Windows
    // companion registers in HKCU\Software\Classes (see DeepLink.cs). Using a
    // scheme that matches the app name (not the legacy `printshop://`) means
    // clicking the link on the shop PC actually launches the companion instead
    // of being silently dropped by the OS. The companion extracts the
    // `ticket` query param and exchanges it for a device token via
    // POST /api/v1/companion/pair.
    return ok({
      ticket,
      pairingUrl: `printelyx://pair?ticket=${ticket}&shop=${shop.id}`,
      expiresAt: expiresAt.toISOString(),
      shopId: shop.id,
    });
  }, ['owner', 'staff']),
);
