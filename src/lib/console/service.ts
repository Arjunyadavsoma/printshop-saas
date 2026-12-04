/**
 * PRINTELYX operator console — server-side service layer.
 *
 * All console API routes read/write through this module so the DTO shapes
 * stay consistent and every mutation is audited.
 *
 * Phase 2 security model: routes NO LONGER resolve a shop themselves. Every
 * route is wrapped in `withConsoleAuth` (src/lib/console/guard.ts) which
 * verifies the caller's signed session server-side and passes the
 * authenticated principal — `principal.shopId` (derived from the user's
 * VERIFIED shop membership, never from client input) is the only tenant
 * scope. Use `requireConsoleShop(principal)` to load the shop row.
 */
import { db } from '@/lib/db';
import type {
  Order, PrintFile, PrintJob, PrintAgent, Printer, DeviceCommand,
  Notification, OrderEvent, AuditLog, Customer,
} from '@prisma/client';

/** IST is a fixed UTC+05:30 — no DST, so a constant offset is exact. */
const IST_OFFSET_MS = 5.5 * 3_600_000;

/** Start of the current calendar day in the shop's timezone (IST). */
export function startOfTodayIST(): Date {
  const shifted = new Date(Date.now() + IST_OFFSET_MS);
  return new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - IST_OFFSET_MS,
  );
}

// ─── DTOs ─────────────────────────────────────────────────────────────

export type DeviceDTO = {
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
};

export type PrinterDTO = {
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
  // ── Phase C.2: desired/reported config revision status ──
  /** Monotonic revision of the last settings push (0 = never pushed). */
  desiredConfigRev: number;
  /** Revision the device last confirmed applying (0 = never acked). */
  configAckRev: number;
  /** When the device last confirmed a revision. */
  configAckAt: string | null;
};

export type JobDTO = {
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
};

export type OrderRowDTO = {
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
};

export type FileDTO = {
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
};

export type EventDTO = {
  id: string;
  type: string;
  actorType: string;
  createdAt: string;
  data: unknown;
};

export type NotificationDTO = {
  id: string;
  kind: string;
  title: string;
  body: string;
  read: boolean;
  orderId: string | null;
  createdAt: string;
};

export type CommandDTO = {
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
};

export type AuditDTO = {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  metadata: unknown;
  userName: string | null;
  createdAt: string;
};

// ─── Mappers ──────────────────────────────────────────────────────────

export function toNotificationDTO(n: Notification): NotificationDTO {
  const p = (n.payload ?? {}) as { title?: string; body?: string };
  return {
    id: n.id,
    kind: n.kind,
    title: p.title ?? n.kind,
    body: p.body ?? '',
    read: n.readAt != null,
    orderId: n.orderId,
    createdAt: n.createdAt.toISOString(),
  };
}

export function toCommandDTO(c: DeviceCommand, agentName: string): CommandDTO {
  let payload: unknown = c.payload;
  try { payload = JSON.parse(c.payload); } catch { /* raw string */ }
  let result: unknown = c.result;
  if (c.result) { try { result = JSON.parse(c.result); } catch { /* raw */ } }
  return {
    id: c.id,
    agentId: c.agentId,
    deviceName: agentName,
    commandType: c.commandType,
    status: c.status,
    payload,
    result,
    createdAt: c.createdAt.toISOString(),
    deliveredAt: c.deliveredAt?.toISOString() ?? null,
    executedAt: c.executedAt?.toISOString() ?? null,
  };
}

export function toDeviceDTO(a: PrintAgent, printerCount = 0, activeJobs = 0): DeviceDTO {
  let capabilities: string[] = [];
  try { capabilities = JSON.parse(a.capabilities) as string[]; } catch { /* default */ }
  return {
    id: a.id,
    name: a.name,
    kind: a.kind === 'MOBILE' ? 'MOBILE' : 'PC',
    platform: a.platform,
    os: a.os,
    appVersion: a.appVersion,
    agentName: a.agentName,
    machineId: a.machineId,
    isOnline: a.isOnline,
    isEnabled: a.isEnabled,
    lastSeenAt: a.lastSeenAt?.toISOString() ?? null,
    capabilities,
    printerCount,
    activeJobs,
  };
}

export function toPrinterDTO(p: Printer, agent?: PrintAgent | null): PrinterDTO {
  return {
    id: p.id,
    systemName: p.systemName,
    displayName: p.displayName,
    agentId: p.agentId,
    deviceName: agent?.name ?? null,
    deviceOnline: agent?.isOnline ?? false,
    supportsColor: p.supportsColor,
    supportsDuplex: p.supportsDuplex,
    paperSizes: Array.isArray(p.paperSizes) ? (p.paperSizes as string[]) : [],
    status: (['ONLINE', 'OFFLINE', 'PAUSED', 'ERROR'].includes(p.status) ? p.status : 'OFFLINE') as PrinterDTO['status'],
    statusDetail: p.statusDetail,
    isDefaultBw: p.isDefaultBw,
    isDefaultColor: p.isDefaultColor,
    enabled: p.enabled,
    speedPpm: p.speedPpm,
    pagesPrintedToday: p.pagesPrintedToday,
    lastSeenAt: p.lastSeenAt?.toISOString() ?? null,
    printerUuid: p.printerUuid,
    // Phase C.2: NULL columns (pre-migration rows / never pushed) map to 0 —
    // the UI treats desiredConfigRev > configAckRev as "pending on device".
    desiredConfigRev: p.desiredConfigRev ?? 0,
    configAckRev: p.configAckRev ?? 0,
    configAckAt: p.configAckAt?.toISOString() ?? null,
  };
}

export function toJobDTO(
  j: PrintJob,
  ctx?: {
    orderId?: string | null;
    orderNumber?: string | null;
    customerName?: string | null;
    filename?: string | null;
    printerName?: string | null;
    deviceName?: string | null;
    pageCount?: number | null;
  },
): JobDTO {
  return {
    id: j.id,
    orderNumber: ctx?.orderNumber ?? null,
    orderId: ctx?.orderId ?? null,
    customerName: ctx?.customerName ?? null,
    filename: ctx?.filename ?? null,
    printerName: ctx?.printerName ?? null,
    deviceName: ctx?.deviceName ?? null,
    status: j.status,
    isHeld: j.isHeld,
    colorMode: j.colorMode,
    paperSize: j.paperSize,
    duplex: j.duplex,
    copies: j.copies,
    sheetCount: j.sheetCount,
    pageCount: ctx?.pageCount ?? null,
    attempts: j.attempts,
    priority: j.priority,
    lastError: j.lastError,
    queuedAt: j.queuedAt.toISOString(),
    startedAt: j.startedAt?.toISOString() ?? null,
    completedAt: j.completedAt?.toISOString() ?? null,
    updatedAt: j.updatedAt.toISOString(),
  };
}

function paymentStatusOf(o: Order): OrderRowDTO['paymentStatus'] {
  if (o.status === 'refunded') return 'refunded';
  if (o.status === 'cancelled') return o.paidAt ? 'refunded' : 'unpaid';
  return o.paidAt ? 'paid' : 'unpaid';
}

/** Derive a single print-status word from a job status list. */
function printStatusOf(statuses: string[]): OrderRowDTO['printStatus'] {
  const live = statuses.filter((s) => s !== 'cancelled');
  if (live.length === 0) return statuses.length ? 'cancelled' : 'none';
  const has = (s: string) => live.includes(s);
  if (live.every((s) => s === 'printed')) return 'printed';
  if (live.every((s) => s === 'failed')) return 'failed';
  if (live.every((s) => s === 'outcome_unknown')) return 'unknown';
  if (live.every((s) => s === 'queued')) return 'queued';
  if (has('printing') || has('dispatched')) return 'printing';
  if (has('outcome_unknown')) return 'unknown';
  return 'mixed';
}

export function toOrderRowDTO(
  o: Order,
  jobs: PrintJob[] = [],
  files: Pick<PrintFile, 'pageCount' | 'copies'>[] = [],
): OrderRowDTO {
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    customerName: o.customerName,
    customerPhone: o.customerPhone,
    status: o.status,
    paymentStatus: paymentStatusOf(o),
    totalAmountPaise: o.totalAmountPaise,
    urgent: o.urgent,
    pickupCode: o.pickupCode,
    placedAt: (o.placedAt ?? o.createdAt).toISOString(),
    paidAt: o.paidAt?.toISOString() ?? null,
    readyAt: o.readyAt?.toISOString() ?? null,
    collectedAt: o.collectedAt?.toISOString() ?? null,
    itemCount: files.length,
    totalPages: files.reduce((sum, f) => sum + (f.pageCount ?? 0) * f.copies, 0),
    printStatus: printStatusOf(jobs.map((j) => j.status)),
  };
}

export function toAuditDTO(a: AuditLog, userName: string | null): AuditDTO {
  let metadata: unknown = a.metadata;
  try { metadata = JSON.parse(a.metadata); } catch { /* raw */ }
  return {
    id: a.id,
    action: a.action,
    entityType: a.entityType,
    entityId: a.entityId,
    metadata,
    userName,
    createdAt: a.createdAt.toISOString(),
  };
}

export function toEventDTO(e: OrderEvent): EventDTO {
  return {
    id: e.id,
    type: e.type,
    actorType: e.actorType,
    createdAt: e.createdAt.toISOString(),
    data: e.data,
  };
}

export function toCustomerRowDTO(
  c: Customer,
  ordersCount: number,
  totalSpentPaise: number,
  lastOrderAt: Date | null,
) {
  return {
    id: c.id,
    name: c.name,
    phone: c.phone,
    email: c.email,
    ordersCount,
    totalSpentPaise,
    avgOrderPaise: ordersCount > 0 ? Math.round(totalSpentPaise / ordersCount) : 0,
    lastOrderAt: lastOrderAt?.toISOString() ?? null,
  };
}

// ─── Shared mutations ─────────────────────────────────────────────────

export async function audit(
  shopId: string,
  userId: string | null,
  action: string,
  entityType: string,
  entityId: string,
  metadata: Record<string, unknown>,
) {
  await db.auditLog.create({
    data: {
      shopId,
      userId,
      action,
      entityType,
      entityId,
      metadata: JSON.stringify(metadata),
    },
  });
}

export async function notify(
  shopId: string,
  kind: string,
  payload: { title: string; body: string },
  orderId?: string | null,
) {
  await db.notification.create({
    data: { shopId, kind, payload, orderId: orderId ?? null },
  });
}
