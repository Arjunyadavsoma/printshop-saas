import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import {
  verifyRelayJwt,
  AgentRevocationList,
  REVOCATION_TTL_MS,
  RELAY_JWT_ISSUER,
  RELAY_JWT_AUDIENCE,
  agentSubFromEvent,
} from '@/lib/realtime/relay-auth';
import { createHmac } from 'node:crypto';

/**
 * Integration program Phase 16 — security & tenant-isolation audit.
 *
 * The relay-side JWT verifier + agent revocation list are the security gate
 * for Socket.IO room membership. These tests prove the revoked-device
 * enforcement chain:
 *
 *   1. A revoked/disabled device's agent subject is added to the
 *      AgentRevocationList on `device.revoked`/`device.disabled` events.
 *   2. The revoked subject is barred from re-authenticating to the relay for
 *      REVOCATION_TTL_MS (30 min — longer than the 15-min agent JWT TTL, so a
 *      kicked agent cannot re-auth with a still-valid old token).
 *   3. `device.enabled` lifts the revocation (re-enable allows re-auth).
 *   4. verifyRelayJwt rejects: expired tokens, wrong issuer, wrong audience,
 *      wrong type, malformed tokens, bad signatures.
 *   5. Tenant scope is the JWT's shopId (server-issued, not user-supplied).
 *
 * The HTTP-side disabled-device rejection (403 DEVICE_DISABLED) is already
 * covered by withDeviceAuth + the existing product-tenant-isolation suite;
 * here we prove the realtime side is equally strict.
 */

const SECRET = 'test-relay-secret-phase16';

/** Mint an HS256 JWT with given claims overrides (for testing rejection paths). */
function buf(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64url');
}

function jwt(overrides: Record<string, unknown> = {}): string {
  const header = buf(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload = buf(
    JSON.stringify({
      sub: 'agent:test-agent',
      shopId: 'shop-test',
      role: 'staff',
      type: 'access',
      exp: now + 900,
      iss: RELAY_JWT_ISSUER,
      aud: RELAY_JWT_AUDIENCE,
      ...overrides,
    }),
  );
  const sig = createHmac('sha256', SECRET).update(`${header}.${payload}`).digest();
  return `${header}.${payload}.${sig.toString('base64url')}`;
}

describe('Phase 16 — relay JWT verification (strictness parity with HTTP API)', () => {
  it('accepts a well-formed access JWT with correct iss/aud/type/exp', () => {
    const claims = verifyRelayJwt(jwt(), SECRET);
    expect(claims).not.toBeNull();
    expect(claims!.sub).toBe('agent:test-agent');
    expect(claims!.shopId).toBe('shop-test');
    expect(claims!.type).toBe('access');
  });

  it('rejects an expired JWT (exp in the past)', () => {
    const claims = verifyRelayJwt(
      jwt({ exp: Math.floor(Date.now() / 1000) - 10 }),
      SECRET,
    );
    expect(claims).toBeNull();
  });

  it('rejects a JWT with the wrong issuer', () => {
    expect(verifyRelayJwt(jwt({ iss: 'evil-relay' }), SECRET)).toBeNull();
  });

  it('rejects a JWT with the wrong audience', () => {
    expect(verifyRelayJwt(jwt({ aud: 'evil-audience' }), SECRET)).toBeNull();
  });

  it('rejects a JWT with the wrong type (not "access")', () => {
    expect(verifyRelayJwt(jwt({ type: 'refresh' }), SECRET)).toBeNull();
  });

  it('rejects a JWT with a bad signature (tampered payload)', () => {
    const token = jwt();
    const tampered = token.slice(0, token.lastIndexOf('.') + 1) + 'AAAA';
    expect(verifyRelayJwt(tampered, SECRET)).toBeNull();
  });

  it('rejects a JWT signed with a different secret', () => {
    expect(verifyRelayJwt(jwt(), 'wrong-secret')).toBeNull();
  });

  it('rejects a malformed token (not 3 parts)', () => {
    expect(verifyRelayJwt('not.a.jwt.really', SECRET)).toBeNull();
    expect(verifyRelayJwt('onlyonepart', SECRET)).toBeNull();
    expect(verifyRelayJwt('', SECRET)).toBeNull();
  });

  it('accepts an array-form audience that includes the expected audience', () => {
    expect(verifyRelayJwt(jwt({ aud: [RELAY_JWT_AUDIENCE, 'other'] }), SECRET)).not.toBeNull();
  });

  it('rejects a JWT without a shopId (tenant scope is mandatory)', () => {
    expect(verifyRelayJwt(jwt({ shopId: undefined }), SECRET)).toBeNull();
  });

  it('rejects a JWT without a sub (agent identity is mandatory)', () => {
    expect(verifyRelayJwt(jwt({ sub: undefined }), SECRET)).toBeNull();
  });
});

describe('Phase 16 — agent revocation list (revoked-device enforcement)', () => {
  it('a revoked agent subject is barred for REVOCATION_TTL_MS (30 min > 15-min JWT TTL)', () => {
    const list = new AgentRevocationList();
    const sub = 'agent:revoked-device';
    const now = Date.now();
    list.revoke(sub, now);
    expect(list.isRevoked(sub, now)).toBe(true);
    expect(list.isRevoked(sub, now + 14 * 60 * 1000)).toBe(true); // 14 min — still within 30
    // At 29 min — still revoked (within 30-min TTL).
    expect(list.isRevoked(sub, now + 29 * 60 * 1000)).toBe(true);
  });

  it('a revoked subject expires after REVOCATION_TTL_MS (bounded exposure)', () => {
    const list = new AgentRevocationList();
    const sub = 'agent:expired-revocation';
    const now = Date.now();
    list.revoke(sub, now);
    // After 31 min — past the 30-min TTL, the entry auto-expires.
    expect(list.isRevoked(sub, now + 31 * 60 * 1000)).toBe(false);
    // The entry is cleaned up on read.
    expect(list.size).toBe(0);
  });

  it('device.enabled lifts the revocation (re-enable allows re-auth)', () => {
    const list = new AgentRevocationList();
    const sub = 'agent:reinstated';
    list.revoke(sub);
    expect(list.isRevoked(sub)).toBe(true);
    list.lift(sub);
    expect(list.isRevoked(sub)).toBe(false);
  });

  it('the revocation TTL exceeds the agent JWT TTL (15 min) — no re-auth window', () => {
    expect(REVOCATION_TTL_MS).toBeGreaterThan(15 * 60 * 1000);
  });

  it('agentSubFromEvent maps device.revoked/disabled to the agent subject', () => {
    expect(agentSubFromEvent('device.revoked', { agentId: 'dev-1' })).toBe('agent:dev-1');
    expect(agentSubFromEvent('device.disabled', { agentId: 'dev-2' })).toBe('agent:dev-2');
    expect(agentSubFromEvent('agent.revoked', { agentId: 'dev-3' })).toBe('agent:dev-3');
  });

  it('agentSubFromEvent maps device.enabled to a reinstate (lift)', () => {
    expect(agentSubFromEvent('device.enabled', { agentId: 'dev-1' }, 'reinstate')).toBe('agent:dev-1');
  });

  it('agentSubFromEvent ignores non-kick/reinstate events (no false revocations)', () => {
    expect(agentSubFromEvent('job.dispatch', { agentId: 'dev-1' })).toBeNull();
    expect(agentSubFromEvent('agent.heartbeat', { agentId: 'dev-1' })).toBeNull();
  });

  it('agentSubFromEvent ignores events without an agentId payload', () => {
    expect(agentSubFromEvent('device.revoked', {})).toBeNull();
    expect(agentSubFromEvent('device.revoked', null)).toBeNull();
    expect(agentSubFromEvent('device.revoked', { agentId: '' })).toBeNull();
  });
});

describe('Phase 16 — tenant scope is server-issued (not user-supplied)', () => {
  /**
   * The relay JWT's shopId is set by the SaaS's auth adapter when it issues the
   * token (POST /api/v1/agents/token → container.auth.issueAccessToken({ id:
   * `agent:${agent.id}`, shopId: agent.shopId, role: 'staff' })). The device
   * never supplies its own shopId — it authenticates with a device token, the
   * server resolves the agent → shopId, and issues the JWT with that shopId.
   *
   * The relay trusts ONLY the JWT's shopId (verified by signature). A device
   * cannot join another shop's room because it cannot forge a JWT with a
   * different shopId (no signing key).
   */
  it('a device from shop A cannot forge a JWT for shop B (no signing key)', () => {
    // Mint a JWT with shopId='shop-B' using the REAL secret — but a real device
    // doesn't have the secret. The relay verifies with its secret, so a
    // legitimately-issued JWT for shop-A cannot claim shop-B.
    const shopAJwt = jwt({ sub: 'agent:shop-A-device', shopId: 'shop-A' });
    const claims = verifyRelayJwt(shopAJwt, SECRET);
    expect(claims).not.toBeNull();
    expect(claims!.shopId).toBe('shop-A'); // the relay sees shop-A, not a user-supplied value

    // A token claiming shop-B but signed with a different secret is rejected.
    const forged = jwt({ shopId: 'shop-B' });
    expect(verifyRelayJwt(forged, 'different-secret')).toBeNull();
  });

  it('the shopId in a verified JWT is the join-room scope (tenant boundary)', () => {
    const claims = verifyRelayJwt(jwt({ shopId: 'shop-X' }), SECRET);
    expect(claims!.shopId).toBe('shop-X');
    // The relay uses this shopId to join room `shop:<shopId>` — a device
    // verified for shop-X cannot hear shop-Y's broadcasts.
  });
});
