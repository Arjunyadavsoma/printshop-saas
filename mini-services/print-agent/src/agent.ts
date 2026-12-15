import { createHash } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import { loadConfig, loadDiskQueue, saveDiskQueue, type AgentConfig } from './config.js';
import { printFile, writeToTemp, type PrintSettings } from './printer.js';

interface TaskInfo {
  kind?: string;
  copies?: number;
  colorMode?: string;
  duplex?: boolean;
  paperSize?: string;
  setLabel?: string | null;
}

interface PendingJob {
  jobId: string;
  fileId: string;
  orderId: string;
  filename: string;
  downloadUrl: string;
  copies: number;
  colorMode: string;
  duplex: boolean;
  paperSize: string;
  pageRange: string | null;
  // ── v1.2 task-aware fields (additive contract) ──
  /** Truthful print settings for planner-built tasks (studio orders). */
  task?: TaskInfo | null;
  /** Presigned URL for the IMPOSED task PDF (duplex/n-up already baked in). */
  taskDownloadUrl?: string | null;
  /** SHA-256 hex of the imposed task PDF bytes. */
  taskPdfSha256?: string | null;
  /** SHA-256 hex of the original file bytes. */
  pdfSha256?: string | null;
}

interface PendingCommand {
  commandId: string;
  commandType: string;
  payload: Record<string, unknown>;
  issuedAt: string;
  expiresAt: string;
}

const api = (c: AgentConfig, path: string) => `${c.apiUrl}${path}`;
const authed = (c: AgentConfig, init: RequestInit = {}) => ({
  ...init,
  headers: { ...(init.headers ?? {}), Authorization: `Bearer ${c.deviceToken}`, 'Content-Type': 'application/json' },
});

async function getJwt(c: AgentConfig): Promise<string | null> {
  const r = await fetch(api(c, '/api/v1/agents/token'), { method: 'POST', ...authed(c) });
  if (!r.ok) return null;
  const j = (await r.json()) as { data?: { accessToken?: string } };
  return j.data?.accessToken ?? null;
}

async function heartbeat(c: AgentConfig): Promise<void> {
  await fetch(api(c, '/api/v1/agents/heartbeat'), { method: 'POST', ...authed(c), body: JSON.stringify({ version: c.version, os: process.platform, printerName: process.env.PRINTER_NAME }) }).catch(() => {});
}

async function fetchPending(c: AgentConfig): Promise<PendingJob[]> {
  // Network failures (server restart, gateway blip, offline) MUST NOT
  // throw — an unhandled rejection from the polling interval kills the
  // whole agent process. Offline resilience: return [] and retry next tick.
  try {
    const r = await fetch(api(c, '/api/v1/agents/jobs/pending'), { headers: { Authorization: `Bearer ${c.deviceToken}` } });
    if (!r.ok) return [];
    const j = (await r.json()) as { data?: { jobs?: PendingJob[] } };
    return j.data?.jobs ?? [];
  } catch {
    return [];
  }
}

/**
 * CL-053: status reports are the durable record of a physical outcome —
 * a swallowed network failure used to leave the server believing a
 * completed job was still 'printing' (or vice versa). Retry with bounded
 * exponential backoff; only after the budget is exhausted do we give up
 * (the poll loop's next claim attempt will surface the drift).
 */
async function reportStatus(
  c: AgentConfig,
  jobId: string,
  status: 'printing' | 'completed' | 'failed' | 'uncertain',
  extra?: Record<string, unknown>,
  attempts = 3,
): Promise<{ ok: boolean; skipped?: boolean }> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const r = await fetch(api(c, `/api/v1/agents/jobs/${jobId}/status`), { method: 'POST', ...authed(c), body: JSON.stringify({ status, ...extra }) });
      if (!r.ok) return { ok: false };
      const j = (await r.json().catch(() => ({}))) as { data?: { skipped?: boolean } };
      return { ok: true, skipped: j.data?.skipped === true };
    } catch (err) {
      if (attempt === attempts) {
        console.error(`  ! status report (${status}) for ${jobId.slice(0, 8)} gave up after ${attempts}: ${err instanceof Error ? err.message : String(err)}`);
        return { ok: false };
      }
      await new Promise((res) => setTimeout(res, 500 * 2 ** (attempt - 1)));
    }
  }
  return { ok: false };
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

// ── Device command channel (web → exe) ─────────────────────────────────
// The shopkeeper issues commands from the website (test_print, pullback_job,
// refresh_printers, …); the agent polls for them and reports the outcome.
// Unknown command types are REJECTED (never silently ignored) so the
// operator sees the agent could not execute them.

async function pollCommands(c: AgentConfig, opts: { onTestPrint?: () => Promise<void>; paused: { value: boolean } }): Promise<void> {
  let commands: PendingCommand[] = [];
  try {
    const r = await fetch(api(c, '/api/v1/companion/commands'), { headers: { Authorization: `Bearer ${c.deviceToken}` } });
    if (r.ok) {
      const j = (await r.json()) as { data?: { commands?: PendingCommand[] } };
      commands = j.data?.commands ?? [];
    }
  } catch { /* offline — retry next tick */ }
  for (const cmd of commands) {
    // Expired? skip (server-side sweep handles them, but be defensive).
    if (new Date(cmd.expiresAt).getTime() < Date.now()) continue;
    console.log(`⇄ command ${cmd.commandType} (${cmd.commandId.slice(0, 8)})`);
    // Acknowledge acceptance immediately, then execute + report.
    void reportCommand(c, cmd.commandId, 'accepted').catch(() => {});
    try {
      switch (cmd.commandType) {
        case 'test_print':
          opts.onTestPrint
            ? await opts.onTestPrint()
            : await printFile(writeToTemp('test-page.pdf', new TextEncoder().encode('%PDF-1.4\n%%EOF')), { copies: 1, colorMode: 'bw', duplex: false, paperSize: 'a4' });
          await reportCommand(c, cmd.commandId, 'succeeded', { note: 'test page sent' });
          break;
        case 'pause':
          opts.paused.value = true;
          await reportCommand(c, cmd.commandId, 'succeeded', { note: 'agent paused (held jobs stay queued)' });
          break;
        case 'resume':
          opts.paused.value = false;
          await reportCommand(c, cmd.commandId, 'succeeded', { note: 'agent resumed' });
          break;
        case 'heartbeat':
        case 'refresh_printers':
        case 'restart_agent':
          await reportCommand(c, cmd.commandId, 'succeeded', { note: `${cmd.commandType} acknowledged` });
          break;
        default:
          await reportCommand(c, cmd.commandId, 'rejected', { reason: `command type '${cmd.commandType}' not supported by this agent` });
      }
    } catch (err) {
      await reportCommand(c, cmd.commandId, 'failed', { error: err instanceof Error ? err.message : String(err) }).catch(() => {});
    }
  }
}

async function reportCommand(c: AgentConfig, commandId: string, status: string, result?: Record<string, unknown>): Promise<void> {
  await fetch(api(c, '/api/v1/companion/commands'), {
    method: 'POST', ...authed(c),
    body: JSON.stringify({ commandId, status, ...(result ? { result } : {}) }),
  }).catch(() => {});
}

// ── Job execution ──────────────────────────────────────────────────────

/** Claim + verify + download + print + report. Returns true if handled. */
async function handleJob(c: AgentConfig, job: PendingJob, paused: { value: boolean }): Promise<boolean> {
  // ── CL-053: paused check BEFORE claiming. The previous order claimed
  // first and reported 'failed' ("agent paused") second — a pause during
  // dispatch DESTROYED the paid job (terminal failed) instead of simply
  // leaving it queued for another device / the unpause. Now: paused → the
  // job is never touched, it stays queued on the server.
  if (paused.value) {
    console.log(`⏸ job ${job.jobId.slice(0, 8)} skipped — agent paused (left queued server-side)`);
    return false;
  }

  // Claim — first-claim-wins. If skipped (another agent / in-process handler
  // already claimed it), bail to avoid double-printing.
  const claim = await reportStatus(c, job.jobId, 'printing', { printerName: process.env.PRINTER_NAME });
  if (!claim.ok || claim.skipped) return false;

  // v1.2: prefer the planner's imposed task PDF + truthful settings when
  // present; legacy jobs fall back to the original file bytes.
  const useTask = Boolean(job.taskDownloadUrl);
  const downloadUrl = job.taskDownloadUrl ?? job.downloadUrl;
  const expectedSha = useTask ? (job.taskPdfSha256 ?? null) : (job.pdfSha256 ?? null);
  const settings: PrintSettings = {
    copies: job.task?.copies ?? job.copies,
    colorMode: job.task?.colorMode ?? job.colorMode,
    duplex: job.task?.duplex ?? job.duplex,
    paperSize: job.task?.paperSize ?? job.paperSize,
  };
  console.log(`→ job ${job.jobId.slice(0, 8)} claimed: ${job.filename}${useTask ? ` [task ${job.task?.kind ?? ''}${job.task?.setLabel ? `/${job.task.setLabel}` : ''}]` : ''} (${settings.copies}× ${settings.colorMode}${settings.duplex ? '/duplex' : ''})`);

  try {
    const res = await fetch(downloadUrl);
    if (!res.ok) throw new Error(`download failed: ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());

    // Integrity: verify the server-provided SHA-256 so a truncated or
    // corrupted download can never reach the printer.
    if (expectedSha) {
      const actual = sha256(bytes);
      if (actual !== expectedSha) {
        throw new Error(`checksum mismatch: expected ${expectedSha.slice(0, 12)}… got ${actual.slice(0, 12)}…`);
      }
      console.log(`  checksum verified (${actual.slice(0, 12)}…)`);
    }

    const tmpPath = writeToTemp(job.filename, bytes);
    console.log(`  downloaded ${bytes.length} bytes → ${tmpPath}`);

    const result = await printFile(tmpPath, settings);
    if (!result.ok) {
      // ── CL-053: a print COMMAND failure is AMBIGUOUS — the spooler may
      // have accepted the job before the CLI/transport error surfaced. A
      // 'failed' report invites an auto-retry → duplicate print of a paid
      // order. Report 'uncertain' so the operator decides (matching the
      // queue-v2 vocabulary the server already parks on).
      throw Object.assign(new Error(result.error ?? 'print failed'), { ambiguous: true });
    }

    await reportStatus(c, job.jobId, 'completed', { printerName: result.printerName });
    console.log(`✓ job ${job.jobId.slice(0, 8)} completed${result.printerName ? ` (${result.printerName})` : ''}`);
    return true;
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    // ── CL-053: pre-printer failures (download, checksum, temp write) are
    // safely retryable → 'failed'. Failures AT the printer (spooler submit
    // errors, CLI crashes mid-print) are ambiguous → 'uncertain' so the
    // job parks for operator review instead of being auto-reprinted.
    const ambiguous = (err as { ambiguous?: boolean }).ambiguous === true;
    const reported = await reportStatus(
      c,
      job.jobId,
      ambiguous ? 'uncertain' : 'failed',
      { lastError: error },
    );
    console.error(`✗ job ${job.jobId.slice(0, 8)} ${ambiguous ? 'uncertain' : 'failed'}: ${error}${reported.ok ? '' : ' (status report also failed — server state may be stale)'}`);
    return false;
  }
}

/** The daemon: socket.io push + polling fallback + heartbeat + commands + disk queue. */
export async function runAgent(): Promise<void> {
  const config = loadConfig();
  if (!config) { console.error('No config. Run `print-agent setup`, `print-agent pair-ticket`, or set PRINT_AGENT_DEVICE_TOKEN.'); process.exit(1); }

  console.log(`print-agent v${config.version} starting (api=${config.apiUrl})`);
  console.log(`demo mode: ${process.env.PRINT_AGENT_DEMO === '1' ? 'ON (no real printer)' : 'OFF'}`);

  const paused = { value: false };

  // Replay any disk-queued jobs from a previous offline run.
  const diskJobs = loadDiskQueue();
  if (diskJobs.length > 0) {
    console.log(`replaying ${diskJobs.length} disk-queued job(s)`);
    for (const j of diskJobs) { void handleJob(config, j as unknown as PendingJob, paused); }
    saveDiskQueue([]);
  }

  // Heartbeat loop (15s keeps the web dashboard's 90s staleness check honest).
  void heartbeat(config);
  setInterval(() => void heartbeat(config), 15000);

  // Device command poll (10s) — remote controls from the website.
  setInterval(() => { void pollCommands(config, { paused }); }, 10000);
  void pollCommands(config, { paused });

  // Polling fallback (every 3s; paused agents skip dispatch). The interval
  // callback is async — wrap it so a rejection (fetch throw, JSON parse,
  // anything) can never crash the daemon. print-agent must survive the
  // server being down; jobs queue server-side until we reconnect.
  setInterval(async () => {
    try {
      if (paused.value) return;
      const jobs = await fetchPending(config);
      for (const j of jobs) void handleJob(config, j, paused).catch((e) => {
        console.error('job handling error:', e instanceof Error ? e.message : String(e));
      });
    } catch (err) {
      console.error('poll error:', err instanceof Error ? err.message : String(err));
    }
  }, 3000);

  // Socket.io push (instant job.dispatch) — best-effort; polling covers gaps.
  // This loop is the SOLE owner of reconnection: socket.io's built-in
  // reconnection is disabled so a connect_error / disconnect never spawns
  // parallel retry trees (each retry tears the old socket down first).
  let backoff = 1000;
  const connect = () => {
    void (async () => {
      const jwt = await getJwt(config);
      if (!jwt) { console.error('could not obtain JWT (device token invalid?)'); setTimeout(connect, backoff); backoff = Math.min(backoff * 2, 60000); return; }
      const socket: Socket = io(`${config.realtimeUrl}/`, { path: '/', transports: ['websocket', 'polling'], reconnection: false, auth: { token: jwt } });
      const retry = () => {
        socket.removeAllListeners();
        socket.close();
        setTimeout(connect, backoff);
        backoff = Math.min(backoff * 2, 60000);
      };
      // The mini-service expects an 'auth' event with {token}, not socket.io's auth option. Emit on connect.
      socket.on('connect', () => { backoff = 1000; console.log('realtime connected'); socket.emit('auth', { token: jwt }); });
      socket.on('auth-ok', () => console.log('realtime authed'));
      socket.on('auth-error', (e: unknown) => { console.error('realtime auth failed', e); retry(); });
      socket.on('disconnect', () => { console.log('realtime disconnected (reconnecting…)'); retry(); });
      socket.on('job.dispatch', (payload: PendingJob) => { console.log('realtime push: job.dispatch'); void handleJob(config, payload, paused); });
      socket.on('connect_error', () => retry());
    })().catch(() => {});
  };
  connect();

  console.log('agent running. Ctrl-C to stop.');
  // Keep alive.
  setInterval(() => {}, 1 << 30);
}
