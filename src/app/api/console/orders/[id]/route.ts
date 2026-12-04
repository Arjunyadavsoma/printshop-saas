import { db } from '@/lib/db';
import { fail, handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop } from '@/lib/console/guard';
import { toOrderRowDTO, toJobDTO, toEventDTO } from '@/lib/console/service';

export const dynamic = 'force-dynamic';

/** GET /api/console/orders/[id] — full order detail with files, jobs, timeline. */
export const GET = withConsoleAuth<{ id: string }>(async (_req, principal, { params }) => {
  return handle(async () => {
    const shop = await requireConsoleShop(principal);
    const { id } = await params;
    const order = await db.order.findFirst({
      where: { id, shopId: shop.id },
      include: { files: true },
    });
    if (!order) return fail('Order not found', 404, 'NOT_FOUND');

    const jobs = await db.printJob.findMany({
      where: { file: { orderId: order.id } },
      include: { file: true, printer: true },
      orderBy: { queuedAt: 'asc' },
    });
    const events = await db.orderEvent.findMany({
      where: { orderId: order.id },
      orderBy: { createdAt: 'asc' },
    });
    const agents = await db.printAgent.findMany({ where: { shopId: shop.id } });
    const agentById = new Map(agents.map((a) => [a.id, a]));

    return ok({
      order: toOrderRowDTO(order, jobs, order.files),
      files: order.files.map((f) => ({
        id: f.id,
        originalFilename: f.originalFilename,
        sizeBytes: f.sizeBytes,
        pageCount: f.pageCount,
        copies: f.copies,
        colorMode: f.colorMode,
        duplex: f.duplex,
        paperSize: f.paperSize,
        pricePaise: f.pricePaise,
        status: f.status,
      })),
      jobs: jobs.map((j) =>
        toJobDTO(j, {
          orderId: order.id,
          orderNumber: order.orderNumber,
          customerName: order.customerName,
          filename: j.file.originalFilename,
          printerName: j.printer?.displayName ?? null,
          deviceName: j.agentId ? agentById.get(j.agentId)?.name ?? null : null,
          pageCount: j.file.pageCount,
        }),
      ),
      events: events.map(toEventDTO),
    });
  });
});
