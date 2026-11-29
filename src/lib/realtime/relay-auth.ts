import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Relay-side JWT verification + agent revocation bookkeeping for the realtime
 * mini-service (mini-services/realtime-service/index.ts).
 *
 * Extracted into src/ so it runs under the main vitest suite — the service
 * itself is a standalone bun process with no test runner of its own. The
 * service imports this module relatively; behavior changes must keep the two
 * in sync (see relay-auth.test.ts).
 */

/** Must match JWT_ISSUER / JWT_AUDIENCE in src/lib/auth/jwt-auth.adapter.ts. */
export const RELAY_JWT_ISSUER = 'printshop-saas';
export const RELAY_JWT_AUDIENCE = 'printshop-saas';

export interface RelayJwtClaims {
  sub: string;
  shopId: string;
  role: string;
  type: string;
}

/** Default TTL for a relay-side revocation entry: 30 minutes — comfortably
 *  longer than the agent JWT TTL (15 min) so a kicked agent cannot re-auth
 *  with a still-valid old token. Lifted early by the `device.enabled` event. */
export const REVOCATION_TTL_MS = 30 * 60 * 1000;

/** Relay events whose payload (agentId) identifies an agent that must be
 *  disconnected from (and barred from rejoining) its shop room. */
export const KICK_EVENTS = ['agent.revoked', 'device.revoked', 'device.disabled'] as const;

/** Relay events whose payload (agentId) identifies an agent that may rejoin. */
export const REINSTATE_EVENTS = ['device.enabled'] as const;

function audienceMatches(aud: unknown): boolean {
  return aud === RELAY_JWT_AUDIENCE || (Array.isArray(aud) && aud.includes(RELAY_JWT_AUDIENCE));
}

/**
 * Verify an HS256 access JWT with the SAME strictness as the HTTP API's
 * JwtAuthAdapter: signature, expiry, type, issuer AND audience. The relay is
 * a room-membership authority (who may hear shop broadcasts) — it must never
 * be the weaker verifier in the system.
 */
export function verifyRelayJwt(
  token: string,
  secret: string,
  nowMs: number = Date.now(),
): RelayJwtClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const expected = createHmac('sha256', secret).update(`${headerB64}.${payloadB64}`).digest();
  let sig: Buffer;
  try {
    sig = Buffer.from(sigB64!, 'base64url');
  } catch {
    return null;
  }
  if (sig.length !== expected.length || !timingSafeEqual(sig, expected)) return null;
  let claims: {
    sub?: unknown;
    shopId?: unknown;
    role?: unknown;
    type?: unknown;
    exp?: unknown;
    iss?: unknown;
    aud?: unknown;
  };
  try {
    claims = JSON.parse(Buffer.from(payloadB64!, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof claims.exp !== 'number' || nowMs / 1000 > claims.exp) return null;
  if (claims.type !== 'access') return null;
  if (claims.iss !== RELAY_JWT_ISSUER) return null;
  if (!audienceMatches(claims.aud)) return null;
  if (typeof claims.sub !== 'string' || claims.sub.length === 0) return null;
  if (typeof claims.shopId !== 'string' || claims.shopId.length === 0) return null;
  return { sub: claims.sub, shopId: claims.shopId, role: typeof claims.role === 'string' ? claims.role : '', type: claims.type };
}

/** In-memory revocation list for agent subjects (`agent:<uuid>`).
 *  The relay is a single long-lived process; entries cover the maximum agent
 *  JWT lifetime and are lifted on `device.enabled`. A relay restart clears
 *  the list — the residual exposure is bounded by the agent JWT TTL (15 min),
 *  which is documented in docs/PHASE0-INTEGRATION-BASELINE.md. */
export class AgentRevocationList {
  private entries = new Map<string, number>();

  revoke(sub: string, nowMs: number = Date.now(), ttlMs: number = REVOCATION_TTL_MS): void {
    if (!sub) return;
    this.entries.set(sub, nowMs + ttlMs);
  }

  lift(sub: string): void {
    this.entries.delete(sub);
  }

  isRevoked(sub: string, nowMs: number = Date.now()): boolean {
    const expiry = this.entries.get(sub);
    if (expiry === undefined) return false;
    if (nowMs >= expiry) {
      this.entries.delete(sub);
      return false;
    }
    return true;
  }

  get size(): number {
    return this.entries.size;
  }
}

/** Map a relayed event to the agent subject that must be kicked (default) or
 *  reinstated, or null when the event does not target an agent. */
export function agentSubFromEvent(
  event: string,
  payload: unknown,
  kind: 'kick' | 'reinstate' = 'kick',
): string | null {
  const names = kind === 'kick' ? KICK_EVENTS : REINSTATE_EVENTS;
  if (!(names as readonly string[]).includes(event)) return null;
  const agentId = (payload as { agentId?: unknown } | null | undefined)?.agentId;
  if (typeof agentId !== 'string' || agentId.length === 0) return null;
  return `agent:${agentId}`;
}
