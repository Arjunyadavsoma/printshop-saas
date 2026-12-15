/**
 * scripts/migrate-guard.mjs — serialize `prisma migrate deploy` across
 * concurrent deployments with a PostgreSQL advisory lock (2026-12-12
 * production-recovery policy).
 *
 * WHY: Vercel can run overlapping builds for rapid successive pushes. Two
 * concurrent `prisma migrate deploy` runs race on `_prisma_migrations`
 * inserts; one wins and the other dies mid-apply with a duplicate-key error,
 * failing a build that would have succeeded a minute later. This guard takes
 * a session-level advisory lock, holds it for the duration of the child
 * deploy, and releases it in a finally block.
 *
 * Behavior:
 *   - Connects via connectBuildClient() (DIRECT_DATABASE_URL first, pooled
 *     DATABASE_URL fallback — the same resolution the ensure tools use).
 *   - If DATABASE_URL looks like a TRANSACTION-mode pooler (pgbouncer=true
 *     or :6543), session advisory locks cannot be held through it — every
 *     statement may land on a different server session. The guard logs a
 *     warning and runs the deploy WITHOUT the lock: Prisma's own
 *     _prisma_migrations unique constraint still prevents double-application,
 *     and a concurrent race fails loudly with a duplicate-key error.
 *   - pg_advisory_lock(827301) blocks until acquired; the client's
 *     lock_timeout (5s, set by pg-build-db.mjs) bounds each attempt.
 *     3 attempts (~15s total) — then exit 76 "another deployment holds the
 *     migration lock" so the shell script can surface a clear message.
 *   - The child (`bunx prisma migrate deploy`) inherits this process's
 *     environment; vercel-build.sh sets DATABASE_URL to the REACHABLE
 *     candidate chosen by scripts/db-ready.mjs before invoking the guard.
 *     Its exit code is propagated: this script exits with the child's code.
 *
 * Exit codes:
 *   0       — deploy succeeded.
 *   1       — spawn/connect failure.
 *   76      — lock not acquired within the bounded wait.
 *   other   — the child deploy's own exit code (e.g. P3006 apply failure).
 *
 * Usage (from scripts/vercel-build.sh):
 *   env DATABASE_URL="<reachable url, connection_limit=2>" \
 *     bun scripts/migrate-guard.mjs
 */
import { spawn } from 'node:child_process';
import { connectBuildClient } from './lib/pg-build-db.mjs';

const ADVISORY_LOCK_ID = 827301; // arbitrary fixed bigint; "printelyx-migrate"
const LOCK_ATTEMPTS = 3;
const RETRY_SLEEP_MS = 2000;

const dbUrl = process.env.DATABASE_URL ?? '';

/** Transaction-mode pooling cannot hold session advisory locks. */
function looksLikeTransactionPooler(url) {
  return /[?&]pgbouncer=true/i.test(url) || /:6543\//.test(url);
}

/** Run `bunx prisma migrate deploy` with inherited stdio; resolve its code. */
function runDeploy() {
  return new Promise((resolve) => {
    const child = spawn('bunx', ['prisma', 'migrate', 'deploy'], { stdio: 'inherit' });
    child.on('error', (err) => {
      console.error(`  ✗ migrate-guard: failed to spawn bunx prisma migrate deploy: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * `prisma migrate deploy` is idempotent, and the Supabase session pooler
 * intermittently refuses the Prisma engine's connection (P1001) even while
 * the pg client above connects fine — three production deploys died on
 * exactly that (2026-12-15). Retry a failed deploy twice with backoff
 * before failing the build; a real migration error fails all attempts.
 */
async function runDeployWithRetry() {
  let code = await runDeploy();
  for (let attempt = 2; code !== 0 && attempt <= 3; attempt++) {
    console.error(`  ⚠ migrate-guard: migrate deploy exited ${code} — retry ${attempt}/3 in ${attempt * 10}s...`);
    await sleep(attempt * 10_000);
    code = await runDeploy();
  }
  return code;
}

if (looksLikeTransactionPooler(dbUrl)) {
  console.error('  ⚠ migrate-guard: DATABASE_URL looks like a transaction-mode pooler (pgbouncer=true / :6543).');
  console.error('  ⚠ Session advisory locks cannot be held through a transaction pooler — running the deploy');
  console.error('  ⚠ WITHOUT the cross-deploy lock. _prisma_migrations unique constraints still prevent');
  console.error('  ⚠ double-application; a concurrent race fails loudly with a duplicate-key error instead.');
  process.exit(await runDeployWithRetry());
}

let client;
try {
  client = await connectBuildClient();
} catch (err) {
  console.error(`  ✗ migrate-guard: could not connect: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

let locked = false;
for (let attempt = 1; attempt <= LOCK_ATTEMPTS; attempt++) {
  try {
    // Bounded by the client's lock_timeout (5s) — 55P03 surfaces as an error.
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_ID]);
    locked = true;
    break;
  } catch {
    if (attempt < LOCK_ATTEMPTS) {
      console.error(`  ⚠ migrate-guard: advisory lock busy (attempt ${attempt}/${LOCK_ATTEMPTS}) — retrying in 2s...`);
      await sleep(RETRY_SLEEP_MS);
    }
  }
}

if (!locked) {
  try {
    await client.end();
  } catch {
    // Already dead.
  }
  console.error('  ✗ migrate-guard: another deployment holds the migration lock (pg_advisory_lock 827301).');
  console.error('  ✗ Refusing to race it — re-run this build when the other deployment finishes migrating.');
  process.exit(76);
}

console.log(`  ✓ migrate-guard: advisory lock ${ADVISORY_LOCK_ID} held for this deploy.`);
let code = 1;
try {
  code = await runDeployWithRetry();
} finally {
  try {
    await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_ID]);
  } catch {
    // The session is ending anyway; the lock dies with it.
  }
  try {
    await client.end();
  } catch {
    // Ignore.
  }
}
process.exit(code);
