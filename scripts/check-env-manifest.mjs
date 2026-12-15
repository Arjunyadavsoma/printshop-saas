#!/usr/bin/env bun
/**
 * scripts/check-env-manifest.mjs — DQ-019 CI gate.
 *
 * The audit found 77 env vars used in code while .env.example documented
 * 17 — the drift class that broke password-reset links. This gate diffs
 * BOTH directions:
 *
 *   1. Every env var the CODE reads (process.env.X and env('X') helper
 *      styles) must appear in .env.example (documented).
 *   2. Every var documented in .env.example should be in the manifest in
 *      src/lib/env-schema.ts (single source of truth for name/scope/
 *      required-ness).
 *
 * Allowed false-positive escapes: NODE_ENV (runtime-injected), vars the
 * scan can't statically prove (documented in KNOWN_SCAN_EXCEPTIONS), and
 * files under tests/fixtures.
 *
 * Usage: bun scripts/check-env-manifest.mjs [--fix]
 *   --fix: regenerate .env.example's documented section from the manifest
 *          (run after adding a var to ENV_MANIFEST).
 * Exit 0 = manifest clean; exit 1 = drift list printed.
 */
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const SRC_DIRS = ['src', 'packages', 'scripts', 'mini-services'];
const ENV_EXAMPLE = join(ROOT, '.env.example');
const ENV_SCHEMA = join(ROOT, 'src/lib/env-schema.ts');

/** Vars the static scan cannot see or that are runtime-injected. */
const KNOWN_SCAN_EXCEPTIONS = new Set(['NODE_ENV']);

/** Scan-able extensions (text source files only). */
const TEXT_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']);

function walk(dir, files = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return files;
  }
  for (const e of entries) {
    if (e === 'node_modules' || e === '.next' || e === 'dist' || e === 'build') continue;
    const p = join(dir, e);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      walk(p, files);
    } else if (TEXT_EXT.has(e.slice(e.lastIndexOf('.')))) {
      files.push(p);
    }
  }
  return files;
}

// ── 1. Collect every env var name the code reads ──
const usedInCode = new Set();
const usageSites = new Map();
for (const d of SRC_DIRS) {
  const files = walk(join(ROOT, d));
  for (const f of files) {
    // Self-exclusion: this script's own comments mention pattern shapes
    // ("process.env.X") — scanning itself produces false positives.
    if (relative(ROOT, f) === 'scripts/check-env-manifest.mjs') continue;
    const text = readFileSync(f, 'utf8');
    // process.env.X and process.env['X']
    for (const m of text.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) {
      usedInCode.add(m[1]);
      pushSite(m[1], relative(ROOT, f));
    }
    // env('X') helper style (container + adapters)
    for (const m of text.matchAll(/[\s(,=]env\(\s*['"]([A-Z][A-Z0-9_]{2,})['"]/g)) {
      usedInCode.add(m[1]);
      pushSite(m[1], relative(ROOT, f));
    }
  }
}
function pushSite(name, file) {
  if (!usageSites.has(name)) usageSites.set(name, new Set());
  usageSites.get(name).add(file);
}

// ── 2. Read .env.example's documented names ──
const envExampleRaw = readFileSync(ENV_EXAMPLE, 'utf8');
const documented = new Set();
for (const m of envExampleRaw.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)) {
  documented.add(m[1]);
}

// ── 3. Read the manifest names from env-schema.ts ──
const schemaRaw = readFileSync(ENV_SCHEMA, 'utf8');
const manifest = new Set();
for (const m of schemaRaw.matchAll(/name: '([A-Z][A-Z0-9_]*)'/g)) {
  manifest.add(m[1]);
}

// ── 4. Diff ──
const problems = [];

const undocumented = [...usedInCode]
  .filter((v) => !documented.has(v) && !KNOWN_SCAN_EXCEPTIONS.has(v))
  .sort();
if (undocumented.length > 0) {
  problems.push(
    `used in code but NOT documented in .env.example:\n  ${undocumented.join('\n  ')}`,
  );
}

const missingFromManifest = [...documented].filter((v) => !manifest.has(v)).sort();
if (missingFromManifest.length > 0) {
  problems.push(
    `documented in .env.example but NOT in src/lib/env-schema.ts ENV_MANIFEST:\n  ${missingFromManifest.join('\n  ')}`,
  );
}

const manifestButUnused = [...manifest]
  .filter((v) => !usedInCode.has(v) && !documented.has(v))
  .sort();
if (manifestButUnused.length > 0) {
  // Manifest entries should be either used in code or documented —
  // acceptable for future/planned vars, so report as info only.
  console.log(`ℹ manifest-only vars (documented intentionally): ${manifestButUnused.join(', ')}`);
}

if (process.argv.includes('--fix')) {
  // Regenerate .env.example from the manifest (header + generated body).
  const header = [
    '# ═══════════════════════════════════════════════════════════════════',
    '# PrintShop SaaS — Environment Variables (GENERATED from src/lib/env-schema.ts)',
    '# Regenerate: bun scripts/check-env-manifest.mjs --fix',
    '# Generate secrets with:',
    '#   openssl rand -hex 32          (for JWT secrets / pepper)',
    '#   openssl rand -base64 32       (for the payment encryption key)',
    '# ═══════════════════════════════════════════════════════════════════',
    '',
    '',
  ].join('\n');
  // Import the TS module through Bun's loader.
  const { manifestToEnvExample } = await import(join(ROOT, 'src/lib/env-schema.ts'));
  writeFileSync(ENV_EXAMPLE, header + manifestToEnvExample() + '\n');
  console.log(`✓ .env.example regenerated from ENV_MANIFEST (${manifest.size} vars).`);
  process.exit(0);
}

if (problems.length > 0) {
  console.error('✗ env manifest drift (DQ-019 gate):\n');
  for (const p of problems) console.error(p + '\n');
  console.error('Fix: add the missing vars to src/lib/env-schema.ts ENV_MANIFEST and run:');
  console.error('  bun scripts/check-env-manifest.mjs --fix');
  process.exit(1);
}

console.log(`✓ env manifest clean: ${usedInCode.size} vars used in code, ${documented.size} documented, ${manifest.size} in the manifest.`);
