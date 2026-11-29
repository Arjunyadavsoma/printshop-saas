/**
 * Realtime mini-service — the WebSocket relay for the shop dashboard + customer
 * order tracking.
 *
 * Runs on TWO ports in one process:
 *  - 3003: socket.io server (path '/'), for browser dashboards (via Caddy
 *    `/?XTransformPort=3003`) and PrintEXE agents. Two auth flows:
 *      • `auth` event with a shop access JWT (HS256, verified with
 *        JWT_ACCESS_SECRET — signature + exp + type + iss + aud, the SAME
 *        strictness as the HTTP API) → joins room `shop:<shopId>`.
 *      • `auth:order` event with a 128-bit order token (P8.5) → joins room
 *        `order:<token>` for customer tracking events.
 *  - 3004: plain HTTP `POST /emit` relay, for the Next.js RealtimeAdapter to
 *    push events server-to-server (bypasses Caddy; authenticated with
 *    REALTIME_EMIT_SECRET). Broadcasts to the shop OR order rooms.
 *
 * Phase 2 (integration program) — server-side revocation enforcement: when
 * the API emits agent.revoked / device.revoked / device.disabled, the relay
 * (a) records the agent subject in a revocation list so its still-valid JWT
 * cannot re-auth, and (b) DISCONNECTS the agent's sockets from the shop room
 * (`device.kicked` is emitted first so a well-behaved client can log why).
 * `device.enabled` lifts the bar so a re-enabled device can rejoin.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Server, type Socket } from 'socket.io';
import {
  AgentRevocationList,
  agentSubFromEvent,
  verifyRelayJwt,
} from '../../src/lib/realtime/relay-auth';

const PORT_WS = 3003;
const PORT_EMIT = 3004;
const JWT_SECRET = process.env.JWT_ACCESS_SECRET ?? 'dev-access-secret-change-me';
const EMIT_SECRET = process.env.REALTIME_EMIT_SECRET ?? 'dev-emit-secret';
const MAX_EMIT_BODY = 64 * 1024; // 64 KB — events are small payloads

// Fail-fast in production if the secrets are still the dev defaults.
if (process.env.NODE_ENV === 'production') {
  const DEV = new Set(['dev-access-secret-change-me', 'dev-emit-secret']);
  if (!process.env.JWT_ACCESS_SECRET || DEV.has(process.env.JWT_ACCESS_SECRET)) {
    console.error('FATAL: JWT_ACCESS_SECRET is missing or still the dev default.');
    process.exit(1);
  }
  if (!process.env.REALTIME_EMIT_SECRET || DEV.has(process.env.REALTIME_EMIT_SECRET)) {
    console.error('FATAL: REALTIME_EMIT_SECRET is missing or still the dev default.');
    process.exit(1);
  }
}

/** Timing-safe comparison that handles unequal-length inputs (doesn't throw). */
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/** Agent subjects (`agent:<uuid>`) barred from (re)authenticating until
 *  reinstated via `device.enabled` (or the entry lapses — see relay-auth.ts). */
const revocations = new AgentRevocationList();

// --- socket.io server (browser dashboards) ---
// CORS: restrict to configured origins in production; allow all in dev.
const CORS_ORIGINS = process.env.CORS_ALLOWED_ORIGINS
  ? process.env.CORS_ALLOWED_ORIGINS.split(',').map((s) => s.trim())
  : '*'; // dev default
const wsHttp = createServer();
const io = new Server(wsHttp, {
  path: '/',
  cors: { origin: CORS_ORIGINS, methods: ['GET', 'POST'] },
  pingTimeout: 60000,
  pingInterval: 25000,
});

io.on('connection', (socket: Socket) => {
  // The client must send its JWT before any events are accepted.
  socket.on('auth', (data: { token?: string }) => {
    const token = data?.token;
    if (!token) {
      socket.emit('auth-error', { message: 'missing token' });
      socket.disconnect(true);
      return;
    }
    const claims = verifyRelayJwt(token, JWT_SECRET);
    if (!claims) {
      socket.emit('auth-error', { message: 'invalid or expired token' });
      socket.disconnect(true);
      return;
    }
    if (revocations.isRevoked(claims.sub)) {
      socket.emit('auth-error', { message: 'device revoked or disabled' });
      socket.disconnect(true);
      return;
    }
    socket.data.claims = claims;
    socket.join(`shop:${claims.shopId}`);
    socket.emit('auth-ok', { shopId: claims.shopId, role: claims.role });
  });

  // ── Customer order tracking (P8.5) ───────────────────────────────────────
  // A customer visiting /o/[token] connects with the 128-bit order token —
  // the token IS the credential (no separate auth). The server joins the
  // socket to room `order:<token>` so the API can broadcast status + task
  // updates to it via the /emit relay.
  //
  // Token shape: 32+ hex chars (128-bit minimum). We validate the format
  // (not the existence) — joining a room requires knowing the token, which
  // is itself the unguessable credential. A malformed token is rejected so
  // a buggy client doesn't accidentally join an arbitrary-name room.
  socket.on('auth:order', (data: { orderToken?: string }) => {
    const orderToken = data?.orderToken;
    if (!orderToken || !/^[a-f0-9]{32,128}$/i.test(orderToken)) {
      socket.emit('auth-error', { message: 'invalid order token' });
      socket.disconnect(true);
      return;
    }
    socket.data.orderToken = orderToken;
    socket.join(`order:${orderToken}`);
    socket.emit('auth-ok', { orderToken });
  });

  // Application-level heartbeat. The socket.io engine already exchanges
  // ping/pong frames automatically (pingInterval: 25s, pingTimeout: 60s),
  // but the customer client ALSO sends a `ping` event every 25s so it can
  // detect a half-open connection from its side without waiting for the
  // engine timeout. We ack so the client can measure RTT.
  socket.on('ping', () => {
    socket.emit('pong', { t: Date.now() });
  });

  socket.on('disconnect', () => {
    /* rooms auto-cleaned */
  });
});

// --- HTTP /emit relay (Next.js RealtimeAdapter → dashboard rooms) ---
const emitHttp = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  if (req.method !== 'POST' || !req.url?.startsWith('/emit')) {
    res.writeHead(404).end('not found');
    return;
  }
  const secret = req.headers['x-emit-secret'];
  if (typeof secret !== 'string' || !safeEqual(secret, EMIT_SECRET)) {
    res.writeHead(401).end('unauthorized');
    return;
  }
  // Bounded body read (prevents memory exhaustion).
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const c of req) {
      total += c.length;
      if (total > MAX_EMIT_BODY) { res.writeHead(413).end('body too large'); return; }
      chunks.push(c as Buffer);
    }
  } catch {
    res.writeHead(400).end('read error');
    return;
  }
  let body: { channel?: string; event?: string; payload?: unknown };
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    res.writeHead(400).end('invalid json');
    return;
  }
  if (!body.channel || !body.event || typeof body.channel !== 'string' || typeof body.event !== 'string') {
    res.writeHead(400).end('missing channel/event');
    return;
  }
  // Only allow shop-channel + order-channel broadcasts (prevents spoofing
  // system/internal rooms). `order:` rooms are customer-facing tracking
  // rooms (P8.5) — the order token is the credential, so anyone who can
  // name the room already has read access to that order's state.
  if (!body.channel.startsWith('shop:') && !body.channel.startsWith('order:')) {
    res.writeHead(403).end('channel not allowed');
    return;
  }
  try {
    io.to(body.channel).emit(body.event, body.payload ?? null);

    // ── Phase 2 (integration program): server-side revocation enforcement.
    // agent.revoked / device.revoked / device.disabled → bar the agent from
    // re-authenticating (its still-valid JWT must not outlive revocation) and
    // kick its live sockets out of the shop room. device.enabled → lift the
    // bar so the re-enabled device can rejoin.
    const kickSub = agentSubFromEvent(body.event, body.payload);
    if (kickSub) {
      revocations.revoke(kickSub);
      try {
        const roomSockets = await io.in(body.channel).fetchSockets();
        for (const s of roomSockets) {
          const sub = (s.data?.claims as { sub?: string } | undefined)?.sub;
          if (sub === kickSub) {
            s.emit('device.kicked', { reason: body.event });
            s.disconnect(true);
          }
        }
      } catch {
        /* kick is best-effort — the broadcast above already went out */
      }
    }
    const reinstateSub = agentSubFromEvent(body.event, body.payload, 'reinstate');
    if (reinstateSub) {
      revocations.lift(reinstateSub);
    }

    res.writeHead(200).end('ok');
  } catch {
    res.writeHead(500).end('emit error');
  }
});

wsHttp.listen(PORT_WS, () => console.log(`[realtime] socket.io on :${PORT_WS}`));
emitHttp.listen(PORT_EMIT, () => console.log(`[realtime] /emit relay on :${PORT_EMIT}`));

process.on('SIGTERM', () => { wsHttp.close(); emitHttp.close(); process.exit(0); });
process.on('SIGINT', () => { wsHttp.close(); emitHttp.close(); process.exit(0); });
