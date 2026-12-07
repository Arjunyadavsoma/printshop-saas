# PRINTELYX — Consumer App-Screen Revamp (Complete)

**Status: COMPLETE** · 5 screens redesigned 1-to-1 from the Dec 2026 reference
mockups (mobile), each with a full desktop version (lg+). Verified responsive
at desktop 1440 / tablet 834 / mobile 390.

**Design system:** `.app-screen` token scope in `globals.css` (cool gray ground
#F2F3F7, white surfaces, app-blue accent #1665E0 — the mockup's own palette,
kept 1-to-1 as sent). Shared components: `AppScreen`, `CircularIconButton`
(`app-screen.tsx`), `AppCard`, `IconTile`, `ChevronRow`, `AppChip`,
`PickupCodeTiles`, `OrderProgress`, `TimelineStepIcon` (`app-ui.tsx`).

## The two faces of every screen

| Viewport | Chrome | Canvas |
|---|---|---|
| Mobile + tablet (< 1024px) | Flat bottom tab bar, EXACTLY per the mockups | Centred 640px column, 16px padding |
| Desktop (≥ 1024px) | Slim 88px left rail (brand tile + the same five tabs, active pill + edge indicator) | Widened canvas (per page, 760–1060px), 32px padding, 32px title |

`ConsumerTabBar` renders both faces from one component: the bottom bar is
`lg:hidden` everywhere; app screens pass `desktopVisible` to get the rail.
Non-app consumer pages (home, /s/*, profile) are untouched — they keep their
own desktop headers and mobile-only bottom bar.

## Route inventory (5/5 complete)

| Route | Mockup | Mobile (1-to-1) | Desktop (lg+) |
|---|---|---|---|
| /orders | Orders@2x | Large title + circular search, Active/Past segmented control, live order cards (icon tile, pickup code, 4-step progress), "Earlier" section, find-an-order row | 2-column card grid (Earlier heading + find-an-order row span full width), segmented control capped at 320px |
| /o/[token] | Track order@2x | "< Orders" back row, status headline, pickup-code digit tiles, 4-step timeline, details card, Call shop CTA — plus every legacy capability preserved (payment/UTR, per-set progress, document editing, activity trail, price breakdown, directions/share, cancel, reopen QR) | 900px canvas, sections pair into a 2-column grid (rows stretch-aligned), 32px headline |
| /scan | Scan QR@2x | Dark square viewport with viewfinder brackets + "Camera is off" pill, manual-entry card expands inline, sticky Open-camera CTA above the tab bar | 1000px canvas: viewport left, manual entry + CTA vertically centered right; CTA un-sticks (no tab bar on desktop) |
| /find-a-shop | Find a shop@2x | Large title + circular filter button, gray search bar, List/Map control, filter-chip row, one white card of shop rows, discovery rails, filter Sheet | 1060px canvas: the same rows become a 2-column grid of individual cards (the group card is `lg:contents` — zero duplicate markup), chips + discovery rails wrap, List/Map capped at 320px |
| /track | Track-order entry | Lookup card (link / token / order-number+phone), My orders + Help rows | 760px canvas, lookup rows in 2 columns |

## Functional notes (all preserved, real API data only)

1. **/orders** merges two real sources — server history for signed-in
   customers (GET /api/v1/customer/orders) + device-local recent orders
   (localStorage), deduped by token; device entries win (they carry the pickup
   code snapshot). Search filters both lists.
2. **/o/[token]** polls `/api/v1/o/[token]` with visibility-aware backoff;
   token IS the credential (no login). Order-number lookup on /track is
   phone-verified via POST /api/v1/o/lookup.
3. **/scan** decodes with jsQR on a canvas frame grab; manual entry accepts
   shop links, order links and codes, routed by `scan-tokens.ts`.
4. **/find-a-shop** uses real geolocation, the nearby-shops API with graceful
   fallback, and localStorage recents.

## Defects fixed during this pass

1. **P1 copy bug**: fallback order numbers rendered "Order Order 70a6fb
   placed." on /o/[token] (double prefix). Now renders "Order 70a6fb placed."
2. Desktop rhythm: /o/[token] grid rows now stretch-align (matched card
   bottoms per row); /scan right column vertically centers against the camera
   viewport.

## Verification

- ESLint: 0 errors (22 pre-existing warnings in untouched files)
- tsc --noEmit: clean
- Tests: bottom-nav active-state contracts 6/6
- Browser (agent-browser, fresh sessions): all 5 routes verified at
  1440/834/390 — zero horizontal scroll, zero console/page errors, rail
  visible + bottom bar hidden at 1440, rail hidden + bottom bar visible at
  834/390. Golden paths exercised: orders tab switch + search filter with
  real order data, rail navigation to Scan, scan manual entry → /s/[slug]
  navigation, track lookup by link → /o/[token] navigation.
- VLM design review (2 passes): rail alignment, 2-col grids, mockup fidelity
  on mobile confirmed; every flagged issue fixed (copy bug, grid stretch,
  scan balance) or identified as intentional (dev overlay, null-page-count
  placeholder, "Camera is off" pill position per mockup).

## Known remaining (documented, not blocking)

- Tablet 768–1023px uses the mobile chrome by design (same decision as the
  shopkeeper portal) — layouts verified unbroken.
- /o/[token] pairing is auto-flow: with conditional sections the left/right
  membership shifts, but never reorders or orphans content.
- The map view on /find-a-shop stays full-width at lg (no split pane yet).
