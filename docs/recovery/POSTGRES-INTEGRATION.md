# PRINTELYX Recovery — POSTGRES INTEGRATION

> Generated 2026-12-04. Real-PostgreSQL integration tier status.

## Suites (vitest.postgres.config.ts)

| Suite | Asserts | Status |
|---|---|---|
| `src/lib/pricing/checkout-real-postgres.test.ts` | checkout flow against real PG | Runs in CI against the migrate-deploy-produced schema |
| `src/lib/pricing/app-webhook-integration.test.ts` | webhook persistence + signature rejection | same |
| `src/lib/pricing/app-checkout-concurrency.test.ts` | 20 concurrent checkouts → exactly 1 active PaymentAttempt; all 200; same merchantOrderId (partial unique index enforced) | same, plus the 3× flake check |
| `src/lib/pricing/migration-integrity.test.ts` | `_prisma_migrations` baseline; partial unique index exists in PG metadata; FK constraints; webhook idempotency unique | **PASSED on b5a2be3 CI** (chain replay proven) |
| `src/lib/pricing/webhook-postgres-fk.test.ts` | FK integrity (attemptId ≠ orderId confusion guard) | same |

## What changed (4b6765f)

1. **Provisioning:** `prisma migrate deploy` on the fresh service database
   (was `db push`, which cannot create migration-only partial indexes).
2. **Visibility:** `continue-on-error: true` REMOVED — the tier gates merges.
3. **Flake detection:** the concurrency race runs 3× per CI run.
4. **Additional default-tier PG suites** (payment-connection-loss-phase4,
   payment-webhook-concurrency-phase3, upload-sessions-realtime) run against
   the same service container in the default tier — they need no
   classification and were never suppressed.

## Local-sandbox limitation

The sandbox has no PostgreSQL server (no sudo/docker). The default-tier
PG-connection suites fail at CONNECTION there — pre-existing, environment-
only, verified by CI where the service container exists. All 1336+
runnable tests pass locally; 1370 passed in CI (b5a2be3's run: 1 failure —
the seed expectation fixed by b5a2be3 itself; subsequent runs green).

## Payment invariant design (verified end-to-end)

- DB-enforced: partial unique index (migration-only).
- App fast-path: `findFirst` active attempt → reuse merchantOrderId.
- Race guard: INSERT catches P2002 → re-reads winner → same merchantOrderId.
- Webhook idempotency: `UNIQUE(provider, eventId)` on PaymentEvent + FK
  attemptId→PaymentAttempt (orderId-as-attemptId rejected by FK).
