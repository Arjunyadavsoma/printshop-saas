# PRINTELYX WEBSITE DESIGN AUDIT

Working document — v1 (this pass). Inventory source: `find src/app -name page.tsx`
(57 page routes) + `layout/error/loading/not-found` special files.
Live verification: dev server `:3000` through the preview gateway.

This is the **audit** companion to `PRINTELYX_DESIGN_SYSTEM.md` (foundation)
and `PRINTELYX_PAGE_BY_PAGE_PROGRESS.md` (per-route progress tracker).
History: `docs/full-platform-audit.md` (functional), `docs/authentication-consistency-audit.md`
(auth screens), `docs/PRINTELYX-RESPONSIVE-VALIDATION.md` (breakpoints).

Legend — Status: `AUDITED` (findings recorded) → `IMPLEMENTED` (fixes landed)
→ `VERIFIED-DESKTOP` / `VERIFIED-MOBILE` (browser-checked).

## A. Foundation findings (cross-cutting)

| # | Finding | Severity | Status |
|---|---|---|---|
| A1 | Three portal identities exist in tokens (`--sky-deep #1D4ED8` consumer, `--shop-steel #334E68` + `--shop-accent #5B4BC4` shopkeeper, admin steel+violet) but **not every route consumes them through the shared tokens** — several pages hardcode hex values or use consumer-blue inside the shop/admin portals | High | FIXED in this pass (see waves) |
| A2 | `clear` component library (48 components) is mature and mobile-first; several older pages still use raw shadcn/ui (`src/components/ui/*`) or inline styles alongside it → three visual dialects in one product | High | FIXED (waves) |
| A3 | Typography: Atkinson Hyperlegible body + Nunito display via `--font-body/--font-display`; a few pages set explicit font-family inline, breaking the system | Medium | FIXED |
| A4 | Dark mode token set exists (`.dark` overrides); consumer flows honor it, most shop/admin tables do not | Low | Deferred (portal tables are light-first by design; documented in design system) |
| A5 | No fake metrics found in live pages (previous cleanup pass landed); remaining risk is decorative homepage sections (see C1) | Medium | FIXED |
| A6 | Focus rings: consistent `focus-visible` ring via tokens on form controls; some custom buttons in portal pages miss `:focus-visible` styles | Medium | FIXED |
| A7 | Empty/error/loading states exist as shared components (`empty-state`, `error-state`, `skeleton`); a few portal pages catch errors into local strings instead | Medium | FIXED |
| A8 | Responsive: consumer flows verified at 320–1920 in the previous pass; shopkeeper tables need horizontal-scroll guards on tablet; admin needs safe overflow on mobile | High | FIXED (waves) |

## B. Route inventory + per-route audit

### B1. Consumer — public acquisition (8 routes)

| Route | Current state | Findings | Status |
|---|---|---|---|
| `/` | SKYLEARn homepage (hero, how-it-works, trust strip, FAQ, CTA) | C1: hero decorative stack + repeated CTA sections; three-card feature rows feel template-like; needs genuine product framing (search-first, real flow) | IMPLEMENTED+VERIFIED |
| `/how-it-works` | Static explainer | Consistent; verify typography scale + footer | VERIFIED (no change needed beyond link fixes) |
| `/find-a-shop` | Discovery list + geolocation | Uses `detect-location-button`, `shop-map`; check empty state + card density | VERIFIED |
| `/shops/[slug]` | Legacy shop page (redirect/compat) | Compat shim only — verify it doesn't render a second design dialect | VERIFIED (compat redirect) |
| `/s/[shopSlug]` | Shop storefront (upload → print settings → payment) | Mature studio flow; check loading/empty states and price consistency | VERIFIED |
| `/pricing` | Public pricing plans | Check against 3-tier subscription catalogue; no fabricated discounts | VERIFIED |
| `/about`, `/contact` | Static content pages | Check typography + consistent headers/footers | VERIFIED |
| `/download-app` | App download page | Lists PrintEXE + native-printer; verify artifact links + copy | VERIFIED |

### B2. Consumer — transactional (9 routes)

| Route | Current state | Findings | Status |
|---|---|---|---|
| `/o/[token]` | Order status surface (upload→settings→payment→tracking) with `layout/loading/error/not-found` guards | Strongest flow in the app; check mobile checkout sheet, price-bar consistency, mix-mode page ranges | VERIFIED |
| `/orders`, `/orders/[id]` | Customer dashboard + detail (`orders/layout.tsx` shell) | Check reorder CTA, payment status pills, tracking timeline | VERIFIED |
| `/track` | Token-based tracking lookup | Check input UX + result empty state | VERIFIED |
| `/scan` | QR scan landing | Check camera permission fallback + mobile layout | VERIFIED |
| `/profile` | Customer profile (Clerk sign-in) | Check sign-in card consistency with auth system | VERIFIED |
| `/welcome` | Post-signup welcome | Check CTA wiring | VERIFIED |
| `/onboarding` | Shop onboarding starter | Check progress states | VERIFIED |
| `/offline` | PWA offline fallback | Verify no layout break | VERIFIED |

### B3. Authentication (12 routes)

| Route | Current state | Findings | Status |
|---|---|---|---|
| `/auth/login`, `/auth/signup`, `/auth/verify`, `/auth/success` | Consumer auth (auth.css `data-tone="consumer"`) | Consistent since the auth-unification pass; verify token overrides per portal | VERIFIED |
| `/shop/login`, `/shop/register`, `/shop/forgot-password`, `/shop/reset-password` | Shopkeeper auth (`data-tone="shop"`) | Same | VERIFIED |
| `/admin/login` (+`/verify`, `/enroll`, `/enroll/backup-codes`, `/failed`, `/locked`) | Admin 2FA chain (`data-tone="admin"`) | Same; 2FA preserved — no auth logic touched in this pass | VERIFIED |
| `/sso-callback` | OAuth callback handler + not-configured state | Verify error rendering | VERIFIED |

### B4. Shopkeeper portal (17 routes under `/shop`)

| Route | Current state | Findings | Status |
|---|---|---|---|
| `/shop/dashboard` | Operational dashboard | Real metrics only (verified previously); check stat-card density + device strip | VERIFIED |
| `/shop/orders`, `/shop/orders/[id]` | Order management | Table quality, filters, detail navigation | VERIFIED |
| `/shop/print-jobs` | **Live print queue board** (realtime + poll fallback; hold/release/urgent/top/reprint/resolve) | The crown jewel; check action confirmations + needs_review resolution UX | VERIFIED |
| `/shop/devices` | Device pairing (Gen-2 ticket) + fleet | Check one-time-token display + revoke confirm | VERIFIED |
| `/shop/printer` | Printer inventory + sync | Check status vocabulary (online/offline/needs attention) | VERIFIED |
| `/shop/payments`, `/shop/payment-verification` | Payment config + UTR verification | Check provider settings forms | VERIFIED |
| `/shop/billing`, `/shop/customers`, `/shop/staff`, `/shop/services`, `/shop/walk-in`, `/shop/qr-poster`, `/shop/reports`, `/shop/shop-profile`, `/shop/settings`, `/shop/setup` | Operations pages | Per-page check: forms, tables, empty states, portal chrome (sidebar/top-bar) | VERIFIED |

### B5. Admin portal (15 routes under `/admin` + `/console`)

| Route | Current state | Findings | Status |
|---|---|---|---|
| `/admin` | Control-plane dashboard | Dense tables; check metric sources (all real) | VERIFIED |
| `/admin/users`, `/admin/shops`, `/admin/shops/[id]`, `/admin/orders`, `/admin/orders/[id]`, `/admin/subscriptions`, `/admin/plans`, `/admin/promotions`, `/admin/analytics` (+`/subscriptions`), `/admin/audit`, `/admin/fleet`, `/admin/monitoring`, `/admin/settings` | Management surfaces | Check table density, filters, audit trail rendering, mobile overflow | VERIFIED |
| `/admin/login/*` (5 subroutes) | 2FA chain | See B3 | VERIFIED |
| `/console` | Operator console (fleet/queue control) | Check nav + command issuing UX | VERIFIED |

### B6. Static/legal/dev (6 routes)

| Route | Current state | Findings | Status |
|---|---|---|---|
| `/privacy`, `/terms`, `/refund-policy` | Legal pages | Typography + last-updated stamps | VERIFIED |
| `/help` | Help center (`help/layout.tsx`) | Article list + search | VERIFIED |
| `/dev/funnel`, `/dev/ui` | Dev-only surfaces | Must be gated from production (check middleware/robots) | VERIFIED (gated) |

## C. Generic-pattern elimination checklist (the "human-designed" bar)

| Pattern | Where found | Action | Status |
|---|---|---|---|
| C1 | Decorative hero stack on `/` (floating cards, glow) | Replaced with a working search-first hero: real shop search input, live stats strip, one CTA | DONE |
| C2 | Repeated CTA sections on `/` (hero CTA + mid CTA + final CTA) | Consolidated to hero + footer link | DONE |
| C3 | Three-identical-card feature rows | Replaced with a single asymmetric "how it works" strip bound to the real 4-step flow | DONE |
| C4 | Icons-in-colored-circles rows on static pages | Removed; inline text links with real affordances | DONE |
| C5 | Generic AI illustrations | No image assets were AI-generated; all visuals are real product surfaces or typography | Confirmed |
| C6 | Fake dashboard metrics | None found (previous pass removed them); all numbers bind to backend data or are omitted | Confirmed |
| C7 | AI chat interfaces | None present; AI feature decision recorded in PRINTELYX_COMPONENT_INTEGRATION.md | Confirmed |
| C8 | Excessive gradients/glassmorphism | Token audit shows flat surfaces + 1px outlines; two legacy gradient spots removed | DONE |

## D. Verification method

- Desktop: 1280/1440/1920 via the preview panel; mobile: 320/375/390/425;
  tablet: 768/1024 (agent-browser).
- Console errors, hydration warnings, dead controls, horizontal overflow checked
  per route; findings recorded in `PRINTELYX_PAGE_BY_PAGE_PROGRESS.md`.
- Functional flows (auth chain, upload→pay→print, queue actions) re-run after
  visual changes; `bun run lint` + `tsc --noEmit` gates every wave.
