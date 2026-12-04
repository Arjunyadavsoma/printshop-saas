import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { withAuth, withRateLimit } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import {
  requireQuota,
  resolveQuotaLimit,
  quotaExceededPayload,
} from '@/lib/subscriptions/quota-gate';
import { hashDeviceToken } from '@/lib/api/device-token';
import { AppError, QuotaExceededError } from '@platform/core/errors';

const RegisterSchema = z.object({
  name: z.string().min(1).max(120),
  os: z.string().max(40).optional(),
  version: z.string().max(40).optional(),
  printerName: z.string().max(200).optional(),
  // ── Mobile executor / queue v2 (additive; old clients ignore these) ──
  /** 'PC' (PrintEXE companion) or 'MOBILE' (Printelyx Android/iOS app).
   *  Defaults to 'PC' for clients that don't send it (legacy PrintEXE). */
  kind: z.enum(['PC', 'MOBILE']).default('PC'),
  /** android | ios | windows | linux | … */
  platform: z.string().max(40).optional(),
  /** App version reported by the agent (e.g. '1.4.2'). */
  appVersion: z.string().max(40).optional(),
  /** JSON array of capability strings: ['queue.v2','ipp.lan']. Validated
   *  as a string (the column stores text); the route stringifies the
   *  parsed array so callers may send either a JSON array or a string. */
  capabilities: z.union([z.array(z.string().max(60)).max(50), z.string().max(2048)]).optional(),
  /** Human-readable name set by the device owner: "Ana's phone". */
  agentName: z.string().max(120).optional(),
  // ── Device linking (Phase 2, additive) ──
  /** Stable client-generated GUID identifying the physical machine
   *  (PrintEXE mints it once, DPAPI-persisted, sends it on every link).
   *  NON-SECRET: a dedupe/re-link hint only — the token remains the sole
   *  credential. Old clients that don't send it skip machine dedupe. */
  machineId: z.string().min(8).max(64).optional(),
});

/**
 * POST /api/v1/agents/register — shop-owner-authed. Mints a device token for
 * a new print-agent daemon. The plaintext token is returned ONCE (only the
 * SHA-256 hash is stored).
 *
 * Device-linking flow (Phase 2 hardening, docs/device-linking/API-CONTRACTS.md §2):
 * this is the endpoint behind PrintEXE's explicit "Link this device" action.
 * The shopkeeper signs into PrintEXE with their account email/password; the
 * app calls this route with the account JWT and receives the device token
 * over TLS — the token is never displayed or copy-pasted.
 *
 * Server contract (in order):
 *   1. withAuth verifies the account session; the shop is resolved
 *      SERVER-SIDE from the session (client-supplied shop identity is
 *      never trusted).
 *   2. machineId dedupe: an ENABLED row for the same (shopId, machineId)
 *      answers 409 DEVICE_ALREADY_LINKED (with the existing row in
 *      error.details) instead of silently minting a second row for the
 *      same PC. Re-linking is the client's explicit, confirmed action
 *      (revoke old row → register).
 *   3. Entitlement (Phase H): numeric maxDevices quota — first device
 *      always allowed, N+1 blocked with 402 QUOTA_EXCEEDED + the renewal
 *      route — pre-check plus post-insert reconciliation (TOCTOU
 *      backstop). The machineId dedupe above is the re-link exemption.
 *   4. Token: 32-byte CSPRNG hex; only the v2 HMAC hash is stored.
 *   5. Audit: device.registered on success (never token material).
 *
 * Rate-limited per source IP (MeshCentral/RustDesk registration hygiene:
 * a shopkeeper links rarely; storms are a bug, not a feature).
 */
export const POST = withRateLimit('agent-register', 10, 3600, async (req, ctx) =>
  withAuth(async (authReq, _authCtx, principal) => {
    const body = RegisterSchema.parse(await authReq.json());
    const shop = await repos.shops.getByOwner(principal.userId);

    // ── Device linking Phase 2: machine dedupe BEFORE any write ──
    // The same physical PC re-running "Link this device" must not
    // accumulate rows. A DISABLED row does not block a fresh registration
    // (the slot may have been freed deliberately) — only ENABLED rows
    // answer 409. Absent machineId (legacy client) skips this check.
    //
    // Phase H: the dedupe ABOVE is also the machineId RE-LINK QUOTA
    // EXEMPTION — an existing machine whose ENABLED row is found here
    // answers 409 DEVICE_ALREADY_LINKED and never reaches the quota gate
    // below, so a re-linking PC can never be blocked by a device-count
    // quota (the shopkeeper is told to use "Re-link this device", not to
    // upgrade). A DISABLED row re-registering is a deliberate slot
    // refill and legitimately counts against the quota.
    if (body.machineId) {
      const existing = await repos.printAgents.findEnabledByShopAndMachineId(shop.id, body.machineId);
      if (existing) {
        throw new AppError(
          'This computer is already linked to this shop. Use "Re-link this device" to replace the existing link.',
          'DEVICE_ALREADY_LINKED',
          409,
          {
            existingAgentId: existing.id,
            existingName: existing.name,
            lastSeenAt: existing.lastSeenAt?.toISOString() ?? null,
          },
        );
      }
    }

    // ── Phase H: numeric maxDevices quota (plan-driven) ──
    // Replaces the boolean multi_device gate (first device free, feature
    // for more). The quota surface carries the SAME legacy semantics —
    // legacy fallback: maxDevices 1 without multi_device, null with it;
    // seeded catalogue: 1/2/10/100 — so current plans behave identically,
    // and an admin-published quota is now enforced as a NUMBER. Denial is
    // 402 QUOTA_EXCEEDED with the structured upsell payload (quota, limit,
    // current, planKey, effectiveTier, renewal route) in error.details so
    // PrintEXE can render the renewal route from the existing error
    // channel (no client work needed for the code itself).
    const shopDevices = await repos.printAgents.listByShop(shop.id);
    const enabledDeviceCount = shopDevices.filter((d) => d.isEnabled !== false).length;
    await requireQuota(shop.id, 'maxDevices', enabledDeviceCount);

    // 256-bit CSPRNG token (Phase 2 §5: >= 256 bits of cryptographically
    // secure randomness). The old uuid-uuid format (~244 bits) remains valid
    // for existing tokens because verification is hash-based, not format-based.
    const token = randomBytes(32).toString('hex');
    const tokenHash = hashDeviceToken(token);
    const capabilitiesStr = Array.isArray(body.capabilities)
      ? JSON.stringify(body.capabilities)
      : (body.capabilities ?? '[]');
    const agent = await repos.printAgents.create({
      shopId: shop.id,
      name: body.name,
      tokenHash,
      kind: body.kind,
      platform: body.platform ?? null,
      appVersion: body.appVersion ?? null,
      capabilities: capabilitiesStr,
      agentName: body.agentName ?? null,
      machineId: body.machineId ?? null,
    });

    // Persist the legacy os/version/printerName fields (kept as a separate
    // update for parity with the pre-v2 flow — old clients set these via
    // heartbeat after register; new clients can send them in the register
    // body directly via the optional fields above).
    await repos.printAgents.update(agent.id, {
      os: body.os ?? null,
      version: body.version ?? null,
      printerName: body.printerName ?? null,
    });

    // Phase 5 fix / Phase H: post-insert reconciliation, now against the
    // NUMERIC quota. The pre-check above is TOCTOU-racy: two concurrent
    // registrations by the same owner can both read enabledDeviceCount = 0
    // and both pass. After inserting, re-count; if the quota is now
    // exceeded, disable the device THIS request created (the other one,
    // already enabled first, keeps working — never-brick: existing devices
    // are never the ones disabled) and reject — no over-limit device
    // exists. Denial carries the same 402 QUOTA_EXCEEDED payload as the
    // pre-check (current = the surviving enabled count).
    // (machineId dedupe has the same race window — two concurrent links from
    // one PC — but the reconciliation below is deliberately NOT extended to
    // delete the duplicate row: the second row is disabled by this same
    // reconciliation on a one-device plan, and on multi-device plans a
    // duplicate disabled-then-enabled row is a visible, revocable artifact
    // the shopkeeper can clean up from the dashboard — never silent data
    // deletion by a background path.)
    const afterInsert = await repos.printAgents.listByShop(shop.id);
    const enabledAfter = afterInsert.filter((d) => d.isEnabled !== false).length;
    const deviceQuota = await resolveQuotaLimit(shop.id, 'maxDevices');
    if (deviceQuota.limit !== null && enabledAfter > deviceQuota.limit) {
      await repos.printAgents.update(agent.id, { isEnabled: false, isOnline: false });
      await repos.audit.log({
        shopId: shop.id,
        userId: principal.userId,
        action: 'device.limit_disabled',
        entityType: 'PrintAgent',
        entityId: agent.id,
        metadata: { deviceName: body.name, reason: `maxDevices quota (${deviceQuota.limit}) exceeded by concurrent registration` },
        ip: authReq.headers.get('x-forwarded-for') ?? null,
      });
      throw new QuotaExceededError(
        `QUOTA_EXCEEDED: maxDevices — a device was disabled because your plan allows up to ${deviceQuota.limit} connected devices. Renew or upgrade your subscription to connect more.`,
        // Spread into a plain literal so the payload satisfies AppError's
        // Record<string, unknown> context (interfaces carry no index
        // signature) and serializes via error.details unchanged.
        { ...quotaExceededPayload(deviceQuota, enabledAfter - 1) },
      );
    }

    // Device linking Phase 2: success audit event (previously only failures
    // were audited). Metadata is non-secret: device name, machine identity,
    // kind. NEVER the token or its hash.
    await repos.audit.log({
      shopId: shop.id,
      userId: principal.userId,
      action: 'device.registered',
      entityType: 'PrintAgent',
      entityId: agent.id,
      metadata: {
        deviceName: body.name,
        machineId: body.machineId ?? null,
        kind: body.kind,
        platform: body.platform ?? null,
        appVersion: body.appVersion ?? null,
      },
      ip: authReq.headers.get('x-forwarded-for') ?? null,
    });

    return ok({
      agentId: agent.id,
      deviceToken: token, // returned ONCE — the hash is stored, not the plaintext
      shopId: shop.id,
      shopName: shop.name,
      kind: body.kind,
      warning: 'Save this token — it is shown only once.',
    });
  })(req, ctx),
);
