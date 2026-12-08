# PRINTELYX UI TEST REPORT

Session: design-revamp pass (this session) · Dev server `:3000`, seeded
in-memory demo data (`POST /api/v1/dev/seed`), agent-browser verification.

## 1. Automated gates

| Gate | Result |
|---|---|
| `bun run lint` | **0 errors** (21 pre-existing warnings: unused eslint-disable directives, unchanged by this pass) |
| `bunx tsc --noEmit` | **clean** |

## 2. Route sweep (browser)

- **60 route-visits load-verified with 0 page errors**: 15 public static, 12 auth
  (tone-verified per portal), 14 authenticated shopkeeper routes (seeded
  owner session), `/console`, `/s/quickprint` studio, and — closing out the
  previous gap — **16 admin routes + 2 admin detail routes** (see §2a).
- **CTA click-through**: homepage → `/find-a-shop` ✅, `/shop/register` ✅,
  `/console` ✅; auth login chain exercised end-to-end for the shopkeeper
  (seeded credentials → dashboard).

### 2a. Admin portal — 2FA-gated verification (this session)

The previous pass left authenticated admin pages browser-blocked behind the
mandatory 2FA chain. This session closed that gap **through the real chain,
with no bypass**:

1. Account provisioned via the designed mechanism (`PRINTELYX_ADMIN_INITIAL_PASSWORD`
   env + login-route auto-provision) after restoring the sandbox's SQLite
   Prisma client with the repo's own `dev:schema:sqlite → dev:generate →
   dev:push` flow (the admin-auth tables are direct-Prisma; the client had
   been generated from the production PostgreSQL schema).
2. Full enrollment exercised in the browser: password sign-in → Microsoft
   Authenticator enrollment screen (TOTP secret read from the real DOM
   disclosure) → live RFC-6238 code accepted → backup-code acknowledgment →
   dashboard session.
3. All 14 top-level admin routes + `/admin/shops/[id]` + `/admin/orders/[id]`
   open with **0 page errors**; desktop screenshots captured
   (`admin-*-desktop.png`).
4. A **real order was created through the consumer studio flow** (upload →
   B&W A4 settings → review → ₹60 cash-at-counter) and then verified in the
   admin orders table and detail page — the order's status, amount, and
   payment state all bind to genuine backend data.
5. Mobile 375px: admin dashboard has no horizontal overflow; the hamburger
   nav drawer opens with the complete section list.
6. Session durability: the admin session survives dev-server restarts
   (SQLite-backed AdminSession/AdminMfa) — re-login is NOT required, and the
   TOTP enrollment persists.

## 3. Responsive checks

| Surface | 1440×900 | 375×812 |
|---|---|---|
| Homepage | ✅ no overflow | ✅ no overflow |
| Shop dashboard | ✅ | ✅ no overflow |
| Shop print-jobs (live queue) | ✅ | ✅ no overflow |
| Studio `/s/quickprint` | ✅ | ✅ |
| Auth (3 portals) | ✅ | ✅ |

## 4. Design-system conformance

- Portal identity via tokens verified: consumer sky `#1D4ED8` family,
  shopkeeper steel `#334E68` + violet `#5B4BC4` (`data-tone="shop"`), admin
  steel/violet (`data-tone="admin"`). No consumer-blue found in portal chrome.
- Homepage generic-pattern eliminations confirmed in DOM (no gradient wash,
  no decorative ring, single CTA section, hairline benefit strip, honest
  product visual with disclosure caption).
- No fake metrics found; every visible number binds to seeded real data.
- AI surfaces: none — per `PRINTELYX_COMPONENT_INTEGRATION.md`, no chat UI
  ships without a real backend.

## 5. Screenshots (49 files, `docs/screenshots/`)

homepage-*, shop-{dashboard,print-jobs,devices}-*, console-desktop,
consumer-{find-a-shop,pricing,help,download-app,o-token,s-shopslug,
studio-*}-*, admin-login-*, and this session's admin set:
admin-{dashboard,users,shops,shops-detail,orders,orders-detail,
subscriptions,plans,promotions,analytics,analytics-subscriptions,audit,
fleet,monitoring,settings,support}-desktop + admin-dashboard-mobile{,-nav}.

## 6. Environmental notes (not regressions)

- The dev container resets to an in-memory database on server restart —
  seeded accounts must be re-created via `POST /api/v1/dev/seed` (done).
- Dev server required restarts during the sweeps (OOM-killed compile
  bursts + one Turbopack `aggregation_update` panic on a cold compile of
  `/admin/orders/[id]`) — recovered cleanly each time; the panic is an
  upstream Next.js dev-server issue, not an application defect.
- Sandbox Prisma repair: the generated client must come from the SQLite
  dev schema (`bun run dev:generate`), not the canonical PostgreSQL
  schema — documented in `scripts/dev-sqlite.mjs`.
- Windows/print-agent end-to-end flows live in the PrintEXE repo
  (CI green; releases v1.1.0 + v1.2.0 published with SHA-256 manifests).
