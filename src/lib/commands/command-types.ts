import { z } from 'zod';

/**
 * Device command registry — the single source of truth for every remote
 * command type the shopkeeper can issue to a PrintEXE companion device.
 *
 * Unified-device-control program (docs/device-control/ARCHITECTURE-DECISIONS.md
 * ADR-7): the prior 7-type allowlist is EXTENDED to the full 24-command set of
 * the program brief §9.5, with:
 *
 *   1. Per-type SERVER-SIDE zod payload validation (previously delegated to
 *      the companion — now the server rejects malformed payloads at issue
 *      time, before they ever reach a device).
 *   2. Capability gating: the 13 NEW types require the `commands.v2`
 *      capability, advertised by companions built for this program. Old
 *      agents (v1.0.x and earlier) never advertise it, so the issue route
 *      can reject up-front with an actionable "update the app" error, and
 *      the poll route filters them as defense-in-depth. Old types stay
 *      ungated — backward compatible forever (ADR-15).
 *   3. Per-type TTL + retry-safety metadata (program brief §9.4: every
 *      command documents retryability, offline queuability, confirmation
 *      requirement, reconnection safety, uncertain-result behavior).
 *   4. Prohibited-forever list (program brief §9.6): arbitrary shell,
 *      PowerShell, file access, remote desktop, driver installs, registry,
 *      executable download/run, OS shutdown — NOT commands, never will be.
 *
 * Wire naming follows the existing snake_case convention (refresh_printers,
 * cancel_job, …). The PascalCase names in the program brief map 1:1:
 *   GetDeviceStatus → get_device_status, RenamePrinter → rename_printer, …
 * The 7 pre-existing types keep their exact names (installed-base compat).
 */

/** Groups for the dashboard UI (program brief §9.5 ordering). */
export type CommandGroup = 'readonly' | 'configuration' | 'processing' | 'queue' | 'testing';

/** Which entity (if any) a payload references — the issue route resolves it
 * tenant-scoped so a command can never target another shop's printer/job. */
export type PayloadRef = 'printer' | 'job' | null;

export interface CommandTypeDef {
  /** Wire name (snake_case, stable forever). */
  readonly name: string;
  readonly group: CommandGroup;
  /** Zod schema for the command payload. `{}`-shaped types take no payload. */
  readonly payload: z.ZodTypeAny;
  /** Capability the companion must advertise to receive this type. */
  readonly requiresCapability: string | null;
  /** Seconds until an unexecuted command expires. Default 300 (5 min). */
  readonly ttlSeconds: number;
  /** True = desired-state operation: safe to re-issue/retry; converges. */
  readonly desiredState: boolean;
  /** Requires an explicit user confirmation step in the UI. */
  readonly requiresConfirmation: boolean;
  /** Payload key referencing a shop entity the route must tenant-check. */
  readonly entityRef: PayloadRef;
  /** Human summary for dashboards and audit records. */
  readonly summary: string;
}

/** No-payload schema: `{}` (extra keys stripped). */
const none = z.object({}).strict();

/** UUID-ish string (we do not enforce RFC form; routes tenant-check anyway). */
const idStr = z.string().min(8).max(64);

/**
 * IPP/CUPS-aligned configuration values (ADR-9 — CUPS vocabulary).
 * Values follow IPP keyword enums so agent + website agree without a
 * bespoke vocabulary: print-color-mode, sides, media.
 */
const colorMode = z.enum(['monochrome', 'color']);
const duplex = z.enum(['one-sided', 'two-sided-long-edge', 'two-sided-short-edge']);

const printerIdPayload = z.object({ printerId: idStr }).strict();
const renamePrinterPayload = z.object({ printerId: idStr, displayName: z.string().min(1).max(200) }).strict();
const renameDevicePayload = z.object({ name: z.string().min(1).max(120) }).strict();
const applyPrinterConfigPayload = z
  .object({
    printerId: idStr,
    colorMode: colorMode.optional(),
    duplex: duplex.optional(),
    paperSize: z.string().min(1).max(60).optional(),
    copies: z.number().int().min(1).max(999).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 1, { message: 'at least one configuration field is required' });
const jobIdPayload = z.object({ jobId: idStr }).strict();
const testPrintPayload = z
  .object({
    printerId: idStr,
    /** Free-text authorization note (who/why) — the agent surfaces it. */
    authorizedBy: z.string().min(1).max(120),
  })
  .strict();
const printerStatusPayload = z.object({ printerId: idStr.optional() }).strict();

/**
 * The registry. Order: existing 7 first (backward-compat block), then the
 * new types grouped per the program brief.
 */
export const COMMAND_TYPES = {
  // ── Pre-existing types (installed base — names frozen, ungated) ──
  refresh_printers: {
    name: 'refresh_printers',
    group: 'configuration',
    payload: none,
    requiresCapability: null,
    ttlSeconds: 300,
    desiredState: false,
    requiresConfirmation: false,
    entityRef: null,
    summary: 'Re-run printer discovery and push the inventory to the cloud.',
  },
  pause: {
    name: 'pause',
    group: 'processing',
    payload: none,
    requiresCapability: null,
    ttlSeconds: 300,
    desiredState: true,
    requiresConfirmation: false,
    entityRef: null,
    summary: 'Pause acceptance of new cloud print jobs on this device.',
  },
  resume: {
    name: 'resume',
    group: 'processing',
    payload: none,
    requiresCapability: null,
    ttlSeconds: 300,
    desiredState: true,
    requiresConfirmation: false,
    entityRef: null,
    summary: 'Resume acceptance of new cloud print jobs on this device.',
  },
  cancel_job: {
    name: 'cancel_job',
    group: 'queue',
    payload: jobIdPayload,
    requiresCapability: null,
    ttlSeconds: 300,
    desiredState: false,
    requiresConfirmation: false,
    entityRef: 'job',
    summary: 'Cancel an eligible waiting job (pre-spooler states only).',
  },
  retry_job: {
    name: 'retry_job',
    group: 'queue',
    payload: jobIdPayload,
    requiresCapability: null,
    ttlSeconds: 300,
    desiredState: false,
    requiresConfirmation: false,
    entityRef: 'job',
    summary: 'Retry a failed job (never an uncertain one).',
  },
  test_print: {
    name: 'test_print',
    group: 'testing',
    payload: testPrintPayload,
    requiresCapability: null,
    ttlSeconds: 300,
    desiredState: false,
    requiresConfirmation: true,
    entityRef: 'printer',
    summary: 'Print a test page on a printer (explicit confirmation required).',
  },
  diagnostics: {
    name: 'diagnostics',
    group: 'readonly',
    payload: none,
    requiresCapability: null,
    ttlSeconds: 300,
    desiredState: false,
    requiresConfirmation: false,
    entityRef: null,
    summary: 'Collect and report device diagnostics.',
  },

  // ── New types (require the commands.v2 capability) ──
  // Read-only
  get_device_status: {
    name: 'get_device_status',
    group: 'readonly',
    payload: none,
    requiresCapability: 'commands.v2',
    ttlSeconds: 120,
    desiredState: false,
    requiresConfirmation: false,
    entityRef: null,
    summary: 'Report current device status snapshot.',
  },
  get_printer_inventory: {
    name: 'get_printer_inventory',
    group: 'readonly',
    payload: none,
    requiresCapability: 'commands.v2',
    ttlSeconds: 120,
    desiredState: false,
    requiresConfirmation: false,
    entityRef: null,
    summary: 'Report the discovered printer inventory.',
  },
  get_printer_status: {
    name: 'get_printer_status',
    group: 'readonly',
    payload: printerStatusPayload,
    requiresCapability: 'commands.v2',
    ttlSeconds: 120,
    desiredState: false,
    requiresConfirmation: false,
    entityRef: null, // optional ref; route checks when present
    summary: 'Report one printer status (or all when printerId omitted).',
  },
  get_queue_summary: {
    name: 'get_queue_summary',
    group: 'readonly',
    payload: none,
    requiresCapability: 'commands.v2',
    ttlSeconds: 120,
    desiredState: false,
    requiresConfirmation: false,
    entityRef: null,
    summary: 'Report the local queue summary.',
  },
  get_application_version: {
    name: 'get_application_version',
    group: 'readonly',
    payload: none,
    requiresCapability: 'commands.v2',
    ttlSeconds: 120,
    desiredState: false,
    requiresConfirmation: false,
    entityRef: null,
    summary: 'Report application version metadata.',
  },
  // Configuration
  rename_device: {
    name: 'rename_device',
    group: 'configuration',
    payload: renameDevicePayload,
    requiresCapability: 'commands.v2',
    ttlSeconds: 300,
    desiredState: true,
    requiresConfirmation: false,
    entityRef: null,
    summary: 'Rename this device (display name).',
  },
  rename_printer: {
    name: 'rename_printer',
    group: 'configuration',
    payload: renamePrinterPayload,
    requiresCapability: 'commands.v2',
    ttlSeconds: 300,
    desiredState: true,
    requiresConfirmation: false,
    entityRef: 'printer',
    summary: 'Set the Printelyx display name of a printer.',
  },
  set_default_printer: {
    name: 'set_default_printer',
    group: 'configuration',
    payload: printerIdPayload,
    requiresCapability: 'commands.v2',
    ttlSeconds: 300,
    desiredState: true,
    requiresConfirmation: false,
    entityRef: 'printer',
    summary: 'Set the default printer for Printelyx printing.',
  },
  enable_printer: {
    name: 'enable_printer',
    group: 'configuration',
    payload: printerIdPayload,
    requiresCapability: 'commands.v2',
    ttlSeconds: 300,
    desiredState: true,
    requiresConfirmation: false,
    entityRef: 'printer',
    summary: 'Enable a printer for Printelyx printing.',
  },
  disable_printer: {
    name: 'disable_printer',
    group: 'configuration',
    payload: printerIdPayload,
    requiresCapability: 'commands.v2',
    ttlSeconds: 300,
    desiredState: true,
    requiresConfirmation: false,
    entityRef: 'printer',
    summary: 'Disable a printer for Printelyx printing.',
  },
  apply_printer_configuration: {
    name: 'apply_printer_configuration',
    group: 'configuration',
    payload: applyPrinterConfigPayload,
    requiresCapability: 'commands.v2',
    ttlSeconds: 300,
    desiredState: true,
    requiresConfirmation: false,
    entityRef: 'printer',
    summary: 'Apply print configuration (color/duplex/paper/copies defaults).',
  },
  refresh_configuration: {
    name: 'refresh_configuration',
    group: 'configuration',
    payload: none,
    requiresCapability: 'commands.v2',
    ttlSeconds: 300,
    desiredState: false,
    requiresConfirmation: false,
    entityRef: null,
    summary: 'Re-fetch and apply the latest cloud configuration.',
  },
  // Processing
  restart_cloud_connection: {
    name: 'restart_cloud_connection',
    group: 'processing',
    payload: none,
    requiresCapability: 'commands.v2',
    ttlSeconds: 300,
    desiredState: false,
    requiresConfirmation: true,
    entityRef: null,
    summary: 'Restart the device cloud connection (heartbeat + realtime).',
  },
  request_safe_sync: {
    name: 'request_safe_sync',
    group: 'processing',
    payload: none,
    requiresCapability: 'commands.v2',
    ttlSeconds: 300,
    desiredState: false,
    requiresConfirmation: false,
    entityRef: null,
    summary: 'Request an immediate safe synchronization pass.',
  },
  request_application_restart: {
    name: 'request_application_restart',
    group: 'processing',
    payload: none,
    requiresCapability: 'commands.v2',
    ttlSeconds: 300,
    desiredState: false,
    requiresConfirmation: true,
    entityRef: null,
    summary: 'Request a safe application restart (waits for in-flight prints).',
  },
  // Queue
  request_queue_refresh: {
    name: 'request_queue_refresh',
    group: 'queue',
    payload: none,
    requiresCapability: 'commands.v2',
    ttlSeconds: 300,
    desiredState: false,
    requiresConfirmation: false,
    entityRef: null,
    summary: 'Request a local queue refresh and report.',
  },
} as const satisfies Record<string, CommandTypeDef>;

export type CommandTypeName = keyof typeof COMMAND_TYPES;

/** The full allowlist, as a frozen array (issue-route zod enum source). */
export const ALLOWED_COMMAND_TYPES = Object.keys(COMMAND_TYPES) as CommandTypeName[];

/** Terminal statuses (mirrors the poll route's set). */
export const TERMINAL_COMMAND_STATUSES = new Set([
  'succeeded',
  'failed',
  'outcome_unknown',
  'rejected',
  'expired',
  'cancelled',
]);

/** Parse + validate a payload for a command type. Throws z.ZodError. */
export function validateCommandPayload(
  typeName: string,
  payload: unknown,
): Record<string, unknown> {
  const def = COMMAND_TYPES[typeName as CommandTypeName];
  if (!def) throw new Error(`Unknown command type: ${typeName}`);
  const parsed = def.payload.parse(payload ?? {});
  // All our schemas are .strict() objects — parsed is a clean record.
  return parsed as Record<string, unknown>;
}

/**
 * Which command types can this agent receive? Old agents (no `commands.v2`
 * capability) get the legacy 7 only; new agents get everything. Used by the
 * issue route (up-front rejection with an actionable error) and the poll
 * route (defense-in-depth filter).
 */
export function agentSupportsCommandType(
  agentCapabilities: string | null | undefined,
  typeName: string,
): boolean {
  const def = COMMAND_TYPES[typeName as CommandTypeName];
  if (!def) return false;
  if (def.requiresCapability === null) return true;
  try {
    const caps: unknown = agentCapabilities ? JSON.parse(agentCapabilities) : [];
    return Array.isArray(caps) && caps.includes(def.requiresCapability);
  } catch {
    return false;
  }
}

/** Parse an agent's capabilities column into a string array (defensive). */
export function parseAgentCapabilities(agentCapabilities: string | null | undefined): string[] {
  try {
    const caps: unknown = agentCapabilities ? JSON.parse(agentCapabilities) : [];
    return Array.isArray(caps) ? caps.filter((c): c is string => typeof c === 'string') : [];
  } catch {
    return [];
  }
}
