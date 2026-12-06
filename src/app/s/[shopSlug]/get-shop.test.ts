import { describe, expect, it, beforeEach, vi } from 'vitest';
import {
  InMemoryDatabaseAdapter,
  InMemoryCacheAdapter,
  InMemoryStorageAdapter,
  InMemoryRealtimeAdapter,
  InMemoryQueueAdapter,
  StubEmailAdapter,
  StubSmsAdapter,
  StubLoggerAdapter,
  UpiDeepLinkPaymentAdapter,
} from '@platform/adapters';
import type { DatabaseAdapter } from '@platform/core/interfaces';
import type { Shop } from '@platform/core/domain';
import { createDefaultPricingConfig } from '@platform/core/domain';
import { setContainerForTesting, type Container } from '@/lib/container';
import { PaymentAdapterRegistry } from '@/lib/payments/registry';
import { JwtAuthAdapter } from '@/lib/auth/jwt-auth.adapter';
import { ShopRepository } from '@/lib/repositories/shop.repository';
import {
  listShopSlugsForStaticParams,
  SHOP_STATIC_PARAMS_SEED_SLUG,
} from './get-shop';

let db: InMemoryDatabaseAdapter;
let shops: ShopRepository;

function makeShop(overrides: Partial<Shop> = {}): Shop {
  return {
    id: crypto.randomUUID(),
    name: 'Test Shop',
    slug: 'test-shop',
    ownerUserId: crypto.randomUUID(),
    upiId: 'test@okaxis',
    paymentProvider: 'googlepay',
    paymentCredentials: {},
    pricingConfig: createDefaultPricingConfig(),
    address: 'somewhere',
    phone: '+919999999999',
    timezone: 'Asia/Kolkata',
    isActive: true,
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
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function setTestContainer(database: DatabaseAdapter): void {
  const cache = new InMemoryCacheAdapter();
  const container: Container = {
    db: database,
    storage: new InMemoryStorageAdapter(),
    payment: new UpiDeepLinkPaymentAdapter(),
    paymentRegistry: new PaymentAdapterRegistry(),
    realtime: new InMemoryRealtimeAdapter(),
    cache,
    queue: new InMemoryQueueAdapter(),
    email: new StubEmailAdapter(),
    sms: new StubSmsAdapter(),
    logger: new StubLoggerAdapter(),
    auth: new JwtAuthAdapter(
      { accessSecret: 'a', refreshSecret: 'b', accessTtlSeconds: 900, refreshTtlSeconds: 2592000 },
      cache,
    ),
  };
  setContainerForTesting(container);
}

beforeEach(() => {
  db = new InMemoryDatabaseAdapter();
  setTestContainer(db);
  shops = new ShopRepository('shop');
});

describe('listShopSlugsForStaticParams', () => {
  it('returns every shop slug from the DB', async () => {
    await shops.create(makeShop({ slug: 'alpha-shop' }));
    await shops.create(makeShop({ slug: 'beta-shop' }));
    const slugs = await listShopSlugsForStaticParams();
    expect(slugs.sort()).toEqual(['alpha-shop', 'beta-shop']);
  });

  it('falls back to the seed slug when the DB has no shops', async () => {
    await expect(listShopSlugsForStaticParams()).resolves.toEqual([
      SHOP_STATIC_PARAMS_SEED_SLUG,
    ]);
  });

  it('falls back to the seed slug when the DB throws (build without DATABASE_URL)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const throwingDb = {
      provider: 'throwing',
      findMany: async () => {
        throw new Error('ECONNREFUSED');
      },
    } as unknown as DatabaseAdapter;
    setTestContainer(throwingDb);
    await expect(listShopSlugsForStaticParams()).resolves.toEqual([
      SHOP_STATIC_PARAMS_SEED_SLUG,
    ]);
    vi.restoreAllMocks();
  });
});
