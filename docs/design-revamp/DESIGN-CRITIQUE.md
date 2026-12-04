# DESIGN CRITIQUE — pre-revamp shopkeeper UI (evidence-based)

Critique of the baseline that justified the redesign. Sources: source audit of
`/shop/*` portal + Clear design system (see BASELINE-AUDIT.md).

## Findings

### 1. Information architecture
- The portal mixed operational surfaces (orders, devices, printers) with
  marketing-ish chrome from the consumer system. Navigation state was split
  across three shells historically; the consolidation into `ShopShell` fixed
  mounting but inherited consumer navigation (5 mobile tabs: Home / Orders /
  Payments / Printers / More) — payments-first, not operations-first.
- No single "state of the shop" screen: metrics, queue and device health lived
  on separate routes with no cross-links.

### 2. Visual language
- Skylearn palette (sky #3B82F6, sun yellow, coral) with rounded Nunito display
  type reads friendly/consumer; the operator needs density, neutrality and
  status legibility (Linear/Stripe reference set).
- Two pill/badge implementations (`portal/status-badge`, `clear/status-pill`)
  with different shapes and token sources — same status could render two ways.

### 3. Interaction integrity
- Sidebar badges computed by fetching up to 200 orders client-side and counting
  in JS (`shop/layout.tsx`) — drifts from server truth and wastes a request.
- No global search. Filter state lived per-page and reset on navigation.

### 4. States & honesty
- Loading states existed (spinners), but empty/error states varied per screen;
  no consistent offline indicator; no sync-status affordance.
- Remote printer operations existed at API level (DeviceCommand allowlist) but
  the UI did not surface the command lifecycle (pending → delivered → executed).

### 5. Responsiveness
- Mobile chrome was solid (bottom tabs), but tables were desktop tables squeezed
  into 390px with no mobile-specific layout (documented as a known gap).

## Post-revamp resolutions (verified)

| Finding | Resolution in new console |
|---|---|
| IA | 12-view operations-first IA in one shell; overview aggregates metrics + queue + devices + activity with cross-links |
| Visual language | Dedicated operator token set (`--px-*`): steel-blue primary #3056D3, blue-violet accent, neutral greys, 6/8px radii, 13px tables |
| Status duplication | One `StatusPill` + six semantic families (order, payment, print, job, device, printer, command); dot+label, never color alone |
| Badge drift | All badges/counts server-computed (`/api/console/bootstrap` aggregates + tab counts from list endpoints) |
| No search | Global topbar search with `/` shortcut → jumps to Orders with query; per-view search inputs |
| Command lifecycle | Printer/device drawers show real command state ("queued — executes when <device> acknowledges") and Diagnostics keeps full history |
| Mobile tables | Mobile stacked cards for orders/queue; dedicated bottom tab bar + More sheet; safe-area respected |

## Verification of the critique itself

The pre-revamp portal was NOT visually screenshotted in this session (its routes
require credentials not provisioned here) — the critique is grounded in source
code audit only, as stated. The post-revamp resolutions ARE screenshot- and
browser-verified (see SCREEN-BY-SCREEN-RESULTS.md and screenshots/).
