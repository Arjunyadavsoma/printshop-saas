# PRINTELYX UI TEST REPORT

Session: design-revamp pass (this session) · Dev server `:3000`, seeded
in-memory demo data (`POST /api/v1/dev/seed`), agent-browser verification.

## 1. Automated gates

| Gate | Result |
|---|---|
| `bun run lint` | **0 errors** (21 pre-existing warnings: unused eslint-disable directives, unchanged by this pass) |
| `bunx tsc --noEmit` | **clean** |

## 2. Route sweep (browser)

- **41 routes load-verified with 0 page errors**: 15 public static, 12 auth
  (tone-verified per portal), 14 authenticated shopkeeper routes (seeded
  owner session), `/console`, `/s/quickprint` studio.
- **Authenticated admin pages**: blocked by mandatory 2FA (no bypass
  performed, by policy). Consistency fixes applied by code inspection +
  lint/tsc; documented as browser-blocked in the progress tracker.
- **CTA click-through**: homepage → `/find-a-shop` ✅, `/shop/register` ✅,
  `/console` ✅; auth login chain exercised end-to-end for the shopkeeper
  (seeded credentials → dashboard).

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

## 5. Screenshots (30 files, `docs/screenshots/`)

homepage-*, shop-{dashboard,print-jobs,devices}-*, console-desktop,
consumer-{find-a-shop,pricing,help,download-app,o-token,s-shopslug,
studio-*}-*, admin-login-*.

## 6. Environmental notes (not regressions)

- The dev container resets to an in-memory database on server restart —
  seeded accounts must be re-created via `POST /api/v1/dev/seed` (done).
- Dev server required one restart during the sweep (OOM-killed compile
  burst after 30+ cold route compiles) — recovered cleanly.
- Authenticated-admin verification remains 2FA-blocked in the sandbox;
  Windows/print-agent end-to-end flows live in the PrintEXE repo (CI green,
  release v1.1.0).
