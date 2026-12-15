import { z } from 'zod';
import {
  PAYMENT_PROVIDERS,
  SUBSCRIPTION_TIERS,
  type PaymentProvider,
  type SubscriptionTier,
} from './enums';

/**
 * Per-shop pricing configuration. All monetary values are in **integer paise**
 * (1 INR = 100 paise). We never use floating-point money.
 *
 * The config is keyed by `${colorMode}_${paperSize}_per_page` so the pricing
 * engine can index dynamically for any (color, paper) combination. Letter and
 * legal keys are included for forward-compatibility even if a shop only sets
 * A4/A3 rates (the engine will fall back — see pricing-engine.ts).
 */
export interface ShopPricingConfig {
  bw_a4_per_page: number;
  color_a4_per_page: number;
  bw_a3_per_page: number;
  color_a3_per_page: number;
  bw_letter_per_page: number;
  color_letter_per_page: number;
  bw_legal_per_page: number;
  color_legal_per_page: number;
  /** Percentage (0-100) saved when duplex (both sides) printing is used. */
  duplex_discount: number;
  /** Total-pages threshold above which the bulk discount kicks in. */
  bulk_threshold: number;
  /** Percentage (0-100) bulk discount applied once threshold is met. */
  bulk_discount_pct: number;
  /** Minimum chargeable order value in paise. */
  min_order_value: number;
}

/** Zod mirror of {@link ShopPricingConfig} for runtime validation. */
export const ShopPricingConfigSchema = z.object({
  bw_a4_per_page: z.number().int().nonnegative(),
  color_a4_per_page: z.number().int().nonnegative(),
  bw_a3_per_page: z.number().int().nonnegative(),
  color_a3_per_page: z.number().int().nonnegative(),
  bw_letter_per_page: z.number().int().nonnegative(),
  color_letter_per_page: z.number().int().nonnegative(),
  bw_legal_per_page: z.number().int().nonnegative(),
  color_legal_per_page: z.number().int().nonnegative(),
  duplex_discount: z.number().min(0).max(100),
  bulk_threshold: z.number().int().nonnegative(),
  bulk_discount_pct: z.number().min(0).max(100),
  min_order_value: z.number().int().nonnegative(),
});

/** Sensible Indian-market defaults: ₹2/BW-A4, ₹6/colour-A4. */
export function createDefaultPricingConfig(): ShopPricingConfig {
  return {
    bw_a4_per_page: 200,
    color_a4_per_page: 600,
    bw_a3_per_page: 400,
    color_a3_per_page: 1200,
    bw_letter_per_page: 200,
    color_letter_per_page: 600,
    bw_legal_per_page: 250,
    color_legal_per_page: 700,
    duplex_discount: 10,
    bulk_threshold: 100,
    bulk_discount_pct: 5,
    min_order_value: 500,
  };
}

/**
 * Shop aggregate root.
 * `paymentCredentials` is opaque at this layer (encrypted JSONB at rest);
 * the encryption boundary lives in the repository / adapter layer.
 */
export interface Shop {
  id: string;
  name: string;
  slug: string;
  ownerUserId: string;
  upiId: string;
  paymentProvider: PaymentProvider;
  paymentCredentials: Record<string, unknown>;
  pricingConfig: ShopPricingConfig;
  address: string;
  phone: string;
  timezone: string;
  isActive: boolean;
  /**
   * P0-1 (Premium UI plan): true for test/diagnostic tenants. Test shops
   * never appear on public discovery surfaces (directory, nearby, /s/
   * landing, sitemap) regardless of isActive — the guard lives in the
   * repository layer. The platform team can toggle the flag.
   */
  isTest?: boolean;
  /** Whether the shop is currently accepting new orders (toggle on dashboard). */
  acceptingOrders?: boolean;
  subscriptionTier: SubscriptionTier;
  subscriptionExpiresAt: Date | null;
  /** New: free-text shop description shown on the public shop page. */
  description: string | null;
  /** New: JSON-serialised business hours, e.g. { mon: {open:"09:00", close:"21:00"}, ... }. */
  businessHours: string | null;
  /** New: public URL of the shop logo image (https). */
  logoUrl: string | null;
  /** New: storage key of the uploaded UPI QR image (private object). */
  upiQrStorageKey: string | null;
  /** New: JSON list of selected print services (bw,color,scan,laminate,binding). */
  servicesJson: string | null;
  /** New: separate phone for UPI verification (different from business phone). */
  paymentPhone: string | null;
  /** New: instructions shown to customer at checkout. */
  paymentInstructions: string | null;
  /** New: whether the shop accepts cash on pickup. */
  cashOnPickup: boolean;
  // ── Shop location (added for the location-aware build; the matching
  // columns live in prisma/schema.prisma). Optional in the interface so
  // code built against the pre-location shape keeps compiling; the
  // repository maps them to null/false when the row has no value yet.
  /** Full display address shown to customers (may differ from `address`). */
  fullAddress?: string | null;
  /** City, state and PIN code, as entered by the shopkeeper. */
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  /** WGS-84 coordinates. Null until the shopkeeper sets them. */
  latitude?: number | null;
  longitude?: number | null;
  /** True only when the coordinates came from geocoding/verification —
   * never true for a hand-typed lat/lng. */
  locationVerified?: boolean;
  /** Last time any location field was saved. */
  locationUpdatedAt?: Date | null;
  // Payment method customization
  paymentMethods: string;
  // Pamphlet / cover sheet feature
  pamphletEnabled: boolean;
  pamphletPricePaise: number;
  pamphletName: string | null;
  // ── Queue wait estimate (research item #8): minutes per printed page,
  // used to show customers "Ready in ~N min" in the print studio (see
  // src/lib/queue/wait-estimate.ts). Optional so pre-column shapes keep
  // compiling; the repository defaults them to the Prisma column defaults
  // (1 / 2). 0 on BOTH fields is the shopkeeper's opt-out (no estimate).
  minutesPerPageBw?: number;
  minutesPerPageColor?: number;
  createdAt: Date;
  updatedAt: Date;
}

export const ShopSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(120),
  slug: z.string().min(2).max(60).regex(/^[a-z0-9-]+$/),
  ownerUserId: z.string().uuid(),
  upiId: z.string().regex(/^[\w.\-]+@[\w.\-]+$/),
  paymentProvider: z.enum(PAYMENT_PROVIDERS as [PaymentProvider, ...PaymentProvider[]]),
  paymentCredentials: z.record(z.string(), z.unknown()),
  pricingConfig: ShopPricingConfigSchema,
  address: z.string().max(300),
  phone: z.string().max(20),
  timezone: z.string().max(60),
  isActive: z.boolean(),
  subscriptionTier: z.enum(SUBSCRIPTION_TIERS as [SubscriptionTier, ...SubscriptionTier[]]),
  subscriptionExpiresAt: z.date().nullable(),
  description: z.string().max(2000).nullable(),
  businessHours: z.string().max(4000).nullable(),
  logoUrl: z.string().url().nullable(),
  upiQrStorageKey: z.string().max(500).nullable(),
  servicesJson: z.string().max(2000).nullable(),
  paymentPhone: z.string().max(20).nullable(),
  paymentInstructions: z.string().max(2000).nullable(),
  cashOnPickup: z.boolean(),
  // Shop location — all optional: older rows / pre-migration shapes omit them.
  fullAddress: z.string().max(500).nullable().optional(),
  city: z.string().max(100).nullable().optional(),
  state: z.string().max(100).nullable().optional(),
  pincode: z.string().max(10).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  locationVerified: z.boolean().optional(),
  locationUpdatedAt: z.date().nullable().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

/** Safe-to-expose public projection of a shop (no credentials). */
export interface PublicShopInfo {
  id: string;
  name: string;
  slug: string;
  upiId: string;
  paymentProvider: PaymentProvider;
  pricingConfig: ShopPricingConfig;
  timezone: string;
  isActive: boolean;
}
