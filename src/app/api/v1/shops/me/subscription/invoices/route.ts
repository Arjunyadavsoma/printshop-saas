import { withAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { subAsTime } from '@/lib/subscriptions/billing/subscription.repository';

/**
 * GET /api/v1/shops/me/subscription/invoices (Phase G.6) — the shop's
 * subscription invoices, newest first. Owner+staff.
 *
 * HONEST EMPTY STATE: a shop with no captured subscription payments has
 * NO invoices — the route returns { invoices: [], total: 0 } rather than
 * fabricating rows. pdfStorageKey is null until Phase J renders PDFs; the
 * row itself (number, amount, date) is the issued record.
 */
export const GET = withAuth(async (_req, _ctx, principal) => {
  await assertSubscriptionsCatalogueEnabled();

  if (!principal.shopId) {
    return ok({ invoices: [], total: 0 });
  }
  const invoices = await repos.subscriptions.listInvoicesByShop(principal.shopId);
  return ok({
    invoices: invoices.map((inv) => ({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      planKey: inv.planKey ?? null,
      amountPaise: inv.amountPaise,
      currency: inv.currency,
      issuedAt: inv.issuedAt,
      status: inv.status,
      pdfStorageKey: inv.pdfStorageKey, // null = not yet rendered (Phase J)
      issuedAtMs: subAsTime(inv.issuedAt),
    })),
    total: invoices.length,
  });
}, ['owner', 'staff']);
