import { db } from '@/lib/db';
import { fail, handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop, TIER_OPERATOR } from '@/lib/console/guard';
import { audit, toPrinterDTO } from '@/lib/console/service';
import { randomUUID } from 'node:crypto';

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/console/printers/[id] (operator tier)
 * Cloud-side printer management: rename (displayName), enable/disable
 * (affects routing), and set-default (BW/color). Setting a default on a
 * printer that belongs to a device also enqueues a real `set_default_printer`
 * DeviceCommand — its lifecycle (requested → delivered → executed) is shown
 * in the UI; nothing is claimed done until the device acknowledges.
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
      };

      if (body.displayName !== undefined) {
        const name = body.displayName.trim();
        if (name.length < 2 || name.length > 80) return fail('Display name must be 2–80 characters');
      }

      const printer = await db.printer.findFirst({ where: { id, shopId: shop.id } });
      if (!printer) return fail('Printer not found', 404, 'NOT_FOUND');

      const changes: string[] = [];

      const { updated, command } = await db.$transaction(async (tx) => {
        let p = printer;
        let cmd: { id: string; type: string; status: string; deviceName: string | null } | null = null;

        if (typeof body.displayName === 'string') {
          const name = body.displayName.trim();
          if (name !== p.displayName) {
            p = await tx.printer.update({ where: { id: p.id }, data: { displayName: name } });
            changes.push(`renamed to "${name}"`);
          }
        }

        if (typeof body.enabled === 'boolean' && body.enabled !== p.enabled) {
          p = await tx.printer.update({ where: { id: p.id }, data: { enabled: body.enabled } });
          changes.push(body.enabled ? 'enabled' : 'disabled');
        }

        let defaultChanged = false;
        if (body.makeDefaultBw === true && !p.isDefaultBw) {
          await tx.printer.updateMany({ where: { shopId: shop.id, isDefaultBw: true }, data: { isDefaultBw: false } });
          p = await tx.printer.update({ where: { id: p.id }, data: { isDefaultBw: true } });
          changes.push('set as default B&W');
          defaultChanged = true;
        }
        if (body.makeDefaultColor === true && !p.isDefaultColor) {
          await tx.printer.updateMany({ where: { shopId: shop.id, isDefaultColor: true }, data: { isDefaultColor: false } });
          p = await tx.printer.update({ where: { id: p.id }, data: { isDefaultColor: true } });
          changes.push('set as default color');
          defaultChanged = true;
        }

        // Remote command for default changes on a linked device — persists as
        // a real DeviceCommand row; the UI reports its actual lifecycle.
        if (defaultChanged && p.agentId) {
          const agent = await tx.printAgent.findUnique({ where: { id: p.agentId } });
          if (agent) {
            const created = await tx.deviceCommand.create({
              data: {
                shopId: shop.id,
                agentId: agent.id,
                commandType: 'set_default_printer',
                payload: JSON.stringify({
                  printerId: p.id,
                  systemName: p.systemName,
                  scope: body.makeDefaultBw ? 'BW' : 'COLOR',
                }),
                status: 'requested',
                initiatedBy: principal.userId,
                idempotencyKey: randomUUID(),
                expiresAt: new Date(Date.now() + 10 * 60_000),
              },
            });
            cmd = { id: created.id, type: created.commandType, status: created.status, deviceName: agent.name };
          }
        }

        return { updated: p, command: cmd };
      });

      if (changes.length > 0) {
        await audit(shop.id, principal.userId, 'printer.update', 'printer', printer.id, {
          printer: printer.systemName,
          changes,
        });
      }

      const agent = printer.agentId ? await db.printAgent.findUnique({ where: { id: printer.agentId } }) : null;
      return ok({
        printer: toPrinterDTO(updated, agent),
        command,
        message: command
          ? `Saved. A "${command.type}" command is queued — it executes when ${command.deviceName} acknowledges.`
          : changes.length
            ? `Printer ${changes.join(', ')}.`
            : 'No changes.',
      });
    });
  },
  { minTier: TIER_OPERATOR, rateLimit: { limit: 60, windowSeconds: 60 } },
);
