import { randomBytes } from 'node:crypto';
import { withAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';
import { hashDeviceToken } from '@/lib/api/device-token';
import { NotFoundError } from '@platform/core/errors';
import { shopChannel } from '@platform/core/interfaces';

/**
 * POST /api/v1/shops/me/devices/:deviceId/rotate-token — owner only.
 *
 * Shopkeeper-initiated device-token rotation. Use when a device's credential
 * is suspected compromised (lost PC, leaked token) but the device should NOT
 * be fully revoked (DELETE) — e.g. the shopkeeper wants to keep the device's
 * audit history and queued jobs, just invalidate the old credential.
 *
 * Behaviour:
 *   - Mints a fresh 256-bit CSPRNG device token (same strength as /register).
 *   - The OLD tokenHash moves to `prevTokenHash` with `tokenRotatedAt = now`,
 *     so the existing 10-minute read-only grace window applies: an in-flight
 *     device request that authenticated with the old token can still finish
 *     read-only work (heartbeat, pending jobs poll) but CANNOT mutate job
 *     state — `PREVIOUS_CREDENTIAL_ALLOWED` in with-auth.ts enforces this.
 *     This prevents locking out a device mid-print while still neutering a
 *     leaked old token's ability to advance state.
 *   - The plaintext new token is returned ONCE (never stored, never logged).
 *   - The device's socket is KICKED (`device.token_rotated` realtime event)
 *     so it must re-authenticate with the new token.
 *   - Audit-logged with the rotation reason (never the token value).
 *
 * For IMMEDIATE full revocation (device lost/stolen, jobs should be requeued),
 * use DELETE /api/v1/shops/me/devices/:deviceId instead.
 *
 * Tenant isolation: a device not belonging to the caller's shop is reported
 * as 404 (not 403) to avoid leaking the existence of other tenants' devices.
 */
export const POST = withAuth(async (req, ctx, principal) => {
  if (!principal.shopId) throw new NotFoundError('Device not found in your shop.');
  const { deviceId } = await ctx.params;
  const shopId = principal.shopId;

  // Tenant-scoped resolution — 404 for cross-tenant.
  const device = await repos.printAgents.findByIdAndShop(deviceId, shopId);
  if (!device) throw new NotFoundError('Device not found in your shop.');

  const reason = (await req.json().catch(() => ({}))).reason;
  const reasonText =
    typeof reason === 'string' && reason.length > 0 && reason.length <= 200
      ? reason.slice(0, 200)
      : 'shopkeeper-initiated rotation';

  // Mint the new credential.
  const newToken = randomBytes(32).toString('hex');
  const newHash = hashDeviceToken(newToken);
  const now = new Date();

  // Old hash → prevTokenHash. CL-033 fix: the rotation is stamped with
  // tokenRotationSource='owner' so the rotate ROUTE refuses the previous
  // credential any rotation power for the rest of the overlap window —
  // a leaked old token can read state (heartbeat/poll) for 10 minutes
  // but can NOT mint a fresh current token and take over the device.
  // The new hash becomes the authoritative credential.
  await repos.printAgents.update(deviceId, {
    tokenHash: newHash,
    prevTokenHash: device.tokenHash,
    tokenRotatedAt: now,
    tokenRotationSource: 'owner',
    updatedAt: now,
  });

  // Audit — never log token values, only hashes are already stored.
  await repos.audit.log({
    shopId,
    userId: principal.userId,
    action: 'device.token_rotate',
    entityType: 'PrintAgent',
    entityId: deviceId,
    metadata: {
      deviceName: device.name,
      reason: reasonText,
      // No token values — only a boolean that a rotation occurred.
      rotatedAt: now.toISOString(),
    },
    ip: req.headers.get('x-forwarded-for') ?? null,
  });

  // Kick the device's socket so it must re-authenticate with the new token.
  // The relay's server-side kick list + the device.disabled-equivalent event
  // force a re-auth on the next heartbeat/poll.
  void getContainer().realtime
    .publish(shopChannel(shopId), 'device.token_rotated', {
      agentId: deviceId,
      deviceName: device.name,
      reason: reasonText,
      rotatedAt: now.toISOString(),
    })
    .catch(() => {
      /* best-effort — REST polling also surfaces the new token requirement
         via 401 on the next state-mutating call */
    });

  return ok({
    id: deviceId,
    name: device.name,
    deviceToken: newToken, // returned ONCE — only the hash is stored
    warning:
      'Save this token — it is shown only once. The old token can still read state for 10 minutes but can neither mutate job state nor rotate itself — re-pair the device with this new token.',
    rotatedAt: now.toISOString(),
  });
}, ['owner']);
