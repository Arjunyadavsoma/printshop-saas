import { withDeviceAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { formatINRFromPaise } from '@platform/utils';
import { getZonedDayBounds } from '@/lib/utils/timezone';

/**
 * GET /api/v1/companion/reports/daily?date=YYYY-MM-DD — device-token-authed.
 *
 * The Windows Reports screen's data source: the same daily reconciliation
 * the web dashboard renders (GET /shops/me/reports/daily), computed the
 * same way — timezone-safe day bounds in the SHOP's timezone, and never
 * counting a customer-submitted UTR as verified revenue (only paidAt +
 * paymentTxnId).
 *
 * Entitlement follows the companion/shop-snapshot analytics precedent: a
 * device whose shop lacks the 'reports' entitlement gets `report: null`
 * (queue and notifications still sync) instead of an error — the Windows
 * UI shows the plan-gated state instead of a broken screen.
 */
export const GET = withDeviceAuth(async (req, _ctx, { shopId }) => {
  const shop = await repos.shops.findById(shopId);
  if (!shop) {
    return ok({ report: null, reason: 'SHOP_NOT_FOUND' });
  }

  // Entitlement: same rule as the shopkeeper route, but null-gated (not an
  // error) — the snapshot's analytics precedent.
  try {
    const { requireEntitlement } = await import('@/lib/api/entitlements');
    await requireEntitlement(shop.id, 'reports');
  } catch {
    return ok({ report: null, reason: 'ENTITLEMENT_REQUIRED' });
  }

  const url = new URL(req.url);
  const dateParam = url.searchParams.get('date');
  const tz = shop.timezone || 'Asia/Kolkata';
  const { start: startOfDay, end: endOfDay } = getZonedDayBounds(dateParam, tz);

  const orders = await repos.orders.listByShop(shop.id, { limit: 1000 });
  const dayOrders = orders.filter((o) => {
    const created = new Date(o.createdAt);
    return created >= startOfDay && created <= endOfDay;
  });

  let totalValuePaise = 0,
    verifiedValuePaise = 0,
    pendingValuePaise = 0,
    cancelledValuePaise = 0;
  let verifiedCount = 0,
    pendingCount = 0,
    cancelledCount = 0;
  const byStatus: Record<string, number> = {};

  for (const o of dayOrders) {
    byStatus[o.status] = (byStatus[o.status] ?? 0) + 1;
    totalValuePaise += o.totalAmountPaise;
    if (o.paidAt && o.paymentTxnId) {
      verifiedValuePaise += o.totalAmountPaise;
      verifiedCount++;
    } else if (o.status === 'awaiting_payment') {
      pendingValuePaise += o.totalAmountPaise;
      pendingCount++;
    }
    if (o.status === 'cancelled') {
      cancelledValuePaise += o.totalAmountPaise;
      cancelledCount++;
    }
  }

  return ok({
    report: {
      date: startOfDay.toISOString().slice(0, 10),
      timezone: tz,
      summary: {
        totalOrders: dayOrders.length,
        verifiedPayments: verifiedCount,
        pendingPayments: pendingCount,
        cancelledOrders: cancelledCount,
        byStatus,
      },
      totals: {
        totalOrderValue: formatINRFromPaise(totalValuePaise),
        verifiedCollections: formatINRFromPaise(verifiedValuePaise),
        outstanding: formatINRFromPaise(pendingValuePaise),
        cancelledValue: formatINRFromPaise(cancelledValuePaise),
        totalOrderValuePaise: totalValuePaise,
        verifiedCollectionsPaise: verifiedValuePaise,
        outstandingPaise: pendingValuePaise,
        cancelledValuePaise: cancelledValuePaise,
      },
      orders: dayOrders.map((o) => ({
        id: o.id,
        tokenNumber: o.tokenNumber ?? o.customerToken,
        status: o.status,
        totalAmount: formatINRFromPaise(o.totalAmountPaise),
        totalAmountPaise: o.totalAmountPaise,
        paymentVerified: !!(o.paidAt && o.paymentTxnId),
        paymentUtr: o.paymentUtr,
        paidAt: o.paidAt,
        createdAt: o.createdAt,
      })),
    },
  });
});
