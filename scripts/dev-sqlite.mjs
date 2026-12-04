#!/usr/bin/env node
/**
 * Local-sandbox development helper — NEVER used by CI, Vercel or production.
 *
 * Problem it solves: the canonical prisma/schema.prisma must declare
 * `provider = "postgresql"` (production Supabase + migration lock + all
 * historical migrations are PostgreSQL). Local sandbox development uses a
 * SQLite database. Editing the canonical schema's provider for local
 * convenience is how the 2026-12-04 production outage happened (f963026
 * shipped `provider = "sqlite"` to Vercel and every database-backed route
 * started failing with "the URL must start with the protocol `file:`").
 *
 * This script derives a LOCAL-ONLY SQLite copy of the schema instead:
 *
 *   bun run dev:schema:sqlite   → writes prisma/dev-local-sqlite.prisma
 *   bun run dev:generate        → regenerate the client from the sqlite copy
 *   bun run dev:push            → apply the sqlite copy to the local DB file
 *
 * prisma/dev-local-sqlite.prisma is gitignored. The canonical schema stays
 * PostgreSQL forever.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const canonical = join(root, 'prisma', 'schema.prisma');
const target = join(root, 'prisma', 'dev-local-sqlite.prisma');

const source = readFileSync(canonical, 'utf8');

if (!/provider\s*=\s*"postgresql"/.test(source)) {
  console.error(
    '[dev-sqlite] canonical schema.prisma does not declare provider "postgresql".\n' +
      'Refusing to derive a dev copy — fix the canonical schema first.\n' +
      'Production, CI and the migration lock all require PostgreSQL.',
  );
  process.exit(1);
}

const banner = `// ============================================================
// GENERATED LOCAL-DEV FILE — DO NOT EDIT, DO NOT COMMIT, DO NOT DEPLOY.
// Produced by scripts/dev-sqlite.mjs from prisma/schema.prisma.
// SQLite clone for sandbox-local development only.
// Regenerate with: bun run dev:schema:sqlite
// ============================================================
`;

const sqliteSchema = source.replace(
  /provider\s*=\s*"postgresql"/,
  'provider = "sqlite"',
);

mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, banner + sqliteSchema, 'utf8');
console.log(`[dev-sqlite] wrote ${target} (sqlite clone of canonical schema)`);
console.log('[dev-sqlite] next: bun run dev:generate && bun run dev:push');
if (!existsSync(join(root, '.gitignore'))) {
  console.warn('[dev-sqlite] no .gitignore found — add prisma/dev-local-sqlite.prisma manually!');
}
