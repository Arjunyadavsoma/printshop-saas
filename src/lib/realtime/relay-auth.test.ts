import { describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import {
  AgentRevocationList,
  KICK_EVENTS,
  REINSTATE_EVENTS,
  REVOCATION_TTL_MS,
  agentSubFromEvent,
  verifyRelayJwt,
} from './relay-auth';

/**
 * Phase 2 (integration program) — the socket relay must verify JWTs with the
 * SAME strictness as the HTTP API (signature + exp + type + iss + aud) and
 * must enforce revocation/disabled state server-side (kick + bar re-auth).
 */

const SECRET = 'relay-test-secret-32-chars-minimum!';

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

/** Mint a JWT with arbitrary claims (defaults mirror issueAccessToken). */
function mintJwt(claims: Record<string, unknown>, secret: string = SECRET): string {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify(claims));
  const sig = createHmac('sha256', secret).update(`${header}.${payload}`).digest();
  return `${header}.${payload}.${b64url(sig)}`;
}

const NOW = 1_700_000_000_000;
const VALID_CLAIMS = {
  sub: 'agent:0f0e6d0a-1111-4222-8333-444455556666',
  shopId: 'shop-uuid-1',
  role: 'staff',
  type: 'access',
  exp: Math.floor(NOW / 1000) + 900,
  iss: 'printshop-saas',
  aud: 'printshop-saas',
};

describe('verifyRelayJwt — parity with the API verifier', () => {
  it('accepts a well-formed agent access token', () => {
    const claims = verifyRelayJwt(mintJwt(VALID_CLAIMS), SECRET, NOW);
    expect(claims).not.toBeNull();
    expect(claims!.sub).toBe(VALID_CLAIMS.sub);
    expect(claims!.shopId).toBe('shop-uuid-1');
    expect(claims!.type).toBe('access');
  });

  it('accepts the audience as an array (JWT spec allows both forms)', () => {
    const claims = verifyRelayJwt(mintJwt({ ...VALID_CLAIMS, aud: ['other', 'printshop-saas'] }), SECRET, NOW);
    expect(claims).not.toBeNull();
  });

  it('rejects an expired token', () => {
    const expired = { ...VALID_CLAIMS, exp: Math.floor(NOW / 1000) - 1 };
    expect(verifyRelayJwt(mintJwt(expired), SECRET, NOW)).toBeNull();
  });

  it('rejects a wrong-signature token', () => {
    expect(verifyRelayJwt(mintJwt(VALID_CLAIMS, 'attacker-secret'), SECRET, NOW)).toBeNull();
  });

  it('rejects a non-access token type', () => {
    expect(verifyRelayJwt(mintJwt({ ...VALID_CLAIMS, type: 'refresh' }), SECRET, NOW)).toBeNull();
  });

  it('rejects a missing or wrong issuer (parity with JwtAuthAdapter)', () => {
    expect(verifyRelayJwt(mintJwt({ ...VALID_CLAIMS, iss: 'evil-issuer' }), SECRET, NOW)).toBeNull();
    expect(verifyRelayJwt(mintJwt({ ...VALID_CLAIMS, iss: undefined }), SECRET, NOW)).toBeNull();
  });

  it('rejects a missing or wrong audience (parity with JwtAuthAdapter)', () => {
    expect(verifyRelayJwt(mintJwt({ ...VALID_CLAIMS, aud: 'someone-else' }), SECRET, NOW)).toBeNull();
    expect(verifyRelayJwt(mintJwt({ ...VALID_CLAIMS, aud: undefined }), SECRET, NOW)).toBeNull();
    expect(verifyRelayJwt(mintJwt({ ...VALID_CLAIMS, aud: ['a', 'b'] }), SECRET, NOW)).toBeNull();
  });

  it('rejects a token without a subject or shopId', () => {
    expect(verifyRelayJwt(mintJwt({ ...VALID_CLAIMS, sub: '' }), SECRET, NOW)).toBeNull();
    expect(verifyRelayJwt(mintJwt({ ...VALID_CLAIMS, shopId: null }), SECRET, NOW)).toBeNull();
  });

  it('rejects malformed tokens (wrong part count, garbage base64, non-JSON payload)', () => {
    expect(verifyRelayJwt('not-a-jwt', SECRET, NOW)).toBeNull();
    expect(verifyRelayJwt('a.b', SECRET, NOW)).toBeNull();
    expect(verifyRelayJwt(`${b64url('x')}.${b64url('!!!not-json!!!')}.${b64url('sig')}`, SECRET, NOW)).toBeNull();
  });
});

describe('AgentRevocationList', () => {
  it('revokes, reports revoked, and lets entries lapse after the TTL', () => {
    const list = new AgentRevocationList();
    const sub = 'agent:abc';
    expect(list.isRevoked(sub, NOW)).toBe(false);

    list.revoke(sub, NOW);
    expect(list.isRevoked(sub, NOW + 1000)).toBe(true);
    // Still revoked well past the agent JWT TTL (15 min)…
    expect(list.isRevoked(sub, NOW + 15 * 60 * 1000)).toBe(true);
    // …but lapsed after the full revocation TTL (30 min).
    expect(list.isRevoked(sub, NOW + REVOCATION_TTL_MS)).toBe(false);
  });

  it('lift() reinstates an agent immediately (device.enabled)', () => {
    const list = new AgentRevocationList();
    list.revoke('agent:abc', NOW);
    list.lift('agent:abc');
    expect(list.isRevoked('agent:abc', NOW + 1000)).toBe(false);
  });

  it('ignores empty subjects', () => {
    const list = new AgentRevocationList();
    list.revoke('', NOW);
    expect(list.size).toBe(0);
  });

  it('cleans up expired entries on read', () => {
    const list = new AgentRevocationList();
    list.revoke('agent:gone', NOW, 1000);
    expect(list.size).toBe(1);
    list.isRevoked('agent:gone', NOW + 2000);
    expect(list.size).toBe(0);
  });
});

describe('agentSubFromEvent', () => {
  it('maps every kick event with an agentId payload to the agent subject', () => {
    for (const event of KICK_EVENTS) {
      expect(agentSubFromEvent(event, { agentId: 'abc', extra: 1 })).toBe('agent:abc');
    }
  });

  it('maps the reinstate event', () => {
    expect(agentSubFromEvent('device.enabled', { agentId: 'abc' }, 'reinstate')).toBe('agent:abc');
  });

  it('returns null for unrelated events, missing/empty/non-string agentId', () => {
    expect(agentSubFromEvent('job.dispatch', { agentId: 'abc' })).toBeNull();
    expect(agentSubFromEvent('order.paid', {})).toBeNull();
    expect(agentSubFromEvent('device.disabled', {})).toBeNull();
    expect(agentSubFromEvent('device.disabled', { agentId: '' })).toBeNull();
    expect(agentSubFromEvent('device.disabled', { agentId: 42 })).toBeNull();
    expect(agentSubFromEvent('device.disabled', null)).toBeNull();
    // A reinstate event is not a kick event and vice versa.
    expect(agentSubFromEvent('device.enabled', { agentId: 'abc' })).toBeNull();
    expect(agentSubFromEvent('device.disabled', { agentId: 'abc' }, 'reinstate')).toBeNull();
  });
});
