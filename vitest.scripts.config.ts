import { defineConfig } from 'vitest/config';

/**
 * Build-script test tier — run explicitly:
 *   bun x vitest run --config vitest.scripts.config.ts
 *
 * The default vitest.config.ts only includes packages/** and src/**, so
 * tests for the build-time script libraries (scripts/lib/*.test.mjs)
 * live in this tier. They are pure-logic / fake-client tests; no real
 * database is touched. (scripts/concurrency-harness.test.ts is NOT a
 * vitest suite — it is a standalone bun harness run directly — so it
 * is deliberately excluded here.)
 */
export default defineConfig({
  test: {
    include: ['scripts/lib/*.test.mjs'],
    environment: 'node',
  },
});
