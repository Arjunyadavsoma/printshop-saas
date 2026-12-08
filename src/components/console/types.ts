/**
 * PRINTELYX operator console — client-side DTO types.
 * Mirrors src/lib/console/service.ts. Single source for every view.
 */

export type ViewId =
  | 'overview'
  | 'orders'
  | 'queue'
  | 'printers'
  | 'devices'
  | 'customers'
  | 'pricing'
  | 'reports'
  | 'notifications'
  | 'diagnostics'
  | 'settings'
  | 'account';

/**
 * Canonical navigation order (matches the sidebar NAV sequence). Used to
 * give view switches a meaningful direction (motion pattern 09): moving
 * down the list enters from the right, moving up re-enters from the left.
 */
export const VIEW_ORDER: ViewId[] = [
  'overview',
  'orders',
  'queue',
  'printers',
  'devices',
  'customers',
  'pricing',
  'reports',
  'notifications',
  'diagnostics',
  'settings',
  'account',
];

export interface ShopInfo {
  id: string;
  name: string;
  slug: string;
  address: string;
  city: string | null;
  phone: string;
  upiId: string;
  acceptingOrders: boolean;
  isOpen: boolean;
  businessHours: string | null;
  subscriptionTier: string;
}

export interface OwnerInfo {
  id: string;
  name: string | null;
  email: string;
  role: string;
  lastLoginAt: string | null;
}

export interface DeviceDTO {
  id: string;
  name: string;
  kind: 'PC' | 'MOBILE';
  platform: string | null;
  os: string | null;
  appVersion: string | null;
  agentName: string | null;
  machineId: string | null;
  isOnline: boolean;
  isEnabled: boolean;
  lastSeenAt: string | null;
  capabilities: string[];
  printerCount: number;
  activeJobs: number;
}

export interface PrinterDTO {
  id: string;
  systemName: string;
  displayName: string;
  agentId: string | null;
  deviceName: string | null;
  deviceOnline: boolean;
  supportsColor: boolean;
  supportsDuplex: boolean;
  paperSizes: string[];
  status: 'ONLINE' | 'OFFLINE' | 'PAUSED' | 'ERROR';
  statusDetail: string | null;
  isDefaultBw: boolean;
  isDefaultColor: boolean;
  enabled: boolean;
  speedPpm: number;
  pagesPrintedToday: number;
  lastSeenAt: string | null;
  printerUuid: string | null;
  /** Phase C.2 — desired/reported config revisions (0 = none/never). */
  desiredConfigRev: number;
  configAckRev: number;
  configAckAt: string | null;
}

export interface JobDTO {
  id: string;
  orderNumber: string | null;
  orderId: string | null;
  customerName: string | null;
  filename: string | null;
  printerName: string | null;
  deviceName: string | null;
  status: string;
  isHeld: boolean;
  colorMode: string | null;
  paperSize: string | null;
  duplex: boolean | null;
  copies: number | null;
  sheetCount: number | null;
  pageCount: number | null;
  attempts: number;
  priority: number;
  lastError: string | null;
  queuedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export interface OrderRowDTO {
  id: string;
  orderNumber: string | null;
  customerName: string | null;
  customerPhone: string | null;
  status: string;
  paymentStatus: 'unpaid' | 'paid' | 'refunded';
  totalAmountPaise: number;
  urgent: boolean;
  pickupCode: string | null;
  placedAt: string | null;
  paidAt: string | null;
  readyAt: string | null;
  collectedAt: string | null;
  itemCount: number;
  totalPages: number;
  printStatus: 'none' | 'queued' | 'printing' | 'printed' | 'failed' | 'unknown' | 'mixed' | 'cancelled';
}

export interface FileDTO {
  id: string;
  originalFilename: string;
  sizeBytes: number;
  pageCount: number | null;
  copies: number;
  colorMode: string;
  duplex: boolean;
  paperSize: string;
  pricePaise: number;
  status: string;
}

export interface EventDTO {
  id: string;
  type: string;
  actorType: string;
  createdAt: string;
  data: unknown;
}

export interface NotificationDTO {
  id: string;
  kind: string;
  title: string;
  body: string;
  read: boolean;
  orderId: string | null;
  createdAt: string;
}

export interface CommandDTO {
  id: string;
  agentId: string;
  deviceName: string;
  commandType: string;
  status: string;
  payload: unknown;
  result: unknown;
  createdAt: string;
  deliveredAt: string | null;
  executedAt: string | null;
}

export interface AuditDTO {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  metadata: unknown;
  userName: string | null;
  createdAt: string;
}

export interface CustomerRowDTO {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  ordersCount: number;
  totalSpentPaise: number;
  avgOrderPaise: number;
  lastOrderAt: string | null;
}

export interface PriceRuleDTO {
  id: string;
  paperSize: string;
  paperType: string;
  colorMode: 'BW' | 'COLOR';
  sides: 'SINGLE' | 'DOUBLE';
  slabs: { minPages: number; perPagePaise: number }[];
  active: boolean;
  effectiveFrom: string;
  updatedAt: string;
}

export interface AddonDTO {
  id: string;
  kind: string;
  label: string;
  pricePaise: number;
  pricingUnit: string;
  active: boolean;
}

export interface BootstrapData {
  shop: ShopInfo;
  owner: OwnerInfo | null;
  summary: {
    today: { orders: number; revenuePaise: number; completed: number };
    pending: { orders: number; awaitingPayment: number; toPrint: number };
    jobs: { pending: number; held: number; active: number; failed: number; unknown: number };
    devices: { online: number; offline: number; total: number };
    printers: {
      total: number; online: number; offline: number; warnings: number; disabled: number;
      defaultBw: string | null; defaultColor: string | null;
    };
    unreadNotifications: number;
  };
  devices: DeviceDTO[];
  printers: PrinterDTO[];
  recentOrders: OrderRowDTO[];
  notifications: NotificationDTO[];
  queuePreview: JobDTO[];
}

export interface OrdersResponse {
  orders: OrderRowDTO[];
  counts: Record<string, number>;
}

export interface QueueResponse {
  jobs: JobDTO[];
  counts: { all: number; waiting: number; processing: number; completed: number; failed: number; unknown: number };
}

export interface OrderDetailResponse {
  order: OrderRowDTO;
  files: FileDTO[];
  jobs: JobDTO[];
  events: EventDTO[];
}

export interface CustomersResponse {
  customers: CustomerRowDTO[];
  totals: { customers: number; active: number; lifetimeRevenuePaise: number };
}

export interface PricingResponse {
  rules: PriceRuleDTO[];
  addons: AddonDTO[];
  billing: { urgencySurchargePaise: number; paymentMode: string; colorSheetBilling: string };
}

export interface ReportsResponse {
  days: { date: string; orders: number; revenuePaise: number; collected: number; pages: number }[];
  totals: { orders: number; revenuePaise: number; collected: number; pages: number };
  byStatus: Record<string, number>;
  byPaymentMethod: Record<string, number>;
  topCustomers: { name: string; orders: number; spentPaise: number }[];
}

export interface SettingsResponse {
  settings: Record<string, unknown> & {
    name: string;
    phone: string;
    upiId: string;
    acceptingOrders: boolean;
    isOpen: boolean;
    urgencySurchargePaise: number;
    paymentMode: string;
  };
  updatedAt: string;
}

export interface AuditResponse {
  entries: AuditDTO[];
  commands: CommandDTO[];
  syncState: { deviceId: string; deviceName: string; isOnline: boolean; lastSeenAt: string | null; appVersion: string | null }[];
}

export interface AccountResponse {
  user: { id: string; name: string | null; email: string; phone: string; role: string; lastLoginAt: string | null };
  staff: { id: string; name: string | null; email: string; role: string; lastLoginAt: string | null }[];
}
