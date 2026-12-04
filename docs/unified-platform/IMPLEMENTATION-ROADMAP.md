# IMPLEMENTATION ROADMAP — Unified Shopkeeper Ecosystem

**Phase 0 exit state (this document + the audit + the matrix):** complete.
Everything below is sequenced so each milestone is independently verifiable,
keeps Windows and SaaS in contract lockstep, and never blocks on owner-gated
actions (which are explicitly marked).

Verification standard (per milestone):
- **SaaS:** local typecheck + lint + targeted vitest, then branch CI
  (`validate`, `audit`, `migration-integrity`) must be green on the new head.
- **Windows:** local .NET SDK is unavailable in the dev sandbox — the branch's
  GitHub Actions run (build + tests per TFM + XAML audit) is the compile and
  test evidence, cited by run/job id.
- **Cross-client:** scripted consistency matrix (M8) with real HTTP against a
  seeded local stack.
- **Physical/production:** owner-gated, recorded separately.

---

## M0 — Device Linking — **COMPLETE (merged)**
SaaS PR #23 + PrintEXE PR #4, merged 2026-12-01. Account login → explicit
device link, pairing tickets, DPAPI credential store, 13-state link machine.

## M1 — Unified Device Control — **COMPLETE (in review)**
SaaS PR #24 + PrintEXE PR #5 (open drafts, CI green on `426df04`/`954eaa4`).
Command system, printer inventory + desired state, presence, job-execution
extensions, `/shop/printers`, delta sync, Incident C/D closures.

---

## M2 — Notifications end-to-end (mission Phases 2/5/8/11/13)
**Goal:** a shopkeeper sees the same notification stream on web and Windows.

SaaS (`printshop-saas`, `feat/unified-device-control`):
1. `GET /api/v1/shops/me/notifications?unread=…&limit=…` — list (unread +
   recent read), tenant-scoped, `withAuth(['owner','staff'])`.
2. `POST /api/v1/shops/me/notifications/[id]/read` — mark one read.
3. `POST /api/v1/shops/me/notifications/read-all` — mark all read.
4. `GET /api/v1/companion/notifications` — device-token read surface (unread +
   recent, same serializer) so paired Windows PCs can render the stream
   without a user session.
5. Vitest: route auth matrix, cross-tenant 404, mark-read idempotency.
6. Web `/shop/notifications` page + nav item with unread pill (extends
   `shop-shell.tsx` badge model).

Windows (`PrintEXE`):
7. `INotificationSource`/`HttpPrintShopBackend.GetNotificationsAsync` +
   `NotificationsViewModel` + `NotificationsView` (list, unread emphasis,
   mark-read), poll on the SyncEngine tick; toasts for new unread (reuses
   `NotificationService`).

**Exit:** web and Windows both list and clear the same rows; CI green both
repos.

## M3 — Web diagnostics + command history (mission Phase 13)
1. `GET /api/v1/shops/me/commands?limit=&status=` — recent DeviceCommand
   history across devices (command type, target device, status, result summary,
   timestamps) — `withAuth`, tenant-scoped.
2. `GET /api/v1/shops/me/diagnostics` — aggregated health: devices (presence,
   last heartbeat, version), printers (status, reasons, desired-vs-applied),
   queue (needs_review count, ladder-parked count), recent command failures.
3. `/shop/diagnostics` page: device/printer/queue cards + command history
   table with status chips; no success state before acknowledgement (existing
   command status vocabulary drives the chips).

**Exit:** page renders real aggregates from a seeded shop in dev; tests cover
auth + shape.

## M4 — Windows DevicesView + dashboard enrichment (mission Phases 2/4)
1. `DevicesView`/`DevicesViewModel`: current device (identity, version,
   connection, last sync) + other shop devices (from a new read-only companion
   surface or the device-config snapshot extension), authorized operations
   routed through the existing command system (rename via `rename_device`,
   reconnect via `restart_cloud_connection`, safe sync via `request_safe_sync`).
2. `DashboardViewModel` enrichment: today's orders / pending orders / revenue
   from `companion/shop-snapshot` (already entitlement-gated), unread
   notification count (M2), offline device count, printer warning count — all
   read-only, offline-tolerant (last-known values + freshness label).
3. Unit tests for the new mappers/VM logic (fake backend, matching the
   `SyncEngineDeltaTests` pattern).

**Exit:** branch CI green; dashboard no longer shows only local-queue counts.

## M5 — Windows shopkeeper modules (mission Phases 5/7)
Companion read extensions (SaaS first, additive):
1. `GET /api/v1/companion/customers` — role-permitted, read-only (order
   history summary per customer).
2. `GET /api/v1/companion/pricing` — price rules/addons snapshot (read-only).
3. `GET /api/v1/companion/reports/daily` — daily report rows (entitlement-
   gated like analytics).
Windows:
4. `CustomersView`, `PricingView` (read-only first; edit flows only via
   versioned shopkeeper contracts later), `ReportsView`, `AccountView`
   (session user, role, device credential state, sign-out preserving local
   queue), `ShopSettingsView` (profile/hours/services via authorized
   contracts, optimistic concurrency).
**Exit:** each module consumes only authorized, tenant-scoped data; CI green.

## M6 — Multi-shop membership (mission Phase 1) — **needs ADR + owner sign-off**
1. ADR: `ShopMembership` model (userId+shopId+role, unique), principal
   migration (`shopId` → active-membership), shop-switch endpoint, backward
   compatibility (single-shop users keep working), Windows/Android shop
   pickers.
2. Additive migration + deploy guard; auth matrix tests.
**Gate:** owner approval of the auth-model change before schema lands.

## M7 — Android shopkeeper verification (mission Phase 14)
1. Audit every `/shop/*` page in the Android shell (webview) — responsive
   layout, offline indicator, touch targets; fix what's broken.
2. Deep-link routing (`printelyx://orders/…`) + notification tap-through once
   push infra is chosen; offline read-only caching policy.
**Exit:** scripted pass/fail checklist per page recorded in
`PRODUCTION-VALIDATION.md`.

## M8 — Cross-client consistency matrix (mission Phase 15)
Scripted harness (seeded local stack + PrintEXE's `Backend/` mock or a real
paired agent in CI where possible) covering E1–E5 from the matrix; each
scenario asserts final durable state (PostgreSQL), not UI.

## M9 — Security + defect hygiene (mission Phase 16)
1. Close D-1 (comment drift), D-8 (stale version comment), D-9 (docs index),
   D-7 (read `build-windows.yml` release job; reconcile updater asset name —
   fix whichever side is wrong; add a CI assertion).
2. Threat-model refresh for the new surfaces (notifications, diagnostics,
   companion customers/pricing) — append to
   `docs/device-control/SECURITY-THREAT-MODEL.md`.

## M10 — Release qualification (mission Phases 19–21) — **owner-gated**
1. Complete the canonical doc set (`API-CONTRACTS`, `COMMAND-REFERENCE`,
   `SYNC-ARCHITECTURE`, `TEST-STRATEGY`, `IMPLEMENTATION-REPORT`,
   `PRODUCTION-VALIDATION`, `INSTALLATION-AND-RELEASE`).
2. Mark PRs #24/#5 ready, merge after review; deploy backend; release Windows
   installer through the tag pipeline; staged rollout with monitoring.
3. Physical-print + real-Windows validation recorded separately from CI.

---

## Explicit owner-gated actions (never performed autonomously)

Merging to `main` · deploying production · migrating production data ·
rotating production secrets · pairing/revoking real devices · publishing
releases · physical prints · production integration tests · code-signing
decisions (F4) · the M6 auth-model change.
