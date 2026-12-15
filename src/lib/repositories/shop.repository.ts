import type { Shop, ShopPricingConfig, PaymentProvider, SubscriptionTier } from '@platform/core/domain';
import { createDefaultPricingConfig } from '@platform/core/domain';
import { BaseRepository } from './base.repository';
import { NotFoundError } from '@platform/core/errors';
import { encryptCredentials, decryptCredentials } from '@/lib/crypto/credential-encryption';

/** Raw Prisma row shape for the Shop model. */
interface ShopRow {
  id: string;
  name: string;
  slug: string;
  ownerUserId: string;
  upiId: string;
  paymentProvider: string;
  paymentCredentials: string; // JSON string
  pricingConfig: string; // JSON string
  address: string;
  phone: string;
  timezone: string;
  isActive: boolean;
  // P0-1 (Premium UI plan): test-tenant flag — excluded from all public
  // discovery queries (listActive / searchActive / countActiveWithQuery)
  // and the public /s/[slug] landing. Nullable on the row: rows written
  // before the column landed simply lack it; toDomain defaults to false.
  isTest?: boolean | null;
  acceptingOrders: boolean;
  subscriptionTier: string;
  subscriptionExpiresAt: Date | null;
  description: string | null;
  businessHours: string | null;
  logoUrl: string | null;
  upiQrStorageKey: string | null;
  servicesJson: string | null;
  paymentPhone: string | null;
  paymentInstructions: string | null;
  cashOnPickup: boolean | null;
  paymentMethods: string | null;
  pamphletEnabled: boolean | null;
  pamphletPricePaise: number | null;
  pamphletName: string | null;
  // ── Queue wait estimate (research item #8) — optional: rows written
  // before the columns landed (or by the in-memory test adapter, which
  // does not apply Prisma @default) simply lack them; toDomain falls
  // back to the schema defaults (1 / 2).
  minutesPerPageBw?: number;
  minutesPerPageColor?: number;
  // ── Shop location — optional: the columns land with worker A's
  // schema change; rows read before the migration simply lack them.
  fullAddress?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  locationVerified?: boolean | null;
  locationUpdatedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Maps a raw DB row to the domain Shop aggregate. Decrypts payment credentials. */
function toDomain(row: ShopRow): Shop {
  let paymentCredentials: Record<string, unknown>;
  try {
    if (row.paymentCredentials && row.paymentCredentials.startsWith('v1:')) {
      // Encrypted path (production) — decrypt with AES-256-GCM.
      paymentCredentials = decryptCredentials(row.paymentCredentials);
    } else if (process.env.NODE_ENV === 'production') {
      // ENC-001 fix: in production, a non-encrypted (non-v1: prefixed) credential
      // blob is a SECURITY ERROR — refuse to serve plaintext credentials in prod.
      // Previously this silently parsed as plaintext JSON regardless of NODE_ENV,
      // which could expose credentials if a migration left them un-encrypted.
      console.error('[shop.repository] FATAL: unencrypted paymentCredentials in production — refusing to serve. Shop:', row.id);
      paymentCredentials = {};
    } else {
      // Dev fallback: plaintext JSON (for local dev without PAYMENT_ENCRYPTION_KEY).
      paymentCredentials = JSON.parse(row.paymentCredentials || '{}');
    }
  } catch (e) {
    // ENC-003 fix: log the decrypt failure (without leaking secrets) so
    // key-rotation incidents are visible. Previously this was silent.
    console.error('[shop.repository] credential decrypt failed:', e instanceof Error ? e.message : String(e), '— shop:', row.id);
    paymentCredentials = {}; // fail-safe — empty credentials, no secrets exposed
  }
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    ownerUserId: row.ownerUserId,
    upiId: row.upiId,
    paymentProvider: row.paymentProvider as PaymentProvider,
    paymentCredentials,
    // '{}' (never customised) or a partial legacy config falls back to
    // the platform defaults field-by-field, so every rate is always a
    // number. Without this merge the walk-in estimate multiplied by
    // undefined → NaN → the page crashed on file select.
    pricingConfig: {
      ...createDefaultPricingConfig(),
      ...(JSON.parse(row.pricingConfig || '{}') as Partial<ShopPricingConfig>),
    },
    address: row.address,
    phone: row.phone,
    timezone: row.timezone,
    isActive: row.isActive,
    isTest: row.isTest ?? false,
      acceptingOrders: row.acceptingOrders ?? true,
    subscriptionTier: row.subscriptionTier as SubscriptionTier,
    subscriptionExpiresAt: row.subscriptionExpiresAt,
    description: row.description,
    businessHours: row.businessHours,
    logoUrl: row.logoUrl,
    upiQrStorageKey: row.upiQrStorageKey,
    servicesJson: row.servicesJson,
    paymentPhone: row.paymentPhone,
    paymentInstructions: row.paymentInstructions,
    cashOnPickup: row.cashOnPickup ?? false,
    paymentMethods: row.paymentMethods ?? 'both',
    pamphletEnabled: row.pamphletEnabled ?? false,
    pamphletPricePaise: row.pamphletPricePaise ?? 0,
    pamphletName: row.pamphletName ?? null,
    // Queue wait estimate — schema defaults when the row predates the
    // columns (avoids NaN in the "Ready in ~N min" calculation).
    minutesPerPageBw: row.minutesPerPageBw ?? 1,
    minutesPerPageColor: row.minutesPerPageColor ?? 2,
    // Shop location — null/false when the row predates the columns.
    fullAddress: row.fullAddress ?? null,
    city: row.city ?? null,
    state: row.state ?? null,
    pincode: row.pincode ?? null,
    latitude: row.latitude ?? null,
    longitude: row.longitude ?? null,
    locationVerified: row.locationVerified ?? false,
    locationUpdatedAt: row.locationUpdatedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Prepares a domain Shop (or partial) for insert/update — encrypts creds + JSON-stringifies. */
function toRow(input: Partial<Shop>): Partial<ShopRow> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (k === 'paymentCredentials') {
      if (v && Object.keys(v as Record<string, unknown>).length > 0) {
        out[k] = encryptCredentials(v as Record<string, unknown>); // encrypt at rest
      } else {
        // Empty credentials (e.g. self-registration — the shopkeeper adds
        // real ones via /shop/settings later). Do NOT call the encryptor
        // for an empty object: a missing/malformed PAYMENT_ENCRYPTION_KEY
        // in production made every registration 500 ("Internal server
        // error") even though there is nothing secret to encrypt. Store
        // '{}' exactly like the seed does; toDomain() already treats a
        // non-v1: blob as empty credentials.
        try {
          out[k] = encryptCredentials({});
        } catch (e) {
          console.warn('[shop.repository] credential encryption unavailable — storing empty credentials unencrypted:', e instanceof Error ? e.message : String(e));
          out[k] = '{}';
        }
      }
    } else if (k === 'pricingConfig') {
      out[k] = v ? JSON.stringify(v) : undefined;
    } else {
      out[k] = v;
    }
  }
  return out as Partial<ShopRow>;
}

export class ShopRepository extends BaseRepository<ShopRow> {
  async findBySlug(slug: string): Promise<Shop | null> {
    const row = await this.findOne({ slug });
    return row ? toDomain(row) : null;
  }

  async findById(id: string): Promise<Shop | null> {
    const row = await this.findOne({ id });
    return row ? toDomain(row) : null;
  }

  /**
   * Batch fetch shops by id (ARCH-004 fix — a flat orders list was doing
   * N+1 sequential findById calls to enrich each order row with its shop
   * name; this does a single WHERE id IN (...) query + returns a Map
   * for easy per-order lookup).
   */
  async findByIds(ids: string[]): Promise<Map<string, Shop>> {
    const result = new Map<string, Shop>();
    if (ids.length === 0) return result;
    const uniqueIds = [...new Set(ids)]; // dedupe — the in-memory adapter's `in` works but no point sending dupes
    const rows = await this.findMany({ id: { in: uniqueIds } });
    for (const row of rows) {
      result.set(row.id, toDomain(row));
    }
    return result;
  }

  async findByOwner(ownerUserId: string): Promise<Shop | null> {
    const row = await this.findOne({ ownerUserId });
    return row ? toDomain(row) : null;
  }

  /** List active shops (public discovery). Does NOT return credentials.
   *
   * P0-1 guard: test tenants (isTest = true) are excluded from every
   * public surface — a shop created by a deployment check or a staging
   * seed can never render in the customer directory. The { not: true }
   * form (rather than `isTest: false`) also matches rows written before
   * the column landed (NULL/undefined) on BOTH adapters (Prisma + the
   * in-memory test adapter treat `not: true` as "anything but true"). */
  async listActive(limit = 20, offset = 0): Promise<Shop[]> {
    const rows = await this.findMany(
      { isActive: true, isTest: { not: true } },
      { limit, offset, order: ['createdAt', 'desc'] },
    );
    return rows.map(toDomain);
  }

  /**
   * Search active shops by a free-text query (matches name OR address,
   * case-insensitive) with pagination. Returns the page slice for the
   * given offset/limit.
   *
   * H14 fix: the public shops list endpoint (`GET /api/v1/shops?q=…`)
   * previously called `listActive(limit+1, offset)` and THEN filtered
   * in memory — which meant the `pagination.total` and `pagination.hasNext`
   * values were wrong (they reflected the un-filtered count, not the
   * search-matched count). This method moves the filtering into the DB
   * query so totals + hasNext are correct.
   *
   * Uses Prisma-style `OR` + `contains` + `mode: 'insensitive'` operators.
   * The in-memory adapter (used in tests) also supports these operators
   * (see `InMemoryDatabaseAdapter.matches`).
   *
   * When `query` is empty/null/whitespace, this delegates to `listActive`
   * (no OR clause is emitted) — same fast-path as before.
   */
  async searchActive(query: string, limit = 20, offset = 0): Promise<Shop[]> {
    const q = (query ?? '').trim();
    if (!q) return this.listActive(limit, offset);
    const rows = await this.findMany(
      {
        isActive: true,
        isTest: { not: true }, // P0-1: test tenants never in public search
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { address: { contains: q, mode: 'insensitive' } },
        ],
      },
      { limit, offset, order: ['createdAt', 'desc'] },
    );
    return rows.map(toDomain);
  }

  /**
   * Count active shops matching the search query (mirror of
   * {@link searchActive} for total-count calculation). Used by the public
   * shops list endpoint to return the correct `pagination.total` value
   * after a search.
   */
  async countActiveWithQuery(query: string): Promise<number> {
    const q = (query ?? '').trim();
    if (!q) return this.countWhere({ isActive: true, isTest: { not: true } });
    return this.countWhere({
      isActive: true,
      isTest: { not: true }, // P0-1: totals exclude test tenants too
      OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { address: { contains: q, mode: 'insensitive' } },
      ],
    });
  }

  /** List ALL shops including inactive ones (unscoped — not for public
   *  surfaces). */
  async listAll(limit = 100, offset = 0): Promise<Shop[]> {
    const rows = await this.findMany(
      {},
      { limit, offset, order: ['createdAt', 'desc'] },
    );
    return rows.map(toDomain);
  }

  /**
   * Count shops currently on a subscription tier (Phase E.4 cohort preview):
   * how many shops map to a catalogue plan key via the legacy column. Read
   * from the COLUMN (not the catalogue) because the column is what
   * resolution maps through until Phase G pins per-shop plan versions.
   */
  async countBySubscriptionTier(tier: string): Promise<number> {
    return this.countWhere({ subscriptionTier: tier });
  }

  /** Get-or-throw helper for routes. */
  async getByOwner(ownerUserId: string): Promise<Shop> {
    const shop = await this.findByOwner(ownerUserId);
    if (!shop) throw new NotFoundError('Shop not found for this user');
    return shop;
  }

  async create(shop: Shop): Promise<Shop> {
    const row = await this.insertOne(toRow(shop) as ShopRow);
    return toDomain(row);
  }

  async update(id: string, patch: Partial<Shop>): Promise<Shop> {
    const [updated] = await this.updateWhere({ id }, toRow(patch));
    if (!updated) throw new NotFoundError(`Shop ${id} not found`);
    return toDomain(updated);
  }
}
