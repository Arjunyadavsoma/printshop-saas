import { z } from 'zod';
import { withAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { ShopPricingConfigSchema } from '@platform/core/domain';
import { UpiIdSchema, IndianPhoneSchema } from '@platform/utils';
import { AppError, ValidationError } from '@platform/core/errors';

/**
 * GET  /api/v1/shops/me          — owner's own shop (full profile, no creds).
 * PATCH /api/v1/shops/me         — update shop profile fields (additive).
 *
 * Patchable fields include the shopkeeper-facing profile fields:
 *   - name, upiId, pricingConfig, address, phone  (existing)
 *   - description, businessHours, logoUrl, upiQrStorageKey  (settings profile)
 *   - servicesJson, paymentPhone, paymentInstructions, cashOnPickup  (settings payment)
 *
 * The full field set mirrors the Shop domain model so the shopkeeper's
 * settings page can both read (GET) and write (PATCH) every profile field
 * through this single endpoint. `upiQrStorageKey` is also writable here for
 * the (rare) case where the shopkeeper wants to clear it without a DELETE —
 * but the canonical way to set it is POST /api/v1/shops/me/upi-qr.
 */
const PatchShopSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  upiId: UpiIdSchema.optional(),
  pricingConfig: ShopPricingConfigSchema.optional(),
  address: z.string().max(300).optional(),
  phone: z.string().max(20).optional(),
  // New shopkeeper-facing profile fields.
  description: z.string().max(2000).nullable().optional(),
  businessHours: z.string().max(4000).nullable().optional(),
  logoUrl: z.string().url().max(500).nullable().optional(),
  upiQrStorageKey: z.string().max(500).nullable().optional(),
  servicesJson: z.string().max(2000).nullable().optional(),
  paymentPhone: IndianPhoneSchema.nullable().optional(),
  paymentInstructions: z.string().max(2000).nullable().optional(),
  cashOnPickup: z.boolean().optional(),
  // Payment method customization
  paymentMethods: z.enum(['upi', 'cash', 'both', 'split']).optional(),
  // Pamphlet / cover sheet feature
  pamphletEnabled: z.boolean().optional(),
  pamphletPricePaise: z.number().int().min(0).max(100000).optional(),
  pamphletName: z.string().max(100).nullable().optional(),
  // ── Queue wait estimate (research item #8) ──
  // Minutes per printed page, shown to customers as "Ready in ~N min"
  // in the print studio (src/lib/queue/wait-estimate.ts). Whole minutes
  // only; 0 on both fields hides the estimate (the shopkeeper's
  // opt-out). Upper bound 600 (10 h/page) just catches fat-fingered
  // input — anything beyond that is nonsense for a print job.
  minutesPerPageBw: z.number().int().min(0).max(600).optional(),
  minutesPerPageColor: z.number().int().min(0).max(600).optional(),
  // Feature 6.7 fix (DASH-2): allow toggling shop active status + order acceptance from dashboard.
  isActive: z.boolean().optional(),
  acceptingOrders: z.boolean().optional(),
  // ── Shop location ──
  // Full display address (separate from the legacy `address` field),
  // city / state / PIN, and WGS-84 coordinates. All optional; empty
  // strings are normalised to null so a shopkeeper can clear a field.
  // locationVerified is owner-asserted but the server never lets it be
  // true without coordinates (see the coercion below) — hand-typed
  // coordinates are saved with locationVerified=false.
  fullAddress: z.string().max(500).nullable().optional(),
  city: z.string().max(100).nullable().optional(),
  state: z.string().max(100).nullable().optional(),
  pincode: z
    .string()
    .max(10)
    .nullable()
    .optional()
    .refine((v) => v === null || v === undefined || v.trim() === '' || /^[1-9][0-9]{5}$/.test(v.trim()), {
      message: 'Enter a 6-digit PIN code starting with 1–9.',
    }),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  locationVerified: z.boolean().optional(),
});

/** Location field names — used for the pre-migration error guard below. */
const LOCATION_FIELDS = [
  'fullAddress',
  'city',
  'state',
  'pincode',
  'latitude',
  'longitude',
  'locationVerified',
  'locationUpdatedAt',
] as const;

/**
 * Interim guard: until the location columns land in the database (worker
 * A's schema change + migration), Prisma rejects any write mentioning
 * them with "Unknown argument `latitude`…". Surface that as an explicit
 * 503 naming the missing migration instead of a generic 500, and only
 * for location saves — other settings saves never include these keys.
 */
function isUnknownLocationArgError(cause: unknown): boolean {
  const msg = cause instanceof Error ? cause.message : String(cause ?? '');
  return LOCATION_FIELDS.some((f) => msg.includes(`Unknown argument \`${f}\``));
}

export const GET = withAuth(async (_req, _ctx, principal) => {
  const shop = await repos.shops.getByOwner(principal.userId);
  const { getSubscriptionStatus } = await import('@/lib/api/entitlements');
  const subscription = await getSubscriptionStatus(shop.id);
  return ok({
    id: shop.id,
    name: shop.name,
    slug: shop.slug,
    upiId: shop.upiId,
    paymentProvider: shop.paymentProvider,
    pricingConfig: shop.pricingConfig,
    address: shop.address,
    phone: shop.phone,
    timezone: shop.timezone,
    isActive: shop.isActive,
    acceptingOrders: shop.acceptingOrders ?? true,
    subscriptionTier: shop.subscriptionTier,
    subscriptionExpiresAt: shop.subscriptionExpiresAt,
    subscription: {
      tier: subscription.tier,
      effectiveTier: subscription.effectiveTier,
      state: subscription.state,
      isActive: subscription.isActive,
      inGracePeriod: subscription.inGracePeriod,
      daysUntilExpiry: subscription.daysUntilExpiry,
      features: subscription.features,
    },
    // New profile fields.
    description: shop.description,
    businessHours: shop.businessHours,
    logoUrl: shop.logoUrl,
    upiQrStorageKey: shop.upiQrStorageKey,
    servicesJson: shop.servicesJson,
    paymentPhone: shop.paymentPhone,
    paymentInstructions: shop.paymentInstructions,
    cashOnPickup: shop.cashOnPickup,
    // Payment acceptance mode (payment-verification page): 'upi' | 'cash' |
    // 'both' | 'split'. Returned so the settings page can echo the saved
    // state (PATCH has accepted it since registration; GET never did).
    paymentMethods: shop.paymentMethods ?? 'both',
    // Shop location.
    fullAddress: shop.fullAddress ?? null,
    city: shop.city ?? null,
    state: shop.state ?? null,
    pincode: shop.pincode ?? null,
    latitude: shop.latitude ?? null,
    longitude: shop.longitude ?? null,
    locationVerified: shop.locationVerified ?? false,
    locationUpdatedAt: shop.locationUpdatedAt ?? null,
    // Queue wait estimate (research item #8) — echoed so the shop
    // profile page can prefill its "Minutes per page" inputs.
    minutesPerPageBw: shop.minutesPerPageBw ?? 1,
    minutesPerPageColor: shop.minutesPerPageColor ?? 2,
  });
}, ['owner']);

export const PATCH = withAuth(async (req, _ctx, principal) => {
  try {
    const body = PatchShopSchema.parse(await req.json());

    // M1 fix (ledger mismatch — pamphlet interim guard):
    //
    // The pamphlet feature (`pamphletEnabled`, `pamphletPricePaise`,
    // `pamphletName`) is persisted to the DB and PATCHable here, but the
    // pricing engine (`priceFileFromRecord`, `recalcOrderTotal`, the
    // checkout route) NEVER reads these fields. So if a shopkeeper enables
    // the pamphlet, the surcharge is silently dropped from every checkout
    // — the customer is never billed for the pamphlet, and the ledger
    // never reflects it. The shopkeeper hands out free cover sheets.
    //
    // Until the pamphlet is either honored (Fix B.1: add `wantsPamphlet`
    // to Order, bill `pamphletPricePaise` at checkout) or removed (Fix
    // B.2: drop the columns + schema), reject any attempt to ENABLE it.
    // This closes the revenue leak — a shopkeeper can't configure a
    // surcharge that will silently never be billed.
    //
    // Disabling an already-enabled pamphlet (or setting the price/name
    // without enabling) is ALLOWED so the shopkeeper can recover from a
    // prior misconfiguration without a 422.
    if (body.pamphletEnabled === true) {
      throw new ValidationError(
        'The pamphlet / cover-sheet feature is not yet billed at checkout. ' +
          'Enabling it would configure a surcharge that customers are never charged, ' +
          'producing a ledger mismatch. Please leave it disabled until the feature is implemented.',
      );
    }

    const shop = await repos.shops.getByOwner(principal.userId);

    // ── Location normalisation ──
    // Only when the patch touches a location field: empty strings become
    // null (clear), a lone latitude/longitude is rejected (a half-filled
    // pair is not a location), locationVerified is forced false when no
    // coordinates are supplied, and locationUpdatedAt is stamped now.
    const locationKeys = LOCATION_FIELDS.filter((k) => k in body);
    const patch: Record<string, unknown> = { ...body };
    if (locationKeys.length > 0) {
      for (const k of ['fullAddress', 'city', 'state', 'pincode'] as const) {
        if (k in patch && typeof patch[k] === 'string' && (patch[k] as string).trim() === '') {
          patch[k] = null;
        }
      }
      if (typeof patch.pincode === 'string') patch.pincode = (patch.pincode as string).trim();
      const lat = patch.latitude as number | null | undefined;
      const lng = patch.longitude as number | null | undefined;
      const hasLat = lat !== undefined && lat !== null;
      const hasLng = lng !== undefined && lng !== null;
      if (hasLat !== hasLng) {
        throw new ValidationError(
          'Enter both latitude and longitude, or neither — a half-filled coordinate pair is not a location.',
        );
      }
      if (!hasLat && patch.locationVerified === true) {
        patch.locationVerified = false;
      }
      patch.locationUpdatedAt = new Date();
    }

    // Defect-6 fix (Feature 6): sync businessHours → openingHours. The
    // shopkeeper Settings page writes `businessHours` (string JSON), but
    // the customer-facing shop landing reads ONLY `openingHours` (Json) —
    // the two fields were never connected, so hours the shopkeeper set
    // were invisible to customers. Now every businessHours patch also
    // updates openingHours (same session-object shape: {mon: {open,
    // close, closed}, …}). Unparseable JSON keeps the old value — the
    // customer page degrades gracefully (no hours shown).
    if (typeof patch.businessHours === 'string') {
      try {
        const parsed: unknown = JSON.parse(patch.businessHours);
        if (parsed && typeof parsed === 'object') patch.openingHours = parsed;
      } catch {
        // Malformed hours JSON — leave openingHours untouched.
      }
    }

    const updated = await repos.shops.update(shop.id, patch);
    await repos.audit.log({
      shopId: shop.id,
      userId: principal.userId,
      action: 'shop.update',
      entityType: 'shop',
      entityId: shop.id,
      metadata: { fields: Object.keys(body) },
      ip: req.headers.get('x-forwarded-for') ?? null,
    });

    // Phase B.2: if this patch touched subscription state (today the PATCH
    // schema has no such fields — but subscription-driving flows and the
    // Phase-D/E console will), fan out a subscription.updated sync event so every
    // connected device re-renders its subscription block immediately.
    if ('subscriptionTier' in patch || 'subscriptionExpiresAt' in patch) {
      try {
        const { publishSubscriptionUpdated } = await import('@/lib/subscriptions/summary');
        await publishSubscriptionUpdated(shop.id);
      } catch {
        // best-effort — devices pick the change up on the next full snapshot
      }
    }
    return ok({
      id: updated.id,
      name: updated.name,
      slug: updated.slug,
      upiId: updated.upiId,
      pricingConfig: updated.pricingConfig,
      address: updated.address,
      phone: updated.phone,
      description: updated.description,
      businessHours: updated.businessHours,
      logoUrl: updated.logoUrl,
      upiQrStorageKey: updated.upiQrStorageKey,
      servicesJson: updated.servicesJson,
      paymentPhone: updated.paymentPhone,
      paymentInstructions: updated.paymentInstructions,
      cashOnPickup: updated.cashOnPickup,
      fullAddress: updated.fullAddress ?? null,
      city: updated.city ?? null,
      state: updated.state ?? null,
      pincode: updated.pincode ?? null,
      latitude: updated.latitude ?? null,
      longitude: updated.longitude ?? null,
      locationVerified: updated.locationVerified ?? false,
      locationUpdatedAt: updated.locationUpdatedAt ?? null,
      // Queue wait estimate — echo the saved values back (the repository
      // maps them through; see shop.repository.ts toDomain).
      minutesPerPageBw: updated.minutesPerPageBw ?? 1,
      minutesPerPageColor: updated.minutesPerPageColor ?? 2,
    });
  } catch (cause) {
    if (isUnknownLocationArgError(cause)) {
      return fail(
        new AppError(
          'Shop location fields are not saved yet — the location database update has not been applied. ' +
            'Your other settings are unaffected; try saving the location again after the update.',
          'LOCATION_MIGRATION_PENDING',
          503,
        ),
      );
    }
    return fail(toAppError(cause));
  }
}, ['owner']);
