/**
 * SSRF guard for shopkeeper-supplied external URLs (BE-016 fix).
 *
 * The sticker/logo fetch previously accepted ANY url — including
 * http://169.254.169.254 (cloud metadata), http://localhost, and
 * private-range hosts — letting a shopkeeper probe internal/LAN
 * endpoints from the server, with an unbounded arrayBuffer() on top
 * (memory DoS via a 50 MB "image").
 *
 * This module centralises the defence for any server-side fetch of an
 * operator-supplied URL:
 *   1. https ONLY (no http:, no file:, no data:, no exotic schemes);
 *   2. DNS-resolve the hostname and reject loopback / private /
 *      link-local / unique-local / reserved / multicast addresses — the
 *      resolution check defeats DNS-rebinding tricks that return a
 *      public name on the first lookup and 127.0.0.1 on the fetch;
 *   3. re-resolve immediately before the fetch and connect to the SAME
 *      validated IP (the fetch never re-consults DNS);
 *   4. cap the response size while STREAMING (no unbounded arrayBuffer
 *      into memory — a 50 MB image aborts mid-body instead of OOM-ing
 *      the serverless instance).
 */

import { lookup } from 'node:dns/promises';
import { setDefaultResultOrder } from 'node:dns';
import { request as httpsRequest } from 'node:https';

// Prefer IPv4 resolution (matches the build tooling posture; also dodges
// IPv6-only oddities). Harmless for genuinely dual-stack public hosts.
try { setDefaultResultOrder('ipv4first'); } catch { /* older runtimes */ }

/** Max bytes we will ever buffer for an operator-supplied image. */
export const EXTERNAL_IMAGE_MAX_BYTES = 2 * 1024 * 1024; // 2 MB

/** Parse + validate scheme; throws Error with a safe message otherwise. */
export function assertHttpsUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new Error('logo URL is not a valid absolute URL');
  }
  if (url.protocol !== 'https:') {
    throw new Error('logo URL must use https');
  }
  if (url.username || url.password) {
    throw new Error('logo URL must not carry credentials');
  }
  return url;
}

/** True when the IP is NOT publicly routable (SSRF target). */
export function isPrivateAddress(ip: string): boolean {
  // IPv4 ranges: loopback, private, link-local, reserved, multicast.
  const v4 = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 127 || a === 10 || a === 0) return true; // loopback, private-A, this-network
    if (a === 172 && b >= 16 && b <= 31) return true; // private-B
    if (a === 192 && b === 168) return true; // private-C
    if (a === 169 && b === 254) return true; // link-local incl. cloud metadata
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast + reserved + broadcast
    return false;
  }
  // IPv6: loopback, link-local (fe80::/10), unique-local (fc00::/7),
  // unspecified, v4-mapped (the v4 half is checked separately below but the
  // mapped form itself is never a legit public address to fetch).
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::' || lower === '::ffff:127.0.0.1') return true;
  if (/^f[cd][0-9a-f]{2}:/.test(lower)) return true; // fc00::/7 unique-local
  if (/^fe[89ab][0-9a-f]:/.test(lower)) return true; // fe80::/10 link-local
  // ::ffff:0:0/96 — IPv4-mapped; extract the v4 part and re-check.
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateAddress(mapped[1]);
  return false;
}

/** Resolve + validate the hostname; returns the SAFE resolved IP. */
export async function resolvePublicHost(url: URL): Promise<string> {
  // Literal IPs skip DNS but still go through the private-range gate.
  const host = url.hostname.replace(/^\[|\]$/g, ''); // strip v6 brackets
  const literal = /^[\d.]+$/.test(host) || host.includes(':');
  if (literal) {
    if (isPrivateAddress(host)) throw new Error('logo host is a private address');
    return host;
  }
  const records = await lookup(host, { all: true });
  if (records.length === 0) throw new Error('logo host does not resolve');
  // EVERY resolved record must be public — a host that resolves to both a
  // public and a loopback address is exactly the rebind pattern.
  for (const r of records) {
    if (isPrivateAddress(r.address)) {
      throw new Error('logo host resolves to a private address');
    }
  }
  return records[0].address;
}

/**
 * Fetch an operator-supplied image with ALL the SSRF guards applied:
 * https-only, DNS-resolved + private-range-checked, connection PINNED to
 * the validated IP (TLS SNI/verification still against the original
 * hostname), redirects refused, and a streaming size cap.
 *
 * Returns the bytes (bounded) and content type, or null for any
 * non-fatal rejection (mirrors the sticker route's "no logo, render
 * text-only" contract).
 */
export async function fetchExternalImageBounded(
  rawUrl: string,
  opts: { timeoutMs?: number; maxBytes?: number; allowedContentTypes?: RegExp[] } = {},
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const timeoutMs = opts.timeoutMs ?? 4000;
  const maxBytes = opts.maxBytes ?? EXTERNAL_IMAGE_MAX_BYTES;
  const allowedCTs =
    opts.allowedContentTypes ?? [/^image\/png\b/i, /^image\/jpeg\b/i, /^image\/jpg\b/i];
  let url: URL;
  let ip: string;
  try {
    url = assertHttpsUrl(rawUrl);
    ip = await resolvePublicHost(url);
  } catch {
    return null;
  }

  // Connect to the VALIDATED IP (host pinning — a DNS rebinding between
  // the validation lookup and the connection is impossible: this socket
  // opens against the checked address). servername + Host header keep TLS
  // verification and virtual hosting against the ORIGINAL hostname.
  return await new Promise<{ bytes: Uint8Array; contentType: string } | null>((resolve) => {
    let settled = false;
    const finish = (v: { bytes: Uint8Array; contentType: string } | null) => {
      if (!settled) { settled = true; resolve(v); }
    };
    try {
      const isV6 = ip.includes(':');
      const req = httpsRequest({
        method: 'GET',
        host: isV6 ? ip.replace(/^\[|\]$/g, '') : ip,
        port: 443,
        path: `${url.pathname}${url.search}`,
        servername: url.hostname, // SNI + certificate verification target
        headers: { host: url.hostname, accept: 'image/png, image/jpeg' },
        timeout: timeoutMs,
        // No redirect following: a bounce to a private host is refused
        // (fetch-style auto-redirect would silently re-resolve).
      });
      req.on('timeout', () => { req.destroy(); finish(null); });
      req.on('error', () => finish(null));
      req.on('response', (res) => {
        try {
          if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) {
            res.resume(); // drain
            finish(null);
            return;
          }
          const ct = (res.headers['content-type'] ?? '').toString().toLowerCase();
          if (!allowedCTs.some((re) => re.test(ct))) {
            res.resume();
            finish(null);
            return;
          }
          const declared = Number((res.headers['content-length'] ?? '0').toString());
          if (Number.isFinite(declared) && declared > maxBytes) {
            res.resume();
            finish(null);
            return;
          }
          const chunks: Buffer[] = [];
          let received = 0;
          res.on('data', (chunk: Buffer) => {
            received += chunk.byteLength;
            if (received > maxBytes) {
              res.destroy(); // hard stop — never buffer past the cap
              finish(null);
              return;
            }
            chunks.push(chunk);
          });
          res.on('error', () => finish(null));
          res.on('end', () => {
            if (received === 0) { finish(null); return; }
            finish({ bytes: new Uint8Array(Buffer.concat(chunks)), contentType: ct });
          });
        } catch {
          try { res.destroy(); } catch { /* already gone */ }
          finish(null);
        }
      });
      req.end();
    } catch {
      finish(null);
    }
  });
}
