/**
 * Composition root — the ONLY place that constructs concrete adapters.
 *
 * Every other module (routes, repositories, services) imports from
 * `@platform/core/interfaces` and receives a concrete via this container.
 * Swapping any provider is a one-line env-var change here; business logic
 * never edits. This is the load-bearing wall of the whole architecture.
 */

import { db } from '@/lib/db';
import type {
  DatabaseAdapter,
  StorageAdapter,
  PaymentAdapter,
  RealtimeAdapter,
  CacheAdapter,
  QueueAdapter,
  EmailAdapter,
  SMSAdapter,
  LoggerAdapter,
  AuthAdapter,
} from '@platform/core/interfaces';
import {
  InMemoryDatabaseAdapter,
  InMemoryStorageAdapter,
  InMemoryCacheAdapter,
  InMemoryRealtimeAdapter,
  InMemoryQueueAdapter,
  StubEmailAdapter,
  ResendEmailAdapter,
  StubSmsAdapter,
  StubLoggerAdapter,
  UpiDeepLinkPaymentAdapter,
  SocketIoRelayRealtimeAdapter,
  R2StorageAdapter,
  S3StorageAdapter,
  SupabaseStorageAdapter,
  DisabledStorageAdapter,
  LocalDiskStorageAdapter,
  UpstashCacheAdapter,
} from '@platform/adapters';
import { PrismaDatabaseAdapter } from '@/lib/adapters/prisma-database.adapter';
import { JsonConsoleLogger } from '@/lib/logger/json-logger.adapter';
import { validateRequiredEnv } from '@/lib/env-schema';
import { JwtAuthAdapter } from '@/lib/auth/jwt-auth.adapter';
import { DbRefreshTokenStore } from '@/lib/auth/refresh-token-store';
import { assertDeviceTokenPepperConfigured } from '@/lib/api/device-token';
import { PaymentAdapterRegistry } from '@/lib/payments/registry';

export interface Container {
  db: DatabaseAdapter;
  storage: StorageAdapter;
  payment: PaymentAdapter;
  /** Per-shop provider routing — the checkout/webhook flows use this. */
  paymentRegistry: PaymentAdapterRegistry;
  realtime: RealtimeAdapter;
  cache: CacheAdapter;
  queue: QueueAdapter;
  email: EmailAdapter;
  sms: SMSAdapter;
  logger: LoggerAdapter;
  auth: AuthAdapter;
}

function env(key: string, fallback = ''): string {
  return process.env[key] ?? fallback;
}

/** The dev-default secrets that must NOT ship to production. */
const DEV_DEFAULTS = new Set([
  'dev-access-secret-change-me',
  'dev-refresh-secret-change-me',
  'dev-emit-secret',
]);

/**
 * Dev fallback per secret KEY. Without this, a missing key returned the
 * FIRST dev default ('dev-access-secret-change-me') for EVERY secret — so
 * the realtime relay adapter signed its /emit calls with the WRONG header
 * while the realtime mini-service expects 'dev-emit-secret' (its own
 * fallback). Every server-side realtime publish was silently rejected 401
 * (discovered running the live print-queue E2E: the agent completed jobs
 * but the operator board never refreshed). Keyed defaults keep dev
 * booting with zero env setup while matching each consumer's expectation.
 */
const DEV_SECRET_BY_KEY: Record<string, string> = {
  JWT_ACCESS_SECRET: 'dev-access-secret-change-me',
  JWT_REFRESH_SECRET: 'dev-refresh-secret-change-me',
  REALTIME_EMIT_SECRET: 'dev-emit-secret',
};

/**
 * Fail-fast in production if a required secret is missing or still the dev
 * default. Better to refuse to boot than to run with guessable secrets.
 */
function requireSecret(key: string): string {
  const v = process.env[key];
  if (!v || DEV_DEFAULTS.has(v)) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        `FATAL: ${key} is missing or still the dev default — set a strong secret before deploying.`,
      );
    }
    return v || (DEV_SECRET_BY_KEY[key] ?? DEV_DEFAULTS.values().next().value!);
  }
  return v;
}

/**
 * Fail-fast in production if STORAGE_PROVIDER is 'memory' or unset —
 * customer documents would be stored in-process (lost on restart).
 * In dev, memory storage is the default and is fine.
 *
 * Supported production providers:
 *   - 'supabase' → SupabaseStorageAdapter (Supabase Storage — free 1GB)
 *   - 'r2'       → R2StorageAdapter  (Cloudflare R2)
 *   - 'local'    → LocalDiskStorageAdapter (STORAGE_LOCAL_DIR on the server's
 *                  disk — self-hosted single-box deployments and CI)
 *   - 'disabled' → DisabledStorageAdapter (uploads explicitly unavailable —
 *                  the app runs but file upload/download returns a clear error.
 *                  Use this when S3/R2 credentials are not yet verified.)
 */
function validateStorageProvider(): string {
  const provider = env('STORAGE_PROVIDER', 'memory');
  if (process.env.NODE_ENV === 'production' && provider === 'memory') {
    throw new Error('FATAL: STORAGE_PROVIDER=memory in production — customer documents would be lost on restart. Set STORAGE_PROVIDER=supabase, STORAGE_PROVIDER=s3, STORAGE_PROVIDER=r2, STORAGE_PROVIDER=local, or STORAGE_PROVIDER=disabled.');
  }
  return provider;
}

/**
 * Fail-fast in production if DATABASE_PROVIDER is 'memory' —
 * the in-memory DB has no persistence.
 * Also fail if DATABASE_URL points to a SQLite file in production.
 */
function validateDatabaseProvider(): string {
  const provider = env('DATABASE_PROVIDER', 'prisma');
  const url = env('DATABASE_URL', '');
  if (process.env.NODE_ENV === 'production') {
    if (provider === 'memory') {
      throw new Error('FATAL: DATABASE_PROVIDER=memory in production — no persistence. Set DATABASE_PROVIDER=prisma with a PostgreSQL DATABASE_URL.');
    }
    if (url.startsWith('file:')) {
      throw new Error('FATAL: DATABASE_URL is a SQLite file in production — use a PostgreSQL connection string (postgresql://...).');
    }
  }
  return provider;
}

/**
 * Fail-fast in production if CACHE_PROVIDER is 'memory' —
 * rate limits, idempotency, and token revocation would be per-process
 * (not shared across instances).
 *
 * Exception: Vercel deployments (VERCEL=1) may use memory cache temporarily.
 * The DB UNIQUE constraint on paymentTxnId is the authoritative idempotency guard
 * (the cache check is a secondary fast-path, not the authoritative guard).
 * Rate limiting is per-invocation on serverless — acceptable for a pilot/demo.
 *
 * H11 fix: the previous implementation only checked `UPSTASH_REDIS_REST_URL`
 * + `UPSTASH_REDIS_REST_TOKEN`, but the Redis adapter is constructed below
 * with `REDIS_URL` + `REDIS_TOKEN` (the standard Upstash env-var names that
 * Vercel's Upstash integration provisions). The mismatch meant the
 * fall-back to `memory` fired EVEN WHEN `REDIS_URL`/`REDIS_TOKEN` were
 * correctly set — silently downgrading to per-process caching. Now we
 * accept EITHER set of env-var names (preferring UPSTASH_REDIS_REST_* for
 * backward compatibility, then REDIS_URL/TOKEN), and log which one we
 * picked so misconfiguration is visible in logs.
 */
function resolveRedisConfig(): { url: string; token: string; source: string } | null {
  // Prefer the canonical Upstash REST env-var names (what Vercel's Upstash
  // integration provisions). These are the ones the adapter was originally
  // documented to use.
  const upstashUrl = env('UPSTASH_REDIS_REST_URL');
  const upstashToken = env('UPSTASH_REDIS_REST_TOKEN');
  if (upstashUrl && upstashToken) {
    return { url: upstashUrl, token: upstashToken, source: 'UPSTASH_REDIS_REST_*' };
  }
  // Fall back to the alternate names used elsewhere in the codebase (the
  // adapter constructor reads REDIS_URL / REDIS_TOKEN). Both sets are
  // commonly provisioned by Upstash — accept either.
  const redisUrl = env('REDIS_URL');
  const redisToken = env('REDIS_TOKEN');
  if (redisUrl && redisToken) {
    return { url: redisUrl, token: redisToken, source: 'REDIS_*' };
  }
  return null;
}

function validateCacheProvider(): string {
  const provider = env('CACHE_PROVIDER', 'memory');
  if (process.env.NODE_ENV === 'production' && provider === 'memory') {
    // Previously this threw FATAL on non-Vercel production. Now it warns +
    // continues — the app stays functional (rate limiting is per-process,
    // but DB UNIQUE constraints still guard payment idempotency).
    console.warn('[container] CACHE_PROVIDER=memory in production — rate limiting is per-invocation. DB UNIQUE constraints still guard payment idempotency. Set CACHE_PROVIDER=redis + Upstash credentials for proper rate limiting.');
  }
  // H11 fix: gracefully handle missing Redis credentials under either
  // env-var name set. If CACHE_PROVIDER=redis but NEITHER
  // UPSTASH_REDIS_REST_* nor REDIS_* is set, fall back to memory cache
  // (with a loud warning in production — don't crash the app).
  if (provider === 'redis') {
    const cfg = resolveRedisConfig();
    if (!cfg) {
      if (process.env.NODE_ENV === 'production') {
        console.warn('[container] CACHE_PROVIDER=redis but no Redis credentials found (checked UPSTASH_REDIS_REST_URL/TOKEN and REDIS_URL/TOKEN). Falling back to memory cache. Set one of those env-var pairs in your hosting provider to enable shared rate limiting + idempotency.');
      } else {
        console.warn('[container] CACHE_PROVIDER=redis but no Redis credentials set — falling back to memory cache (dev).');
      }
      return 'memory';
    }
    // Log which env-var pair is being used so misconfiguration is visible.
    console.log(`[container] Redis cache configured from ${cfg.source} env vars.`);
  }
  return provider;
}

/**
 * Validate the PAYMENT_ENCRYPTION_KEY format (must be 32 bytes base64).
 *
 * FAIL-CLOSED in production: a missing or invalid key is a FATAL startup
 * error. The app must NOT boot with a weak/dev fallback key — that would
 * encrypt payment credentials with a publicly-known key (Buffer.alloc(32,
 * 0x41)), making them trivially decryptable. The previous behavior warned
 * and continued, giving a false sense of security while every credential
 * was encrypted with the dev key.
 *
 * In development/test, the dev fallback (Buffer.alloc(32, 0x41)) is used
 * when no key is set — local dev without a configured key still works.
 *
 * Routes that don't need encryption (e.g. shopkeeper self-registration
 * with empty credentials) are unaffected: shop.repository.ts skips the
 * encryptor entirely for empty credential objects.
 */
function validateEncryptionKey(): void {
  const key = process.env.PAYMENT_ENCRYPTION_KEY;
  const isProd = process.env.NODE_ENV === 'production';

  if (!key) {
    if (isProd) {
      throw new Error(
        'FATAL: PAYMENT_ENCRYPTION_KEY is not set in production. ' +
        'Generate with: openssl rand 32 | base64 ' +
        '→ Vercel → Settings → Environment Variables → PAYMENT_ENCRYPTION_KEY. ' +
        'The app refuses to start without a valid encryption key ' +
        '(payment credentials would be encrypted with a publicly-known dev key).',
      );
    }
    return; // dev/test: no key = use the dev default (Buffer.alloc(32, 0x41))
  }

  try {
    const decoded = Buffer.from(key, 'base64');
    if (decoded.length !== 32) {
      throw new Error(`must be 32 bytes (got ${decoded.length})`);
    }
  } catch (e) {
    const msg = (e as Error).message;
    if (isProd) {
      throw new Error(
        `FATAL: PAYMENT_ENCRYPTION_KEY is invalid: ${msg}. ` +
        'Generate with: openssl rand 32 | base64. ' +
        'The app refuses to start with an invalid encryption key.',
      );
    }
    console.error(`[container] WARNING: PAYMENT_ENCRYPTION_KEY is invalid: ${msg}. Using dev fallback (non-production).`);
  }
}

let _container: Container | null = null;

/**
 * Get the singleton container. Constructed lazily on first call and stored on
 * `globalThis` so it survives across route-handler module instances in the
 * Next.js dev runtime (which re-evaluates route modules per request). Without
 * this, an in-memory adapter (storage, cache, realtime) would be recreated
 * per request and lose its state.
 */
export function getContainer(): Container {
  const g = globalThis as unknown as { __printshopContainer?: Container; __printshopStartupMaintenanceStarted?: boolean };
  if (g.__printshopContainer) return g.__printshopContainer;
  if (_container) return _container;

  const container = buildContainer();
  g.__printshopContainer = container;
  _container = container;

  // ── Fire-and-forget startup maintenance (DB-005 / PERF-003 fix) ──
  // recoverStaleJobsOnStartup() flips stuck 'printing' jobs back to
  // 'needs_review' (so a crashed/timeout function doesn't leave jobs
  // permanently stuck) AND prunes audit logs older than 30 days (keeps
  // the Neon free-tier DB from filling up). The function has its own
  // `staleRecovered` guard so it only runs ONCE per process.
  //
  // Previously this was dead code — defined but never called. We tried
  // calling it from src/instrumentation.ts but Next.js loads instrumentation
  // in the Edge runtime too (which can't use node:crypto via the container's
  // import chain) + the server crashed. Calling it here (lazily, on the
  // first API request that hits the container) is the Node.js-only,
  // safe place. Fire-and-forget so the first request isn't blocked.
  if (!g.__printshopStartupMaintenanceStarted && process.env.NODE_ENV !== 'test') {
    g.__printshopStartupMaintenanceStarted = true;
    void recoverStaleJobsOnStartup().catch((e) => {
      // Non-fatal — the app still serves requests.
      console.error('[container] startup maintenance failed:', e instanceof Error ? e.message : String(e));
    });
  }

  return container;
}

/**
 * The provider of the GENERATED Prisma client ('postgresql', 'sqlite', …).
 *
 * Read from the engine config (internal but stable across Prisma 6.x);
 * fails safe to 'postgresql' when unavailable. Defined LOCALLY (not
 * imported from '@/lib/db') because 30+ test files mock that module as
 * `{ db }` — an extra named import would be undefined on every existing
 * mock and crash buildContainer.
 */
function prismaClientProvider(client: unknown): string {
  return (
    (client as { _engineConfig?: { activeProvider?: string } } | undefined)?._engineConfig
      ?.activeProvider ?? 'postgresql'
  );
}

function buildContainer(): Container {

  // ── Startup validation (fail-fast in production) ──
  validateDatabaseProvider();
  validateStorageProvider();
  validateCacheProvider();
  validateEncryptionKey();
  // DQ-019: one consolidated gate that names EVERY missing required var in
  // a single error (the per-provider checks above each name only their
  // own var). The required set (src/lib/env-schema.ts) is exactly the set
  // whose absence already crashes production at first use — this gate only
  // moves the failure earlier and makes the list complete.
  const missingEnv = validateRequiredEnv();
  if (missingEnv.length > 0 && process.env.NODE_ENV === 'production') {
    throw new Error(
      `FATAL: missing required environment variables (DQ-019 env gate): ${missingEnv.join(', ')}. ` +
      'See src/lib/env-schema.ts for the full manifest and .env.example for the documented set.',
    );
  }

  const logger: LoggerAdapter =
    env('LOGGER_PROVIDER', 'json') === 'stub' ? new StubLoggerAdapter() : new JsonConsoleLogger({ service: 'printshop-api' });

  // Database
  // In development, fall back to in-memory when DATABASE_URL is missing or
  // incompatible with the GENERATED Prisma client's provider. The committed
  // schema is PostgreSQL (production uses Supabase/Neon); a `file:` SQLite
  // URL against the default PostgreSQL-generated client would make every
  // Prisma query fail with "URL must start with postgresql://" (this exact
  // 500 was observed on /api/v1/shops during Feature 6 verification).
  //
  // EXCEPTION — the local-dev SQLite workflow (scripts/dev-sqlite.mjs):
  // `bun run dev:generate` regenerates the client from the SQLite clone of
  // the canonical schema, and `bun run dev:push` provisions the local
  // db/custom.db. When the ACTIVE client is SQLite, a `file:` URL is the
  // correct, seeded database — routing it through the in-memory fallback
  // instead silently discarded all local data (the login bug: seeded users
  // existed in SQLite but every query hit an empty in-memory DB and
  // returned "Invalid email or password"). Production is unaffected:
  // validateDatabaseProvider() above still fails fast on non-Postgres URLs
  // when NODE_ENV=production.
  const rawDbProvider = env('DATABASE_PROVIDER', 'prisma');
  const rawDbUrl = env('DATABASE_URL', '');
  const isDev = process.env.NODE_ENV !== 'production';
  const urlIsPostgres = rawDbUrl.startsWith('postgresql://') || rawDbUrl.startsWith('postgres://');
  const urlIsLocalSqlite = rawDbUrl.startsWith('file:') && prismaClientProvider(db) === 'sqlite';
  const urlLooksInvalid = !rawDbUrl || (!urlIsPostgres && !urlIsLocalSqlite);
  let database: DatabaseAdapter;
  if (rawDbProvider === 'memory') {
    database = new InMemoryDatabaseAdapter();
  } else if (isDev && urlLooksInvalid) {
    console.warn(
      rawDbUrl
        ? '[container] DATABASE_URL is not usable by the generated Prisma client (client provider is ' +
          prismaClientProvider(db) +
          ') — falling back to in-memory DB for development. For the local SQLite workflow run: bun run dev:generate && bun run dev:push. Set DATABASE_PROVIDER=memory explicitly to silence this warning.'
        : '[container] DATABASE_URL is missing — falling back to in-memory DB for development. Set DATABASE_PROVIDER=memory explicitly to silence this warning.',
    );
    database = new InMemoryDatabaseAdapter();
  } else {
    database = new PrismaDatabaseAdapter(db);
  }

  // Storage
  const storageProvider = env('STORAGE_PROVIDER', 'memory');
  // ── Graceful storage init: if the configured provider's credentials are
  // missing, fall back to 'disabled' (returns a clear error for file uploads
  // but lets registration, login, dashboard, etc. work). Previously, a missing
  // SUPABASE_URL would crash the SupabaseStorageAdapter constructor →
  // getContainer() threw → EVERY API request returned 500 (including
  // shopkeeper registration, which doesn't even need storage).
  let effectiveStorageProvider = storageProvider;
  if (storageProvider === 'supabase') {
    const supaUrl = env('SUPABASE_URL');
    const supaKey = env('SUPABASE_SERVICE_ROLE_KEY');
    if (!supaUrl || !supaKey) {
      console.error('[container] SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not set — falling back to disabled storage. File uploads will not work until Supabase credentials are configured in Vercel env vars.');
      effectiveStorageProvider = 'disabled';
    }
  } else if (storageProvider === 's3') {
    if (!env('AWS_ACCESS_KEY_ID') || !env('AWS_SECRET_ACCESS_KEY')) {
      console.error('[container] AWS credentials not set — falling back to disabled storage.');
      effectiveStorageProvider = 'disabled';
    }
  } else if (storageProvider === 'r2') {
    if (!env('R2_ACCESS_KEY_ID') || !env('R2_SECRET_ACCESS_KEY')) {
      console.error('[container] R2 credentials not set — falling back to disabled storage.');
      effectiveStorageProvider = 'disabled';
    }
  }

  const storage: StorageAdapter =
    effectiveStorageProvider === 'supabase' ? new SupabaseStorageAdapter({
      url: env('SUPABASE_URL'),
      serviceRoleKey: env('SUPABASE_SERVICE_ROLE_KEY'),
      bucket: env('SUPABASE_STORAGE_BUCKET', 'printshop-uploads'),
    }) : effectiveStorageProvider === 's3' ? new S3StorageAdapter({
      endpoint: env('AWS_ENDPOINT_URL_S3'),
      accessKeyId: env('AWS_ACCESS_KEY_ID'),
      secretAccessKey: env('AWS_SECRET_ACCESS_KEY'),
      region: env('AWS_REGION', 'ap-southeast-1'),
      bucket: env('AWS_S3_BUCKET'),
    }) : effectiveStorageProvider === 'r2' ? new R2StorageAdapter({
      accountId: env('R2_ACCOUNT_ID'),
      accessKeyId: env('R2_ACCESS_KEY_ID'),
      secretAccessKey: env('R2_SECRET_ACCESS_KEY'),
      bucket: env('R2_BUCKET'),
    }) : effectiveStorageProvider === 'local' ? new LocalDiskStorageAdapter({
      rootDir: env('STORAGE_LOCAL_DIR', './storage-data'),
    }) : effectiveStorageProvider === 'disabled' ? new DisabledStorageAdapter()
    : new InMemoryStorageAdapter();

  // Cache
  // H11 fix: use resolveRedisConfig() to pick whichever env-var pair is
  // configured (UPSTASH_REDIS_REST_* or REDIS_*). validateCacheProvider()
  // already validated that credentials exist when provider==='redis', so
  // the cast is safe here. Falls back to memory otherwise.
  const cacheProvider = env('CACHE_PROVIDER', 'memory');
  const redisCfg = cacheProvider === 'redis' ? resolveRedisConfig() : null;
  const cache: CacheAdapter =
    cacheProvider === 'redis' && redisCfg
      ? new UpstashCacheAdapter({ url: redisCfg.url, token: redisCfg.token })
      : new InMemoryCacheAdapter();

  // Realtime — socket.io relay (pushes to the dashboard mini-service on :3004)
  // when REALTIME_PROVIDER=socketio; else in-memory for tests/single-process.
  const realtime: RealtimeAdapter =
    env('REALTIME_PROVIDER', 'socketio') === 'memory'
      ? new InMemoryRealtimeAdapter()
      : new SocketIoRelayRealtimeAdapter(
          { emitUrl: env('REALTIME_EMIT_URL', 'http://127.0.0.1:3004/emit'), emitSecret: requireSecret('REALTIME_EMIT_SECRET') },
          (msg, ctx) => logger.debug(msg, ctx),
        );

  // Queue — in-memory, processes jobs immediately.
  const queue: QueueAdapter = new InMemoryQueueAdapter();

  // Email — Resend when EMAIL_PROVIDER=resend (production); the stub
  // captures to memory otherwise (dev/tests). Resend is the only
  // production sender: the password-reset route is the single caller
  // today. The key is fail-fast in production (same pattern as the JWT
  // secrets) — a deploy that asks for Resend without a key refuses to
  // boot instead of silently dropping reset emails.
  const email: EmailAdapter =
    env('EMAIL_PROVIDER', '') === 'resend'
      ? new ResendEmailAdapter(requireSecret('RESEND_API_KEY'))
      : new StubEmailAdapter();
  const sms: SMSAdapter = new StubSmsAdapter();

  // Payments — a registry of all providers. The checkout/webhook flows route
  // to the shop's configured provider; `payment` is the default (UPI).
  const payment: PaymentAdapter = new UpiDeepLinkPaymentAdapter();
  const paymentRegistry = new PaymentAdapterRegistry();

  // Auth — JWT (HS256) + PBKDF2. Secrets fail-fast in production.
  // Refresh-token rotation state is DB-BACKED (serverless fix, 2026-12-01):
  // the production deployment runs on Vercel with CACHE_PROVIDER=memory
  // (per-instance), which made /auth/refresh 401 valid tokens ("already
  // used") whenever the request landed on a different lambda instance —
  // killing shopkeeper sessions after the 15-min access TTL and blocking
  // PrintEXE's automatic re-pair. The DB is the one store shared across
  // every instance; see src/lib/auth/refresh-token-store.ts.
  const refreshTokenStore = new DbRefreshTokenStore(database);
  const auth: AuthAdapter = new JwtAuthAdapter(
    {
      accessSecret: requireSecret('JWT_ACCESS_SECRET'),
      refreshSecret: requireSecret('JWT_REFRESH_SECRET'),
      accessTtlSeconds: Number(env('ACCESS_TOKEN_TTL_SECONDS', '900')),
      refreshTtlSeconds: Number(env('REFRESH_TOKEN_TTL_SECONDS', '2592000')),
    },
    cache,
    refreshTokenStore,
  );
  console.log(`[container] auth: refresh-token rotation store = ${auth instanceof JwtAuthAdapter ? auth.refreshStoreKind : '?'} (db = shared across serverless instances)`);

  // Device-token pepper (Phase C): fail fast at container build so a
  // production deploy without DEVICE_TOKEN_PEPPER dies at boot, not on the
  // first device request. Dev/test falls back to the legacy pepper.
  assertDeviceTokenPepperConfigured();

  const container: Container = {
    db: database,
    storage,
    payment,
    paymentRegistry,
    realtime,
    cache,
    queue,
    email,
    sms,
    logger,
    auth,
  };

  logger.info('container initialised', {
    db: container.db.provider,
    storage: container.storage.provider,
    payment: container.payment.provider,
    realtime: container.realtime.provider,
    cache: container.cache.provider,
    queue: container.queue.provider,
    auth: container.auth.provider,
    logger: container.logger.provider,
  });

  return container;
}

/** Test-only: inject a fully in-memory container (no Prisma). */
export function setContainerForTesting(c: Container): void {
  (globalThis as unknown as { __printshopContainer?: Container }).__printshopContainer = c;
  _container = c;
}

/**
 * On startup (non-test), recover stale print jobs + prune old audit logs.
 * Moves any job stuck in 'printing' for >5 min to 'needs_review'.
 * Deletes audit logs older than 30 days to keep the DB under the Neon
 * free-tier 0.5GB limit with 500 shops.
 */
let staleRecovered = false;
export async function recoverStaleJobsOnStartup(): Promise<void> {
  if (staleRecovered) return;
  staleRecovered = true;
  if (process.env.NODE_ENV === 'test') return;
  try {
    const { recoverStaleJobs } = await import('@/lib/services/durable-queue');
    const count = await recoverStaleJobs();
    if (count > 0) console.log(`[startup] recovered ${count} stale print job(s) → needs_review`);
  } catch {
    // Non-fatal — the queue recovery is best-effort.
  }
  // Integration program Phase 3/7 — expired mobile-claim leases must be swept
  // to 'uncertain' (NEVER auto-retried): without this, a mobile agent that
  // crashed mid-claim leaves the task in 'dispatched' with a dead lease, and
  // the dispatcher gate (which excludes any task with claimedByAgentId set)
  // starves it of every executor forever. Also wired into the cleanup cron.
  // Phase 7 ALSO sweeps stale devices (no heartbeat for 90s) → offline so
  // dashboard presence + dispatch gating stay honest after a crash/restart.
  try {
    const { reconcileQueue } = await import('@/lib/queue/claim-service');
    const rec = await reconcileQueue();
    if (rec.expiredLeases > 0) console.log(`[startup] swept ${rec.expiredLeases} expired claim lease(s) → uncertain`);
    if (rec.staleDevices > 0) console.log(`[startup] marked ${rec.staleDevices} stale device(s) offline`);
  } catch {
    // Non-fatal — the cron sweep also covers this.
  }
  // Prune audit logs older than 30 days (keeps DB small for free tier).
  try {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const deleted = await db.auditLog.deleteMany({ where: { createdAt: { lt: thirtyDaysAgo } } });
    if (deleted.count > 0) console.log(`[startup] pruned ${deleted.count} audit logs older than 30 days`);
  } catch {
    // Non-fatal — pruning is best-effort.
  }
}
