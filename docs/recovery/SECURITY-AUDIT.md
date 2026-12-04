# PRINTELYX Recovery — SECURITY-AUDIT

> Scope: shopkeeper console API authorization (Phase 2), seed safety (Phase 3),
> dev-route exposure, device/command authentication (Phase 7 verification),
> cross-tenant isolation. Generated 2026-12-04.

## 1. Shopkeeper console API (18 routes) — WAS P0, NOW ENFORCED

**Before (commit f963026, deployed to production):** every `/api/console/*`
route resolved the fixed demo-shop slug `printelyx-studio` with NO caller
authentication. Reads exposed shop data; mutations (confirm payment, cancel
orders, retry jobs, disable devices, rewrite pricing, change settings,
issue device commands) were open to anyone.

**After (commit 0ea63f8, deployed):** every route is `export const METHOD =
withConsoleAuth(...)`:

| Control | Implementation |
|---|---|
| Authentication | Bearer JWT verified server-side by `container.auth.verifyAccessToken` (HS256, iss/aud pinned to `printshop-saas`) — the same signed-session stack as `/api/v1/shops/me/*` |
| User resolution | `repos.users.findById(claims.sub)` — a token for a deleted user is 401 |
| Stale-token defense | JWT `shopId` must equal the user's CURRENT membership — 401 on mismatch (reassignment revokes old tokens' scope) |
| Shop scope | Derived from verified membership ONLY; client-provided shop identifiers are never read |
| Required scope | Shop-less accounts (global admins) get 403 — there is no cross-shop console |
| Role tiers | staff(1) < operator(2) < owner(3): staff = read + notifications + own profile; operator += orders/jobs/printers/devices actions; owner += pricing PUT + settings PATCH (financial configuration) |
| Cross-tenant resources | `findFirst({ where: { id, shopId: principal.shopId } })` — a cross-shop ID is 404, indistinguishable from missing (no existence oracle) |
| Rate limits | Per-user, per-path: 240/min reads, 60/min mutations, 30/min financial config; 429 with code |
| Audit | Every mutation writes an AuditLog row with the AUTHENTICATED actor (`principal.userId`) — the demo-owner placeholder is gone |
| Inventory guard | `route-inventory.test.ts` walks every console route file and fails CI if any exported handler is not `withConsoleAuth`-wrapped, or references the fixed demo slug — newly added routes cannot silently skip authorization |

**Verification:** 34 tests (guard behavior ×13, inventory ×~21) passing;
production `/api/console/bootstrap` without a token returns 401. The console
frontend authenticates through the platform login (`/api/v1/auth/login`) with
single-flight refresh rotation handling.

## 2. Demo-seed destructiveness — WAS P1, NOW CONTAINED

`prisma/console-seed.ts` ran `customerAccount.deleteMany({})` — a global wipe
of customer identities. Now: hard production refusal (NODE_ENV=production →
exit 1), hard remote-URL refusal (only localhost/127.0.0.1/[::1]/file: pass,
unless `DEMO_SEED_ALLOW_REMOTE=1` for deliberate disposable runs), and
cleanup scoped to the reserved non-routable domain `@demo.printelyx.local`
(unconditional — independent of the demo shop's existence). Demo users keep
non-parseable password hashes (`seed-disabled-no-login`) so they can never
authenticate. Same guards on `prisma/seed.ts`. 7 regression tests pin all of
this, running in both the sandbox (SQLite throwaway copy) and CI (Postgres).

## 3. Dev routes — fail-closed, verified

`/api/v1/dev/seed`, `/api/v1/dev/orders/:id/mark-paid`, `/api/v1/dev/qr`,
`/api/v1/payments/dev/*/simulate` are all gated by `requireDev()`, which
returns 404 UNLESS `NODE_ENV === 'development'` (fail-closed — the earlier
`!== 'production'` fail-open variant was already fixed). No exploitation
path found; no change required.

## 4. Device authentication + command protocol (Phase 7) — verified

- Device tokens are stored server-side ONLY as versioned HMAC hashes
  (`DEVICE_TOKEN_PEPPER`); lookup is hash-first — no plaintext anywhere.
- `withDeviceAuth`: disabled devices → 403 DEVICE_DISABLED; unknown tokens →
  401 without distinguishing deleted/rotated/pepper-changed (no oracle).
- Rotation: 10-minute previous-token grace window restricted to a read-only
  + recovery allowlist (heartbeat, pending jobs/commands GET, sync pull,
  rotation retry) — a leaked previous token cannot mutate state.
- Per-agent rate limiting (150/min default), keyed per agent per path.
- Command delivery (`/api/v1/companion/commands`): agent-scoped queries
  (cross-device commandId → 404); expired commands flipped to `expired` and
  never returned; terminal-state reports idempotent-absorbed on identical
  status, 409 on conflicting status (no resurrection of closed lifecycles);
  `outcome_unknown`/`rejected` terminal and never auto-retried.
- Command creation from the console: fixed allowlist
  (refresh_printers/diagnostics/pause/resume/set_default_printer), 10-minute
  expiry, idempotency key, audited actor.

## 5. Cross-tenant isolation — existing suite verified

The pre-existing `cross-tenant-tests.test.ts` / `product-tenant-isolation.test.ts`
suites (Shop A vs Shop B owners, orders, devices, customers, pricing, staff)
pass in CI (1370 tests green on b5a2be3's run apart from the fixed seed
expectation). The console now enforces the same model.

## 6. Secrets hygiene

No credentials, tokens or peppers were committed; tokens are never logged
(SaaS `logRequest` redacts; PrintEXE Serilog `DeviceTokenRedactor` enricher
wired). The GitHub PAT used for pushes was provided by the owner in-session
and is not stored in any file — flagged for rotation after the session.
