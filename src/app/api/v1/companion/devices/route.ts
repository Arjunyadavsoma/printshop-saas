import { withDeviceAuth } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';

/**
 * GET /api/v1/companion/devices — device-token-authed (READ-ONLY).
 *
 * The Windows companion's Devices view: a paired PC authenticates as a
 * DEVICE and gets a read-only list of ITS OWN shop's devices (PrintEXE
 * companions) — name, online/enabled state, last-seen, version. Same trust
 * domain (one shop), so sibling-device identity is visible; NO token
 * material, hashes or credentials are ever included.
 *
 * Operations on OTHER devices are shopkeeper-session actions (web
 * dashboard). This surface is read-only so an unattended paired PC can
 * never mutate sibling-device state; the Devices view marks the current
 * device and offers only self-directed actions (reconnect, sync now).
 *
 * Follows the companion/shop-snapshot pattern (Universal Print model): the
 * response mirrors the wire shape of GET /shops/me/devices.
 */
interface PrintAgentRow {
  id: string;
  shopId: string;
  name: string;
  lastSeenAt: Date | null;
  isOnline: boolean;
  isEnabled: boolean;
  version: string | null;
  appVersion: string | null;
  createdAt: Date;
}

export const GET = withDeviceAuth(async (_req, _ctx, { shopId }) => {
  const rows = await getContainer().db.findMany<PrintAgentRow>(
    'printAgent',
    { shopId },
    { order: ['createdAt', 'asc'] },
  );

  const devices = rows.map((r) => ({
    id: r.id,
    name: r.name,
    isOnline: r.isOnline,
    isEnabled: r.isEnabled,
    // ADR-8 grace window — same semantics as /shops/me/devices.
    connectedToControl:
      r.lastSeenAt !== null && Date.now() - r.lastSeenAt.getTime() < 45_000,
    lastSeenAt: r.lastSeenAt ? r.lastSeenAt.toISOString() : null,
    version: r.appVersion ?? r.version,
    createdAt: r.createdAt.toISOString(),
  }));

  return ok({ devices });
});
