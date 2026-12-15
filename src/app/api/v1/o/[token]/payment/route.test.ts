import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * CL-017 contract tests — the tracking page's payment bodies vs the route.
 *
 * Original defect: the payment route requires `declaredAmountPaise`
 * (Feature 4 W2), but the tracking page's online submit, counter-pay, and
 * OFFLINE-QUEUE enqueue bodies all omitted it. Every UTR resubmission
 * from the tracking page failed validation online; offline ones were
 * silently dropped by the queue's 4xx handling after the UI toast promised
 * auto-submission — the customer believed the reference was submitted,
 * the shop never saw it.
 *
 * Acceptance (audit CL-017):
 *   1. The EXACT body shape the page enqueues posts successfully (UTR
 *      recorded, visible to the shop).
 *   2. The counter-pay body shape succeeds.
 *   3. The legacy body WITHOUT declaredAmountPaise is rejected — the
 *      regression this test pins.
 *   4. A forced 4xx replay drop is SURFACED (QUEUE_DROPPED_EVENT) instead
 *      of silent success.
 */

import { setContainerForTesting } from '@/lib/container';
import type { Container } from '@/lib/container';
import {
  InMemoryDatabaseAdapter,
  InMemoryCacheAdapter,
  InMemoryStorageAdapter,
  InMemoryRealtimeAdapter,
  InMemoryQueueAdapter,
  StubEmailAdapter,
  StubSmsAdapter,
  StubLoggerAdapter,
} from '@platform/adapters';
import { JwtAuthAdapter } from '@/lib/auth/jwt-auth.adapter';
import { POST as submitPaymentRoute } from './route';
import { enqueue, replayQueue, clearQueue, QUEUE_DROPPED_EVENT, getQueue } from '@/lib/customer/offline-queue';

let container: Container;
const SHOP_ID = crypto.randomUUID();
const ORDER_TOKEN = 'ORDERTESTTOKEN123';
const TOTAL_PAISE = 50000; // ₹500
const UTR = '123456789012';

beforeEach(async () => {
  container = {
    db: new InMemoryDatabaseAdapter(),
    storage: new InMemoryStorageAdapter(),
    payment: {} as never,
    paymentRegistry: {} as never,
    realtime: new InMemoryRealtimeAdapter(),
    cache: new InMemoryCacheAdapter(),
    queue: new InMemoryQueueAdapter(),
    email: new StubEmailAdapter(),
    sms: new StubSmsAdapter(),
    logger: new StubLoggerAdapter(),
    auth: new JwtAuthAdapter(
      {
        accessSecret: 'test-access-secret-min-32-chars-long',
        refreshSecret: 'test-refresh-secret-min-32-chars-long',
        accessTtlSeconds: 900,
        refreshTtlSeconds: 2592000,
      },
      new InMemoryCacheAdapter(),
    ),
  };
  setContainerForTesting(container);

  await container.db.insert('shop', {
    id: SHOP_ID,
    name: 'Contract Test Shop',
    slug: `contract-${SHOP_ID.slice(0, 8)}`,
    ownerUserId: 'owner-1',
    upiId: 'shop@upi',
    paymentProvider: 'upi',
    paymentCredentials: null,
    pricingConfig: '{}',
    address: 'x',
    phone: '999',
    timezone: 'Asia/Kolkata',
    isActive: true,
    isTest: false,
    subscriptionTier: 'free',
    subscriptionExpiresAt: null,
    description: null,
    businessHours: null,
    logoUrl: null,
    upiQrStorageKey: null,
    servicesJson: null,
    paymentPhone: null,
    paymentInstructions: null,
    cashOnPickup: false,
    paymentMethods: 'both',
    pamphletEnabled: false,
    pamphletPricePaise: 0,
    pamphletName: null,
    upiPayeeName: null,
    isOpen: true,
    acceptingOrders: true,
    openingHours: null,
    latitude: null,
    longitude: null,
    fullAddress: null,
    city: null,
    state: null,
    pincode: null,
    locationVerified: false,
    locationUpdatedAt: null,
    languages: '["en"]',
    retentionHours: 24,
    paymentMode: 'UPI_THEN_PRINT',
    autoConfirmCounterPayment: false,
    colorSheetBilling: 'PER_PAGE_ACTUAL',
    orderExpiryMinutes: 30,
    urgencySurchargePaise: 0,
    scheduledOrders: false,
    minutesPerPageBw: 1,
    minutesPerPageColor: 2,
    syncRev: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  await container.db.insert('order', {
    id: crypto.randomUUID(),
    shopId: SHOP_ID,
    customerToken: ORDER_TOKEN,
    status: 'awaiting_payment',
    totalAmountPaise: TOTAL_PAISE,
    currency: 'INR',
    paymentProvider: null,
    paymentTxnId: null,
    paymentUtr: null,
    paidAt: null,
    customerName: 'Test',
    customerPhone: '9999999999',
    customerId: null,
    notes: null,
    orderNumber: '1001',
    pickupCode: '5555',
    subtotalPaise: TOTAL_PAISE,
    addonsPaise: 0,
    priceSnapshot: null,
    placedAt: new Date(),
    readyAt: null,
    collectedAt: null,
    cancelledAt: null,
    cancelReason: null,
    urgent: false,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    paymentModeAtOrder: null,
    scheduledFor: null,
    tokenNumber: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
});

// The offline queue writes to window/localStorage — provide a DOM-ish
// environment so the queue code paths run. The stub implements a minimal
// (but functional) event registry so QUEUE_DROPPED_EVENT listeners really
// receive what sendOnce dispatches.
type Listener = (e: { type: string; detail?: unknown }) => void;
const listenersByType = new Map<string, Set<Listener>>();

beforeEach(() => {
  listenersByType.clear();
  vi.stubGlobal('window', {
    localStorage: {
      store: new Map<string, string>(),
      getItem(k: string) { return this.store.get(k) ?? null; },
      setItem(k: string, v: string) { this.store.set(k, v); },
      removeItem(k: string) { this.store.delete(k); },
    },
    addEventListener(type: string, cb: Listener) {
      if (!listenersByType.has(type)) listenersByType.set(type, new Set());
      listenersByType.get(type)!.add(cb);
    },
    removeEventListener(type: string, cb: Listener) {
      listenersByType.get(type)?.delete(cb);
    },
    dispatchEvent(e: { type: string; detail?: unknown }) {
      for (const cb of listenersByType.get(e.type) ?? []) cb(e);
      return true;
    },
    CustomEvent: class CustomEvent {
      constructor(public type: string, public init?: { detail?: unknown }) {}
    },
  } as unknown as Window & typeof globalThis);
  clearQueue();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function post(body: unknown): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/v1/o/${ORDER_TOKEN}/payment`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return submitPaymentRoute(req, { params: Promise.resolve({ token: ORDER_TOKEN }) } as never);
}

describe('CL-017 — tracking-page payment body shapes vs the route contract', () => {
  it('the exact enqueued body shape (with declaredAmountPaise) posts successfully', async () => {
    // EXACTLY what the fixed tracking page enqueues offline:
    const enqueuedBody = {
      method: 'upi',
      utr: UTR,
      declaredAmountPaise: TOTAL_PAISE,
    };
    const res = await post(enqueuedBody);
    expect(res.status).toBe(200);

    // The payment is recorded and visible to the shop.
    const payments = (await container.db.findMany('payment', { utr: UTR })) as Array<Record<string, unknown>>;
    expect(payments.length).toBe(1);
    expect(payments[0].status).toBe('SUBMITTED');

    // The order advanced out of awaiting_payment.
    const [order] = (await container.db.findMany('order', { customerToken: ORDER_TOKEN })) as Array<Record<string, unknown>>;
    expect(order.status).toBe('payment_submitted');
  });

  it('counter-pay body shape (with declaredAmountPaise) succeeds', async () => {
    const res = await post({ method: 'counter_cash', declaredAmountPaise: TOTAL_PAISE });
    expect(res.status).toBe(200);
    const payments = (await container.db.findMany('payment', { method: 'counter_cash' })) as Array<Record<string, unknown>>;
    expect(payments.length).toBe(1);
  });

  it('the LEGACY body (no declaredAmountPaise) is rejected — pins the regression', async () => {
    const res = await post({ method: 'upi', utr: UTR });
    expect(res.status).toBe(400);
    // And nothing was recorded — the shop never sees this UTR.
    expect((await container.db.findMany('payment', { utr: UTR })).length).toBe(0);
  });

  it('a wrong declaredAmountPaise is rejected (AMOUNT_MISMATCH semantics)', async () => {
    const res = await post({ method: 'upi', utr: UTR, declaredAmountPaise: TOTAL_PAISE - 100 });
    expect(res.status).toBe(400);
  });
});

describe('CL-017 — offline-queue drop surfacing', () => {
  it('a forced 400 replay fires QUEUE_DROPPED_EVENT instead of silent success', async () => {
    const events: Array<unknown> = [];
    const listener = (e: Event) => events.push((e as CustomEvent).detail);
    window.addEventListener(QUEUE_DROPPED_EVENT, listener as EventListener);

    // Enqueue a payment declaration whose body FAILS validation server-side
    // (the pre-fix legacy shape).
    enqueue({
      url: `/api/v1/o/${ORDER_TOKEN}/payment`,
      method: 'POST',
      body: { method: 'upi', utr: UTR, declaredAmountPaise: TOTAL_PAISE },
    });
    expect(getQueue().length).toBe(1);

    // Mock fetch to answer 400 — the server rejected the replay.
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":{}}', { status: 400 })));

    // The queue must be online to replay.
    vi.stubGlobal('navigator', { onLine: true });
    await replayQueue();

    // The action was dropped…
    expect(getQueue().length).toBe(0);
    // …and the drop was SURFACED.
    expect(events.length).toBe(1);
    const detail = events[0] as { url?: string; status?: number };
    expect(detail.url).toContain('/payment');
    expect(detail.status).toBe(400);

    window.removeEventListener(QUEUE_DROPPED_EVENT, listener as EventListener);
    vi.stubGlobal('fetch', realFetch);
  });
});
