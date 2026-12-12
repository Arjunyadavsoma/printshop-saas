# Printelyx — API Contracts

**Repository:** `Arjunyadavsoma/printshop-saas` · **Audited HEAD:** `ba30b6c` (clean tree) · **Date:** 2026-12-12
**Method:** read-only. Route counts verified against the Phase 0 inventory (205 route files / 230 handlers — `docs/audit/COMPLETE-PAGE-INVENTORY.md` §1) with spot re-verification of guard wiring and envelope shape. No source code modified.

---

## 1. Surface & versioning

- **Versioned family:** `src/app/api/v1/**` (the overwhelming majority; consumed by web, RN apps via `API_PREFIX='/api/v1'`, desktop agent endpoints).
- **Unversioned escape hatch:** `/api/shops*` public discovery (`/api/shops`, `/api/shops/nearby`) — two versioning regimes coexist by history. The RN core models this explicitly (`PUBLIC_API='/api'`, `mobile-apps/packages/core/src/config.ts:19-22`).
- **Version negotiation: NOT IMPLEMENTED in code.** `docs/RELEASE_COMPATIBILITY.md:49-59` specifies `X-PrintShop-Companion-Version` on every request, `X-PrintShop-API-Warning` soft warnings and `426 VERSION_UNSUPPORTED` hard blocks; `docs/integration/PRINTEXE_COMPATIBILITY_MATRIX.md:214` marks `MIN_DESKTOP_VERSION` as planned. Grep of `src/` finds **zero references** to any of these. `/api/v1/health` returns only `{status, provider, ts}` — the documented `schemaVersion`/`apiVersion` fields are not implemented (`src/app/api/v1/health/route.ts`).
- What DOES exist:
  - Machine-readable companion contract: `src/lib/contracts/companion.ts` (CONTRACT_VERSION '1.3') + generated `docs/integration/companion-v1.schema.json` + CI drift test (`companion.contract.test.ts`) — the strongest versioning artifact in the repo, but covers only the companion surface.
  - Additive-only discipline in practice: v1.2 task fields are optional/null-tolerant (`Models/PendingJob.cs:29-41`); `/status` accepts v2 fields optionally and "old clients keep working" (`status/route.ts` schema comments).

## 2. Response envelope (uniform, all clients)

`{ success: true, data: … }` / `{ success: false, error: { code, message } }` — unwrapped by the web fetch layer, the RN `api-client.ts:78-163` and the desktop's `ApiClient` (System.Text.Json ignores unknown fields; missing fields fall back to C# defaults — see §5 risk).

## 3. Guard families (authorization per surface)

| Guard | File | Used by |
|---|---|---|
| `withAuth(roles)` | `src/lib/api/with-auth.ts:123-203` | shopkeeper JWT routes; verifies JWT (iss/aud/exp/type, constant-time signature), **DB user reload**, stale-token shopId rejection, fresh role, admin Bearer fallback |
| `withDeviceAuth` | `with-auth.ts:271-369` | agent endpoints; hashed device token (v2 HMAC + pepper), disabled-device 403, rotation grace read-only allowlist, per-agent rate limit |
| `withAdminGate` / `withAdminPermission` | `src/lib/admin/permissions.ts:354-497` | admin API; JWT or DB-backed session cookie, permission registry (fail-closed parsing), optional step-up |
| `withOrderAccess` | `src/lib/api/with-order-access.ts:97` | customer token routes (`/orders/:id/*`); constant-time compare |
| `withConsoleAuth` | `src/lib/console/guard.ts` | console API family |
| `withRateLimit` | `src/lib/api/rate-limit.ts` | public + sensitive routes (fails OPEN on cache errors — Phase 0 P2-1) |
| Edge middleware | `src/middleware.ts:51-72` | `/admin/*` pages (HMAC cookie); `/dev/*` fail-closed |

**Verified exceptions:** `shops/me/jobs` + `jobs/[jobId]/resolve` bypass `withAuth` (inline JWT verify — SECURITY-REVIEW §2); `gmail/callback` is unauthenticated by design (OAuth) but trusts state shopId (SECURITY-REVIEW §3b).

## 4. Per-client consumption matrix

| Client | Transport | Base URL | Auth | Error handling |
|---|---|---|---|---|
| Web /shop /admin | same-origin fetch | relative paths only (cleanest) | localStorage JWT + refresh-once | surfaced + 401 redirect; offline queue for idempotent-safe mutations only (`X-Idempotency-Key`, `src/lib/customer/offline-queue.ts:1-90`) |
| Consumer RN | `@printelyx/core` api-client | `config.ts:14-16` (prod; `extra.apiBaseUrl` in app.config.ts is dead config) | SecureStore session + single-flight refresh, replay once | `useApi` sets error → `<ErrorView onRetry>`; mutations surfaced via Alert; **no offline queue / no order-restore** (dangling unpaid orders on mid-flow failure — `PrintStudioScreen.tsx:64-124`) |
| Shopkeeper RN | same core | same | same (separate `/auth/login` identity) | same |
| Capacitor wrapper | loads the web app | `PRINTSHOP_WEB_URL ?? https://printelyx.cc.cd` (`capacitor.config.ts:27`) | web auth-context via Preferences bridge | web's, plus bridge fallbacks; **refresh persistence bug** (`auth-context.tsx:222-223` writes rotated tokens to localStorage unconditionally inside the WebView → next cold boot reads the consumed refresh token from Preferences → forced re-login) |
| PrintEXE (WPF) | `ApiClient` (User-Agent `PrintelyxCompanion/1.0.0`, heartbeat carries `version`) | default `https://printelyx.cc.cd` (`ApiClient.cs:73`), user-overridable `config.json` — the only runtime-configurable client | long-lived device token (DPAPI at rest), no refresh by design | catch → log → false/empty; user-visible signal only via heartbeat online/offline; **most silently-tolerant client** (`ApiClient.cs:140-144, 213-217`) |

## 5. Contract-change impact analysis (who breaks if the server changes)

- **Remove a field:**
  - Web/Capacitor: optional chaining renders blanks (degraded UI, no crash); Capacitor loads the live site, so site and APK effectively never drift.
  - RN: `types.ts` mirrors shapes without runtime validation — removed field renders `undefined`/`NaN ₹` (`formatINR(f.pricePaise)` on `TrackOrderScreen.tsx:77`); frozen APKs break silently with no telemetry.
  - Desktop: System.Text.Json falls back to C# defaults — a missing `downloadUrl` becomes `""` → download fails → job reported `failed` (`JobOrchestrator.cs:185-189` + `PendingJob.cs:16`): **degrades to a false 'failed' print rather than crashing — the riskiest silent failure mode of the three.**
- **Add a field:** safe everywhere (web optional-chaining; RN types opt-in; desktop ignores unknown JSON). Verified additive practice (§1).
- **Change an enum value:** server-side state machines reject illegal transitions with 409 — old agents see errors, not corruption.

## 6. Endpoint inventory by guard (route files, not exhaustive handler list)

- **Public (rate-limited):** `/api/v1/s/[slug]/**` (shop page, uploads init/chunk/status/complete, quote, specs, orders place), `/api/v1/o/[token]/**` (tracking/timeline/cancel/payment/reorder), `/api/v1/o/lookup`, `/api/v1/auth/customer/**`, `/api/v1/auth/{register,login,refresh,forgot,reset}` + OTP, `/api/shops*`, `/api/v1/support/tickets`, `/api/v1/downloads/**`, `/api/v1/health`, `/api/v1/ready`.
- **Owner/staff (`withAuth`):** `/api/v1/shops/me/**` (profile, orders lifecycle, files, printers, devices + commands, pricing, payment-credentials, gmail, analytics, jobs (the 2 exceptions), queue actions, employees, notifications).
- **Device (`withDeviceAuth`):** `/api/v1/agents/**` (heartbeat, me, token exchange, jobs pending/claim/status/received, config/ack), `/api/v1/companion/**` (pair, commands, shop-snapshot, sync push).
- **Customer (`withOrderAccess` / customer JWT):** `/api/v1/orders/:id/**`, `/api/v1/customer/**`.
- **Admin (`withAdminGate`):** `/api/v1/admin/**` (orders, shops, users (read-only), payments, refunds?, platform-settings, support, audit), `/api/console/**` (legacy manual-validation family — Phase 0 P2-3).
- **Cron (bearer `CRON_SECRET`):** `/api/v1/cron/{reconcile-payments, cleanup, cleanup-uploads}`.

Full per-route table with methods and state: `docs/audit/COMPLETE-PAGE-INVENTORY.md` §5 (verified at `c6076cc`, re-verified unchanged through `ba30b6c`).

## 7. Contract rules going forward (recommendations)

1. Implement the already-written negotiation policy: heartbeat carries `version` — parse it server-side, add the `426` gate or at minimum a dashboard "outdated agent" flag; add `schemaVersion` to `/api/v1/health` as documented.
2. Bring RN types under the same generated-schema regime as the companion contract if the RN apps are kept.
3. Fix the two client-side contract bugs found by this audit: Capacitor refresh persistence (`auth-context.tsx:222-223`) and the desktop's missing-downloadUrl→false-'failed' degradation (fail the claim loudly instead).
4. Do not remove fields without a deprecation window; the desktop is the most fragile consumer (§5).
