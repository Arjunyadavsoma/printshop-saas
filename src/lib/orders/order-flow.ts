import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { planPrintJob } from '@/lib/printing/planner';
import type { PlannerSpec, PrintPlan, PlannerPrinter } from '@/lib/printing/planner';
import { computeOrderPrice } from '@/lib/pricing/price-engine';
import type { RuleLike, AddonLike } from '@/lib/pricing/price-engine';
import { buildUpiIntentUrl, isValidUtr } from '@/lib/payments/upi';
import { assertOrderTransition } from '@/lib/orders/state-machine';
import { assertPaymentTransition } from '@/lib/payments/payment-state-machine';
import { ValidationError, NotFoundError, AppError } from '@platform/core/errors';
import { IllegalTransitionError } from '@/lib/orders/state-machine';
import { randomInt } from 'node:crypto';
import { isUniqueConstraintError } from '@/lib/db/is-unique-constraint-error';

/**
 * Customer order flow (Phase 4) — quote → place → pay → track → cancel.
 * All money math happens HERE (server); the client total is advisory and
 * must match at place time or the response says "prices changed".
 */

export type DraftFileSpec = {
  fileId: string;
  spec: {
    pageModes: Array<{ page: number; mode: 'color' | 'bw' | 'skip' }>;
    copies: number;
    sides: 'SINGLE' | 'DOUBLE';
    pagesPerSheet: 1 | 2 | 4 | 6 | 9;
    paperSize: string;
    paperType: string;
    collate: boolean;
  };
};

async function shopRulesForShop(shopId: string): Promise<{ rules: RuleLike[]; addons: AddonLike[]; shop: Record<string, unknown> }> {
  const db = getContainer().db;
  const shop = await db.findOne<Record<string, unknown>>('shop', { id: shopId });
  if (!shop) throw new NotFoundError('Shop not found');
  const ruleRows = await repos.priceRules.activeForShop(shopId);
  const addonRows = await repos.addons.activeForShop(shopId);
  return {
    rules: ruleRows as unknown as RuleLike[],
    addons: addonRows as unknown as AddonLike[],
    shop,
  };
}

function printersForShop(shopId: string): Promise<PlannerPrinter[]> {
  return repos.printers.listForShop(shopId).then(rows =>
    rows.filter(p => p.enabled).map(p => ({
      id: p.id,
      supportsColor: p.supportsColor,
      supportsDuplex: p.supportsDuplex,
      paperSizes: (p.paperSizes ?? []) as string[],
      isDefaultColor: p.isDefaultColor,
      isDefaultBw: p.isDefaultBw,
      status: p.status,
      enabled: p.enabled,
    })),
  );
}

/** Plan + price ONE file's spec against the shop's rules. */
async function planAndPriceFile(shopId: string, file: DraftFileSpec, colorSheetBilling: 'PER_PAGE_ACTUAL' | 'SHEET_AS_COLOR'): Promise<{ plan: PrintPlan; spec: PlannerSpec }> {
  const { rules } = await shopRulesForShop(shopId);
  const { makeRateFor } = await import('@/lib/pricing/price-engine');
  const printers = await printersForShop(shopId);
  const rateFor = makeRateFor(rules);
  const plan = planPrintJob({
    spec: file.spec as PlannerSpec,
    printers,
    rateFor,
    colorSheetBilling,
  });
  return { plan, spec: file.spec as PlannerSpec };
}

/** Stateless quote — the client shows this; place-time recomputes. */
export async function quoteOrder(shopId: string, files: DraftFileSpec[], addonSelections: Array<{ addon: AddonLike; quantity?: number }>, urgent: boolean): Promise<{
  lines: unknown;
  subtotalPaise: number | null;
  addonsPaise: number;
  addonsDetail: unknown[];
  urgentPaise: number;
  totalPaise: number | null;
  ruleMissing: boolean;
  warnings: string[];
  /**
   * Defect-7 fix (Feature 6): the amount ADDED to reach the shop's minimum
   * order value, so the UI can render it as an explicit "Minimum order
   * adjustment" line instead of an invisible total jump. Previously the
   * fallback clamped ₹2 → ₹5 silently — the customer saw "Printing ₹2,
   * Total ₹5" with no explanation. 0 when no clamp applies.
   */
  minOrderAdjPaise: number;
  /** The shop's minimum order value (paise), for display. Null when unknown. */
  minOrderValuePaise: number | null;
}> {
  const { rules, shop } = await shopRulesForShop(shopId);
  const colorSheetBilling = (shop.colorSheetBilling as string) === 'SHEET_AS_COLOR' ? 'SHEET_AS_COLOR' : 'PER_PAGE_ACTUAL';
  const urgencySurcharge = (shop.urgencySurchargePaise as number) ?? 0;

  const pricings: import('@/lib/pricing/price-engine').PricingBreakdown[] = [];
  const warnings: string[] = [];
  let totalSheets = 0;
  let totalCopies = 0;
  for (const f of files) {
    const { plan } = await planAndPriceFile(shopId, f, colorSheetBilling);
    pricings.push(plan.pricing);
    warnings.push(...plan.warnings);
    totalSheets += plan.tasks.reduce((sum, t) => sum + t.sheetCount * t.copies, 0);
    totalCopies += f.spec.copies;
  }
  const price = computeOrderPrice({
    filePricings: pricings,
    rules,
    addons: addonSelections,
    totalSheets,
    totalCopies,
    urgent,
    urgentSurchargePaise: urgencySurcharge,
  });

  // Fallback pricing: when no price rules exist (ruleMissing), compute a
  // simple estimate from the shop's pricingConfig so the customer flow can
  // proceed end-to-end in dev/demo mode.
  if (price.ruleMissing || price.totalPaise == null) {
    const pricingCfg = typeof shop.pricingConfig === 'string'
      ? (() => { try { return JSON.parse(shop.pricingConfig as string); } catch { return null; } })()
      : shop.pricingConfig;
    const bwPerPage = (pricingCfg as Record<string, number> | null)?.bw_a4_per_page ?? 200;
    const colorPerPage = (pricingCfg as Record<string, number> | null)?.color_a4_per_page ?? 600;
    const minOrder = (pricingCfg as Record<string, number> | null)?.min_order_value ?? 500;
    let fallbackTotal = 0;
    const fallbackLines: Array<{ paperSize: string; colorMode: string; sides: string; paperType: string; pages: number; copies: number; perPagePaise: number; linePaise: number; ruleMissing: boolean }> = [];
    for (const f of files) {
      const colorPages = f.spec.pageModes.filter(p => p.mode === 'color').length;
      const bwPages = f.spec.pageModes.filter(p => p.mode === 'bw').length;
      const lineTotal = (bwPages * bwPerPage + colorPages * colorPerPage) * f.spec.copies;
      fallbackTotal += lineTotal;
      fallbackLines.push({
        paperSize: f.spec.paperSize,
        colorMode: colorPages > 0 ? 'COLOR' : 'BW',
        sides: f.spec.sides,
        paperType: f.spec.paperType,
        pages: bwPages + colorPages,
        copies: f.spec.copies,
        perPagePaise: colorPages > 0 ? colorPerPage : bwPerPage,
        linePaise: lineTotal,
        ruleMissing: false,
      });
    }
    // Add-ons price identically on the fallback path — the engine already
    // priced them from the same addonSelections. A QA pass (Dec 2026) found
    // this branch silently zeroed add-on lines, so a bound order quoted the
    // ₹5 minimum with no binding fee at all.
    const fallbackAddonsPaise = price.addonsPaise;
    const fallbackAddonsDetail = price.addonsDetail;
    const orderValue = fallbackTotal + fallbackAddonsPaise;
    if (orderValue < minOrder) {
      // Defect-7 fix (Feature 6): expose the clamp delta instead of a
      // silent total jump — the UI renders it as a "Minimum order
      // adjustment" line (see StepPreview / StepPayment).
      const clampedUrgentPaise = urgent ? Math.ceil(minOrder * 0.1) : 0;
      return {
        lines: fallbackLines,
        subtotalPaise: fallbackTotal,
        addonsPaise: fallbackAddonsPaise,
        addonsDetail: fallbackAddonsDetail,
        urgentPaise: clampedUrgentPaise,
        totalPaise: minOrder + clampedUrgentPaise,
        ruleMissing: false,
        warnings: [...warnings, 'Using estimated pricing — confirm the exact amount at the shop.'],
        minOrderAdjPaise: minOrder - orderValue,
        minOrderValuePaise: minOrder,
      };
    }
    const urgentPaise2 = urgent ? Math.ceil(orderValue * 0.1) : 0;
    return {
      lines: fallbackLines,
      subtotalPaise: fallbackTotal,
      addonsPaise: fallbackAddonsPaise,
      addonsDetail: fallbackAddonsDetail,
      urgentPaise: urgentPaise2,
      totalPaise: orderValue + urgentPaise2,
      ruleMissing: false,
      warnings: [...warnings, 'Using estimated pricing — confirm the exact amount at the shop.'],
      minOrderAdjPaise: 0,
      minOrderValuePaise: minOrder,
    };
  }

  return { ...price, warnings, minOrderAdjPaise: 0, minOrderValuePaise: null };
}

/** Place the order: recompute everything server-side, snapshot, transition. */
export async function placeOrder(shop: Record<string, unknown>, order: { id: string; customerToken: string; status: string; notes: string | null }, addonIds: string[], urgent: boolean, clientTotalPaise: number | null, customerName: string | null, customerPhone: string | null, note: string | null, customerId: string | null = null): Promise<{
  orderId: string;
  token: string;
  pickupCode: string;
  orderNumber: string;
  totalPaise: number;
  pricesChanged: boolean;
}> {
  const db = getContainer().db;
  const shopId = shop.id as string;

  if ((shop.acceptingOrders as boolean) === false || (shop.isOpen as boolean) === false) {
    throw new ValidationError('This shop is not accepting orders right now.');
  }

  // Idempotent retry: if the order is already awaiting_payment (or queued for
  // counter shops), it was already placed. Return the existing orderNumber /
  // pickupCode / totalAmountPaise instead of regenerating them — a retry must
  // not change the customer's order reference. This handles the case where the
  // customer refreshes the page or navigates back to StepPreview and clicks
  // "Proceed to payment" again after the order was already placed.
  if (order.status === 'awaiting_payment' || order.status === 'queued' || order.status === 'payment_submitted') {
    const existing = await db.findOne<{ orderNumber: string | null; pickupCode: string | null; totalAmountPaise: number }>('order', { id: order.id });
    if (existing?.orderNumber) {
      return {
        orderId: order.id,
        token: order.customerToken,
        pickupCode: existing.pickupCode ?? '',
        orderNumber: existing.orderNumber,
        totalPaise: existing.totalAmountPaise,
        pricesChanged: false,
      };
    }
  }

  const files = await repos.files.findByOrder(order.id);
  const printable = files.filter(f => f.status === 'ready' && f.pdfStorageKey);
  if (printable.length === 0) {
    throw new ValidationError('Add at least one processed file before placing the order.');
  }

  // Build the file specs (client may have attached specs via the options API)
  const draftFiles: DraftFileSpec[] = [];
  for (const f of printable) {
    const specRow = await db.findOne<{ pageModes: unknown; copies: number; sides: string; pagesPerSheet: number; paperSize: string; paperType: string; collate: boolean }>('printSpec', { orderFileId: f.id });
    if (!specRow) throw new ValidationError(`Choose print options for ${f.originalFilename} first.`);
    draftFiles.push({
      fileId: f.id,
      spec: {
        pageModes: specRow.pageModes as DraftFileSpec['spec']['pageModes'],
        copies: specRow.copies,
        sides: specRow.sides as 'SINGLE' | 'DOUBLE',
        pagesPerSheet: specRow.pagesPerSheet as 1 | 2 | 4 | 6 | 9,
        paperSize: specRow.paperSize,
        paperType: specRow.paperType,
        collate: specRow.collate,
      },
    });
  }

  const { rules, addons } = await shopRulesForShop(shopId);
  const selected = addons.filter(a => addonIds.includes(a.id)).map(a => ({ addon: a }));
  const quote = await quoteOrder(shopId, draftFiles, selected, urgent);
  if (quote.totalPaise === null || quote.ruleMissing) {
    throw new ValidationError('Pricing rules changed for some pages — the shop needs to review this order. Contact the shop.');
  }
  const pricesChanged = clientTotalPaise !== null && clientTotalPaise !== quote.totalPaise;
  if (pricesChanged) {
    // tell the client to re-review; nothing persisted
    throw Object.assign(new ValidationError('Prices changed while you were ordering. Review the new total to continue.'), { code: 'PRICES_CHANGED', newTotalPaise: quote.totalPaise, newQuote: quote });
  }

  const paymentMode = (shop.paymentMode as string) ?? 'UPI_THEN_PRINT';
  // 'BOTH' shops offer UPI AND counter payment — the customer chooses on the
  // pay screen, so the order waits for a payment submission (UTR or
  // counter). Only a mode that explicitly excludes online payment (none
  // exist today; guarded for future 'COUNTER'-prefixed modes) skips to queued.
  const nextStatus = /^COUNTER/i.test(paymentMode) ? 'queued' : 'awaiting_payment';
  assertOrderTransition(order.status as Parameters<typeof assertOrderTransition>[0], nextStatus as Parameters<typeof assertOrderTransition>[0]);

  // Cryptographically random order number + pickup code (P1 security fix).
  // Math.random() is not suitable for identifiers — it is predictable and
  // collision-prone. crypto.randomInt() draws from a CSPRNG. We retry on
  // collision (extremely unlikely with ~6000 order-number values per shop,
  // but the check makes it impossible to silently duplicate).
  let orderNumber = '';
  let pickupCode = '';
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidateNumber = String(4000 + randomInt(5999));
    const candidateCode = String(randomInt(1000, 10000));
    // Check for collision: same shop + same orderNumber already exists.
    const collision = await db.findOne<{ id: string }>('order', {
      shopId: shopId as string,
      orderNumber: candidateNumber,
    });
    if (!collision) {
      orderNumber = candidateNumber;
      pickupCode = candidateCode;
      break;
    }
  }
  if (!orderNumber) {
    throw new AppError('INTERNAL_ERROR', 'Could not generate a unique order number after 5 attempts. Please retry.');
  }
  const now = new Date();
  const expiryMinutes = (shop.orderExpiryMinutes as number) ?? 30;

  await db.update('order', { id: order.id }, {
    status: nextStatus,
    customerName,
    customerPhone,
    // Link the order to the signed-in customer account, when the order
    // was placed with a valid customer JWT. Only set, never cleared:
    // a guest placement (customerId null) must not unlink an order that
    // already belongs to a customer. Guest orders keep customerId null.
    ...(customerId ? { customerId } : {}),
    notes: note ?? order.notes ?? null,
    subtotalPaise: quote.subtotalPaise,
    addonsPaise: quote.addonsPaise,
    totalAmountPaise: quote.totalPaise,
    priceSnapshot: { lines: quote.lines, addons: quote.addonsDetail, urgentPaise: quote.urgentPaise, computedAt: now.toISOString() },
    orderNumber,
    pickupCode,
    urgent,
    placedAt: now,
    expiresAt: nextStatus === 'awaiting_payment' ? new Date(now.getTime() + expiryMinutes * 60000) : null,
    paymentModeAtOrder: paymentMode,
    updatedAt: now,
  });

  await repos.orderEvents.append(order.id, {
    type: nextStatus === 'awaiting_payment' ? 'order_placed' : 'order_placed_counter',
    actorType: 'customer',
    actorId: null,
    data: { totalPaise: quote.totalPaise, files: printable.length, urgent },
  });

  // Feature 4 (W15): fire the `new_order` notification so the shopkeeper
  // is alerted immediately (not just on payment_submitted). Previously the
  // shopkeeper had to watch the dashboard — now they get a push the moment
  // an order is placed, exactly like they do when a UTR is submitted.
  // Feature 8: emit realtime event to the shop's channel so connected
    // shopkeeper dashboards update live (no manual refresh needed).
    try {
      getContainer().realtime.publish(`shop:${shopId}`, 'order:new', {
        orderNumber: orderNumber,
        status: nextStatus,
        totalPaise: quote.totalPaise,
      }).catch(() => { /* best-effort: realtime failure must not block order placement */ });
    } catch { /* container not initialized in some test contexts */ }
    await repos.notifications.createForShop(shopId, {
    kind: 'new_order',
    orderId: order.id,
    payload: { totalPaise: quote.totalPaise, files: printable.length, urgent, orderNumber },
  });

  // Build tasks NOW for PRINT_THEN_PAY (paper first); UPI flow builds at paid.
  if (nextStatus === 'queued') {
    const { buildTasksForOrder } = await import('@/lib/dispatch/task-builder');
    await buildTasksForOrder(order.id);
    await repos.orderEvents.append(order.id, { type: 'queued', actorType: 'system', actorId: null, data: null });
  }

  return {
    orderId: order.id,
    token: order.customerToken,
    pickupCode,
    orderNumber,
    totalPaise: quote.totalPaise,
    pricesChanged: false,
  };
}

/** Customer submits the UTR (or chooses counter payment). */
export async function submitPayment(token: string, input: {
  method: 'upi' | 'counter_cash' | 'counter_upi';
  utr?: string;
  screenshotBytes?: Uint8Array;
  /**
   * P9-Security §4 + Feature 4: the customer's declared payment amount
   * (from the UPI app's confirmation screen). If it does NOT match the
   * order's `totalAmountPaise`, the submission is rejected with
   * `AMOUNT_MISMATCH` — the shopkeeper is not shown a misleading "paid"
   * notification for a wrong-amount transfer. Now REQUIRED at the route
   * layer; kept optional here only for the internal screenshot-upload
   * path which always knows the order total.
   */
  declaredAmountPaise?: number;
}): Promise<{ paymentId: string; status: string }> {
  const db = getContainer().db;
  const order = await db.findOne<{ id: string; shopId: string; status: string; totalAmountPaise: number; orderNumber: string | null; customerToken: string; notes: string | null; expiresAt: Date | null }>('order', { customerToken: token });
  if (!order) throw new NotFoundError('Order not found');
  const shop = await db.findOne<Record<string, unknown>>('shop', { id: order.shopId });

  try {
    assertOrderTransition(order.status as Parameters<typeof assertOrderTransition>[0], 'payment_submitted');
  } catch (cause) {
    if (cause instanceof IllegalTransitionError) {
      throw new ValidationError(`This order is ${order.status} — payment can only be submitted before printing.`);
    }
    throw cause;
  }

  // Feature 4 (W7): enforce the payment window. An awaiting_payment order
  // has expiresAt = placedAt + orderExpiryMinutes (default 30 min). A
  // customer cannot submit a UTR for an expired order — the shopkeeper's
  // confirm would succeed on a stale total otherwise. The tracking page
  // already hides expired orders (404); this closes the submission gap.
  if (order.expiresAt && order.expiresAt.getTime() < Date.now()) {
    throw new ValidationError(
      'This order’s payment window has expired. Place a new order to continue.',
    );
  }

  if (input.method === 'upi') {
    if (!input.utr || !isValidUtr(input.utr)) {
      throw new ValidationError('Enter the 12-digit UTR / reference number from your UPI app.');
    }
  }

  // P9-Security §4 + Feature 4: amount mismatch flag. The customer's
  // declared amount must equal the order total exactly (paise — no float
  // tolerance). A mismatch means the customer paid the wrong amount and
  // the shopkeeper should NOT be told "this order is paid".
  if (input.method === 'upi' && input.declaredAmountPaise !== undefined && input.declaredAmountPaise !== order.totalAmountPaise) {
    throw new ValidationError(
      `Amount mismatch — you entered Rs ${(input.declaredAmountPaise / 100).toFixed(2)} but the order total is Rs ${(order.totalAmountPaise / 100).toFixed(2)}. Re-check the amount in your UPI app and try again.`,
    );
  }

  // Feature 4 (W1): idempotency guard. A double-tap on "submit UTR" must
  // not create two SUBMITTED Payment rows for the same order+method. The
  // partial unique index Payment_active_order_method_unique is the DB
  // backstop; this application-layer check gives a clean error message
  // and avoids a raw unique-violation 500. A REJECTED payment does not
  // block (the customer re-submits after a rejection — a new row is
  // expected). CONFIRMED/REFUNDED_NOTE are terminal and block resubmit.
  const existing = await db.findMany<{ id: string; status: string }>(
    'payment',
    { orderId: order.id, method: input.method },
    { limit: 10 },
  );
  const active = existing.find((p) => p.status === 'SUBMITTED' || p.status === 'PENDING');
  if (active) {
    // Idempotent: return the existing payment rather than creating a
    // duplicate. The customer sees the same "waiting for shopkeeper" state.
    return { paymentId: active.id, status: active.status };
  }

  // P9-Security §4: duplicate UTR detection. A single UTR can only
  // legitimately map to ONE order. If the customer resubmits the same UTR
  // for a DIFFERENT order, that's fraud (using one UPI payment to credit
  // two orders). We normalize the UTR (trim + uppercase) so cosmetic
  // differences (whitespace, case) cannot bypass the check.
  //
  // The authoritative guard is the DB partial unique index
  // Payment_utr_unique (created by ensure-refund-tables.sql + migration).
  // This application-layer check gives a clean error message BEFORE the
  // insert hits the constraint. We also catch P2002 on insert as a
  // race-condition backstop (two concurrent submissions with the same UTR).
  const normalizedUtr = input.utr ? input.utr.trim().toUpperCase() : input.utr;
  if (input.method === 'upi' && normalizedUtr) {
    const dupes = await db.findMany<{ id: string; orderId: string; status: string }>(
      'payment',
      { utr: normalizedUtr },
      { limit: 100 },
    );
    for (const p of dupes) {
      if (p.orderId === order.id) {
        // Same order: if the previous payment was REJECTED, the customer
        // may re-submit (they paid again — but they must use the NEW UTR
        // from the new payment, not the rejected one). If the previous
        // payment is still active, the idempotency guard above already
        // returned it. If it's REJECTED, block: the rejected UTR must not
        // be reused — the shopkeeper rejected it as invalid.
        if (p.status === 'REJECTED') {
          throw new ValidationError(
            `This UTR (${normalizedUtr}) was already submitted and rejected. If you paid again, use the new UTR from your latest UPI payment.`,
          );
        }
        continue;
      }
      // Different order — any non-REJECTED status blocks (fraud).
      if (p.status !== 'REJECTED') {
        throw new ValidationError(
          `This UTR (${normalizedUtr}) was already submitted for another order. Each UPI payment can only be linked to one order — if you meant to pay for both, make two separate UPI transfers.`,
        );
      }
    }
  }

  // P9-Security §4: screenshot size + type limits. The shopkeeper reviews
  // these on a phone — cap at 2 MB and require PNG or JPEG magic bytes.
  // Rejects oversized files (bandwidth + storage abuse) and wrong types
  // (a `.exe` renamed `.png` would crash the shopkeeper's image viewer).
  let screenshotKey: string | null = null;
  if (input.screenshotBytes && input.screenshotBytes.length > 0) {
    const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;
    if (input.screenshotBytes.length > MAX_SCREENSHOT_BYTES) {
      throw new ValidationError(
        `Screenshot is too large — the limit is 2 MB. Crop or downscale the image and try again.`,
      );
    }
    const sb = input.screenshotBytes;
    const isPng = sb.length >= 8 && sb[0] === 0x89 && sb[1] === 0x50 && sb[2] === 0x4e && sb[3] === 0x47;
    const isJpeg = sb.length >= 3 && sb[0] === 0xff && sb[1] === 0xd8;
    if (!isPng && !isJpeg) {
      throw new ValidationError(
        `Screenshot must be a PNG or JPEG image. Other formats are not accepted.`,
      );
    }
    const ext = isPng ? 'png' : 'jpg';
    const mime = isPng ? 'image/png' : 'image/jpeg';
    screenshotKey = `shops/${order.shopId}/orders/${order.id}/pay/screenshot-${Date.now()}.${ext}`;
    await getContainer().storage.put?.(screenshotKey, input.screenshotBytes, mime);
  }

  const payeeName = (shop?.upiPayeeName as string) ?? (shop?.name as string) ?? '';
  const upiIntentUrl = (shop?.upiId as string)
    ? buildUpiIntentUrl({ payeeUpi: shop?.upiId as string, payeeName, amountPaise: order.totalAmountPaise, orderShortId: (order.orderNumber ?? order.id.slice(0, 8)) })
    : null;

  let payment;
  try {
    payment = await repos.payments.createForOrder(order.id, {
      method: input.method,
      status: input.method === 'upi' ? 'SUBMITTED' : 'PENDING',
      amountPaise: order.totalAmountPaise,
      upiIntentUrl,
      utr: normalizedUtr ?? null,
      screenshotStorageKey: screenshotKey,
      confirmedBy: null,
      confirmedAt: null,
      rejectReason: null,
    });
  } catch (e) {
    // Race-condition backstop: two concurrent submissions with the same UTR
    // can both pass the application-layer check but the DB partial unique
    // index (Payment_utr_unique) rejects the second insert. Give a clean
    // error instead of a raw 500.
    if (isUniqueConstraintError(e) && input.method === 'upi' && normalizedUtr) {
      throw new ValidationError(
        `This UTR (${normalizedUtr}) was just submitted for another order. Each UPI payment can only be linked to one order.`,
      );
    }
    throw e;
  }

  await db.update('order', { id: order.id }, { status: 'payment_submitted', paymentUtr: normalizedUtr ?? null, updatedAt: new Date() });
  await repos.orderEvents.append(order.id, {
    type: 'payment_submitted',
    actorType: 'customer',
    actorId: null,
    data: { method: input.method, utr: normalizedUtr ?? null, amountPaise: order.totalAmountPaise },
  });
  await repos.notifications.createForShop(order.shopId, {
    kind: 'payment_submitted',
    orderId: order.id,
    payload: { amountPaise: order.totalAmountPaise, method: input.method, utr: normalizedUtr ?? null },
  });

  return { paymentId: payment.id, status: payment.status };
}

/** Cancel — only before PRINTING (state machine enforces). */
export async function cancelOrder(token: string, reason: string): Promise<{ cancelled: boolean }> {
  const db = getContainer().db;
  const order = await db.findOne<{ id: string; shopId: string; status: string; customerToken: string }>('order', { customerToken: token });
  if (!order) throw new NotFoundError('Order not found');
  assertOrderTransition(order.status as Parameters<typeof assertOrderTransition>[0], 'cancelled');
  await db.update('order', { id: order.id }, {
    status: 'cancelled',
    cancelledAt: new Date(),
    cancelReason: reason.slice(0, 300),
    updatedAt: new Date(),
  });
  // cancel any queued tasks
  const jobs = await repos.printJobs.findAllByShop(order.shopId, 200);
  for (const j of jobs) {
    if (j.fileId && (await repos.files.findById(j.fileId))?.orderId === order.id && ['queued', 'dispatched', 'assigned'].includes(j.status)) {
      await repos.printJobs.update(j.id, { status: 'cancelled', lastError: 'Order cancelled by customer' });
    }
  }
  await repos.orderEvents.append(order.id, { type: 'cancelled', actorType: 'customer', actorId: null, data: { reason: reason.slice(0, 300) } });
  return { cancelled: true };
}

// ── One-tap reorder (research item #3, P1) ──────────────────────────────────

/** Order statuses a customer may reorder FROM — every TERMINAL state (the
 *  state machine has no outgoing transitions from these, so the source order
 *  can never change under the clone). An in-progress order is refused: the
 *  customer still owns a live path to payment/print for it. */
const REORDERABLE_STATUSES = ['collected', 'cancelled', 'failed', 'expired'];

/** Privacy-SLA hard cap on how long ANY shop keeps files, regardless of the
 *  shop's retentionHours: "24 hours after pickup, 7 days at most" (see
 *  /privacy, which mirrors the cleanup cron's contract). */
const RETENTION_MAX_MS = 7 * 24 * 3_600_000;

/** The dedup window: a second reorder tap within this period returns the
 *  EXISTING open reorder instead of creating another one (guards the
 *  double-tap / impatient-refresh case without a DB uniqueness constraint). */
const REORDER_DEDUP_MS = 10 * 60_000;

/** A single file's print spec, flattened for the FILES_EXPIRED payload so the
 *  client can offer "re-create with the same settings" from real data. */
export type ReorderFileSummary = {
  name: string;
  pages: number | null;
  copies: number;
  paperSize: string;
  paperType: string;
  sides: string;
  pagesPerSheet: number;
  colorPages: number;
};

/** printSpec row shape (mirrors the Prisma PrintSpec model; read via the
 *  adapter exactly like `placeOrder` reads it). */
type ReorderSpecRow = {
  copies: number;
  paperSize: string;
  paperType: string;
  orientation: string;
  sides: string;
  duplexEdge: string;
  pagesPerSheet: number;
  scale: string;
  collate: boolean;
  pageRangeText: string | null;
  pageModes: Array<{ page: number; mode: string }> | unknown;
};

/**
 * Compute when the source order's files fall out of retention.
 *
 * The product promise (shop landing page + /privacy) is: files are deleted
 * `retentionHours` (Shop.retentionHours, default 24) after PICKUP, and 7 days
 * at most. So the deadline is the EARLIER of:
 *   - anchor + retentionHours, where anchor is the last lifecycle milestone
 *     the order reached (collected → ready → paid → placed → created), and
 *   - (placedAt ?? createdAt) + 7 days — the hard SLA cap.
 *
 * For a never-collected order (cancelled / expired) the anchor degrades to
 * placedAt, i.e. retentionHours after placement — the conservative reading
 * (a shop that never picked the order up still counts the clock from when
 * the customer placed it).
 */
function fileRetentionDeadline(
  order: { collectedAt: Date | null; readyAt: Date | null; paidAt: Date | null; placedAt: Date | null; createdAt: Date },
  retentionHours: number,
): Date {
  const anchor = order.collectedAt ?? order.readyAt ?? order.paidAt ?? order.placedAt ?? order.createdAt;
  const placedAnchor = order.placedAt ?? order.createdAt;
  return new Date(Math.min(
    anchor.getTime() + retentionHours * 3_600_000,
    placedAnchor.getTime() + RETENTION_MAX_MS,
  ));
}

/**
 * One-tap reorder — clone a TERMINAL order into a fresh, payable order.
 *
 * The customer holds the source order's tracking token (`/o/[token]` — the
 * token IS the auth, exactly like cancel/payment). Mirrors the normal
 * placement path end-to-end so money math, notifications and the state
 * machine stay in ONE place:
 *
 *   1. Resolve the source order by token (404 on unknown — same shape as
 *      every other /o/[token] route, so tokens cannot be enumerated).
 *   2. Dedup: if an earlier reorder from THIS source order is still open
 *      (`awaiting_payment`, inside its payment window, created < 10 min ago)
 *      return it instead of duplicating (see REORDER_DEDUP_MS).
 *   3. Gate on the shop's acceptingOrders / isOpen flags — the same guard
 *      `placeOrder` applies (it re-checks too; this fails fast BEFORE any
 *      rows are written).
 *   4. Retention gate: if the source files are past the shop's retention
 *      deadline — or the normalized PDFs are verifiably GONE from storage
 *      (`storage.head`) — throw the structured 409 FILES_EXPIRED error with
 *      the order's spec summary + shop slug so the client can send the
 *      customer to the shop page to re-create the order.
 *   5. Clone: new draft order (fresh 128-bit token via the existing
 *      `createWithUniqueToken` mint) + new PrintFile rows that REFERENCE the
 *      same stored bytes (no copy — the normalized PDF is immutable) + new
 *      PrintSpec rows copied verbatim.
 *   6. Place via the EXISTING `placeOrder`: it re-prices server-side from
 *      the cloned specs, mints a fresh orderNumber + pickupCode, transitions
 *      draft → awaiting_payment (or → queued for counter-payment shops),
 *      sets the payment window, and fires the new_order notification +
 *      realtime event. Add-on selections are NOT cloned (the price snapshot
 *      stores labels only, not add-on ids — follow-up note in the feature
 *      docs); urgent IS cloned.
 *
 * The caller then redirects the customer to /o/[newToken] to pay.
 *
 * @param token      the SOURCE order's tracking token (the credential).
 * @param customerId optional signed-in customer id (resolved + verified by
 *                   the route, never trusted from the body) — links the
 *                   reorder to the customer's account history, mirroring
 *                   POST /api/v1/s/[slug]/orders.
 */
export async function reorderOrder(token: string, customerId: string | null = null): Promise<{
  orderId: string;
  /** The NEW order's tracking token — redirect to `/o/[token]`. */
  token: string;
  /** Client-relative tracking URL (`/o/<token>`). */
  url: string;
  orderNumber: string;
  pickupCode: string;
  totalPaise: number;
  /** True when an existing open reorder was returned instead of creating one. */
  deduplicated: boolean;
}> {
  const db = getContainer().db;

  // ── 1. Token → source order (same lookup + 404 as cancel/track). ──
  const order = await db.findOne<{
    id: string; shopId: string; status: string; customerToken: string;
    customerName: string | null; customerPhone: string | null; notes: string | null;
    urgent: boolean; orderNumber: string | null;
    collectedAt: Date | null; readyAt: Date | null; paidAt: Date | null;
    placedAt: Date | null; createdAt: Date;
  }>('order', { customerToken: token });
  if (!order) throw new NotFoundError('Order not found');

  if (!REORDERABLE_STATUSES.includes(order.status)) {
    throw new ValidationError('This order is still in progress — only finished orders can be reordered.');
  }

  const shop = await db.findOne<Record<string, unknown>>('shop', { id: order.shopId });
  if (!shop) throw new NotFoundError('Shop not found');

  // ── 2. Dedup: reuse an identical OPEN reorder from the last 10 minutes. ──
  // The linkage lives in the SOURCE order's event trail (`reorder_placed`
  // events, appended on every successful reorder below) — cheap to scan
  // (one order's events) and no schema change. Events come back
  // createdAt-asc, so scanning newest-first we can stop at the first event
  // older than the window.
  const sourceEvents = await repos.orderEvents.forOrder(order.id);
  const dedupCutoff = Date.now() - REORDER_DEDUP_MS;
  for (let i = sourceEvents.length - 1; i >= 0; i--) {
    const evt = sourceEvents[i];
    if (evt.createdAt.getTime() < dedupCutoff) break; // older events can't qualify
    if (evt.type !== 'reorder_placed') continue;
    const targetId = (evt.data as { reorderOrderId?: unknown } | null)?.reorderOrderId;
    if (typeof targetId !== 'string') continue;
    const existing = await db.findOne<{
      id: string; customerToken: string; status: string; orderNumber: string | null;
      pickupCode: string | null; totalAmountPaise: number; expiresAt: Date | null;
    }>('order', { id: targetId });
    // "Open" = still awaiting payment AND inside its payment window. A
    // cancelled / paid / window-expired earlier reorder does NOT block —
    // the customer genuinely wants a fresh one.
    if (
      existing &&
      existing.status === 'awaiting_payment' &&
      (!existing.expiresAt || existing.expiresAt.getTime() > Date.now())
    ) {
      return {
        orderId: existing.id,
        token: existing.customerToken,
        url: `/o/${existing.customerToken}`,
        orderNumber: existing.orderNumber ?? '',
        pickupCode: existing.pickupCode ?? '',
        totalPaise: existing.totalAmountPaise,
        deduplicated: true,
      };
    }
  }

  // ── 3. Shop gates — identical guard to placeOrder (which re-checks). ──
  if ((shop.acceptingOrders as boolean) === false || (shop.isOpen as boolean) === false) {
    throw new ValidationError('This shop is not accepting orders right now.');
  }

  // ── 4. Files + specs + retention gate. ──
  const files = await repos.files.findByOrder(order.id);
  const printable = files.filter(f => f.status === 'ready' && f.pdfStorageKey);

  // Spec summary is needed for the FILES_EXPIRED payload — build it up-front
  // so EVERY expiry path (no files / past deadline / purged bytes) returns
  // the same structured context.
  const specByFile = new Map<string, ReorderSpecRow>();
  for (const f of files) {
    const spec = await db.findOne<ReorderSpecRow>('printSpec', { orderFileId: f.id });
    if (spec) specByFile.set(f.id, spec);
  }
  const summary: ReorderFileSummary[] = files.map(f => {
    const spec = specByFile.get(f.id);
    const pageModes = spec && Array.isArray(spec.pageModes) ? spec.pageModes : [];
    return {
      name: f.originalFilename,
      pages: f.pageCount,
      copies: spec?.copies ?? f.copies,
      paperSize: spec?.paperSize ?? f.paperSize,
      paperType: spec?.paperType ?? 'PLAIN',
      sides: spec?.sides ?? (f.duplex ? 'DOUBLE' : 'SINGLE'),
      pagesPerSheet: spec?.pagesPerSheet ?? 1,
      colorPages: pageModes.filter(m => m?.mode === 'color').length,
    };
  });
  const filesExpired = () => new AppError(
    'The files from this order are no longer available — shops keep order files for a limited time after pickup. Start a new order at the shop to print again.',
    'FILES_EXPIRED',
    409,
    { summary, shopSlug: shop.slug as string, shopName: shop.name as string },
  );

  if (printable.length === 0) throw filesExpired();

  const retentionHours = Number(shop.retentionHours ?? 24) || 24;
  if (Date.now() >= fileRetentionDeadline(order, retentionHours).getTime()) {
    throw filesExpired();
  }

  // Authoritative check: the normalized PDF must still EXIST in storage.
  // `head` is a cheap metadata call (no download). null → the cleanup cron /
  // operator already deleted the bytes → expired. A THROWN error (storage
  // disabled / provider hiccup) is NOT treated as expiry — the time-window
  // check above already decided the bytes are in retention.
  const storage = getContainer().storage;
  for (const f of printable) {
    let present: boolean | null = null;
    try {
      present = (await storage.head(f.pdfStorageKey as string)) !== null;
    } catch {
      present = null; // unverifiable — fall back to the deadline verdict
    }
    if (present === false) throw filesExpired();
  }

  // Every printable file needs its spec — placeOrder would refuse to price a
  // spec-less file, and a half-cloned order is worse than a clean refusal.
  for (const f of printable) {
    if (!specByFile.has(f.id)) {
      throw new ValidationError(`Choose print options for ${f.originalFilename} first.`);
    }
  }

  // ── 5. Clone: fresh draft order + file rows referencing the same bytes. ──
  // Mirrors uploads/init: createWithUniqueToken mints the 128-bit tracking
  // token, then the row is flipped to 'draft' so placeOrder's transition
  // (draft → awaiting_payment / queued) matches the normal flow.
  const draft = await repos.orders.createWithUniqueToken(
    order.shopId,
    {
      customerPhone: order.customerPhone ?? null,
      notes: order.notes ?? null,
      regenerateCustomerToken: () =>
        crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, ''),
    },
    (c, a) => String(900 + c + a),
  );
  await db.update('order', { id: draft.id }, { status: 'draft' });
  await repos.orderEvents.append(draft.id, {
    type: 'draft_created',
    actorType: 'customer',
    actorId: null,
    data: { via: 'reorder', sourceOrderId: order.id, sourceOrderNumber: order.orderNumber },
  });

  for (const f of printable) {
    const clone = await repos.files.create({
      orderId: draft.id,
      originalFilename: f.originalFilename,
      // Same stored objects — the normalized PDF is immutable, so both orders
      // can safely reference it (v1 trade-off: a future purge of the SOURCE
      // order's keys would also affect the clone; retention gating above is
      // what makes that window moot).
      storageKey: f.storageKey,
      mimeType: f.mimeType,
      sizeBytes: f.sizeBytes,
      pageCount: f.pageCount,
      pageCountSource: f.pageCountSource,
      status: 'ready',
      pdfStorageKey: f.pdfStorageKey,
      pageWidthPt: f.pageWidthPt,
      pageHeightPt: f.pageHeightPt,
      sha256: f.sha256,
      checksum: f.checksum,
      failReason: null,
    });
    // Display fields repos.files.create doesn't accept — set in a second
    // write, exactly like the file-options routes do.
    await repos.files.update(clone.id, {
      copies: f.copies,
      colorMode: f.colorMode,
      pageRange: f.pageRange,
      paperSize: f.paperSize,
      duplex: f.duplex,
      pricePaise: f.pricePaise,
    });

    const spec = specByFile.get(f.id) as ReorderSpecRow;
    await db.insert('printSpec', {
      id: crypto.randomUUID(),
      orderFileId: clone.id,
      copies: spec.copies,
      paperSize: spec.paperSize,
      paperType: spec.paperType,
      orientation: spec.orientation,
      sides: spec.sides,
      duplexEdge: spec.duplexEdge,
      pagesPerSheet: spec.pagesPerSheet,
      scale: spec.scale,
      collate: spec.collate,
      pageRangeText: spec.pageRangeText,
      pageModes: spec.pageModes,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  // ── 6. Place it through the SAME path as a normal order. ──
  // clientTotalPaise is null (no client quote to disagree with), urgent is
  // cloned, add-ons are not (see doc comment), and the note is null so the
  // cloned order keeps the draft's (== source's) notes.
  const placed = await placeOrder(
    shop,
    { id: draft.id, customerToken: draft.customerToken, status: 'draft', notes: draft.notes ?? null },
    [],
    order.urgent,
    null,
    order.customerName ?? null,
    order.customerPhone ?? null,
    null,
    customerId,
  );

  // Record the reorder on the SOURCE order — the dedup marker (read in step
  // 2) and a customer-visible "Reordered" entry in the source's timeline.
  await repos.orderEvents.append(order.id, {
    type: 'reorder_placed',
    actorType: 'customer',
    actorId: null,
    data: { reorderOrderId: placed.orderId, reorderOrderNumber: placed.orderNumber },
  });

  return {
    orderId: placed.orderId,
    token: placed.token,
    url: `/o/${placed.token}`,
    orderNumber: placed.orderNumber,
    pickupCode: placed.pickupCode,
    totalPaise: placed.totalPaise,
    deduplicated: false,
  };
}

/** Tracking payload for /o/[token] — no login. */
export async function orderTracking(token: string) {
  const db = getContainer().db;
  const order = await db.findOne<{ id: string; shopId: string; status: string; expiresAt: Date | null; pickupCode: string | null; orderNumber: string | null; customerName: string | null; customerToken: string; totalAmountPaise: number; subtotalPaise: number; addonsPaise: number; urgent: boolean; placedAt: Date | null; paidAt: Date | null; readyAt: Date | null; collectedAt: Date | null; cancelledAt: Date | null; cancelReason: string | null; priceSnapshot: unknown; paymentModeAtOrder: string | null }>('order', { customerToken: token });
  if (!order) throw new NotFoundError('Order not found');
  // P9-Security §1: an expired awaiting_payment order is treated the SAME as
  // an unknown token — return NotFoundError so the response shape matches
  // the unknown-token case (no enumeration). The order is still in the DB
  // for the shopkeeper's records, but the customer URL no longer resolves.
  // We only do this for `awaiting_payment` (the pre-payment window); after
  // payment the order is durable and the customer should always be able to
  // track it, even if the shop is slow to mark it ready / collected.
  if (order.status === 'awaiting_payment' && order.expiresAt && order.expiresAt.getTime() < Date.now()) {
    throw new NotFoundError('Order not found');
  }
  const shop = await db.findOne<{ id: string; name: string; address: string; phone: string; upiId: string | null; upiPayeeName: string | null; latitude?: number | null; longitude?: number | null }>('shop', { id: order.shopId });
  const files = await repos.files.findByOrder(order.id);
  const events = await repos.orderEvents.forOrder(order.id);
  const payments = await repos.payments.forOrder(order.id);
  const tasks: Array<Record<string, unknown>> = [];
  for (const f of files) {
    const fileTasks = await repos.printJobs.findByFile(f.id);
    tasks.push(...fileTasks.map(t => ({
      id: t.id,
      fileId: f.id,
      kind: t.kind,
      colorMode: t.colorMode,
      sheetCount: t.sheetCount,
      copies: t.copies ?? null,
      setLabel: t.setLabel,
      status: t.status,
      printerId: t.printerId,
      lastError: t.lastError,
    })));
  }
  // UPI intent URL for the tracking page's payment card (QR + "Open UPI
  // app"). Prefer the payment attempt's recorded URL — it pins the
  // amount/reference exactly as the customer saw at submit time. When
  // there is no payment record yet (a first-time awaiting_payment
  // order — the customer just opened the tracking link instead of
  // paying in the studio), build a fresh one from the shop's VPA so
  // the tracking page still shows the scannable QR + app button.
  // Never throw here: a GET must not 500 because a shop's VPA went
  // invalid after the order was placed.
  let upiIntentUrl = payments[0]?.upiIntentUrl ?? null;
  if (!upiIntentUrl && shop?.upiId) {
    try {
      upiIntentUrl = buildUpiIntentUrl({
        payeeUpi: shop.upiId,
        payeeName: (shop.upiPayeeName as string) ?? shop.name,
        amountPaise: order.totalAmountPaise,
        orderShortId: order.orderNumber ?? order.id.slice(0, 8),
      });
    } catch {
      upiIntentUrl = null;
    }
  }
  return {
    order: {
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      totalPaise: order.totalAmountPaise,
      subtotalPaise: order.subtotalPaise,
      addonsPaise: order.addonsPaise,
      pickupCode: order.pickupCode,
      urgent: order.urgent,
      placedAt: order.placedAt,
      paidAt: order.paidAt,
      readyAt: order.readyAt,
      collectedAt: order.collectedAt,
      cancelledAt: order.cancelledAt,
      cancelReason: order.cancelReason,
      priceSnapshot: order.priceSnapshot,
      paymentModeAtOrder: order.paymentModeAtOrder,
    },
    shop: shop ? {
      name: shop.name,
      address: shop.address,
      phone: shop.phone,
      // Coordinates for directions / map links; null until the
      // shopkeeper sets a location (worker A's Shop columns).
      latitude: shop.latitude ?? null,
      longitude: shop.longitude ?? null,
    } : null,
    upiIntentUrl,
    payment: payments[0] ? { method: payments[0].method, status: payments[0].status, utr: payments[0].utr, rejectReason: payments[0].rejectReason } : null,
    // Per-file print config + individual price, so the tracking page can
    // show what each document costs (not just the order total).
    files: files.map(f => ({
      id: f.id,
      name: f.originalFilename,
      status: f.status,
      pageCount: f.pageCount,
      colorSuggestion: f.colorSuggestion,
      copies: f.copies,
      colorMode: f.colorMode,
      pageRange: f.pageRange,
      paperSize: f.paperSize,
      duplex: f.duplex,
      pricePaise: f.pricePaise,
    })),
    tasks,
    events: events.map(e => ({ type: e.type, actorType: e.actorType, at: e.createdAt, data: e.data })),
  };
}

/** Shopkeeper confirms a SUBMITTED payment → order PAID → tasks built. */
export async function confirmPayment(orderId: string, shopId: string, confirmedBy: string, method?: 'upi' | 'counter_cash' | 'counter_upi'): Promise<{ status: string; tasksCreated: number }> {
  const db = getContainer().db;
  const order = await db.findOne<{ id: string; shopId: string; status: string }>('order', { id: orderId });
  if (!order || order.shopId !== shopId) throw new NotFoundError('Order not found');
  const payments = await repos.payments.forOrder(order.id);
  const payment = payments[0];
  if (!payment) throw new NotFoundError('No payment for this order');
  // Feature 4 (W6): use the payment state machine. If the payment is
  // already CONFIRMED, this is an idempotent re-confirm (double-click) —
  // return the current order state WITHOUT re-building tasks or re-
  // transitioning the order. A REJECTED/REFUNDED_NOTE payment cannot
  // become CONFIRMED (the state machine throws).
  if (payment.status === 'CONFIRMED') {
    return { status: order.status, tasksCreated: 0 };
  }
  try {
    assertPaymentTransition(payment.status as 'PENDING' | 'SUBMITTED' | 'CONFIRMED' | 'REJECTED' | 'REFUNDED_NOTE', 'CONFIRMED');
  } catch {
    throw new ValidationError(`This payment is ${payment.status} and cannot be confirmed.`);
  }

  // counter payment (PENDING) confirms straight to PAID; UPI SUBMITTED too
  await repos.payments.update(payment.id, {
    status: 'CONFIRMED',
    method: method ?? payment.method,
    confirmedBy,
    confirmedAt: new Date(),
  });
  assertOrderTransition(order.status as Parameters<typeof assertOrderTransition>[0], 'paid');
  await db.update('order', { id: order.id }, { status: 'paid', paidAt: new Date(), updatedAt: new Date() });
  await repos.orderEvents.append(order.id, { type: 'payment_confirmed', actorType: 'shop', actorId: confirmedBy, data: { method: method ?? payment.method } });
  // Feature 4: notify the shopkeeper that payment is confirmed (in addition
  // to the order event). This is the counterpart to the payment_submitted
  // notification — the shopkeeper's queue is now cleared for this order.
  await repos.notifications.createForShop(order.shopId, {
    kind: 'payment_confirmed',
    orderId: order.id,
    payload: { method: method ?? payment.method, amountPaise: payment.amountPaise },
  });

  // paid → queued + build tasks
  assertOrderTransition('paid', 'queued');
  await db.update('order', { id: order.id }, { status: 'queued', updatedAt: new Date() });
  const { buildTasksForOrder } = await import('@/lib/dispatch/task-builder');
  const built = await buildTasksForOrder(order.id);
  await repos.orderEvents.append(order.id, { type: 'queued', actorType: 'system', actorId: null, data: { tasksCreated: built.tasksCreated } });
  return { status: 'queued', tasksCreated: built.tasksCreated };
}

/** Shopkeeper rejects a UPI submission (wrong amount, not received…). */
export async function rejectPayment(orderId: string, shopId: string, confirmedBy: string, reason: string): Promise<{ status: string }> {
  const db = getContainer().db;
  const order = await db.findOne<{ id: string; shopId: string; status: string }>('order', { id: orderId });
  if (!order || order.shopId !== shopId) throw new NotFoundError('Order not found');
  const payments = await repos.payments.forOrder(order.id);
  const payment = payments[0];
  if (!payment) throw new NotFoundError('No payment for this order');
  // Feature 4 (W6): if the payment is already REJECTED, this is an
  // idempotent re-reject (double-click) — return the current order state
  // WITHOUT re-transitioning. A CONFIRMED/REFUNDED_NOTE payment cannot
  // be rejected (use the refund flow for CONFIRMED).
  if (payment.status === 'REJECTED') {
    return { status: order.status };
  }
  try {
    assertPaymentTransition(payment.status as 'PENDING' | 'SUBMITTED' | 'CONFIRMED' | 'REJECTED' | 'REFUNDED_NOTE', 'REJECTED');
  } catch {
    throw new ValidationError(`This payment is ${payment.status} and cannot be rejected.`);
  }
  await repos.payments.update(payment.id, { status: 'REJECTED', confirmedBy, rejectReason: reason.slice(0, 300) });
  // the customer can resubmit a UTR — back to awaiting_payment
  assertOrderTransition(order.status as Parameters<typeof assertOrderTransition>[0], 'awaiting_payment');
  await db.update('order', { id: order.id }, { status: 'awaiting_payment', paymentUtr: null, updatedAt: new Date() });
  await repos.orderEvents.append(order.id, { type: 'payment_rejected', actorType: 'shop', actorId: confirmedBy, data: { reason: reason.slice(0, 300) } });
  return { status: 'awaiting_payment' };
}

/** After a task status change: move the order through printing → partially
 *  printed → ready (READY only when ALL tasks printed). */
export async function refreshOrderPrintState(orderId: string): Promise<string> {
  const db = getContainer().db;
  const order = await db.findOne<{ id: string; shopId: string; status: string }>('order', { id: orderId });
  if (!order) throw new NotFoundError('Order not found');
  const files = await repos.files.findByOrder(orderId);
  const statuses: string[] = [];
  for (const f of files) {
    const tasks = await repos.printJobs.findByFile(f.id);
    statuses.push(...tasks.map(t => t.status));
  }
  if (statuses.length === 0) return order.status;
  const allPrinted = statuses.every(s => s === 'printed' || s === 'completed' || s === 'cancelled');
  const anyProgress = statuses.some(s => ['dispatched', 'received', 'printing', 'spooled', 'printed', 'completed', 'uncertain', 'failed', 'cancelled'].includes(s));

  let target = order.status as Parameters<typeof assertOrderTransition>[0];
  if (allPrinted && ['printing', 'partially_printed', 'queued'].includes(order.status)) {
    target = assertOrderTransition(order.status as Parameters<typeof assertOrderTransition>[0], 'ready');
    await db.update('order', { id: order.id }, { status: 'ready', readyAt: new Date(), updatedAt: new Date() });
    await repos.orderEvents.append(orderId, { type: 'ready', actorType: 'system', actorId: null, data: null });
    // Feature 8: emit realtime event for order ready
    try {
      getContainer().realtime.publish(`shop:${(await repos.orders.findById(orderId))?.shopId ?? ''}`, 'order:ready', {
        orderId, orderNumber: (await repos.orders.findById(orderId))?.orderNumber,
      }).catch(() => {});
    } catch {}
    await repos.notifications.createForShop(order.shopId, { kind: 'order_ready', orderId, payload: {} });
  } else if (anyProgress && ['queued', 'printing'].includes(order.status)) {
    const somePrinted = statuses.some(s => s === 'printed' || s === 'completed');
    const next = somePrinted ? 'partially_printed' : 'printing';
    if (order.status !== next) {
      target = assertOrderTransition(order.status as Parameters<typeof assertOrderTransition>[0], next as Parameters<typeof assertOrderTransition>[0]);
      await db.update('order', { id: order.id }, { status: next, updatedAt: new Date() });
      await repos.orderEvents.append(orderId, { type: next, actorType: 'agent', actorId: null, data: null });
    }
  }
  return target;
}
