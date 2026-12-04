import { db } from '@/lib/db';
import { fail, handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop, TIER_OPERATOR } from '@/lib/console/guard';
import { audit, toPrinterDTO } from '@/lib/console/service';
import { randomUUID } from 'node:crypto';
import {
  validateCommandPayload,
  emitPrinterConfigChanged,
} from '@/lib/commands/catalogue';

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/console/printers/[id] (operator tier)
 * Cloud-side printer management: rename (displayName), enable/disable
 * (affects routing), set-default (BW/color), and — Phase C — push settings
 * (apply_printer_settings, the desired-config loop).
 *
 * Every config change on a printer that belongs to a device ALSO enqueues a
 * real DeviceCommand (rename_printer / enable_printer / disable_printer /
 * set_default_printer / apply_printer_settings) so the companion mirrors the
 * cloud change locally, and fans out a `printer.config_changed` sync event
 * (Phase B.2 kind) so connected dashboards and delta-sync devices re-render.
 * Nothing is claimed done until the device acknowledges — the UI reports the
 * actual command lifecycle, and for settings pushes the device additionally
 * acks the revision via POST /api/v1/agents/config/ack (desiredConfigRev >
 * configAckRev ⇒ pending on the device).
 *
 * Printer lookup is scoped to the caller's shop (cross-shop ID → 404).
 */
export const PATCH = withConsoleAuth<{ id: string }>(
  async (req, principal, { params }) => {
    return handle(async () => {
      const shop = await requireConsoleShop(principal);
      const { id } = await params;
      const body = (await req.json().catch(() => ({}))) as {
        displayName?: string;
        enabled?: boolean;
        makeDefaultBw?: boolean;
        makeDefaultColor?: boolean;
        // ── Phase C.2: desired-config push (apply_printer_settings). ──
        settings?: Record<string, unknown>;
      };

      if (body.displayName !== undefined) {
        const name = body.displayName.trim();
        if (name.length < 2 || name.length > 80) return fail('Display name must be 2–80 characters');
      }

      const printer = await db.printer.findFirst({ where: { id, shopId: shop.id } });
      if (!printer) return fail('Printer not found', 404, 'NOT_FOUND');

      // Phase C.2: validate the settings push against the catalogue's
      // apply_printer_settings schema (printerId comes from the route param,
      // not the client — tenant scope is never client-derived). Reusing the
      // catalogue schema keeps the console push and the dashboard command
      // route byte-compatible on the wire.
      if (body.settings !== undefined) {
        try {
          validateCommandPayload('apply_printer_settings', {
            printerId: printer.id,
            settings: body.settings,
          });
        } catch (err) {
          return fail(err instanceof Error ? err.message : 'Invalid printer settings');
        }
      }

      const changes: string[] = [];
      /** printer.config_changed payloads to fan out AFTER the tx commits. */
      const configEvents: Array<{ change: string; extra?: Record<string, unknown> }> = [];

      const { updated, commands } = await db.$transaction(async (tx) => {
        let p = printer;
        const cmds: Array<{ id: string; type: string; status: string; deviceName: string | null }> = [];

        // Enqueue a printer-scoped DeviceCommand addressed to the printer's
        // OWNING device (skip unassigned printers — nothing can execute the
        // command; the cloud change still applies).
        const enqueue = async (
          commandType: 'rename_printer' | 'set_default_printer' | 'enable_printer' | 'disable_printer' | 'apply_printer_settings',
          payload: Record<string, unknown>,
        ) => {
          if (!p.agentId) return;
          const agent = await tx.printAgent.findUnique({ where: { id: p.agentId } });
          if (!agent) return;
          const created = await tx.deviceCommand.create({
            data: {
              shopId: shop.id,
              agentId: agent.id,
              commandType,
              payload: JSON.stringify({ ...payload, issuedFrom: 'console' }),
              status: 'requested',
              initiatedBy: principal.userId,
              idempotencyKey: randomUUID(),
              expiresAt: new Date(Date.now() + 10 * 60_000),
            },
          });
          cmds.push({ id: created.id, type: created.commandType, status: created.status, deviceName: agent.name });
        };

        if (typeof body.displayName === 'string') {
          const name = body.displayName.trim();
          if (name !== p.displayName) {
            const from = p.displayName;
            p = await tx.printer.update({ where: { id: p.id }, data: { displayName: name } });
            changes.push(`renamed to "${name}"`);
            configEvents.push({ change: 'renamed', extra: { from, to: name } });
            // Phase C: the device mirrors the rename locally.
            await enqueue('rename_printer', {
              printerId: p.id,
              systemName: p.systemName,
              displayName: name,
            });
          }
        }

        if (typeof body.enabled === 'boolean' && body.enabled !== p.enabled) {
          p = await tx.printer.update({ where: { id: p.id }, data: { enabled: body.enabled } });
          changes.push(body.enabled ? 'enabled' : 'disabled');
          configEvents.push({
            change: body.enabled ? 'enabled' : 'disabled',
            extra: { systemName: p.systemName },
          });
          await enqueue(body.enabled ? 'enable_printer' : 'disable_printer', {
            printerId: p.id,
            systemName: p.systemName,
          });
        }

        if (body.makeDefaultBw === true && !p.isDefaultBw) {
          await tx.printer.updateMany({ where: { shopId: shop.id, isDefaultBw: true }, data: { isDefaultBw: false } });
          p = await tx.printer.update({ where: { id: p.id }, data: { isDefaultBw: true } });
          changes.push('set as default B&W');
          configEvents.push({
            change: 'default_bw_changed',
            extra: { purpose: 'bw', systemName: p.systemName },
          });
          await enqueue('set_default_printer', {
            printerId: p.id,
            systemName: p.systemName,
            purpose: 'bw',
            // Legacy alias for pre-Phase-C PrintEXE parsers (see catalogue).
            scope: 'BW',
          });
        }
        if (body.makeDefaultColor === true && !p.isDefaultColor) {
          await tx.printer.updateMany({ where: { shopId: shop.id, isDefaultColor: true }, data: { isDefaultColor: false } });
          p = await tx.printer.update({ where: { id: p.id }, data: { isDefaultColor: true } });
          changes.push('set as default color');
          configEvents.push({
            change: 'default_color_changed',
            extra: { purpose: 'color', systemName: p.systemName },
          });
          await enqueue('set_default_printer', {
            printerId: p.id,
            systemName: p.systemName,
            purpose: 'color',
            scope: 'COLOR',
          });
        }

        // ── Phase C.2: desired-config push ──
        // Store the settings + bump the monotonic revision so the device can
        // detect staleness (desiredConfigRev vs configAckRev), then enqueue
        // the apply_printer_settings command whose poll-time payload carries
        // the full desired-config block (companion/commands).
        if (body.settings !== undefined) {
          const nextRev = (p.desiredConfigRev ?? 0) + 1;
          p = await tx.printer.update({
            where: { id: p.id },
            data: {
              desiredConfig: JSON.stringify(body.settings),
              desiredConfigRev: nextRev,
            },
          });
          changes.push(`settings pushed at revision ${nextRev}`);
          configEvents.push({
            change: 'settings_applied',
            extra: { desiredConfig: body.settings, desiredConfigRev: nextRev },
          });
          await enqueue('apply_printer_settings', {
            printerId: p.id,
            systemName: p.systemName,
            settings: body.settings,
          });
        }

        return { updated: p, commands: cmds };
      });

      // Fan out the printer.config_changed sync events AFTER the Prisma tx —
      // the outbox append runs on the container adapter with its own short
      // transaction (state change is already committed; the event is the
      // fan-out, and a failure must not roll the PATCH back). Best-effort:
      // dashboards/devices fall back to the next full snapshot.
      for (const evt of configEvents) {
        try {
          await emitPrinterConfigChanged({
            shopId: shop.id,
            printerId: printer.id,
            change: evt.change,
            extra: evt.extra,
          });
        } catch {
          // best-effort
        }
      }

      if (changes.length > 0) {
        await audit(shop.id, principal.userId, 'printer.update', 'printer', printer.id, {
          printer: printer.systemName,
          changes,
        });
      }

      const agent = printer.agentId ? await db.printAgent.findUnique({ where: { id: printer.agentId } }) : null;
      // `command` keeps the pre-Phase-C single-command shape (the printers
      // view's pending-command banner reads it); `commands` is the full list.
      const command = commands[0] ?? null;
      return ok({
        printer: toPrinterDTO(updated, agent),
        command,
        commands,
        message: commands.length
          ? `Saved. ${commands.length} command${commands.length === 1 ? '' : 's'} queued — they execute when the device acknowledges.`
          : changes.length
            ? `Printer ${changes.join(', ')}.`
            : 'No changes.',
      });
    });
  },
  { minTier: TIER_OPERATOR, rateLimit: { limit: 60, windowSeconds: 60 } },
);
