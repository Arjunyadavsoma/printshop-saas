/**
 * Shared type definitions for the admin portal.
 *
 * These types mirror the JSON shapes returned by the /api/v1/admin/* endpoints.
 * They are client-side types — they don't touch the database layer or any
 * adapter concrete. All amounts are integer paise.
 */

export type OrderStatus =
  | 'awaiting_payment'
  | 'paid'
  | 'printing'
  | 'ready'
  | 'collected'
  | 'cancelled'
  | 'refunded';

export type FileStatus =
  | 'pending'
  | 'queued'
  | 'printing'
  | 'completed'
  | 'failed'
  | 'needs_review';

export type PrintJobStatus =
  | 'queued'
  | 'assigned'
  | 'printing'
  | 'completed'
  | 'failed'
  | 'needs_review';

export type ColorMode = 'bw' | 'color';
export type PaperSize = 'a4' | 'a3' | 'letter' | 'legal';
export type PaymentProvider = 'phonepe' | 'paytm' | 'googlepay' | 'razorpay' | 'toropay';
export type SubscriptionTier = 'free' | 'starter' | 'pro' | 'enterprise';

export interface ShopPricingConfig {
  bw_a4_per_page: number;
  color_a4_per_page: number;
  bw_a3_per_page: number;
  color_a3_per_page: number;
  bw_letter_per_page: number;
  color_letter_per_page: number;
  bw_legal_per_page: number;
  color_legal_per_page: number;
  duplex_discount: number;
  bulk_threshold: number;
  bulk_discount_pct: number;
  min_order_value: number;
}

/** A shop row in the admin shops list. */
export interface AdminShopSummary {
  id: string;
  name: string;
  slug: string;
  upiId: string;
  ownerUserId: string;
  ownerEmail: string;
  paymentProvider: PaymentProvider;
  address: string;
  phone: string;
  timezone: string;
  isActive: boolean;
  subscriptionTier: SubscriptionTier;
  subscriptionExpiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  pricingSummaries: {
    bwA4PerPage: number;
    colorA4PerPage: number;
    minOrderValue: number;
  };
  stats: {
    orderCount: number;
    paidOrders: number;
    paidSalesPaise: number;
    agentsOnline: number;
    agentsTotal: number;
  };
}

export interface AdminShopListResponse {
  shops: AdminShopSummary[];
  pagination: { limit: number; offset: number; total: number };
}

export interface AdminShopOrder {
  id: string;
  // S-1 fix: customerToken removed — replaced by orderNumber (the customer's
  // per-order bearer credential is never served to admin surfaces).
  orderNumber: string | null;
  status: OrderStatus;
  totalAmountPaise: number;
  paymentTxnId: string | null;
  createdAt: string;
  paidAt: string | null;
}

export interface AdminShopAgent {
  id: string;
  name: string;
  isOnline: boolean;
  lastSeenAt: string | null;
  printerName: string | null;
  version: string | null;
  os: string | null;
}

export interface AdminShopDetailResponse {
  shop: {
    id: string;
    name: string;
    slug: string;
    upiId: string;
    ownerUserId: string;
    paymentProvider: PaymentProvider;
    address: string;
    phone: string;
    timezone: string;
    isActive: boolean;
    subscriptionTier: SubscriptionTier;
    subscriptionExpiresAt: string | null;
    createdAt: string;
    updatedAt: string;
    pricingConfig: ShopPricingConfig;
  };
  summary: {
    totalOrders: number;
    paidOrders: number;
    revenuePaise: number;
    activeAgents: number;
    totalAgents: number;
  };
  orders: AdminShopOrder[];
  agents: AdminShopAgent[];
}

export interface AdminOrderListItem {
  id: string;
  shopId: string;
  shopName: string;
  shopSlug: string;
  // S-1 fix: customerToken removed — admins identify orders by orderNumber.
  orderNumber: string | null;
  pickupCode: string | null;
  status: OrderStatus;
  totalAmountPaise: number;
  currency: string;
  paymentProvider: PaymentProvider;
  paymentTxnId: string | null;
  paidAt: string | null;
  customerPhone: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminOrderListResponse {
  orders: AdminOrderListItem[];
  pagination: { limit: number; offset: number; total: number };
}

export interface AdminOrderFile {
  id: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  pageCount: number;
  copies: number;
  colorMode: ColorMode;
  pageRange: string | null;
  paperSize: PaperSize;
  duplex: boolean;
  pricePaise: number;
  status: FileStatus;
  printedAt: string | null;
  createdAt: string;
}

export interface AdminOrderPrintJob {
  id: string;
  fileId: string;
  agentId: string | null;
  status: PrintJobStatus;
  attempts: number;
  lastError: string | null;
  queuedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface AdminOrderDetailResponse {
  order: {
    id: string;
    shopId: string;
    shopName: string;
    shopSlug: string;
    // S-1 fix: customerToken removed from admin detail.
    orderNumber: string | null;
    pickupCode: string | null;
    status: OrderStatus;
    totalAmountPaise: number;
    currency: string;
    paymentProvider: PaymentProvider;
    paymentTxnId: string | null;
    paymentUtr: string | null;
    paidAt: string | null;
    customerPhone: string | null;
    notes: string | null;
    createdAt: string;
    updatedAt: string;
  };
  files: AdminOrderFile[];
  printJobs: AdminOrderPrintJob[];
}

export interface AdminShopBreakdown {
  shopId: string;
  shopName: string;
  orders: number;
  paidOrders: number;
  revenuePaise: number;
}

export interface AdminAnalyticsResponse {
  platform: {
    totalShops: number;
    activeShops: number;
    inactiveShops: number;
    totalOrders: number;
    ordersByStatus: Record<OrderStatus, number>;
    paidOrders: number;
    grossPaidValuePaise: number;
    shopEarningsPaise: number;
    platformRevenuePaise: number;
    pendingPaymentVerification: number;
    failedOrDisputed: number;
  };
  shops: AdminShopBreakdown[];
  health: {
    database: string;
    storage: string;
    cache: string;
    realtime: string;
    agentsOnline: number;
    agentsOffline: number;
  };
  /** Phase 14 operational counters (each section degrades to { error }
   *  on query failure — render the error string honestly). */
  operations?: AdminAnalyticsOperations;
}

/** The `operations` block of GET /api/v1/admin/analytics — defensive
 *  counters; a failing sub-section surfaces as { error } rather than
 *  taking the endpoint down. */
export interface AdminAnalyticsOperations {
  printQueue:
    | {
        byStatus: Record<string, number>;
        held: number;
        needsReview: number;
        claimedByMobile: number;
      }
    | { error: string };
  paymentWebhooks: { received: number; signatureRejected: number; processingFailed: number } | { error: string };
  /** Phase J.3 — subscription billing ops health from REAL
   *  SubscriptionWebhookEvent rows (24h window). */
  subscriptionWebhooks:
    | {
        windowHours: number;
        received24h: number;
        byType: Record<string, number>;
        signatureInvalid: number;
        processingErrors: Array<{ eventType: string; eventId: string; error: string; receivedAt: string }>;
      }
    | { error: string };
  devices:
    | { total: number; enabled: number; online: number; staleHeartbeatMs: number | null }
    | { error: string };
}

// ── Subscription analytics (Phase J) ─────────────────────────────────────

/** GET /api/v1/admin/analytics/subscriptions — the methodology-annotated
 *  subscription report. `dataAvailable=false` on a section means the input
 *  rows do not exist yet: the zeros are honest, never fabricated. */
export interface AdminSubscriptionAnalyticsResponse {
  windowDays: number;
  /** false when SUBSCRIPTIONS_ENABLED is off (distinct from "no data"). */
  subscriptionsEnabled: boolean;
  revenue: {
    mrrPaise: number;
    arrPaise: number;
    arpuPaise: number;
    dataAvailable: boolean;
  };
  subscribers: {
    occupyingCount: number;
    activeCount: number;
    trialingCount: number;
    byPlan: Array<{ planKey: string; count: number }>;
    byStatus: Array<{ status: string; count: number }>;
    dataAvailable: boolean;
  };
  churn: {
    churned: number;
    denominator: number;
    rate: number;
    dataAvailable: boolean;
  };
  trialConversion: {
    trialingNow: number;
    everTrialed: number;
    converted: number;
    conversionRate: number;
    dataAvailable: boolean;
  };
  payments: {
    captured: number;
    failed: number;
    successRate: number;
    dataAvailable: boolean;
  };
  coupons: {
    rows: Array<{
      couponId: string;
      code: string;
      status: string;
      redemptions: number;
      attributedAmountPaise: number;
    }>;
    dataAvailable: boolean;
  };
  methodology: Record<string, string>;
}

export interface AdminAuditEntry {
  id: string;
  shopId: string | null;
  userId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown>;
  ip: string | null;
  createdAt: string;
}

export interface AdminAuditResponse {
  entries: AdminAuditEntry[];
}

/** Phase D.4 audit listing: page-based + action-prefix filter, same entry
 * shape as the legacy AdminAuditResponse. */
export interface AdminAuditListResponse {
  entries: AdminAuditEntry[];
  pagination: AdminPagePagination;
}

/** Page-based pagination envelope used by the Phase D admin list routes
 * (users / audit). Distinct from the legacy { limit, offset, total } shape
 * the older order/shop lists use — do not merge them; new routes only. */
export interface AdminPagePagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

// ── Users & Roles (Phase D.3) ────────────────────────────────────────────

/** One row of the admin Users & Roles list. `permissions` is the EFFECTIVE
 * set from the server (registry-filtered) — 'all' for super-admins. */
export interface AdminUserListItem {
  id: string;
  email: string;
  role: string;
  shopId: string | null;
  shopName: string | null;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  permissions: string[] | 'all';
  createdAt: string;
}

export interface AdminUserListResponse {
  users: AdminUserListItem[];
  pagination: AdminPagePagination;
}

// ── Device & printer fleet (Phase D.3) ───────────────────────────────────

/** Presence is server-derived from lastSeenAt (Phase B.1 canon): fresh
 * (heartbeat ≤ 90s), stale (≤ 5 min, visible but not dispatch-eligible),
 * dead (no heartbeat within the window or ever). */
export type FleetPresenceTier = 'fresh' | 'stale' | 'dead';

export interface AdminFleetAgent {
  id: string;
  name: string;
  rawName: string;
  shopId: string;
  shopName: string | null;
  kind: string;
  platform: string | null;
  version: string | null;
  isEnabled: boolean;
  presenceTier: FleetPresenceTier;
  connectionState: string | null;
  updateState: string | null;
  lastSeenAt: string | null;
}

/** Config-rev state from Phase C.2: 'pending' = the device has not yet
 * acknowledged the latest pushed settings; 'synced' = ack covers the desire;
 * 'never_pushed' = no desired config was ever recorded. */
export type FleetConfigState = 'synced' | 'pending' | 'never_pushed';

export interface AdminFleetPrinter {
  id: string;
  name: string;
  systemName: string;
  shopId: string;
  shopName: string | null;
  enabled: boolean;
  status: string;
  configState: FleetConfigState;
  desiredConfigRev: number | null;
  configAckRev: number | null;
  lastSeenAt: string | null;
}

export interface AdminFleetResponse {
  agents: AdminFleetAgent[];
  printers: AdminFleetPrinter[];
  summary: {
    agentsTotal: number;
    agentsFresh: number;
    agentsStale: number;
    agentsDead: number;
    printersTotal: number;
    printersEnabled: number;
  };
}

// ── Platform settings (Phase D.5 stub) ───────────────────────────────────

export interface AdminSettingItem {
  key: string;
  value: string;
  updatedAt: string;
}

export interface AdminSettingsResponse {
  settings: AdminSettingItem[];
  total: number;
}

export interface AdminSettingMutationResponse {
  setting: AdminSettingItem;
}

// ── Step-up re-auth (Phase D.2) ──────────────────────────────────────────

/** Response of POST /api/v1/admin/reauth. `stepUpToken` is passed back on
 * high-risk operations via the x-stepup-token header (15-min TTL). */
export interface AdminReauthResponse {
  stepUpToken: string;
  tokenType: 'admin_stepup';
  expiresAt: number;
  expiresIn: number;
}

// ── Subscription catalogue (Phase E.4) ───────────────────────────────────

/** Parsed entitlements map (features = granted boolean keys, quotas with
 * null = unlimited). Mirrors parseEntitlements' output shape. */
export interface AdminPlanEntitlements {
  features: string[];
  quotas: {
    maxDevices: number | null;
    maxPrinters: number | null;
    maxStaffUsers: number | null;
  };
}

/** One price-book row. Paise are integers end-to-end — the UI formats for
 * display but never converts server values. */
export interface AdminPlanPrice {
  id: string;
  planVersionId: string;
  currency: string;
  billingPeriod: string;
  amountPaise: number;
  saleAmountPaise: number | null;
  regionCode: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  active: boolean;
  createdAt: string;
}

/** A plan version. `publishedAt: null` marks a draft staging row (only the
 * version history renders those, labeled "draft"). */
export interface AdminPlanVersion {
  id: string;
  version: number;
  name: string;
  description: string | null;
  entitlements: AdminPlanEntitlements;
  publishedAt: string | null;
  publishedByUserId: string | null;
  createdAt: string;
  prices: AdminPlanPrice[];
}

export interface AdminPlanItem {
  id: string;
  key: string;
  name: string;
  description: string | null;
  status: 'draft' | 'published' | 'archived';
  sortOrder: number;
  entitlements: AdminPlanEntitlements;
  createdAt: string;
  updatedAt: string;
  /** Shops currently mapping to this key (cohort preview). */
  cohortShopCount: number;
  /** Latest published version — what entitlement resolution serves. */
  latestVersion: AdminPlanVersion | null;
  /** Working price set for the NEXT publish. */
  workingPrices: AdminPlanPrice[];
  /** Version history, newest first. */
  versions: AdminPlanVersion[];
}

export interface AdminPlansResponse {
  plans: AdminPlanItem[];
  total: number;
}

export interface AdminPlanMutationResponse {
  plan: {
    id: string;
    key: string;
    name: string;
    description: string | null;
    status: 'draft' | 'published' | 'archived';
    sortOrder: number;
    entitlements: AdminPlanEntitlements;
    createdAt: string;
    updatedAt: string;
  };
}

// ── Pricing & promotions (Phase F.4) ─────────────────────────────────────

/** Discount pair (integer paise or percent — server-validated bounds). */
export interface AdminDiscount {
  discountType: 'percent' | 'flat_paise';
  discountValue: number;
}

export interface AdminCoupon extends AdminDiscount {
  id: string;
  campaignId: string | null;
  campaignName: string | null;
  code: string;
  description: string | null;
  status: 'active' | 'paused' | 'expired';
  maxRedemptions: number | null;
  redemptionsCount: number;
  perShopLimit: number;
  appliesToPlanKeys: string[] | null;
  appliesToPeriods: string[] | null;
  regionCode: string | null;
  validFrom: string | null;
  validUntil: string | null;
  minAmountPaise: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCouponsResponse {
  coupons: AdminCoupon[];
  total: number;
}

export interface AdminCouponMutationResponse {
  coupon: AdminCoupon;
}

export interface AdminCampaign {
  id: string;
  name: string;
  description: string | null;
  type: 'auto_discount' | 'coupon_campaign';
  status: 'draft' | 'active' | 'paused' | 'ended';
  priority: number;
  discountType: 'percent' | 'flat_paise' | null;
  discountValue: number | null;
  startsAt: string | null;
  endsAt: string | null;
  regionCode: string | null;
  appliesToNewSubscribersOnly: boolean;
  maxRedemptions: number | null;
  redemptionsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCampaignsResponse {
  campaigns: AdminCampaign[];
  total: number;
}

export interface AdminCampaignMutationResponse {
  campaign: AdminCampaign;
}

export interface AdminContract {
  id: string;
  shopId: string;
  shopName: string | null;
  shopSlug: string | null;
  planKey: string;
  billingPeriod: string;
  customPricePaise: number;
  currency: string;
  status: 'active' | 'ended';
  startsAt: string;
  endsAt: string | null;
  note: string | null;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminContractsResponse {
  contracts: AdminContract[];
  total: number;
}

export interface AdminContractMutationResponse {
  contract: AdminContract;
}

export interface ReadyCheck {
  name: string;
  provider: string;
  healthy: boolean;
  latencyMs: number;
}

export interface ReadyResponse {
  ready: boolean;
  checks: ReadyCheck[];
}

/** Login response shape from POST /api/v1/auth/login. */
export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: { id: string; email: string; role: string; shopId: string | null };
}

/**
 * Unwrap the standard API envelope `{ success, data, error }` returned by
 * every /api/v1/* route. Throws a JS Error if the request failed or the
 * envelope reports success=false — keeps admin-page logic terse.
 *
 * The useApiClient.request<T> generic is the *raw response body shape*, which
 * for our API is the envelope `{ success, data: T, error }`. Callers pass
 * `unwrap<InnerT>(res)` to extract the inner `data` field as `InnerT`.
 */
export function unwrap<T>(
  res: { status: number; data: unknown },
): T {
  if (!res.data) throw new Error(`HTTP ${res.status}: empty response body`);
  const env = res.data as {
    success?: boolean;
    data?: T;
    error?: { code?: string; message?: string };
  };
  if (env.success === false) {
    throw new Error(env.error?.message ?? `HTTP ${res.status}: request failed`);
  }
  if (env.data === undefined || env.data === null) {
    throw new Error(`HTTP ${res.status}: response had no data`);
  }
  return env.data;
}
