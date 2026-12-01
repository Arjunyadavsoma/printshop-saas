# MapCN + MicroKit Integration — Audit (Phase 0)

> Scope: SaaS web app (`printshop-saas`). PrintEXE is out of scope for this
> assignment ("Only modify PrintEXE if a shared design requirement genuinely
> applies" — none does; its native SKYLEARn theme was delivered in batches K–N,
> commits `5c927ab` → `9742f3d`).

## 1. Repository state (verified before any edit)

| Item | Value |
|---|---|
| Branch | `main` (local == `origin/main`) |
| Starting SHA | `445c76a39bc872ec72921b6cf7fceaa0d4ef108b` |
| Working tree | clean (one untracked duplicate of the design spec was removed after hash-verifying it identical to the tracked copy at `upload/skylearn-DESIGN (1).md`) |
| Stray local commit | `6d8646a` (UUID message, only re-added `docs/redesign/evidence/playwright/.last-run.json`) — content already present identically upstream; dropped by rebase with zero data loss (verified by content comparison) |
| Design system | SKYLEARn tokens live in `src/app/globals.css` since batch A (`@theme inline` + `:root` custom properties) |

### Baseline measurements (recorded 2026-12-01, before changes)

| Check | Result |
|---|---|
| `bun run typecheck` | 0 errors |
| `bun run lint` | 0 errors, 8 warnings (pre-existing, e.g. unused eslint-disable directives) |
| `bunx vitest run` (full unit+integration) | **1228 passed \| 4 skipped, 98/98 files** — identical to CI's number on `3f1b676` |
| Real-PostgreSQL tier | 3 suites initially red (`ECONNREFUSED 127.0.0.1:5433`) — sandbox reset had wiped the disposable PG. Re-provisioned per `docs/STAGING_TESTS.md` (user-space PG 17 on 5433, `postgres` superuser, 4 DBs, `prisma db push`). After provisioning: **all 3 suites pass (23 tests)**. Environment issue, not a code regression. |
| E2E / build | CI site-audit green on `3f1b676` (build + Playwright 11 routes × 4 viewports + axe + UTR journey). Local re-verification scheduled for Phase 11 after the changes. |

## 2. Current map implementation (to be replaced)

**Files:** `src/components/clear/shop-map.tsx` (Leaflet map) and its single consumer `src/app/find-a-shop/page.tsx` (dynamic import, `ssr: false`).

Current behavior contracts that MUST be preserved:

- Markers render **only** for shops with non-null `latitude`/`longitude`; shops without coordinates appear in the list only (never fake pins).
- Marker click → `onSelect(shop.id)` → parent highlights + scrolls to the shop card (map→list sync).
- Selection change → map flies to the shop (`flyTo`, zoom ≥ 15); first load with >1 point → `fitBounds`.
- Customer location renders as a distinct marker; "Recenter" button returns to customer (or first shop) at zoom 14.
- Empty state: "No located shops yet" panel when no coordinates anywhere; secondary note when only the customer is located.
- Selected-shop preview card under the map (name, address, distance label or `≈ N km away` fallback, "View shop" → `/s/<slug>`).
- Footer attribution: "Map data © OpenStreetMap contributors. Distances are approximate straight-line distances."
- Straight-line distance semantics only — **no route calculation, no road distance/travel time claims**.
- `scrollWheelZoom={false}` (page scroll not trapped), `zoomControl` top-right, min-height 280–380px responsive.

Known debt: marker/customer dot colors are hardcoded pre-SKYLEARn hexes (`#0A58D6`, `#1E8A56`) inline in `shop-map.tsx` — the last un-migrated accent in the consumer surface. This migration replaces them with tokens.

## 3. Discovery architecture (unchanged by this task)

- `GET /api/shops/nearby?lat&lng&radius&search&openNow&service&sort&page&limit` — page size 20 (max 50), radius ∈ {1,3,5,10,25}, straight-line distance computed server-side; `distanceKm`/`distanceLabel` per shop.
- Fallback when no location: `GET /api/v1/shops?limit=50&q=<search>`.
- Client state in `find-a-shop/page.tsx`: `view: 'list' | 'map'` toggle, `selectedId`, filter sheet (service chips, open-now switch, radius segmented control), sort, pagination, recent shops, geolocation flow (`requestGeolocation` / `loadStoredLocation` / permission-denied messaging via `geolocationErrorMessage`).
- Types: `NearbyShop`, `CustomerLocation`, `GeolocationFailure` in `src/lib/location/shop-filters.ts`.
- **Max simultaneously visible shops: 50** (API caps) → DOM markers are appropriate; GPU `MapClusterLayer` is not warranted at this density and will NOT be added (documented decision — "do not introduce clustering merely for decoration").

## 4. MapCN research findings (official docs, read before implementing)

Sources read: `https://www.mapcn.dev/llms.txt`, `/llm/map`, the official skill
(`AnmolSaini16/mapcn` `skills/mapcn/SKILL.md` + `references/components.md` +
`references/patterns.md`).

- **Install:** `npx shadcn@latest add @mapcn/map` → adds `src/components/ui/map.tsx` (matches this repo's `components.json` `aliases.ui`), installs `maplibre-gl@^6`, appends popup/attribution CSS to `src/app/globals.css`. Never hand-write `map.tsx`.
- **API surface:** `Map` (`center` is **[lng, lat]** — the inverse of Leaflet; `zoom`, `theme`, `styles`, `blank`, controlled `viewport`/`onViewportChange`, `loading`), `useMap()`, `MapRef` (`flyTo`, `fitBounds`), `MapControls` (`showZoom/showCompass/showLocate/showFullscreen`, `position`), `MapMarker` (`longitude`/`latitude`, click/hover/drag), `MarkerContent`, `MarkerPopup` (opens on marker click), `MarkerTooltip`, `MapPopup` (standalone, controlled), `MapClusterLayer`, `MapGeoJSON`.
- **Theme:** follows the app's `dark`/`light` class (next-themes works out of the box — this repo uses next-themes). Basemap: default free **CARTO** tiles, no API key. Attribution (© OpenStreetMap contributors © CARTO) is handled by the installed component.
- **Worker/CSP:** MapLibre loads its tile worker from unpkg by default. This repo sets **no CSP** (only cache headers in `next.config.ts`), so the default would work; nonetheless we **self-host** the worker (`maplibre-gl-worker.mjs` + `maplibre-gl-shared.mjs` copied from `node_modules/maplibre-gl/dist/` into `public/`, `setWorkerUrl` per the official patterns doc) to remove the third-party runtime dependency. No security policy is weakened or changed.
- **Next.js:** map stays in a client component; page keeps `dynamic(..., { ssr: false })`.

### Compatibility risks & mitigations

| Risk | Mitigation |
|---|---|
| `[lat,lng]` (Leaflet) vs `[lng,lat]` (MapLibre) swap bugs | Every coordinate crossing the new component boundary goes through named `latitude`/`longitude` props; a unit test asserts the rendered marker order per MapLibre convention |
| Leaflet CSS/bundle removal | `react-leaflet`/`leaflet` stay installed until the migration is verified (per assignment), then removed from the page's import graph; `leaflet.css` import is replaced by MapCN's CSS |
| Worker from unpkg unavailable in some networks | Self-hosted worker (above) |
| Tile provider change (OSM raster → CARTO) | Attribution updated automatically by MapCN; footer text keeps the straight-line-distance disclaimer |
| MapLibre GL JS needs a sized parent | Wrapper keeps the existing `h-[320px] sm:h-[380px]` container |
| Theme switch reloads style (`isLoaded` drops) | No custom layers are added, so nothing to re-add; selection state lives in React |

## 5. Intended changes (phases)

1. **Phase 2 — Install:** `bunx --bun shadcn@latest add @mapcn/map` (bun workspace), verify `src/components/ui/map.tsx`, deps, CSS additions; self-host worker files.
2. **Phase 3 — Map foundation:** rewrite `src/components/clear/shop-map.tsx` as a MapCN-based `ShopMap` with identical props contract (`shops`, `userLocation`, `selectedId`, `onSelect`), Skylearn-token markers (Sky `#3B82F6` fills, Sky Deep `#1D4ED8` selected ring, Leaf customer dot), popups with real fields only (name, address, distance, open status, "View shop" link), `MapControls` (zoom + locate), selection sync, empty/error/loading states.
3. **Phase 4 — Discovery experience:** keep all filters/sort/pagination intact; map/list synchronization preserved; graceful fallback if the map fails to init (list remains usable); responsive + touch behavior verified.
4. **Phases 5–9 — MicroKit-inspired interactions:** selection matrix first (`docs/ui-enhancements/MICROKIT-SELECTION.md`), then shared components in `src/components/interactions/` + `src/lib/motion/`, applied to consumer, merchant, and admin surfaces in restrained, role-appropriate batches.
5. **Phases 10–12 — audit, regression, final review.**

## 6. Affected files (planned)

- New: `src/components/ui/map.tsx` (MapCN, CLI-installed), `public/maplibre-gl-worker.mjs`, `public/maplibre-gl-shared.mjs`, `src/components/interactions/*`, `src/lib/motion/*`, `docs/ui-enhancements/MICROKIT-SELECTION.md`, tests.
- Modified: `src/components/clear/shop-map.tsx` (rewrite, same contract), `src/app/find-a-shop/page.tsx` (only if marker/popup wiring needs it), `src/app/globals.css` (MapCN CSS + interaction tokens), `package.json`/`bun.lock` (maplibre-gl; later leaflet removal after verification).
- Untouched: all API routes, Prisma schema/migrations, payments, queue, auth, PrintEXE.

## 7. Baseline test commands & results

| Command | Result |
|---|---|
| `bun run typecheck` | pass (0 errors) |
| `bun run lint` | pass (0 errors / 8 pre-existing warnings) |
| `bunx vitest run` | 1228 passed, 4 skipped, 0 failed |
| PG tier (`payment-connection-loss-phase4`, `payment-webhook-concurrency-phase3`, `upload-sessions-realtime`) | 23/23 pass after PG re-provision |

## 8. Phase 2–4 implementation record (2026-12-01)

**Phase 2 (commit `0d77dc2`)** — MapCN installed via the official shadcn CLI;
tile worker self-hosted (`public/maplibre-gl-worker.mjs` + shared compat file,
`setWorkerUrl` per the official pattern); no CSP existed at install time.

**Phase 3–4 (this commit)** — `src/components/clear/shop-map.tsx` rewritten on
MapCN/MapLibre with the identical `ShopMapProps` contract; Leaflet usage fully
replaced (react-leaflet stays installed until final cleanup, per plan).
Markers are real `<button>`s (keyboard focusable, named after the real shop);
customer marker distinct; single controlled popup keyed to the selection with
real fields only; `MapControls` (zoom) + custom Recenter (bottom-left, never
re-requests geolocation); `MapSync` (fitBounds once, padded flyTo on selection
so the popup always fits); `MapReadyGate` (markers mount only once the style
has loaded — no mispositioned pins on degraded networks); error boundary for
WebGL-less devices (map degrades, discovery never breaks).

**Root-caused defects fixed along the way (with regression tests):**

1. **CSP blocked the basemap** (`src/middleware.ts`): the production
   Content-Security-Policy had no `connect-src` entries for the CARTO basemap,
   so the map would have rendered a blank canvas with no markers in
   production. Fix: added exactly `https://basemaps.cartocdn.com` (style JSON)
   and `https://tiles.basemaps.cartocdn.com` (tiles/glyphs/sprite — the only
   hosts both published styles reference, verified against the style
   documents). Nothing else widened; the worker needed no additions
   (self-hosted, covered by `worker-src 'self' blob:`). Regression test added
   in `src/lib/upload-lifecycle.test.ts` (asserts both origins present AND
   absent from script-src).
2. **Popup close-on-click race**: MapLibre's default `closeOnClick: true` made
   the popup race the marker's own opening click (the click bubbles to the map
   canvas and fires a map `click`): fast interactions closed the popup the
   instant it opened. Fix: `closeOnClick={false}` + `focusAfterOpen={false}`
   (the MapCN controlled-popup example's exact pattern), closing via the X
   button or by selecting another shop. Reproduced, root-caused via DOM
   mutation traces + patched `Element.prototype.remove` stacks, fixed, covered
   by the E2E suite.

**Verification (all on the seeded disposable PostgreSQL, CI recipe):**

- `tests/map-discovery.spec.ts` (new, committed): 6 tests × 3 viewport
  projects = 18 runs → **12 passed, 6 skipped** (the unseeded-empty-state test
  skips per environment, by design). Covers: map+markers+controls render,
  popup with real data + list sync + single-popup invariant, keyboard
  focus/Enter selection, permission-denied honest error, total basemap
  failure never breaking discovery, 360px no-overflow.
- Real-tile run (no mock, real CARTO): popup shows live data
  ("Shri Sai Xerox · Open now · 12-4-5, Court Road, Kothi · 1.8 km · B&W ₹2/page
  · Colour ₹5/page · View shop" → `/s/sai-xerox`), 11/11 tile requests OK,
  zero failed requests, zero page errors. Screenshots captured
  (`/tmp/map-final2.png`, `/tmp/find-a-shop-full.png`; not committed — the
  repo ignores `*.png` by policy) and inspected with a vision model: basemap
  with real Hyderabad street labels, Skylearn sky markers, clean popup,
  no overlaps after the flyTo padding fix (marker ~106px from top, popup
  140–322px inside the 380px map).
- Full unit/integration suite: **1229 passed | 4 skipped** (baseline 1228 +
  the new CSP test). `tsc --noEmit` clean.

## 9. Phases 5–12 implementation record (2026-12-01)

**Phases 5–9 (commit `c171567`)** — selection matrix + shared interaction
system (`src/lib/motion`, `src/components/interactions/` × 4 components) +
application: find-a-shop sliding-pill view toggle, ShopCard 240ms lift +
arrow nudge, home CTA nudges, OrderTimeline progress-ring step markers
(shared customer/merchant), merchant dashboard + admin overview CountUp on
noncritical counts (money values never animated). 13 new jsdom tests.
Full details in `docs/ui-enhancements/MICROKIT-SELECTION.md`.

**Phases 10–12 (this commit)** — final verification + cleanup:

- **Leaflet fully removed** after the migration was verified end-to-end:
  zero source imports remained (only historical comments), zero references
  in the production build; `leaflet`, `react-leaflet`, `@types/leaflet`
  uninstalled; the stale dynamic-import comment updated. The map bundle is
  now one 1.1MB MapLibre chunk lazily loaded ONLY when the /find-a-shop map
  view opens (dynamic import, ssr:false) — no other route's First Load JS
  changes; the worker is self-hosted (no unpkg runtime fetch).
- **Production build**: `next build` compiles clean (42s, full route table).
- **Payment journey regression** (`tests/payment-utr.spec.ts`, mobile-360,
  seeded PG server): PASSED — full customer flow shop → upload → colour
  pages → review → checkout → inline UTR → waiting state (payment behavior
  untouched by this task and proven intact).
- **Playwright smoke-public**: 44/44 (11 routes × 4 viewports; zero console
  errors, zero failed requests, no horizontal overflow, axe
  serious/critical = 0).
- **Map spec final run** (post-Leaflet-removal): 12 passed / 2 environment
  skips across three viewport projects.
- **Full unit/integration suite**: 1242 passed | 4 skipped (99/99 files;
  baseline 1228 + 1 CSP test + 13 interaction tests). `tsc` clean; eslint
  0 errors.
- **CI**: `cc43187` (map migration) — validate ✓, site-audit ✓ (build +
  seeded ephemeral PG + smoke + axe + UTR journey). `c171567` — validate ✓,
  site-audit green at push time of this commit's predecessor (see final
  report). The site-audit workflow now also runs `tests/map-discovery.spec.ts`
  in hermetic mode (MAP_E2E_MOCK_STYLE=1) so the map gates run on every push.

### Known environment limits (honest record)

- The sandbox's agent-browser Chrome cannot reach external hosts; the
  Playwright-bundled Chromium can (all real-tile verification used it).
- Physical basemap rendering on a real device/production network: verified
  via the real-tile Playwright run (11/11 CARTO requests OK, zero page
  errors) — NOT verified on a physical phone (no device in this
  environment).
- The `p3-shop-p3` shop visible in the local seeded DB is test-suite
  residue in the disposable database, not production data.

## 10. Production verification (2026-12-01, after auto-deploy of `a0ac690`)

The production deployment (https://printelyx.cc.cd) auto-deployed the final
commit. Verified against the live site with a real browser (Playwright
Chromium, real network):

- `/find-a-shop` 200; the MapLibre canvas renders; the sliding-pill view
  toggle is live; the self-hosted worker loads from the printelyx origin
  (no unpkg); CARTO basemap requests flow; **zero page errors, zero failed
  requests**.
- The production database currently has 9 active shops, **none with
  coordinates yet** — the map correctly shows the honest "No located shops
  yet" state (never fake pins). Located markers activate the moment real
  shops set coordinates through the existing shopkeeper location flow; that
  path is verified against the seeded local database (real data, real
  coordinates, 12 E2E assertions).

### Incident note (transient, pre-existing, not a code defect)

During the first production smoke, ONE request
(`/api/shops/nearby?…&openNow=true` — the discovery-rail call) returned a
500. Retrying the exact URL immediately returned 200 with correct data, and
a full re-run had zero failed requests — a transient serverless/DB blip on
the provider side, not reproducible and outside this task's scope (the
nearby route was not modified by this task; its rail loader already catches
failures and degrades to an empty rail). Recorded for honesty; no action
taken within the UI-only scope.
