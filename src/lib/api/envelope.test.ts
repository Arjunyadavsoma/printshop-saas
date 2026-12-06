import { describe, expect, it } from 'vitest';
import { ok, withPublicCache } from './envelope';

describe('withPublicCache', () => {
  it('sets an edge-cacheable Cache-Control on a success response', () => {
    const res = withPublicCache(ok({ shops: [] }));
    expect(res.headers.get('Cache-Control')).toBe(
      'public, max-age=0, s-maxage=60, stale-while-revalidate=300',
    );
  });

  it('keeps the envelope body and status untouched', async () => {
    const res = withPublicCache(ok({ shops: [] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { shops: [] } });
  });

  it('accepts custom lifetimes', () => {
    const res = withPublicCache(ok({}), 120, 600);
    expect(res.headers.get('Cache-Control')).toBe(
      'public, max-age=0, s-maxage=120, stale-while-revalidate=600',
    );
  });
});
