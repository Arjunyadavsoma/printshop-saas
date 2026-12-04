import { z } from 'zod';
import { withDeviceAuth } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';
import { NotFoundError, ValidationError } from '@platform/core/errors';

/**
 * POST /api/v1/agents/config/ack — device-token-authed (Phase C.2).
 *
 * The reporting half of the desired/reported printer-config loop
 * (docs/ecosystem/03-DEVICE-ARCHITECTURE.md §7):
 *
 *   apply_printer_settings (web)  →  Printer.desiredConfig @ desiredConfigRev
 *   device polls command/snapshot →  sees the desired-config block
 *   device applies it locally     →  POSTs here { printerId, ackRev, applied }
 *   applied:true                  →  configAckRev/configAckAt advance
 *   applied:false                 →  desiredConfig is KEPT, configAckRev is
 *                                    NOT advanced, and the error is recorded
 *                                    in the audit log — a server-accepted
 *                                    command NEVER implies applied
 *                                    configuration, and the cloud never
 *                                    claims success the device did not
 *                                    report.
 *
 * Idempotency per (printerId, ackRev), matching the shipped command-report
 * discipline: replaying the SAME ackRev is absorbed (the printer row keeps
 * its already-recorded state); an ackRev OLDER than the recorded
 * configAckRev is a stale out-of-order replay and is skipped (never
 * regress the acknowledged revision). An ackRev NEWER than the current
 * desiredConfigRev is accepted and recorded — it can legitimately happen
 * when the device applies a revision that a later push already superseded;
 * the dashboard simply shows desiredConfigRev > configAckRev again until
 * the newer revision is applied+acked.
 *
 * The printer is resolved tenant-scoped by the agent's shopId: a cross-shop
 * printerId is indistinguishable from a missing one (404, no existence
 * leak) — the same convention as every device route.
 *
 * Auth note: this is a state-mutating report, so the rotation-overlap
 * read-only policy in withDeviceAuth deliberately does NOT list it — a
 * leaked PREVIOUS device token cannot forge config acks during the 10-minute
 * rotation window.
 */

const AckSchema = z.object({
  printerId: z.string().min(1),
  /** The desiredConfigRev the device is acknowledging. */
  ackRev: z.number().int().min(1),
  /** true = applied locally; false = application FAILED (error required). */
  applied: z.boolean(),
  /** Why the application failed — required when applied:false, forbidden
   *  when applied:true (a success ack carrying an error is contradictory
   *  and would let a buggy client half-claim success). */
  error: z.string().trim().min(1).max(1000).optional(),
}).refine((v) => (v.applied ? v.error === undefined : v.error !== undefined), {
  message: 'error is required when applied is false and must be omitted when applied is true',
});

/** The printer columns this route reads/writes (container-adapter rows). */
interface PrinterConfigRow {
  id: string;
  shopId: string;
  systemName: string;
  desiredConfig: string | null;
  desiredConfigRev: number | null;
  configAckRev: number | null;
  configAckAt: Date | null;
}

/** Best-effort audit write — never throws (audit must never break the flow). */
async function auditConfigAck(params: {
  shopId: string;
  agentId: string;
  action: string;
  printer: PrinterConfigRow;
  ackRev: number;
  error?: string;
}): Promise<void> {
  try {
    await getContainer().db.insert('auditLog', {
      id: crypto.randomUUID(),
      shopId: params.shopId,
      userId: null, // device-initiated, not a user action
      action: params.action,
      entityType: 'Printer',
      entityId: params.printer.id,
      metadata: JSON.stringify({
        agentId: params.agentId,
        printer: params.printer.systemName,
        ackRev: params.ackRev,
        desiredConfigRev: params.printer.desiredConfigRev ?? 0,
        error: params.error ?? null,
      }),
      ip: null,
      createdAt: new Date(),
    });
  } catch {
    // Swallow — auditing is best-effort.
  }
}

export const POST = withDeviceAuth(async (req, _ctx, { agent, shopId }) => {
  const body = AckSchema.parse(await req.json().catch(() => ({} as unknown)));
  const db = getContainer().db;

  // Tenant-scoped lookup — 404 for cross-shop or missing printers.
  const printer = await db.findOne<PrinterConfigRow>('printer', {
    id: body.printerId,
    shopId,
  });
  if (!printer) throw new NotFoundError('Printer not found for this device.');

  // A config ack for a printer that never received a push is a client bug
  // (or a fabricated ack) — fail closed instead of recording a phantom
  // acknowledgement for a NULL desiredConfigRev.
  if (printer.desiredConfigRev == null) {
    throw new ValidationError(
      'This printer has no desired configuration to acknowledge.',
      { printerId: body.printerId },
    );
  }

  const now = new Date();

  // ── Idempotency / ordering guard (per (printerId, ackRev)) ──
  if (printer.configAckRev != null) {
    if (body.ackRev === printer.configAckRev && body.applied) {
      // Same successful ack replayed (device retrying after a lost response)
      // — absorb idempotently, report the recorded state.
      return ok({
        printerId: printer.id,
        ackRev: body.ackRev,
        applied: true,
        configAckRev: printer.configAckRev,
        desiredConfigRev: printer.desiredConfigRev,
        idempotentReplay: true,
      });
    }
    if (body.ackRev < printer.configAckRev) {
      // Stale out-of-order replay — an older revision cannot un-ack a newer
      // one. Skip (the acknowledged revision never regresses) but tell the
      // device the recorded truth so it can re-sync.
      return ok({
        printerId: printer.id,
        ackRev: body.ackRev,
        applied: body.applied,
        configAckRev: printer.configAckRev,
        desiredConfigRev: printer.desiredConfigRev,
        skipped: true,
        reason: `stale ack: revision ${body.ackRev} predates the acknowledged revision ${printer.configAckRev}`,
      });
    }
  }

  if (body.applied) {
    // Success: advance the acknowledged revision + timestamp.
    await db.update('printer', { id: printer.id }, {
      configAckRev: body.ackRev,
      configAckAt: now,
      updatedAt: now,
    });
    await auditConfigAck({
      shopId, agentId: agent.id, printer, ackRev: body.ackRev,
      action: 'printer.config_acked',
    });
    return ok({
      printerId: printer.id,
      ackRev: body.ackRev,
      applied: true,
      configAckRev: body.ackRev,
      desiredConfigRev: printer.desiredConfigRev,
      idempotentReplay: false,
    });
  }

  // Failure: the config was NOT applied. desiredConfig is deliberately kept
  // (the shopkeeper's intent stands — the device should retry or the
  // shopkeeper must fix the settings), configAckRev/configAckAt are
  // deliberately NOT advanced (the acknowledged revision must reflect what
  // the device ACTUALLY applied), and the error is recorded in the audit
  // log so the failure is inspectable from the console. The HTTP response
  // is still 200 — the ack itself was processed; `applied:false` carries
  // the outcome.
  await auditConfigAck({
    shopId, agentId: agent.id, printer, ackRev: body.ackRev,
    action: 'printer.config_ack_failed',
    error: body.error,
  });
  return ok({
    printerId: printer.id,
    ackRev: body.ackRev,
    applied: false,
    configAckRev: printer.configAckRev, // unchanged — never claim success
    desiredConfigRev: printer.desiredConfigRev, // unchanged — intent stands
    error: body.error ?? null,
    idempotentReplay: false,
  });
});
