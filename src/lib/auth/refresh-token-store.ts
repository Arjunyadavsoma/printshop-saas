import type { DatabaseAdapter, Document, Filter } from '@platform/core/interfaces';

/**
 * Refresh-token rotation store — serverless fix for the production
 * "Refresh token is invalid, expired, or already used" 401.
 *
 * PROBLEM (diagnosed 2026-12-01 from the PrintEXE production log +
 * vercel.json): the rotation/replay guard for single-use refresh tokens
 * lived in the CACHE (`refresh:{jti}` in the JwtAuthAdapter). Production
 * runs on Vercel serverless with `CACHE_PROVIDER=memory` (vercel.json),
 * so the guard is PER-INSTANCE: the login that issued the jti and the
 * later POST /api/v1/auth/refresh routinely land on different lambda
 * instances (instances are also recycled within minutes). The rotating
 * instance never finds the jti → rotateRefreshToken() → null → 401
 * "invalid, expired, or already used" for a perfectly valid token.
 *
 * Consequences observed in production:
 *   - shopkeeper sessions (web dashboard AND PrintEXE) die at the first
 *     15-minute access-token expiry;
 *   - PrintEXE's automatic re-pair (TryAutoRepairPairingAsync) needs a
 *     live session → device stayed "NOT paired", heartbeat 401 loop
 *     suppressed, Socket.IO + command polling stopped.
 *
 * FIX: rotation state moves to the DATABASE — the one store that is
 * shared and durable across serverless instances. The cache remains in
 * use for everything else (rate limiting, payment idempotency fast-path).
 *
 * ATOMICITY: consume() must be winner-take-all when two processes race
 * to rotate the same jti (e.g. two app windows). It is implemented as
 * findOne → delete-where-jti → `deleted === 1`. The DELETE is a single
 * statement: on PostgreSQL exactly one concurrent caller gets count 1;
 * the loser gets 0 and is told the token was already used. Expired rows
 * are consumed-and-rejected (deleted) so they cannot linger as false
 * positives.
 *
 * MIGRATION NOTE: tokens issued BEFORE this deploy have their jti only
 * in some instance's memory (or already lost). After the deploy their
 * first refresh misses the DB row → 401 → one fresh login per active
 * session. Refresh was already broken in production, so this is not a
 * regression; it is documented in the release notes.
 */
export interface RefreshTokenStore {
  /** Persist a newly issued refresh-token jti with its expiry. */
  save(jti: string, userId: string, expiresAt: Date): Promise<void>;
  /**
   * Atomically consume a jti for rotation. Resolves 'rotated' exactly once
   * per issued jti (the winner of a concurrent race). The other outcomes are
   * the distinguishable failure categories the refresh route maps to stable
   * error codes (DEVICE_REFRESH_REPLAYED / DEVICE_REFRESH_EXPIRED /
   * DEVICE_REFRESH_INVALID) for triage:
   *   'rotated'  — this caller won the race; proceed to issue a fresh pair.
   *   'replayed' — the row existed (valid, unexpired) but another concurrent
   *                caller consumed it between our read and delete — a genuine
   *                replay of an already-rotated token.
   *   'expired'  — the row existed but its expiry has passed (removed).
   *   'unknown'  — no row: never issued, revoked, or consumed earlier.
   */
  consume(jti: string): Promise<RefreshConsumeOutcome>;
  /** Revoke (logout / manual kill). Idempotent. */
  revoke(jti: string): Promise<void>;
  /**
   * Revoke EVERY live refresh token for a user (password reset / password
   * change). Returns the number of sessions revoked. Idempotent — zero
   * rows simply means the user had no live sessions.
   *
   * Phase 0.5 fix: previously a password reset left all existing refresh
   * tokens live for up to their 30-day TTL, so any other logged-in session
   * (including an attacker who triggered the reset via email compromise
   * while the owner was mid-session elsewhere) kept access. With the
   * jti→userId table this is now a single scoped DELETE.
   */
  revokeAllForUser(userId: string): Promise<number>;
  /** Best-effort sweep of expired rows (cron). Returns rows deleted. */
  sweepExpired(now?: Date): Promise<number>;
}

/** The atomic consume outcome — see RefreshTokenStore.consume. */
export type RefreshConsumeOutcome = 'rotated' | 'replayed' | 'expired' | 'unknown';

interface RefreshTokenRow extends Document {
  jti: string;
  userId: string;
  expiresAt: Date;
  createdAt: Date;
}

/** Database-backed implementation — shared across every serverless instance. */
export class DbRefreshTokenStore implements RefreshTokenStore {
  private static readonly TABLE = 'refreshToken';

  constructor(private readonly db: DatabaseAdapter) {}

  async save(jti: string, userId: string, expiresAt: Date): Promise<void> {
    await this.db.insert<RefreshTokenRow>(DbRefreshTokenStore.TABLE, {
      jti,
      userId,
      expiresAt,
      createdAt: new Date(),
    });
  }

  async consume(jti: string): Promise<RefreshConsumeOutcome> {
    const row = await this.db.findOne<RefreshTokenRow>(DbRefreshTokenStore.TABLE, { jti });
    if (!row) return 'unknown';
    if (new Date(row.expiresAt).getTime() <= Date.now()) {
      // Expired: remove so it can never be re-consumed, and report expired.
      await this.db.delete(DbRefreshTokenStore.TABLE, { jti });
      return 'expired';
    }
    const deleted = await this.db.delete(DbRefreshTokenStore.TABLE, { jti });
    // deleted === 1 → this caller won the rotation race. deleted === 0 → the
    // row existed (unexpired) when we read it but a concurrent racer consumed
    // it first — a genuine replay, distinguishable from 'unknown' because we
    // SAW the live row (no enumeration oracle: both paths still 401).
    return deleted === 1 ? 'rotated' : 'replayed';
  }

  async revoke(jti: string): Promise<void> {
    await this.db.delete(DbRefreshTokenStore.TABLE, { jti });
  }

  async revokeAllForUser(userId: string): Promise<number> {
    // Scoped delete by userId — every live session for this user is killed.
    // The @@index([expiresAt]) on the table plus the userId prefix scan keeps
    // this cheap even with a large installed base.
    return await this.db.delete(DbRefreshTokenStore.TABLE, { userId });
  }

  async sweepExpired(now = new Date()): Promise<number> {
    const expired = await this.db.findMany<RefreshTokenRow>(
      DbRefreshTokenStore.TABLE,
      { expiresAt: { lt: now } } as Filter,
      { limit: 500, order: ['expiresAt', 'asc'] },
    );
    if (expired.length === 0) return 0;
    const deleted = await this.db.delete(DbRefreshTokenStore.TABLE, {
      jti: { in: expired.map((r) => r.jti) },
    } as Filter);
    return deleted;
  }
}

/**
 * Cache-backed fallback (pre-fix behaviour) — used ONLY where no database
 * store is injected (unit tests constructing JwtAuthAdapter directly with
 * a cache). The production container ALWAYS injects the DB store.
 */
export class CacheRefreshTokenStore implements RefreshTokenStore {
  constructor(
    private readonly cache: { get(k: string): Promise<unknown>; set(k: string, v: unknown, ttl?: number): Promise<unknown>; del(k: string): Promise<unknown> },
    private readonly ttlSeconds: number,
  ) {}

  async save(jti: string, _userId: string, _expiresAt: Date): Promise<void> {
    await this.cache.set(`refresh:${jti}`, _userId, this.ttlSeconds);
  }

  async consume(jti: string): Promise<RefreshConsumeOutcome> {
    const live = await this.cache.get(`refresh:${jti}`);
    if (!live) return 'unknown';
    await this.cache.del(`refresh:${jti}`);
    return 'rotated';
  }

  async revoke(jti: string): Promise<void> {
    await this.cache.del(`refresh:${jti}`);
  }

  async revokeAllForUser(_userId: string): Promise<number> {
    // The cache fallback has no reverse index (jti→userId lives only in the
    // value) — it cannot enumerate a user's sessions. Production always
    // injects the DB store, where revokeAllForUser is a real scoped delete.
    return 0;
  }

  async sweepExpired(): Promise<number> {
    return 0; // the cache enforces its own TTL
  }
}
