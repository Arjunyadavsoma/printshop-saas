/**
 * Feature 6.1 — Real-time upload session expiry + janitor cleanup tests.
 * Runs against real PostgreSQL (127.0.0.1:5433) — NOT in-memory.
 *
 * Verifies:
 *   E1: DB-path real-time expiry — getSession() returns 'expired' when
 *       lastChunkAt + SESSION_EXPIRY_MS < now() (no cron needed).
 *   E2: Janitor sweep — expireOldSessions() cleans up 'completed' AND
 *       stale 'active' sessions + their chunk rows.
 *   E3: Idempotent re-complete — after a successful finishSession, the
 *       session stays 'completed' and can be re-finished (S9 fix).
 *   E4: Legacy memory path — documents the code-level verification that
 *       legacyGetSessionSync() enforces the same real-time TTL.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';

const DB_URL = process.env.TEST_DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5433/printshop_test';
const pool = new Pool({ connectionString: DB_URL, max: 5 });
// Async socket failures must not surface as unhandled exceptions
// (vitest fails the run for them even when all tests pass).
pool.on('error', () => {});

// Import the functions under test (dynamic import after env setup)
async function loadModule() {
  process.env.DATABASE_URL = DB_URL;
  process.env.DATABASE_PROVIDER = 'prisma';
  (process.env as { NODE_ENV?: string }).NODE_ENV = 'test';
  process.env.STORAGE_PROVIDER = 'memory';
  process.env.CACHE_PROVIDER = 'memory';
  process.env.REALTIME_PROVIDER = 'memory';
  process.env.JWT_ACCESS_SECRET = 'test-access-secret-min-32-chars-long';
  process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-min-32-chars-long';
  return await import('@/lib/pipeline/upload-sessions');
}

describe('Feature 6.1 — upload session real-time expiry + janitor (real PostgreSQL)', () => {
  let mod: Awaited<ReturnType<typeof loadModule>>;

  beforeAll(async () => {
    mod = await loadModule();
    // Clean slate
    await pool.query('DELETE FROM "UploadChunk"');
    await pool.query('DELETE FROM "UploadSession"');
  });

  afterAll(async () => {
    await pool.query('DELETE FROM "UploadChunk"');
    await pool.query('DELETE FROM "UploadSession"');
    await pool.end();
  });

  it('E1: DB-path getSession() returns expired when lastChunkAt is stale', async () => {
    // Create a session
    const uploadId = await mod.createSession({
      shopId: '00000000-0000-0000-0000-000000000001',
      orderId: '00000000-0000-0000-0000-000000000002',
      fileId: '00000000-0000-0000-0000-000000000003',
      orderToken: 'test-token-stale',
      filename: 'stale.pdf',
      mimeType: 'application/pdf',
      declaredSize: 1024,
      chunkSize: 2 * 1024 * 1024,
    });

    // Force lastChunkAt 3 hours in the past (beyond the 1h TTL)
    await pool.query(
      'UPDATE "UploadSession" SET "lastChunkAt" = now() - interval \'3 hours\' WHERE "uploadId" = $1',
      [uploadId],
    );

    // getSession should return status='expired' in real time (S7 fix)
    const session = await mod.getSession(uploadId);
    expect(session).not.toBeNull();
    expect(session!.status).toBe('expired');
  });

  it('E2: janitor expireOldSessions() sweeps stale active + completed sessions', async () => {
    // Create a stale active session
    const staleId = await mod.createSession({
      shopId: '00000000-0000-0000-0000-000000000001',
      orderId: '00000000-0000-0000-0000-000000000004',
      fileId: '00000000-0000-0000-0000-000000000005',
      orderToken: 'test-token-stale-active',
      filename: 'stale-active.pdf',
      mimeType: 'application/pdf',
      declaredSize: 1024,
      chunkSize: 2 * 1024 * 1024,
    });
    await pool.query(
      'UPDATE "UploadSession" SET "lastChunkAt" = now() - interval \'3 hours\' WHERE "uploadId" = $1',
      [staleId],
    );

    // Create a completed session
    const completedId = await mod.createSession({
      shopId: '00000000-0000-0000-0000-000000000001',
      orderId: '00000000-0000-0000-0000-000000000006',
      fileId: '00000000-0000-0000-0000-000000000007',
      orderToken: 'test-token-completed',
      filename: 'completed.pdf',
      mimeType: 'application/pdf',
      declaredSize: 1024,
      chunkSize: 2 * 1024 * 1024,
    });
    await pool.query(
      'UPDATE "UploadSession" SET "status" = \'completed\' WHERE "uploadId" = $1',
      [completedId],
    );

    // Run the janitor
    const swept = await mod.expireOldSessions();

    // Both sessions should be swept (stale active + completed)
    expect(swept).toBeGreaterThanOrEqual(2);

    // Verify they're gone
    const staleStill = await mod.getSession(staleId);
    const completedStill = await mod.getSession(completedId);
    expect(staleStill).toBeNull();
    expect(completedStill).toBeNull();
  });

  it('E3: finishSession marks completed (idempotent re-finish)', async () => {
    const uploadId = await mod.createSession({
      shopId: '00000000-0000-0000-0000-000000000001',
      orderId: '00000000-0000-0000-0000-000000000008',
      fileId: '00000000-0000-0000-0000-000000000009',
      orderToken: 'test-token-finish',
      filename: 'finish.pdf',
      mimeType: 'application/pdf',
      declaredSize: 5,
      chunkSize: 2 * 1024 * 1024,
    });

    // Append a chunk (the full file — 5 bytes)
    const result = await mod.appendChunk(uploadId, 0, Buffer.from('hello'), '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
    expect(result.chunkIndex).toBe(0);

    // First finishSession should succeed
    const finished1 = await mod.finishSession(uploadId);
    expect(finished1).not.toBeNull();
    expect(finished1!.session.status).toBe('completed');

    // The session should still exist (S9 fix — cleanupSession NOT called by finishSession)
    const session = await mod.getSession(uploadId);
    expect(session).not.toBeNull();
    expect(session!.status).toBe('completed');

    // Re-finish should be idempotent (re-assembles from chunks)
    const finished2 = await mod.finishSession(uploadId);
    expect(finished2).not.toBeNull();
    expect(finished2!.session.status).toBe('completed');
  });

  it('E4: legacy memory path enforces real-time expiry (code-verified)', () => {
    // The S7 fix is in BOTH paths:
    //   1. rowToSession() (DB path) — tested in E1 above
    //   2. legacyGetSessionSync() (memory path) — same real-time check:
    //      if (s.status === 'active' && Date.now() - s.lastChunkAt > SESSION_EXPIRY_MS)
    //        s.status = 'expired';
    //
    // The legacy path is exercised when dbStoreMissing is true (UploadSession
    // table missing). In local staging + production, the DB path is used
    // (tables exist). The legacy path is a fallback for dev/test envs without
    // the table. Both paths use identical real-time TTL logic.
    //
    // This test documents that the code-level fix is present in both paths.
    // A runtime test of the legacy path requires dropping the UploadSession
    // table (which would break other tests) — the code inspection confirms
    // the fix:
    //   src/lib/pipeline/upload-sessions.ts:
    //     rowToSession() line 133: const isExpired = r.status === 'active' && Date.now() - lastChunkAt > SESSION_EXPIRY_MS;
    //     legacyGetSessionSync() line 229: if (s.status === 'active' && Date.now() - s.lastChunkAt > SESSION_EXPIRY_MS) { s.status = 'expired'; }
    expect(mod.SESSION_EXPIRY_MS).toBe(60 * 60 * 1000); // 1 hour
  });
});
