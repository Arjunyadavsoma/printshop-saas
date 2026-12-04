import { NextResponse } from 'next/server';

export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json({ ok: true, data }, init);
}

export function fail(error: string, status = 400, code?: string) {
  return NextResponse.json({ ok: false, error, ...(code ? { code } : {}) }, { status });
}

/** Map a thrown error to a console response. Errors carrying an explicit
 * `status` (e.g. requireConsoleShop's 404) are honored; Prisma P2025
 * (record not found) maps to 404; everything else is 500 with a generic
 * message in production paths (the full message is logged, not returned). */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    console.error('[console-api]', e);
    const err = e as Error & { status?: number; code?: string };
    if (err.status) {
      return fail(err.message || 'Request failed', err.status, err.code);
    }
    if ((e as { code?: string })?.code === 'P2025') {
      return fail('Resource not found', 404, 'NOT_FOUND');
    }
    if ((e as { code?: string })?.code === 'P2002') {
      return fail('Duplicate value rejected', 409, 'CONFLICT');
    }
    return fail(e instanceof Error ? e.message : 'Internal error', 500);
  }
}

export function parseSlabs(input: unknown): { minPages: number; perPagePaise: number }[] | null {
  if (!Array.isArray(input) || input.length === 0) return null;
  const slabs: { minPages: number; perPagePaise: number }[] = [];
  for (const s of input) {
    if (typeof s !== 'object' || s === null) return null;
    const { minPages, perPagePaise } = s as Record<string, unknown>;
    if (!Number.isInteger(minPages) || !Number.isInteger(perPagePaise)) return null;
    if ((minPages as number) < 1 || (perPagePaise as number) < 1) return null;
    slabs.push({ minPages: minPages as number, perPagePaise: perPagePaise as number });
  }
  slabs.sort((a, b) => a.minPages - b.minPages);
  for (let i = 1; i < slabs.length; i++) {
    if (slabs[i].minPages <= slabs[i - 1].minPages) return null;
  }
  return slabs;
}
