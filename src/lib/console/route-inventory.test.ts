import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Console route inventory + authorization coverage test (Phase 2).
 *
 * Walks EVERY route file under src/app/api/console and asserts that every
 * exported HTTP handler is wrapped with `withConsoleAuth`. This is the
 * guard rail the mission requires: "Add automated route-inventory coverage
 * so newly added console routes cannot silently omit authorization."
 *
 * If someone adds a new console route with a bare `export async function
 * GET(...)` handler, this test fails with the offending file + method.
 */

const CONSOLE_ROOT = join(process.cwd(), 'src', 'app', 'api', 'console');
const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

function walkRouteFiles(dir: string): string[] {
  const out: string[] = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walkRouteFiles(full));
    } else if (entry === 'route.ts' || entry === 'route.tsx') {
      out.push(full);
    }
  }
  return out;
}

describe('Console API route inventory — authorization coverage', () => {
  const routeFiles = walkRouteFiles(CONSOLE_ROOT);

  it('finds the console route files (inventory sanity — 18 routes)', () => {
    // If this count changes, the new route MUST also be wrapped in
    // withConsoleAuth — update the expected count consciously.
    expect(routeFiles.length).toBeGreaterThanOrEqual(18);
  });

  it.each(routeFiles.map((f) => [relative(process.cwd(), f), f] as const))(
    '%s — every exported handler is wrapped in withConsoleAuth',
    (_rel, file) => {
      const source = readFileSync(file, 'utf8');

      // The file must import the guard.
      expect(source, `${file} must import withConsoleAuth`).toMatch(
        /import\s*\{[^}]*withConsoleAuth[^}]*\}\s*from\s*'@\/lib\/console\/guard'/,
      );

      // Every exported HTTP method must be `export const <METHOD> = withConsoleAuth(...)`
      for (const method of HTTP_METHODS) {
        // Bare function export — the OLD vulnerable pattern.
        const bareFn = new RegExp(`export\\s+async\\s+function\\s+${method}\\s*\\(`);
        expect(
          source.match(bareFn),
          `${file} exports ${method} as a bare async function — it bypasses withConsoleAuth. Wrap it: export const ${method} = withConsoleAuth(...)`,
        ).toBeNull();

        // If the method is exported as a const, it MUST be withConsoleAuth-wrapped.
        const isExported = new RegExp(`export\\s+const\\s+${method}\\b`).test(source);
        if (isExported) {
          const wrapped = new RegExp(`export\\s+const\\s+${method}\\s*=\\s*withConsoleAuth`).test(source);
          expect(
            wrapped,
            `${file} exports ${method} without withConsoleAuth wrapping`,
          ).toBe(true);
        }
      }

      // At least one method must actually be exported (a route file with no
      // handlers is dead code or a mistake).
      const hasAny = HTTP_METHODS.some((m) =>
        new RegExp(`export\\s+const\\s+${m}\\s*=\\s*withConsoleAuth`).test(source),
      );
      expect(hasAny, `${file} exports no withConsoleAuth-wrapped handlers`).toBe(true);
    },
  );

  it('no console route resolves a shop by fixed slug (demo-shop hole is closed)', () => {
    for (const file of routeFiles) {
      const source = readFileSync(file, 'utf8');
      expect(
        source.includes('CONSOLE_SHOP_SLUG') || source.includes("slug: 'printelyx-studio'"),
        `${file} references the fixed demo-shop slug — routes must derive scope from the authenticated principal`,
      ).toBe(false);
    }
  });

  it('the guard module still exists and exports the contract', async () => {
    const guard = await import('@/lib/console/guard');
    expect(typeof guard.withConsoleAuth).toBe('function');
    expect(typeof guard.requireConsoleShop).toBe('function');
    expect(guard.TIER_STAFF).toBeLessThan(guard.TIER_OPERATOR);
    expect(guard.TIER_OPERATOR).toBeLessThan(guard.TIER_OWNER);
  });
});
