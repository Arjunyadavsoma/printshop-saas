import { db } from '@/lib/db';
import { fail, handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop, TIER_OPERATOR } from '@/lib/console/guard';
import { audit, toDeviceDTO } from '@/lib/console/service';
import { randomUUID } from 'node:crypto';

export const dynamic = 'force-dynamic';

const COMMAND_ALLOWLIST = ['refresh_printers', 'diagnostics', 'pause', 'resume'] as const;
type Op = (typeof COMMAND_ALLOWLIST)[number];

/**
 * PATCH /api/console/devices/[id] — rename / enable-disable a device.
 * Operator tier required (device state changes affect cloud gating).
 * The device is looked up scoped to the caller's shop — a cross-shop ID
 * is indistinguishable from a missing one (404, no existence leak).
 */
export const PATCH = withConsoleAuth<{ id: string }>(
  async (req, principal, { params }) => {
    return handle(async () => {
      const shop = await requireConsoleShop(principal);
      const { id } = await params;
      const body = (await req.json().catch(() => ({}))) as { name?: string; isEnabled?: boolean };
      if (body.name !== undefined && (body.name.trim().length < 2 || body.name.trim().length > 60)) {
        return fail('Device name must be 2–60 characters');
      }
      const device = await db.printAgent.findFirst({ where: { id, shopId: shop.id } });
      if (!device) return fail('Device not found', 404, 'NOT_FOUND');

      const changes: string[] = [];
      const data: { name?: string; isEnabled?: boolean } = {};
      if (typeof body.name === 'string' && body.name.trim() !== device.name) {
        data.name = body.name.trim();
        changes.push(`renamed to "${data.name}"`);
      }
      if (typeof body.isEnabled === 'boolean' && body.isEnabled !== device.isEnabled) {
        data.isEnabled = body.isEnabled;
        changes.push(body.isEnabled ? 'enabled' : 'disabled');
      }
      if (Object.keys(data).length === 0) {
        return ok({ device: toDeviceDTO(device), message: 'No changes.' });
      }
      const updated = await db.printAgent.update({ where: { id: device.id }, data });
      await audit(shop.id, principal.userId, 'device.update', 'device', device.id, { device: device.name, changes });
      return ok({ device: toDeviceDTO(updated), message: `Device ${changes.join(', ')}.` });
    });
  },
  { minTier: TIER_OPERATOR, rateLimit: { limit: 60, windowSeconds: 60 } },
);

/**
 * POST /api/console/devices/[id] — issue a remote command from the
 * allowlist. The command persists immediately (status: requested) and the
 * UI displays its real lifecycle; it is never pre-claimed as executed.
 * Audit records the AUTHENTICATED actor (not a demo owner).
 */
export const POST = withConsoleAuth<{ id: string }>(
  async (req, principal, { params }) => {
    return handle(async () => {
      const shop = await requireConsoleShop(principal);
      const { id } = await params;
      const body = (await req.json().catch(() => ({}))) as { op?: Op };
      if (!body.op || !COMMAND_ALLOWLIST.includes(body.op)) {
        return fail(`op must be one of: ${COMMAND_ALLOWLIST.join(', ')}`);
      }
      const device = await db.printAgent.findFirst({ where: { id, shopId: shop.id } });
      if (!device) return fail('Device not found', 404, 'NOT_FOUND');

      const cmd = await db.deviceCommand.create({
        data: {
          shopId: shop.id,
          agentId: device.id,
          commandType: body.op,
          payload: JSON.stringify({ issuedFrom: 'console' }),
          status: 'requested',
          initiatedBy: principal.userId,
          idempotencyKey: randomUUID(),
          expiresAt: new Date(Date.now() + 10 * 60_000),
        },
      });
      await audit(shop.id, principal.userId, 'device.command', 'device_command', cmd.id, {
        type: body.op,
        agent: device.name,
      });
      return ok({
        command: { id: cmd.id, type: cmd.commandType, status: cmd.status },
        message: device.isOnline
          ? `${body.op} sent to ${device.name} — awaiting acknowledgement.`
          : `${body.op} queued for ${device.name}. The device is offline; it will run the command when it reconnects.`,
      });
    });
  },
  { minTier: TIER_OPERATOR, rateLimit: { limit: 60, windowSeconds: 60 } },
);
