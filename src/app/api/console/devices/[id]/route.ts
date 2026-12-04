import { db } from '@/lib/db';
import { fail, handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop, TIER_OPERATOR } from '@/lib/console/guard';
import { audit, toDeviceDTO } from '@/lib/console/service';
import { randomUUID } from 'node:crypto';
import {
  validateCommandPayload,
  type DeviceCommandType,
} from '@/lib/commands/catalogue';

export const dynamic = 'force-dynamic';

/**
 * Console device-command allowlist (POST op surface).
 *
 * The console historically exposes a deliberate SUBSET of the full catalogue
 * (03-DEVICE-ARCHITECTURE §8) — only DEVICE-scoped commands, because the
 * console's printer management lives on /api/console/printers/:id where
 * changes are field-driven (PATCH), not command-driven. Phase C extends the
 * subset with the new device-side self-management types; printer-scoped
 * types (rename_printer, set_default_printer, enable/disable_printer,
 * apply_printer_settings) are still driven through the printer PATCH route
 * so exactly one surface owns each command family.
 */
const COMMAND_ALLOWLIST = [
  // shipped core subset
  'refresh_printers',
  'diagnostics',
  'pause',
  'resume',
  // ── Phase C.1 additions (device-scoped) ──
  'restart_sync',
  'refresh_cloud_connection',
  'restart_application',
] as const;
type Op = (typeof COMMAND_ALLOWLIST)[number];

/**
 * PATCH /api/console/devices/[id] — rename / enable-disable a device.
 * Operator tier required (device state changes affect cloud gating).
 * The device is looked up scoped to the caller's shop — a cross-shop ID
 * is indistinguishable from a missing one (404, no existence leak).
 *
 * Phase C: a rename ALSO enqueues a `rename_device` DeviceCommand so the
 * companion mirrors its local label (and keeps reporting the new
 * `agentName` on heartbeats). This is the UI surface for the rename_device
 * catalogue entry — the cloud updates `name` + `agentName` at emission and
 * the command row tracks the device half of the round-trip.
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
      const data: { name?: string; isEnabled?: boolean; agentName?: string } = {};
      if (typeof body.name === 'string' && body.name.trim() !== device.name) {
        data.name = body.name.trim();
        // The label follows the shopkeeper's choice (rename_device semantics:
        // PrintAgent.agentName updates at emission; the companion mirrors it
        // when it processes the command and keeps reporting it on heartbeats).
        data.agentName = data.name;
        changes.push(`renamed to "${data.name}"`);
      }
      if (typeof body.isEnabled === 'boolean' && body.isEnabled !== device.isEnabled) {
        data.isEnabled = body.isEnabled;
        changes.push(body.isEnabled ? 'enabled' : 'disabled');
      }
      if (Object.keys(data).length === 0) {
        return ok({ device: toDeviceDTO(device), message: 'No changes.' });
      }

      // Phase C: a rename follows the device — the shopkeeper's chosen name
      // becomes the device label too (agentName), and a rename_device command
      // tells the companion to mirror it locally. Same tx: the row update and
      // the command row commit together (the pattern the printer PATCH uses).
      let renameCommand: { id: string; type: string; status: string } | null = null;
      const updated = await db.$transaction(async (tx) => {
        const row = await tx.printAgent.update({ where: { id: device.id }, data });
        if (data.name !== undefined) {
          const cmd = await tx.deviceCommand.create({
            data: {
              shopId: shop.id,
              agentId: device.id,
              commandType: 'rename_device',
              payload: JSON.stringify({ name: data.name, issuedFrom: 'console' }),
              status: 'requested',
              initiatedBy: principal.userId,
              idempotencyKey: randomUUID(),
              expiresAt: new Date(Date.now() + 10 * 60_000),
            },
          });
          renameCommand = { id: cmd.id, type: cmd.commandType, status: cmd.status };
        }
        return row;
      });

      await audit(
        shop.id,
        principal.userId,
        'device.update',
        'device',
        device.id,
        {
          device: device.name,
          changes,
          ...(renameCommand ? { viaCommand: 'rename_device' } : {}),
        },
      );
      return ok({
        device: toDeviceDTO(updated),
        command: renameCommand,
        message: renameCommand
          ? `Device ${changes.join(', ')}. A "rename_device" command is queued — the device follows when it acknowledges.`
          : `Device ${changes.join(', ')}.`,
      });
    });
  },
  { minTier: TIER_OPERATOR, rateLimit: { limit: 60, windowSeconds: 60 } },
);

/**
 * POST /api/console/devices/[id] — issue a remote command from the
 * console allowlist. The command persists immediately (status: requested)
 * and the UI displays its real lifecycle; it is never pre-claimed as executed.
 * Audit records the AUTHENTICATED actor (not a demo owner).
 *
 * Phase C: `op` alone still works for payload-less commands; new types may
 * carry `payload` (validated against the catalogue's strict per-type zod
 * schemas — restart_application REQUIRES { confirm: true } from the console's
 * confirmation dialog and is audited under the DISTINCT action
 * `device.command.restart_application_sent` so high-risk restarts are
 * greppable without parsing metadata).
 */
export const POST = withConsoleAuth<{ id: string }>(
  async (req, principal, { params }) => {
    return handle(async () => {
      const shop = await requireConsoleShop(principal);
      const { id } = await params;
      const body = (await req.json().catch(() => ({}))) as {
        op?: Op;
        payload?: Record<string, unknown>;
      };
      if (!body.op || !COMMAND_ALLOWLIST.includes(body.op)) {
        return fail(`op must be one of: ${COMMAND_ALLOWLIST.join(', ')}`);
      }
      const device = await db.printAgent.findFirst({ where: { id, shopId: shop.id } });
      if (!device) return fail('Device not found', 404, 'NOT_FOUND');

      // Phase C: per-type payload validation (catalogue). Payload-less ops
      // send `{ issuedFrom: 'console' }` exactly as before; Phase C ops with
      // a schema persist the validated payload (e.g. restart_application's
      // confirm flag) + the console marker.
      let wirePayload: Record<string, unknown>;
      try {
        const parsed = validateCommandPayload(
          body.op as DeviceCommandType,
          body.payload,
        );
        wirePayload = parsed
          ? { ...parsed, issuedFrom: 'console' }
          : { issuedFrom: 'console' };
      } catch (err) {
        return fail(err instanceof Error ? err.message : 'Invalid command payload');
      }

      const cmd = await db.deviceCommand.create({
        data: {
          shopId: shop.id,
          agentId: device.id,
          commandType: body.op,
          payload: JSON.stringify(wirePayload),
          status: 'requested',
          initiatedBy: principal.userId,
          idempotencyKey: randomUUID(),
          expiresAt: new Date(Date.now() + 10 * 60_000),
        },
      });
      await audit(
        shop.id,
        principal.userId,
        body.op === 'restart_application'
          ? 'device.command.restart_application_sent'
          : 'device.command',
        'device_command',
        cmd.id,
        { type: body.op, agent: device.name },
      );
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
