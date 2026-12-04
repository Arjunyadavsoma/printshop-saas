import { db } from '@/lib/db';
import { fail, handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop, TIER_OPERATOR } from '@/lib/console/guard';
import { audit, notify, toOrderRowDTO } from '@/lib/console/service';

export const dynamic = 'force-dynamic';

type Action = 'confirm_payment' | 'start_print' | 'mark_ready' | 'complete' | 'cancel';

const ALLOWED: Record<Action, string[]> = {
  confirm_payment: ['awaiting_payment'],
  start_print: ['paid'],
  mark_ready: ['printing'],
  complete: ['ready'],
  cancel: ['awaiting_payment', 'paid', 'printing'],
};

/**
 * POST /api/console/orders/[id]/action (operator tier)
 * Order lifecycle operations with a server-side state machine. Every
 * transition is validated, recorded as an OrderEvent + AuditLog row (with
 * the AUTHENTICATED actor) and (where relevant) raises a Notification.
 */
export const POST = withConsoleAuth<{ id: string }>(
  async (req, principal, { params }) => {
    return handle(async () => {
      const shop = await requireConsoleShop(principal);
      const { id } = await params;
      const body = (await req.json().catch(() => ({}))) as { action?: Action; reason?: string };
      const action = body.action;
      if (!action || !(action in ALLOWED)) return fail('Unknown action');

      const order = await db.order.findFirst({ where: { id, shopId: shop.id }, include: { files: true } });
      if (!order) return fail('Order not found', 404, 'NOT_FOUND');
      if (!ALLOWED[action].includes(order.status)) {
        return fail(`Cannot ${action.replace(/_/g, ' ')} an order in status "${order.status}"`, 409);
      }

      const now = new Date();
      const num = order.orderNumber ?? order.id.slice(0, 8);

      const result = await db.$transaction(async (tx) => {
        if (action === 'confirm_payment') {
          const updated = await tx.order.update({
            where: { id: order.id },
            data: { status: 'paid', paidAt: now, paymentProvider: order.paymentProvider ?? 'counter' },
          });
          await tx.orderEvent.create({
            data: { orderId: order.id, type: 'payment_confirmed', actorType: 'shop', data: { method: 'counter', amountPaise: order.totalAmountPaise } },
          });
          return { order: updated, event: 'payment_confirmed', note: `Payment confirmed for ${num}` };
        }

        if (action === 'start_print') {
          // Move queued (non-held) jobs into printing — dispatched to the default printer's device.
          const defaultPrinter = await tx.printer.findFirst({
            where: { shopId: shop.id, enabled: true, status: 'ONLINE' },
            orderBy: [{ isDefaultBw: 'desc' }, { createdAt: 'asc' }],
          });
          const jobs = await tx.printJob.findMany({
            where: { file: { orderId: order.id }, status: 'queued', isHeld: false },
          });
          for (const j of jobs) {
            await tx.printJob.update({
              where: { id: j.id },
              data: {
                status: 'printing',
                dispatchedAt: now,
                startedAt: now,
                printerId: j.printerId ?? defaultPrinter?.id ?? null,
                agentId: j.agentId ?? defaultPrinter?.agentId ?? null,
              },
            });
          }
          const updated = await tx.order.update({ where: { id: order.id }, data: { status: 'printing' } });
          await tx.orderEvent.create({
            data: { orderId: order.id, type: 'print_started', actorType: 'shop', data: { jobsDispatched: jobs.length } },
          });
          return { order: updated, event: 'print_started', note: `Printing started for ${num} (${jobs.length} job${jobs.length === 1 ? '' : 's'})` };
        }

        if (action === 'mark_ready') {
          const jobs = await tx.printJob.findMany({
            where: { file: { orderId: order.id }, status: { in: ['queued', 'dispatched', 'printing'] } },
          });
          for (const j of jobs) {
            await tx.printJob.update({
              where: { id: j.id },
              data: { status: 'printed', completedAt: now, startedAt: j.startedAt ?? now, dispatchedAt: j.dispatchedAt ?? now },
            });
          }
          const pickup = order.pickupCode ?? String(1000 + Math.floor(Math.random() * 9000));
          const updated = await tx.order.update({
            where: { id: order.id },
            data: { status: 'ready', readyAt: now, pickupCode: pickup },
          });
          await tx.orderEvent.create({
            data: { orderId: order.id, type: 'order_ready', actorType: 'shop', data: { pickupCode: pickup } },
          });
          return { order: updated, event: 'order_ready', note: `${num} ready for pickup (code ${pickup})` };
        }

        if (action === 'complete') {
          const updated = await tx.order.update({
            where: { id: order.id },
            data: { status: 'collected', collectedAt: now },
          });
          await tx.orderEvent.create({
            data: { orderId: order.id, type: 'order_collected', actorType: 'shop', data: { collectedBy: principal.email } },
          });
          return { order: updated, event: 'order_collected', note: `${num} collected` };
        }

        // cancel
        const reason = body.reason?.trim() || 'Cancelled by shop';
        const jobs = await tx.printJob.findMany({
          where: { file: { orderId: order.id }, status: { in: ['queued', 'dispatched', 'printing', 'failed'] } },
        });
        for (const j of jobs) {
          await tx.printJob.update({ where: { id: j.id }, data: { status: 'cancelled' } });
        }
        const updated = await tx.order.update({
          where: { id: order.id },
          data: { status: 'cancelled', cancelledAt: now, cancelReason: reason },
        });
        await tx.orderEvent.create({
          data: { orderId: order.id, type: 'order_cancelled', actorType: 'shop', data: { reason } },
        });
        return { order: updated, event: 'order_cancelled', note: `${num} cancelled` };
      });

      await audit(shop.id, principal.userId, `order.${action}`, 'order', order.id, {
        orderNumber: order.orderNumber,
        from: order.status,
        to: result.order.status,
        reason: body.reason ?? null,
      });
      if (action === 'confirm_payment') {
        await notify(shop.id, 'payment_received', { title: `Payment confirmed — ${num}`, body: `${order.customerName ?? 'Customer'} · ₹${(order.totalAmountPaise / 100).toFixed(0)} confirmed at counter.` }, order.id);
      }
      if (action === 'mark_ready') {
        await notify(shop.id, 'print_completed', { title: `Ready for pickup — ${num}`, body: `${order.customerName ?? 'Customer'} can collect with code ${result.order.pickupCode}.` }, order.id);
      }

      return ok({
        order: toOrderRowDTO(result.order, [], order.files),
        message: result.note,
      });
    });
  },
  { minTier: TIER_OPERATOR, rateLimit: { limit: 60, windowSeconds: 60 } },
);
