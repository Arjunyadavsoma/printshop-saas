import { describe, expect, it, beforeEach } from 'vitest';
import { InMemoryDatabaseAdapter, InMemoryCacheAdapter } from '@platform/adapters';
import { JwtAuthAdapter } from '@/lib/auth/jwt-auth.adapter';
import { DbRefreshTokenStore } from '@/lib/auth/refresh-token-store';

/**
 * Serverless refresh-token rotation — the production fix for the
 * PrintEXE device-sync incident (2026-12-01).
 *
 * Production runs on Vercel serverless with CACHE_PROVIDER=memory
 * (vercel.json): the old cache-based replay guard (`refresh:{jti}`) was
 * PER-INSTANCE. The login that issued a jti and the later
 * POST /api/v1/auth/refresh routinely landed on different lambda
 * instances → rotateRefreshToken() → null → 401 "Refresh token is
 * invalid, expired, or already used" for a perfectly valid token.
 * Shopkeeper sessions died at the 15-minute access TTL, and PrintEXE's
 * automatic re-pair (which needs a live session) could never run — the
 * device stayed "NOT paired" with heartbeat/polling/Socket.IO stopped.
 *
 * These tests model serverless directly: MULTIPLE JwtAuthAdapter
 * instances (one per simulated lambda) sharing a single database via
 * DbRefreshTokenStore. The old cache path fails these scenarios; the DB
 * store must pass them.
 */

const CONFIG = {
  accessSecret: 'test-access-secret-32-chars-minimum!!',
  refreshSecret: 'test-refresh-secret-32-chars-minimum',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2592000,
} as const;

const USER = { id: 'user-1', shopId: 'shop-1', role: 'owner' as const };

function serverlessPair() {
  const db = new InMemoryDatabaseAdapter();
  const instanceA = new JwtAuthAdapter(CONFIG, new InMemoryCacheAdapter(), new DbRefreshTokenStore(db));
  const instanceB = new JwtAuthAdapter(CONFIG, new InMemoryCacheAdapter(), new DbRefreshTokenStore(db));
  return { db, instanceA, instanceB };
}

describe('DbRefreshTokenStore — shared rotation state (the serverless fix)', () => {
  let db: InMemoryDatabaseAdapter;
  let store: DbRefreshTokenStore;

  beforeEach(() => {
    db = new InMemoryDatabaseAdapter();
    store = new DbRefreshTokenStore(db);
  });

  it('save + consume exactly once (single-use)', async () => {
    await store.save('jti-1', 'user-1', new Date(Date.now() + 60_000));
    expect(await store.consume('jti-1')).toBe(true);
    expect(await store.consume('jti-1')).toBe(false); // replay rejected
  });

  it('consume of an unknown jti is rejected', async () => {
    expect(await store.consume('never-issued')).toBe(false);
  });

  it('consume of an EXPIRED jti is rejected and the row removed', async () => {
    await store.save('jti-old', 'user-1', new Date(Date.now() - 1000));
    expect(await store.consume('jti-old')).toBe(false);
    expect(await store.consume('jti-old')).toBe(false); // still gone
  });

  it('revoke removes the jti (logout works from any instance)', async () => {
    await store.save('jti-2', 'user-1', new Date(Date.now() + 60_000));
    await store.revoke('jti-2');
    expect(await store.consume('jti-2')).toBe(false);
    // Idempotent.
    await expect(store.revoke('jti-2')).resolves.toBeUndefined();
  });

  it('sweepExpired removes only expired rows', async () => {
    const now = Date.now();
    await store.save('expired-1', 'u', new Date(now - 5000));
    await store.save('expired-2', 'u', new Date(now - 1000));
    await store.save('live-1', 'u', new Date(now + 60_000));
    const swept = await store.sweepExpired();
    expect(swept).toBe(2);
    expect(await store.consume('live-1')).toBe(true);
    expect(await store.consume('expired-1')).toBe(false);
  });
});

describe('JwtAuthAdapter with DB-backed rotation — serverless semantics', () => {
  it('instance B rotates a token issued by instance A (cross-instance rotation)', async () => {
    const { instanceA, instanceB } = serverlessPair();
    const issued = await instanceA.issueRefreshToken(USER);
    // DIFFERENT adapter instance + DIFFERENT cache — exactly the serverless
    // condition that 401'd valid tokens before the fix.
    const rotated = await instanceB.rotateRefreshToken(issued.token);
    expect(rotated).not.toBeNull();
    expect(rotated!.refresh).not.toBe(issued.token);
  });

  it('replay across instances is still rejected (single-use holds)', async () => {
    const { instanceA, instanceB, instanceC } = (() => {
      const db = new InMemoryDatabaseAdapter();
      const mk = () => new JwtAuthAdapter(CONFIG, new InMemoryCacheAdapter(), new DbRefreshTokenStore(db));
      return { instanceA: mk(), instanceB: mk(), instanceC: mk() };
    })();
    const issued = await instanceA.issueRefreshToken(USER);
    expect(await instanceB.rotateRefreshToken(issued.token)).not.toBeNull();
    // The used token must be dead on EVERY instance.
    expect(await instanceC.rotateRefreshToken(issued.token)).toBeNull();
    expect(await instanceA.rotateRefreshToken(issued.token)).toBeNull();
  });

  it('revocation (logout) on one instance kills the token on every instance', async () => {
    const { instanceA, instanceB } = serverlessPair();
    const issued = await instanceA.issueRefreshToken(USER);
    const claims = await instanceA.verifyRefreshToken(issued.token);
    expect(claims).not.toBeNull();
    await instanceB.revokeRefreshToken(claims!.jti);
    expect(await instanceA.rotateRefreshToken(issued.token)).toBeNull();
  });

  it('a rotated chain works across instances indefinitely (rotation chain)', async () => {
    const db = new InMemoryDatabaseAdapter();
    const mk = () => new JwtAuthAdapter(CONFIG, new InMemoryCacheAdapter(), new DbRefreshTokenStore(db));
    let token = (await mk().issueRefreshToken(USER)).token;
    for (let i = 0; i < 5; i++) {
      const rotated = await mk().rotateRefreshToken(token);
      expect(rotated).not.toBeNull();
      token = rotated!.refresh;
    }
  });

  it('the legacy cache fallback (no injected store) still rotates within one instance', async () => {
    // Backward compatibility for direct unit-test constructions.
    const auth = new JwtAuthAdapter(CONFIG, new InMemoryCacheAdapter());
    const issued = await auth.issueRefreshToken(USER);
    expect(await auth.rotateRefreshToken(issued.token)).not.toBeNull();
    expect(await auth.rotateRefreshToken(issued.token)).toBeNull();
  });

  it('container wiring kinds are reported honestly', async () => {
    const { instanceA } = serverlessPair();
    expect(instanceA.refreshStoreKind).toBe('db');
    const fallback = new JwtAuthAdapter(CONFIG, new InMemoryCacheAdapter());
    expect(fallback.refreshStoreKind).toBe('cache');
    expect(fallback.refreshSweepTarget).toBeNull();
    expect(instanceA.refreshSweepTarget).not.toBeNull();
  });
});

describe('concurrent rotation race — winner takes all', () => {
  it('exactly ONE of two concurrent rotations of the same jti succeeds', async () => {
    const { instanceA, instanceB } = serverlessPair();
    const issued = await instanceA.issueRefreshToken(USER);
    const [r1, r2] = await Promise.all([
      instanceA.rotateRefreshToken(issued.token),
      instanceB.rotateRefreshToken(issued.token),
    ]);
    const winners = [r1, r2].filter((r) => r !== null);
    expect(winners).toHaveLength(1); // single-use preserved under race
  });
});
