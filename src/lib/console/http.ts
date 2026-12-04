import { NextResponse } from 'next/server';

export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json({ ok: true, data }, init);
}

export function fail(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    console.error('[console-api]', e);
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
