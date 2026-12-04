# FINAL DESIGN QA — PRINTELYX Operator Console v1.0

Date: 2026-12-04 · Environment: sandbox preview (dev server, seeded SQLite)

## Gates

| Gate | Result |
|---|---|
| TypeScript | `tsc --noEmit` — **0 errors** |
| ESLint | `bun run lint` — **0 errors** (22 pre-existing warnings, all in files untouched by this revamp) |
| Dev server | `/` → 200; all 15 `/api/console/*` endpoints → 200 with real data |
| Browser E2E | agent-browser: 12 views + shell + drawers + dialogs exercised; **0 page errors, 0 console errors** |
| Responsive | 390px: no horizontal overflow (measured) + mobile cards + bottom nav + More sheet; 1440px: sidebar layout; collapse/expand 232↔56px |
| Footer | Mobile: clears fixed bottom nav (measured 788 < 791); desktop short page: pins to viewport bottom (1200 = 1200); long pages: pushed naturally |
| Design review | 3 VLM review rounds on real screenshots; every actionable finding fixed and re-verified (see SCREEN-BY-SCREEN-RESULTS.md) |

## Functional-integrity spot checks (real DB mutations, API-verified)

- Order lifecycle: awaiting_payment → paid → printing → ready (pickup code
  issued) — verified end-to-end in the browser and via API responses.
- Queue ops: hold/release (Held pill + release action), failed-job retry
  (attempt counter incremented, Failed 1 → Waiting 5), cancel guarded.
- Outcome-unknown: retry refused with explanatory 409 at the API and "Verify
  first" in the UI — no blind reprint path exists.
- Printer defaults: set-default persisted + real `set_default_printer`
  DeviceCommand row created (status `requested`) + honest lifecycle note.
- Pricing/settings: validation errors surfaced (duplicate-rule 400 shown
  inline + toast); settings PATCH sends only changed fields
  (network-verified); state restored after tests.

## Honest scope statement

- Everything above is **Implemented + browser-verified** in this environment
  against seeded demo data through real API routes and a real database.
- **Not verified / not implemented here:** Windows WPF visual redesign (no
  Windows runtime), Android app redesign (no Android build), physical print
  execution (owner-gated), production deployment (owner-gated), formal
  Lighthouse/axe CI runs (tooling present, not executed).
- The console runs in preview mode: the demo shop is resolved directly
  server-side (documented in `src/lib/console/service.ts`). Production auth
  wiring is a required follow-up (REDESIGN-ROADMAP.md §5).

## Verdict

The web shopkeeper console meets the revamp's acceptance criteria for this
environment: consistent design system, complete 12-view IA, all interactive
controls wired to real operations, polished loading/empty/offline/error
states, responsive and accessible, with before/after evidence captured in
`screenshots/`.
