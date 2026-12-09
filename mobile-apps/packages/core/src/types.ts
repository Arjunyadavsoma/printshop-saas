/**
 * Printelyx API type registry — mirrors the backend's Prisma models and
 * route response shapes (src/app/api/v1/**). These are the SHAPES THE WIRE
 * CARRIES after the `{ success, data }` envelope is unwrapped, NOT the raw
 * Prisma row types. Kept in sync by reading the route handlers.
 *
 * Amounts are integer paise everywhere (never floats) — matches the
 * backend's financial-integrity discipline.
 */

// ─── Auth ────────────────────────────────────────────────────────────────

export type Role = 'owner' | 'operator' | 'customer' | 'admin';

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  role: Role;
  user: AuthUser;
}

export interface AuthUser {
  id: string;
  email: string;
  name?: string | null;
  role: Role;
  shopId?: string | null;
}

export interface CustomerAuthUser {
  id: string;
  email: string;
  name: string | null;
}

export interface CustomerAuthSession {
  accessToken: string;
  refreshToken: string;
  role: 'customer';
  user: CustomerAuthUser;
}

// ─── Shop ────────────────────────────────────────────────────────────────

export interface PricingConfig {
  bw_a4_per_page: number;
  color_a4_per_page: number;
  bw_a3_per_page?: number;
  color_a3_per_page?: number;
  duplex_discount_percent?: number;
  min_order_value: number;
}

export interface ShopProfile {
  id: string;
  name: string;
  slug: string;
  upiId: string;
  paymentProvider: string;
  pricingConfig: PricingConfig | string;
  address: string;
  phone: string;
  timezone: string;
  isActive: boolean;
  acceptingOrders: boolean;
  subscriptionTier: string;
  subscriptionExpiresAt: string | null;
  subscription: {
    tier: string;
    effectiveTier: string;
    state: string;
    isActive: boolean;
    inGracePeriod: boolean;
    daysUntilExpiry: number | null;
    features: string[];
  };
  description: string | null;
  businessHours: string | null;
  logoUrl: string | null;
  servicesJson: string | null;
  paymentPhone: string | null;
  paymentInstructions: string | null;
  cashOnPickup: boolean;
  paymentMethods: 'upi' | 'cash' | 'both' | 'split';
  fullAddress: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  latitude: number | null;
  longitude: number | null;
  locationVerified: boolean;
  minutesPerPageBw: number;
  minutesPerPageColor: number;
}

// ─── Orders ──────────────────────────────────────────────────────────────

export type OrderStatus =
  | 'awaiting_payment'
  | 'paid'
  | 'queued'
  | 'printing'
  | 'printed'
  | 'ready'
  | 'collected'
  | 'cancelled';

export const ORDER_STATUSES: OrderStatus[] = [
  'awaiting_payment',
  'paid',
  'queued',
  'printing',
  'printed',
  'ready',
  'collected',
  'cancelled',
];

export interface OrderFile {
  id: string;
  originalFilename: string;
  filename?: string;
  mimeType: string;
  size: number;
  storageKey: string;
  pageCount: number | null;
  pageCountSource: string | null;
  copies: number;
  colorMode: 'bw' | 'color' | 'mixed';
  duplex: boolean;
  paperSize: string;
  pageRange: string | null;
  pricePaise: number;
  status: string;
  processingError: string | null;
  printedAt: string | null;
}

export interface Order {
  id: string;
  tokenNumber?: string;
  customerToken?: string;
  shopId: string;
  shopName?: string | null;
  shopSlug?: string | null;
  status: OrderStatus;
  totalAmountPaise: number;
  currency: string;
  customerName?: string | null;
  customerPhone?: string | null;
  notes?: string | null;
  paidAt: string | null;
  paymentTxnId: string | null;
  paymentUtr: string | null;
  files?: OrderFile[];
  placedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrderListResponse {
  orders: Order[];
  pagination: { limit: number; offset: number; total: number };
}

// ─── Consumer order tracking (by token) ──────────────────────────────────

export interface OrderStatusResponse {
  orderId: string;
  tokenNumber: string | null;
  status: OrderStatus;
  totalAmountPaise: number;
  totalFormatted: string;
  currency: string;
  paidAt: string | null;
  paymentTxnId: string | null;
  paymentUtr: string | null;
  files: Array<{
    id: string;
    filename: string;
    status: string;
    copies: number;
    colorMode: string;
    duplex: boolean;
    pageCount: number | null;
    pageCountSource: string | null;
    processingError: string | null;
    pricePaise: number;
    printedAt: string | null;
  }>;
  delivery: DeliveryAttempt[];
  updatedAt: string;
}

export interface DeliveryAttempt {
  jobId: string;
  fileId: string;
  agentId: string | null;
  agentName: string | null;
  status: string;
  receivedAt: string | null;
}

// ─── Shop discovery (public) ─────────────────────────────────────────────

export interface NearbyShop {
  id: string;
  name: string;
  slug: string;
  image: string | null;
  address: string;
  latitude: number | null;
  longitude: number | null;
  distanceKm: number | null;
  distanceLabel: string | null;
  rating: number | null;
  reviewCount: number;
  openStatus: string;
  availableServices: string[];
  pricingSummary: {
    bwA4PerPage: number;
    colorA4PerPage: number;
    minOrderValue: number;
  };
  phone: string;
  acceptingOrders: boolean;
  queueCount: number;
  waitMinutes: number | null;
}

export interface NearbyResponse {
  locatedCount: number;
  shops: NearbyShop[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    truncated: boolean;
  };
  query: {
    lat: number | null;
    lng: number | null;
    radiusKm: number | null;
    search: string | null;
    openNow: boolean;
    service: string | null;
    sort: string;
  };
}

// ─── Analytics ───────────────────────────────────────────────────────────

export interface AnalyticsResponse {
  revenue: { totalPaise: number; formatted: string };
  orderCount: { total: number; paid: number };
  byStatus: Record<OrderStatus, number>;
  popular: {
    color: number;
    bw: number;
    duplex: number;
    simplex: number;
    a4: number;
    a3: number;
    other: number;
  };
  peakHourUtc: number | null;
  hours: number[];
  timezone: string;
  peakHour: number | null;
  dailyRevenue: Array<{ date: string; revenuePaise: number; orders: number }>;
}

// ─── Devices (companion PCs) ─────────────────────────────────────────────

export interface Device {
  id: string;
  name: string;
  isOnline: boolean;
  isEnabled: boolean;
  lastSeenAt: string | null;
  printerName: string | null;
  version: string | null;
  os: string | null;
  createdAt: string;
  storageUsedMb: number | null;
  storageFileCount: number | null;
  storageQuotaMb: number | null;
  storageFreeDiskMb: number | null;
  storageReportedAt: string | null;
}

// ─── Print queue (tasks) ─────────────────────────────────────────────────

export interface QueueTask {
  id: string;
  orderId: string;
  fileOriginalName?: string;
  status: string;
  priority: number;
  copies?: number;
  colorMode?: string;
  sheetCount?: number;
  agentId?: string | null;
  agentName?: string | null;
  held?: boolean;
  createdAt: string;
}

// ─── Daily report ────────────────────────────────────────────────────────

export interface DailyReport {
  date: string;
  timezone: string;
  summary: {
    totalOrders: number;
    verifiedPayments: number;
    pendingPayments: number;
    cancelledOrders: number;
    byStatus: Record<string, number>;
  };
  totals: {
    totalOrderValue: string;
    verifiedCollections: string;
    outstanding: string;
    cancelledValue: string;
    totalOrderValuePaise: number;
    verifiedCollectionsPaise: number;
    outstandingPaise: number;
    cancelledValuePaise: number;
  };
  orders: Array<{
    id: string;
    tokenNumber: string;
    status: OrderStatus;
    totalAmount: string;
    totalAmountPaise: number;
    paymentVerified: boolean;
    paymentUtr: string | null;
    paidAt: string | null;
    createdAt: string;
  }>;
}

// ─── Subscription ────────────────────────────────────────────────────────

export interface SubscriptionView {
  summary: {
    tier: string;
    effectiveTier: string;
    state: string;
    isActive: boolean;
    inGracePeriod: boolean;
    daysUntilExpiry: number | null;
    features: string[];
  };
  subscription: {
    id: string;
    status: string;
    planId: string;
    planName: string;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
    provider: string | null;
    cancelAtPeriodEnd: boolean;
  } | null;
}

// ─── Checkout / payment ──────────────────────────────────────────────────

export interface CheckoutResponse {
  orderId: string;
  merchantOrderId: string;
  amountPaise: number;
  currency: string;
  provider: string;
  checkoutUrl: string | null;
  upiUri: string | null;
  qrPayload: string | null;
  gatewayOrderId: string | null;
  publishableKey: string | null;
  expiresAt: string | null;
}

// ─── API error ───────────────────────────────────────────────────────────

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}
