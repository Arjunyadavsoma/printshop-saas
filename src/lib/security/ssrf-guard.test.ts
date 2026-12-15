import { describe, expect, it, vi } from 'vitest';

/**
 * BE-016 tests — the SSRF guard for operator-supplied URLs.
 *
 * Original defect: the sticker route fetched the shopkeeper-pasted
 * `logoUrl` verbatim — http://169.254.169.254 (cloud metadata),
 * http://localhost, and private-range hosts were all reachable, with an
 * unbounded arrayBuffer() (memory DoS). The guard enforces https-only,
 * private-range DNS rejection, connection pinning, and a streaming size
 * cap. Acceptance (audit BE-016): logoUrl=http://169.254.169.254 and
 * http://localhost rejected; 50MB image rejected without OOM.
 */

// Mock the DNS layer so the rebind-shape test controls resolution.
const dnsMock = vi.hoisted(() => ({ __resolve: (_h: string) => Promise.resolve([{ address: '8.8.8.8', family: 4 }]) }));
vi.mock('node:dns/promises', () => ({
  lookup: (host: string, _opts: unknown) => dnsMock.__resolve(host),
}));

import {
  assertHttpsUrl,
  isPrivateAddress,
  resolvePublicHost,
  EXTERNAL_IMAGE_MAX_BYTES,
} from './ssrf-guard';

describe('assertHttpsUrl', () => {
  it('accepts a plain https URL', () => {
    const u = assertHttpsUrl('https://cdn.example.com/logo.png');
    expect(u.hostname).toBe('cdn.example.com');
  });

  it.each([
    'http://169.254.169.254/latest/meta-data', // metadata — not https
    'http://localhost:3000/logo.png',
    'file:///etc/passwd',
    'data:image/png;base64,AAAA',
    'ftp://example.com/logo.png',
    'not a url at all',
  ])('rejects %s', (bad) => {
    expect(() => assertHttpsUrl(bad)).toThrow();
  });

  it('rejects URLs carrying credentials', () => {
    expect(() => assertHttpsUrl('https://user:pass@example.com/logo.png')).toThrow(/credentials/i);
  });
});

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1', // loopback
    '10.0.0.5', // private-A
    '172.16.0.1', // private-B
    '172.31.255.255', // private-B upper
    '192.168.1.1', // private-C
    '169.254.169.254', // link-local + cloud metadata
    '100.64.0.1', // CGNAT
    '0.0.0.0',
    '224.0.0.1', // multicast
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1', // v6 link-local
    'fc00::1', // v6 unique-local
    'fd12::1',
    '::ffff:127.0.0.1', // v4-mapped loopback
  ])('flags %s as private/SSRF target', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '203.0.113.10',
    '2606:4700:4700::1111', // public v6
  ])('flags %s as public', (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe('resolvePublicHost', () => {
  it('rejects a literal private IP hostname outright', async () => {
    await expect(resolvePublicHost(new URL('https://192.168.1.10/logo.png'))).rejects.toThrow(
      /private address/i,
    );
  });

  it('rejects a hostname whose DNS records include a private address (rebind shape)', async () => {
    dnsMock.__resolve = async () => [
      { address: '8.8.8.8', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ];
    await expect(resolvePublicHost(new URL('https://evil.example.com/logo.png'))).rejects.toThrow(
      /private address/i,
    );
    dnsMock.__resolve = async () => [{ address: '8.8.8.8', family: 4 }];
  });

  it('accepts a hostname resolving only to public addresses', async () => {
    dnsMock.__resolve = async () => [{ address: '93.184.216.34', family: 4 }];
    await expect(
      resolvePublicHost(new URL('https://cdn.example.com/logo.png')),
    ).resolves.toBe('93.184.216.34');
    dnsMock.__resolve = async () => [{ address: '8.8.8.8', family: 4 }];
  });
});

describe('EXTERNAL_IMAGE_MAX_BYTES', () => {
  it('caps operator-supplied images at 2 MB', () => {
    expect(EXTERNAL_IMAGE_MAX_BYTES).toBe(2 * 1024 * 1024);
  });
});
