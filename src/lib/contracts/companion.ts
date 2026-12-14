import { z } from 'zod';

/**
 * COMPANION API CONTRACT — machine-readable single source of truth (v1.4).
 *
 * The human contract lives in `docs/integration/COMPANION_V1_CONTRACT.md`;
 * THIS file is the authoritative shape registry. `scripts/contracts/gen-schema.ts`
 * turns these schemas into `docs/integration/companion-v1.schema.json`, and
 * `companion.contract.test.ts` fails CI when this file and the artifact drift
 * apart. PrintEXE keeps a byte-identical copy of the artifact and a C# test
 * that deserializes its examples into the client DTOs — change anything here
 * and you must regenerate, copy, and update both repos in the same commit.
 *
 * Schemas describe FULL HTTP bodies (the `{success, data, error}` envelope
 * included) because that is what the wire carries and what the client parses.
 *
 * v1.3 (Phase C — remote management): commandIssueRequest's allowlist gains
 * the 9 remote-management types; new configAckRequest/Response describe
 * POST /api/v1/agents/config/ack (desired/reported printer config).
 *
 * v1.4 (app-release program): jobStatusRequest.status accepts 'uncertain' —
 * the queue-v2 spelling of needs_review (same semantics: unknown physical
 * outcome, parked for operator resolution, never auto-retried); the
 * job.uncertain socket event joins job.needs_review.
 */

export const CONTRACT_VERSION = '1.4';

// ─── Shared primitives ───────────────────────────────────────────────────────

export const isoDateTime = z.iso.datetime();

export const successEnvelope = z.literal(true);
export const errorEnvelopeShape = z.object({
  code: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
});

/** Full success body: `{ success: true, data: T }`. */
export function envelope<T extends z.ZodType>(data: T) {
  return z.object({ success: z.literal(true), data });
}

/** Full error body: `{ success: false, error: { code, message, details? } }`. */
export const errorEnvelope = z.object({ success: z.literal(false), error: errorEnvelopeShape });

// ─── Pairing ─────────────────────────────────────────────────────────────────

export const pairingBeginResponse = envelope(
  z.object({
    ticket: z.string().length(64),
    pairingUrl: z.string(),
    expiresAt: isoDateTime,
    shopId: z.string(),
  }),
);

export const pairRequest = z.object({
  ticket: z.string().length(64),
  deviceName: z.string().min(1).max(120),
  version: z.string().max(40).optional(),
  os: z.string().max(40).optional(),
  printerName: z.string().max(200).optional(),
});

export const pairResponse = envelope(
  z.object({
    agentId: z.string(),
    deviceToken: z.string().length(64),
    shopId: z.string(),
    shopName: z.string(),
    protocolVersion: z.literal(1),
    warning: z.string().optional(),
  }),
);

// ─── Device auth + heartbeat ─────────────────────────────────────────────────

export const heartbeatRequest = z.object({
  printerName: z.string().max(200).optional(),
  version: z.string().max(40).optional(),
  os: z.string().max(40).optional(),
  // ── Mobile executor / queue v2 (additive; the route accepts these) ──
  appVersion: z.string().max(40).optional(),
  platform: z.string().max(40).optional(),
  capabilities: z.union([z.array(z.string().max(60)).max(50), z.string().max(2048)]).optional(),
  agentName: z.string().max(120).optional(),
  printersOnline: z.number().int().min(0).max(50).optional(),
});

export const heartbeatResponse = envelope(
  z.object({ agentId: z.string(), online: z.literal(true), ts: isoDateTime }),
);

// ─── Commands (device side) ──────────────────────────────────────────────────

export const commandItem = z.object({
  commandId: z.string(),
  commandType: z.string(),
  payload: z.record(z.string(), z.unknown()),
  issuedAt: isoDateTime,
  expiresAt: isoDateTime,
});

export const commandsPendingResponse = envelope(
  z.object({ agentId: z.string(), commands: z.array(commandItem) }),
);

export const commandAckRequest = z.object({
  commandId: z.string(),
  status: z.enum(['delivered', 'accepted', 'executing', 'succeeded', 'failed', 'outcome_unknown']),
  result: z.unknown().optional(),
});

export const commandAckResponse = envelope(
  z.object({ commandId: z.string(), status: z.string(), updatedAt: isoDateTime }),
);

// ─── Commands (shopkeeper side) ──────────────────────────────────────────────

/** The full command allowlist: the shipped 7-type core plus the Phase C
 *  remote-management types. Per-type payload schemas and emission
 *  semantics live in src/lib/commands/catalogue.ts (the server's source of
 *  truth); shipped core types keep companion-validated free-form payloads,
 *  Phase C types carry strict payload schemas enforced at emission
 *  (restart_application REQUIRES { confirm: true } from the sender's
 *  confirmation dialog). */
export const commandIssueTypes = [
  'refresh_printers',
  'pause',
  'resume',
  'cancel_job',
  'retry_job',
  'test_print',
  'diagnostics',
  // ── Phase C.1 — remote management ──
  'rename_device',
  'rename_printer',
  'set_default_printer',
  'enable_printer',
  'disable_printer',
  'apply_printer_settings',
  'restart_sync',
  'refresh_cloud_connection',
  'restart_application',
] as const;

export const commandIssueRequest = z.object({
  commandType: z.enum(commandIssueTypes),
  payload: z.record(z.string(), z.unknown()).default({}),
  idempotencyKey: z.string().min(1).max(120).optional(),
});

export const commandIssuedResponse = envelope(
  z.object({ commandId: z.string(), status: z.literal('requested'), expiresAt: isoDateTime }),
);

// ─── Desired-config acknowledgement (Phase C.2) ──────────────────────────

/** POST /api/v1/agents/config/ack — a device reports whether it applied a
 *  printer's desiredConfig revision. applied:false REQUIRES `error`; the
 *  server never clears the desired config and never advances the ack
 *  revision on failure — a server-accepted command never implies applied
 *  configuration. */
export const configAckRequest = z
  .object({
    printerId: z.string().min(1),
    ackRev: z.number().int().min(1),
    applied: z.boolean(),
    error: z.string().trim().min(1).max(1000).optional(),
  })
  .refine((v) => (v.applied ? v.error === undefined : v.error !== undefined), {
    message: 'error is required when applied is false and must be omitted when applied is true',
  });

export const configAckResponse = envelope(
  z.object({
    printerId: z.string(),
    ackRev: z.number().int(),
    applied: z.boolean(),
    configAckRev: z.number().int(),
    desiredConfigRev: z.number().int(),
    error: z.string().nullable().optional(),
    idempotentReplay: z.boolean(),
    skipped: z.boolean().optional(),
    reason: z.string().optional(),
  }),
);

// ─── Print jobs ──────────────────────────────────────────────────────────────

/** A job the backend could NOT dispatch, returned in `failedJobs` (200) by
 *  GET /agents/jobs/pending. Codes: DOCUMENT_MISSING | JOB_INVALID |
 *  STORAGE_UNAVAILABLE. Dead server-side — the agent logs them and must NOT
 *  enqueue them. */
export const failedJob = z.object({
  jobId: z.string(),
  fileId: z.string().nullable(),
  code: z.string(),
  message: z.string(),
});

/** Task-level print settings (v1.2 task-aware payload) — the TRUTHFUL
 *  settings for planner-built tasks; the client PREFERS this object over the
 *  file-level fields when non-null. */
export const taskInfo = z.object({
  kind: z.string().nullable(),
  copies: z.number().int().nullable(),
  colorMode: z.string().nullable(),
  paperSize: z.string().nullable(),
  duplex: z.boolean().nullable(),
  sheetCount: z.number().int().nullable(),
  pagesPerSheet: z.number().int().nullable(),
  setLabel: z.string().nullable(),
  pageRange: z.string().nullable(),
});

export const printJob = z.object({
  jobId: z.string(),
  fileId: z.string(),
  orderId: z.string(),
  filename: z.string(),
  downloadUrl: z.string(),
  copies: z.number().int().min(1),
  colorMode: z.enum(['bw', 'color']),
  duplex: z.boolean(),
  paperSize: z.string(),
  pageRange: z.string().nullable(),
  /** B-010: server-side SHA-256 hex for pre-print verification (null when the storage adapter cannot expose bytes). */
  pdfSha256: z.string().nullable(),
  // ── v1.2 task-aware fields (additive; old clients ignore them) ──
  task: taskInfo.nullable(),
  /** Presigned URL (900s) for the IMPOSED task PDF (duplex/n-up already
   *  applied). Prefer over downloadUrl when non-null; verify against
   *  taskPdfSha256 (NOT pdfSha256 — that hashes the original bytes). */
  taskDownloadUrl: z.string().nullable(),
  taskPdfSha256: z.string().nullable(),
});

export const pendingJobsResponse = envelope(
  z.object({
    jobs: z.array(printJob),
    failedJobs: z.array(failedJob),
    agentId: z.string(),
  }),
);

export const jobStatusRequest = z.object({
  // 'uncertain' (v1.4) is the queue-v2 spelling of needs_review — accepted
  // and parked identically; the value is stored verbatim so the console's
  // existing uncertain surfaces render it.
  status: z.enum(['printing', 'completed', 'failed', 'needs_review', 'uncertain']),
  /** Optional — omit when null (a literal JSON null is rejected by the route). */
  lastError: z.string().max(500).optional(),
  printerName: z.string().max(200).optional(),
  // ── Mobile executor / queue v2 (additive; old clients keep working) ──
  /** 1-based attempt number — the idempotency guard dedupes (taskId, attempt, status) for 24 h. */
  attempt: z.number().int().min(1).optional(),
  /** IPP job id for cross-reference with the printer's job panel (audit log only). */
  ippJobId: z.string().max(120).optional(),
  /** Free-form detail (stack trace, IPP status, paper jam description; audit log only). */
  detail: z.string().max(2000).optional(),
});

export const jobStatusApplied = envelope(
  z.object({ jobId: z.string(), status: z.string(), applied: z.literal(true) }),
);

export const jobStatusSkipped = envelope(
  z.object({ jobId: z.string(), skipped: z.literal(true), reason: z.string() }),
);

/** Duplicate (taskId, attempt, status) report — absorbed idempotently. */
export const jobStatusDuplicate = envelope(
  z.object({
    jobId: z.string(),
    status: z.string(),
    applied: z.literal(false),
    idempotent: z.literal(true),
    reason: z.string(),
  }),
);

/** The status route returns applied, skipped (race/crash), or duplicate — the client must handle all three. */
export const jobStatusResponse = z.union([jobStatusApplied, jobStatusSkipped, jobStatusDuplicate]);

export const jobReceivedRequest = z.object({
  /** From the job.dispatch event payload, when delivered via push. */
  deliveryAttemptId: z.uuid().optional(),
  /** Reserved for future direct transfers. */
  transferId: z.uuid().optional(),
  /** Pure 64-char lowercase/uppercase SHA-256 hex — no "sha256:" prefix. */
  checksum: z.string().regex(/^[a-f0-9]{64}$/i, 'must be a SHA-256 hex string').optional(),
  fileSize: z.number().int().positive().optional(),
  receivedAt: isoDateTime.optional(),
});

export const jobReceivedResponse = envelope(
  z.object({
    jobId: z.string(),
    received: z.literal(true),
    cleanupScheduled: z.boolean(),
    message: z.string().optional(),
  }),
);

// ─── Socket.IO JWT + token rotation ──────────────────────────────────────────

export const agentTokenResponse = envelope(
  z.object({ accessToken: z.string(), expiresIn: z.number().int(), shopId: z.string() }),
);

export const tokenRotateResponse = envelope(
  z.object({
    agentId: z.string(),
    deviceToken: z.string().length(64),
    rotatedAt: isoDateTime,
    overlapExpiresAt: isoDateTime,
    warning: z.string(),
  }),
);

// ─── Shop snapshot (v0.6.1) ──────────────────────────────────────────────────

export const shopSnapshotResponse = envelope(
  z.object({
    shop: z
      .object({ id: z.string(), name: z.string(), slug: z.string(), timezone: z.string() })
      .nullable(),
    orders: z.array(z.record(z.string(), z.unknown())),
    analytics: z.record(z.string(), z.unknown()).nullable(),
  }),
);

// ─── Mobile executor job control (queue v2) ─────────────────────────────

export const claimResponse = envelope(
  z.object({
    taskId: z.string(),
    leaseExpiresAt: isoDateTime,
    /** Presigned URL (900s TTL) for the imposed task PDF. Empty string when the
     *  task has no taskPdfStorageKey or presigning failed — the client then
     *  re-pulls the URL from the pending payload on its next poll. */
    signedFileUrl: z.string(),
    taskDetails: z.object({
      kind: z.string().nullable(),
      copies: z.number().int().nullable(),
      colorMode: z.string().nullable(),
      paperSize: z.string().nullable(),
      duplex: z.boolean().nullable(),
      taskPdfStorageKey: z.string().nullable(),
    }),
  }),
);

export const leaseRenewResponse = envelope(
  z.object({ leaseExpiresAt: isoDateTime }),
);

export const releaseResponse = envelope(
  z.object({ released: z.literal(true) }),
);

export const pullbackResponse = envelope(
  z.object({
    taskId: z.string(),
    commandId: z.string(),
    addressedTo: z.string(),
    status: z.string(),
    idempotentReplay: z.boolean(),
  }),
);

// ─── Registry ────────────────────────────────────────────────────────────────

export interface RouteSpec {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  /** Path with the /api/v1 prefix; path params as :param. */
  path: string;
  /** Which credential authenticates this route. */
  auth: 'device-token' | 'jwt owner/staff' | 'none (ticket is the credential)';
  /** Source route file under src/app, for the existence drift check. */
  sourceFile: string;
  /** Name of the schema in SCHEMAS describing the 200 body (null = none documented). */
  responseSchema?: keyof typeof SCHEMAS;
  /** Name of the schema describing the request body. */
  requestSchema?: keyof typeof SCHEMAS;
}

export const ROUTES: RouteSpec[] = [
  { method: 'POST', path: '/api/v1/companion/pairing/begin', auth: 'jwt owner/staff', sourceFile: 'src/app/api/v1/companion/pairing/begin/route.ts', responseSchema: 'pairingBeginResponse' },
  { method: 'POST', path: '/api/v1/companion/pair', auth: 'none (ticket is the credential)', sourceFile: 'src/app/api/v1/companion/pair/route.ts', requestSchema: 'pairRequest', responseSchema: 'pairResponse' },
  { method: 'POST', path: '/api/v1/agents/heartbeat', auth: 'device-token', sourceFile: 'src/app/api/v1/agents/heartbeat/route.ts', requestSchema: 'heartbeatRequest', responseSchema: 'heartbeatResponse' },
  { method: 'GET', path: '/api/v1/companion/commands', auth: 'device-token', sourceFile: 'src/app/api/v1/companion/commands/route.ts', responseSchema: 'commandsPendingResponse' },
  { method: 'POST', path: '/api/v1/companion/commands', auth: 'device-token', sourceFile: 'src/app/api/v1/companion/commands/route.ts', requestSchema: 'commandAckRequest', responseSchema: 'commandAckResponse' },
  { method: 'POST', path: '/api/v1/shops/me/devices/:deviceId/commands', auth: 'jwt owner/staff', sourceFile: 'src/app/api/v1/shops/me/devices/[deviceId]/commands/route.ts', requestSchema: 'commandIssueRequest', responseSchema: 'commandIssuedResponse' },
  // ── Phase C.2: desired/reported printer-config acknowledgement ──
  { method: 'POST', path: '/api/v1/agents/config/ack', auth: 'device-token', sourceFile: 'src/app/api/v1/agents/config/ack/route.ts', requestSchema: 'configAckRequest', responseSchema: 'configAckResponse' },
  { method: 'GET', path: '/api/v1/agents/jobs/pending', auth: 'device-token', sourceFile: 'src/app/api/v1/agents/jobs/pending/route.ts', responseSchema: 'pendingJobsResponse' },
  { method: 'POST', path: '/api/v1/agents/jobs/:jobId/status', auth: 'device-token', sourceFile: 'src/app/api/v1/agents/jobs/[id]/status/route.ts', requestSchema: 'jobStatusRequest', responseSchema: 'jobStatusResponse' },
  { method: 'POST', path: '/api/v1/agents/jobs/:jobId/received', auth: 'device-token', sourceFile: 'src/app/api/v1/agents/jobs/[id]/received/route.ts', requestSchema: 'jobReceivedRequest', responseSchema: 'jobReceivedResponse' },
  { method: 'POST', path: '/api/v1/agents/token', auth: 'device-token', sourceFile: 'src/app/api/v1/agents/token/route.ts', responseSchema: 'agentTokenResponse' },
  { method: 'POST', path: '/api/v1/companion/token/rotate', auth: 'device-token', sourceFile: 'src/app/api/v1/companion/token/rotate/route.ts', responseSchema: 'tokenRotateResponse' },
  { method: 'GET', path: '/api/v1/companion/shop-snapshot', auth: 'device-token', sourceFile: 'src/app/api/v1/companion/shop-snapshot/route.ts', responseSchema: 'shopSnapshotResponse' },
  { method: 'POST', path: '/api/v1/sync/push', auth: 'device-token', sourceFile: 'src/app/api/v1/sync/push/route.ts' },
  { method: 'GET', path: '/api/v1/sync/pull', auth: 'device-token', sourceFile: 'src/app/api/v1/sync/pull/route.ts' },
  { method: 'GET', path: '/api/v1/sync/status', auth: 'device-token', sourceFile: 'src/app/api/v1/sync/status/route.ts' },
  // ── Registry completion (integration program Phase 1): real routes that
  //    existed in code but were missing from the machine registry. ──
  { method: 'POST', path: '/api/v1/agents/register', auth: 'jwt owner/staff', sourceFile: 'src/app/api/v1/agents/register/route.ts' },
  { method: 'DELETE', path: '/api/v1/agents/:id', auth: 'jwt owner/staff', sourceFile: 'src/app/api/v1/agents/[id]/route.ts' },
  { method: 'GET', path: '/api/v1/shops/me/agents', auth: 'jwt owner/staff', sourceFile: 'src/app/api/v1/shops/me/agents/route.ts' },
  { method: 'GET', path: '/api/v1/shops/me/jobs', auth: 'jwt owner/staff', sourceFile: 'src/app/api/v1/shops/me/jobs/route.ts' },
  { method: 'POST', path: '/api/v1/shops/me/jobs/:jobId/resolve', auth: 'jwt owner/staff', sourceFile: 'src/app/api/v1/shops/me/jobs/[jobId]/resolve/route.ts' },
  { method: 'POST', path: '/api/v1/devices/register', auth: 'jwt owner/staff', sourceFile: 'src/app/api/v1/devices/register/route.ts' },
  { method: 'POST', path: '/api/v1/shop/printers/sync', auth: 'device-token', sourceFile: 'src/app/api/v1/shop/printers/sync/route.ts' },
  // Mobile-executor job control (device-token; mobile kind required at runtime)
  { method: 'POST', path: '/api/v1/agents/jobs/:jobId/claim', auth: 'device-token', sourceFile: 'src/app/api/v1/agents/jobs/[id]/claim/route.ts', responseSchema: 'claimResponse' },
  { method: 'POST', path: '/api/v1/agents/jobs/:jobId/lease/renew', auth: 'device-token', sourceFile: 'src/app/api/v1/agents/jobs/[id]/lease/renew/route.ts', responseSchema: 'leaseRenewResponse' },
  { method: 'POST', path: '/api/v1/agents/jobs/:jobId/release', auth: 'device-token', sourceFile: 'src/app/api/v1/agents/jobs/[id]/release/route.ts', responseSchema: 'releaseResponse' },
  { method: 'POST', path: '/api/v1/agents/jobs/:jobId/pullback', auth: 'device-token', sourceFile: 'src/app/api/v1/agents/jobs/[id]/pullback/route.ts', responseSchema: 'pullbackResponse' },
];

export const SOCKET_SERVER_EVENTS = [
  'job.dispatch',
  'job.printing',
  'job.completed',
  'job.failed',
  'job.needs_review',
  'job.uncertain',
  'order:new',
  'order.paid',
  'order.ready',
  'order.cancelled',
  'agent.heartbeat',
  'agent.revoked',
  'delivery.received',
  'device.command.issued',
  'device.revoked',
  'device.disabled',
  'device.enabled',
  'device.token_rotated',
  // Emitted directly by the RELAY (not via /emit publish) to a socket it is
  // about to disconnect: { reason: 'agent.revoked'|'device.revoked'|'device.disabled' }.
  'device.kicked',
  'sync.pushed',
  // ── Queue-v2 dashboard family — envelope {shopId, queueVersion, event, payload, ts}
  //    (queue-events.ts); clients reconcile by refetching on version gaps. ──
  'queue.updated',
  'task.claimed',
  'task.released',
  'task.priority.changed',
  'task.held',
  'task.status',
  'printer.status',
  'agent.status',
] as const;

/** Events the relay accepts FROM clients. `auth` authenticates a shop agent;
 *  `auth:order` authenticates a customer order token; `ping` is a liveness probe. */
export const SOCKET_CLIENT_EVENTS = ['auth', 'auth:order', 'ping'] as const;

// ─── Schemas registry (name → full-body schema) ─────────────────────────────

export const SCHEMAS = {
  errorEnvelope,
  pairingBeginResponse,
  pairRequest,
  pairResponse,
  heartbeatRequest,
  heartbeatResponse,
  commandItem,
  commandsPendingResponse,
  commandAckRequest,
  commandAckResponse,
  commandIssueRequest,
  commandIssuedResponse,
  configAckRequest,
  configAckResponse,
  failedJob,
  taskInfo,
  printJob,
  pendingJobsResponse,
  jobStatusRequest,
  jobStatusDuplicate,
  jobStatusResponse,
  jobReceivedRequest,
  jobReceivedResponse,
  claimResponse,
  leaseRenewResponse,
  releaseResponse,
  pullbackResponse,
  agentTokenResponse,
  tokenRotateResponse,
  shopSnapshotResponse,
};
