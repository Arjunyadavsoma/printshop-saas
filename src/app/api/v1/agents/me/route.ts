import { withDeviceAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';

/** Presence tiers derived from lastSeenAt against the SERVER clock
 *  (docs/engineering presence model — never the device's clock). */
function presenceTier(lastSeenAt: Date | null): 'fresh' | 'stale' | 'offline' {
  if (!lastSeenAt) return 'offline';
  const ageMs = Date.now() - lastSeenAt.getTime();
  if (ageMs < 45_000) return 'fresh';
  if (ageMs < 5 * 60_000) return 'stale';
  return 'offline';
}

/**
 * GET /api/v1/agents/me — device-token-authed. The current-device status
 * endpoint of the device-linking program (docs/device-linking/API-CONTRACTS.md §3).
 *
 * Called by PrintEXE:
 *   - immediately after linking (validates the freshly-issued credential —
 *     "validate the new device identity against the backend");
 *   - at every startup (resolve Linked / DeviceRejected / DeviceDisabled);
 *   - by the Device Link page's "Refresh connection" action;
 *   - as the reliable revocation self-discovery path when Socket.IO is
 *     down (a deleted row answers 401 DEVICE_TOKEN_INVALID here).
 *
 * Response is NON-SECRET ONLY: no token hashes, no pepper, no other shop's
 * data (tenant scoping comes from the token-hash lookup itself — the caller
 * can only ever see the row its own credential resolves to).
 */
export const GET = withDeviceAuth(async (_req, _ctx, { agent, shopId }) => {
  const shop = await repos.shops.findById(shopId);
  return ok({
    agentId: agent.id,
    name: agent.name,
    kind: agent.kind ?? 'PC',
    machineId: agent.machineId ?? null,
    shopId,
    shopName: shop?.name ?? null,
    isEnabled: agent.isEnabled !== false,
    presence: presenceTier(agent.lastSeenAt),
    lastSeenAt: agent.lastSeenAt?.toISOString() ?? null,
    registeredAt: agent.createdAt?.toISOString() ?? null,
    appVersion: agent.appVersion ?? agent.version ?? null,
    os: agent.os ?? null,
    platform: agent.platform ?? null,
    serverTime: new Date().toISOString(),
  });
});
