/**
 * End-to-end verification of the realtime relay's Phase 2/3 hardening.
 *
 * Run (from the repo root, with the relay already listening on 3003/3004):
 *   JWT_ACCESS_SECRET=... REALTIME_EMIT_SECRET=... bun scripts/verify-realtime-relay.ts
 *
 * Verifies against the REAL relay process (mini-services/realtime-service):
 *   1. A well-formed agent JWT authenticates and joins the shop room (auth-ok).
 *   2. Emitting `device.disabled` kicks ONLY the matching agent socket
 *      (it first receives `device.kicked` with the reason) — an owner socket
 *      in the same room stays connected.
 *   3. The kicked agent CANNOT re-authenticate with its still-valid JWT
 *      (auth-error "device revoked or disabled") until…
 *   4. …`device.enabled` lifts the bar and the same JWT authenticates again.
 *   5. A JWT with a wrong issuer/audience is rejected (API-parity strictness).
 *
 * Exits 0 when every step passes; 1 with a message otherwise.
 */
import { io } from 'socket.io-client';
import { createHmac } from 'node:crypto';

const WS_URL = 'http://127.0.0.1:3003/?XTransformPort=3003';
const EMIT_URL = 'http://127.0.0.1:3004/emit';
const SHOP = 'shop-relay-verify-1';
const JWT_SECRET = process.env.JWT_ACCESS_SECRET ?? 'relay-verify-secret-32-chars-minimum!!';
const EMIT_SECRET = process.env.REALTIME_EMIT_SECRET ?? 'relay-verify-emit-secret';

const AGENT_SUB = 'agent:relay-verify-agent-1';
const OWNER_SUB = 'user:relay-verify-owner-1';

let failures = 0;
function check(name: string, ok: boolean, detail?: string): void {
  const mark = ok ? 'PASS' : 'FAIL';
  console.log(`[${mark}] ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

function b64url(input: string): string {
  return Buffer.from(input).toString('base64url');
}

function mintJwt(sub: string, opts: { iss?: string; aud?: string; ttl?: number } = {}): string {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({
    sub,
    shopId: SHOP,
    role: sub.startsWith('agent:') ? 'staff' : 'owner',
    type: 'access',
    exp: Math.floor(Date.now() / 1000) + (opts.ttl ?? 900),
    iss: opts.iss ?? 'printshop-saas',
    aud: opts.aud ?? 'printshop-saas',
  }));
  const sig = createHmac('sha256', JWT_SECRET).update(`${header}.${payload}`).digest();
  return `${header}.${payload}.${Buffer.from(sig).toString('base64url')}`;
}

function connect(token: string) {
  const socket = io(WS_URL, { path: '/', transports: ['websocket'], reconnection: false, timeout: 4000 });
  // The relay expects the client to emit `auth {token}` after connecting.
  socket.on('connect', () => {
    socket.emit('auth', { token });
  });
  return socket;
}

function waitEvent(socket: ReturnType<typeof io>, event: string, ms = 4000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for "${event}"`)), ms);
    socket.once(event, (payload: unknown) => {
      clearTimeout(t);
      resolve(payload);
    });
  });
}

async function emit(event: string, payload: unknown): Promise<void> {
  const res = await fetch(EMIT_URL, {
    method: 'POST',
    headers: { 'x-emit-secret': EMIT_SECRET, 'content-type': 'application/json' },
    body: JSON.stringify({ channel: `shop:${SHOP}`, event, payload }),
  });
  if (!res.ok) throw new Error(`emit ${event} -> HTTP ${res.status}`);
}

async function main(): Promise<void> {
  // ── 1. Agent + owner authenticate ──────────────────────────────────────
  const agent = connect(mintJwt(AGENT_SUB));
  const owner = connect(mintJwt(OWNER_SUB));
  try {
    await waitEvent(agent, 'auth-ok');
    check('1. agent JWT authenticates (auth-ok)', true);
    await waitEvent(owner, 'auth-ok');
    check('1b. owner JWT authenticates (auth-ok)', true);
  } catch (e) {
    check('1. agent/owner authenticate', false, String(e));
    agent.close(); owner.close();
    process.exit(1);
  }

  // ── 2. device.disabled → kick ONLY the agent socket ────────────────────
  const kickedPromise = waitEvent(agent, 'device.kicked');
  const agentDisconnected = waitEvent(agent, 'disconnect').catch(() => null);
  await emit('device.disabled', { agentId: 'relay-verify-agent-1', deviceName: 'Verify-PC', isEnabled: false });
  try {
    const kick = (await kickedPromise) as { reason?: string };
    check('2. agent receives device.kicked with reason', kick?.reason === 'device.disabled', JSON.stringify(kick));
  } catch (e) {
    check('2. agent receives device.kicked', false, String(e));
  }
  await agentDisconnected;
  check('2b. agent socket disconnected by the server', !agent.connected);
  check('2c. owner socket in the same room stays connected', owner.connected);

  // ── 3. Re-auth with the still-valid JWT is BARRED ──────────────────────
  const agent2 = connect(mintJwt(AGENT_SUB));
  try {
    const err = (await waitEvent(agent2, 'auth-error')) as { message?: string };
    check('3. re-auth with the still-valid JWT is barred', String(err?.message ?? '').includes('revoked or disabled'), JSON.stringify(err));
  } catch (e) {
    check('3. re-auth with the still-valid JWT is barred', false, String(e));
  }
  agent2.close();

  // ── 4. device.enabled lifts the bar ────────────────────────────────────
  await emit('device.enabled', { agentId: 'relay-verify-agent-1', deviceName: 'Verify-PC', isEnabled: true });
  const agent3 = connect(mintJwt(AGENT_SUB));
  try {
    await waitEvent(agent3, 'auth-ok');
    check('4. device.enabled lifts the bar — re-auth succeeds', true);
  } catch (e) {
    check('4. device.enabled lifts the bar — re-auth succeeds', false, String(e));
  }
  agent3.close();

  // ── 5. Issuer/audience strictness (API parity) ──────────────────────────
  const badIss = connect(mintJwt('agent:relay-verify-agent-2', { iss: 'evil-issuer' }));
  try {
    await waitEvent(badIss, 'auth-error');
    check('5. wrong-issuer JWT rejected', true);
  } catch (e) {
    check('5. wrong-issuer JWT rejected', false, String(e));
  }
  badIss.close();

  const badAud = connect(mintJwt('agent:relay-verify-agent-3', { aud: 'someone-else' }));
  try {
    await waitEvent(badAud, 'auth-error');
    check('5b. wrong-audience JWT rejected', true);
  } catch (e) {
    check('5b. wrong-audience JWT rejected', false, String(e));
  }
  badAud.close();

  owner.close();
  console.log(failures === 0 ? '\nREALTIME RELAY VERIFICATION: ALL CHECKS PASSED' : `\nREALTIME RELAY VERIFICATION: ${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('[FATAL]', err);
  process.exit(1);
});
