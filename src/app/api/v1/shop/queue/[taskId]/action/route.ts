import { withAuth } from '@/lib/api/with-auth';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { publishQueueEvent, QUEUE_EVENTS, type QueueEventName } from '@/lib/queue/queue-events';
import { z } from 'zod';
import type { NextRequest, NextResponse } from 'next/server';

/**
 * POST /api/v1/shop/queue/[taskId]/action — operator queue controls for the
 * live print queue board.
 *
 * Body: { action: 'hold' | 'release' | 'priority' | 'reprint' | 'toTop',
 *         priority?: 0 | 10 }
 *
 * Wraps queue-service mutations (holdTask / releaseTask / setPriority /
 * reprintTask / reorderTask) and publishes a queue realtime event on the
 * shop channel afterwards so every open operator dashboard refreshes its
 * queue snapshot live (the actions themselves only write AuditLog).
 *
 * Auth: shopkeeper JWT (owner | staff), scoped to the caller's shop.
 */

const ActionSchema = z.object({
  action: z.enum(['hold', 'release', 'priority', 'reprint', 'toTop']),
  priority: z.union([z.literal(0), z.literal(10)]).optional(),
}).refine((d) => d.action !== 'priority' || d.priority !== undefined, {
  message: 'priority action requires a priority value (0 or 10)',
});

type RouteContext = { params: Promise<{ taskId: string }> };

export const POST = withAuth(async (req: NextRequest, ctx: RouteContext, principal): Promise<NextResponse> => {
  try {
    const { taskId } = await ctx.params;
    const body = ActionSchema.parse(await req.json());
    const shopId = principal.shopId!;

    const {
      holdTask, releaseTask, setPriority, reprintTask, reorderTask,
    } = await import('@/lib/queue/queue-service');

    let event: QueueEventName = QUEUE_EVENTS.queueUpdated;
    const payload: Record<string, unknown> = { taskId, action: body.action };

    switch (body.action) {
      case 'hold':
        await holdTask(shopId, taskId);
        event = QUEUE_EVENTS.taskHeld;
        payload.isHeld = true;
        break;
      case 'release':
        await releaseTask(shopId, taskId);
        event = QUEUE_EVENTS.taskReleased;
        payload.isHeld = false;
        break;
      case 'priority':
        await setPriority(shopId, taskId, body.priority!);
        event = QUEUE_EVENTS.taskPriorityChanged;
        payload.priority = body.priority;
        break;
      case 'reprint':
        await reprintTask(shopId, taskId);
        break;
      case 'toTop':
        await reorderTask(shopId, taskId, { toTop: true });
        break;
    }

    // Fan out to every open operator dashboard on the shop channel.
    await publishQueueEvent(shopId, event, payload);

    return ok({ action: body.action, taskId, done: true });
  } catch (cause) {
    return fail(toAppError(cause));
  }
}, ['owner', 'staff']);
