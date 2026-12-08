# Motion Implementation Baseline — Printelyx

Date: 2026-12-08 · Repo HEAD: `f6971d8` · Dev server: Next.js 16.1.3 (Turbopack), port 3000

Scope: website-wide motion/interaction upgrade. **Same design, same layout — only
motion and interaction quality improve.** No redesign, no backend changes, no
route changes, no new dependencies.

---

## 1. Existing animation infrastructure

| Layer | Location | State |
|---|---|---|
| Animation library | `framer-motion ^12.23.2` (package.json) | Installed and already used by 4 `clear/` components |
| JS motion utilities | `src/lib/motion/index.ts` | `MOTION` constants (240ms standard / 480ms progress / spring / out-quint), `useReducedMotion()`, `useCountUp()` |
| CSS motion tokens | `src/app/globals.css` @theme (lines 32–36) | `--ease-out-quint`, `--ease-spring`, `--duration-standard: 240ms`, `--duration-progress: 480ms` |
| Global reduced-motion rule | `src/app/globals.css` (lines 817–826) | All animations/transitions collapse to 0.01ms; essential color/opacity transitions get 100ms |
| Tailwind animation plugins | `tailwindcss-animate`, `tw-animate-css` | Present; Radix `ui/` primitives use them |
| Shared interaction components | `src/components/interactions/` | `SlidingPillTabs`, `CountUp`, `ArrowCTA`, `ProgressRing` + `interactions.test.tsx` |
| Framer Motion usage today | `clear/toast.tsx`, `clear/banner.tsx`, `clear/accordion.tsx`, `clear/sheet.tsx` | Enter/exit + layout animations for overlays |

**Conclusion:** a suitable animation stack already exists (CSS tokens + rAF hooks +
framer-motion for overlays). **No new dependency is required.** The shared motion
system will extend `src/lib/motion/` and `src/components/interactions/`.

## 2. Existing reusable components (must be reused, not replaced)

- **`clear/` kit** (~50 components, consumer app): `button` (Primary/Tinted/Destructive/Text
  + `IconButton`), `segmented-control` (already has a sliding indicator, 200ms),
  `sheet` (framer-motion exit animations), `accordion` (framer-motion height),
  `toast`, `banner`, `skeleton` (shimmer), `status-timeline`, `upload-dropzone`
  (dragover color feedback only), `stepper`, `number-stepper`, `switch`, `chip`,
  `radio-row`, `price-bar`, `price-breakdown`, `payment-sheet`, `file-card`,
  `page-tile` (150ms flip), `skeleton` (1.6s shimmer).
- **`auth/` kit**: `AuthShell`, `AuthHeader`, `AuthTextField`, `PasswordField`
  (eye toggle), `PrimaryAuthButton`, `AuthDivider`, `AuthBanner` — themed via
  `AuthTone` (consumer / shop / admin).
- **`ui/` shadcn kit**: `tabs`, `dialog`, `dropdown-menu`, `tooltip`, `sheet`,
  `alert-dialog`, `select`, `switch` — Radix primitives with tw-animate-css classes.
- **`console/` kit** (shopkeeper): `shell` (sidebar + topbar + mobile bottom tabs),
  13 views (`overview`, `orders`, `queue`, `printers`, `devices`, `customers`,
  `pricing`, `reports`, `notifications`, `diagnostics`, `settings`, `account`,
  `login`).
- **`interactions/`**: `SlidingPillTabs` (glide pill), `CountUp`, `ArrowCTA`
  (arrow nudge), `ProgressRing` (SVG arc draw).
- **`homepage/`**: `marketing-header` (mobile menu), `hero-section`, `hero-visual`,
  `how-it-works`, `benefits`, `showcase`, `shopkeeper`, `faq` (accordion),
  `trust-strip`.

## 3. Routes affected (discovered from `src/app/`)

**Consumer (mobile-first):** `/` · `/find-a-shop` · `/s/[shopSlug]` (shop page →
SmartPrintStudio flow: Upload → Print Settings → Preview → Payment → Confirmation)
· `/o/[token]` (order tracking) · `/track` · `/orders` · `/profile` · `/scan` ·
`/auth/login|signup|verify|success` · `/pricing` · `/how-it-works` · `/about` ·
`/contact` · `/help` · `/welcome` · `/onboarding` · public info pages
(`/privacy`, `/terms`, `/refund-policy`).

**Shopkeeper (desktop-first):** `/console` (single-page workspace, 13 client views)
· `/shop/*` portal (login, register, dashboard, orders, print-jobs, reports,
analytics, settings, devices, printer, billing, walk-in, staff, customers...).

**Admin (out of scope for motion work beyond shared kit):** `/admin/*`.

Server/client split: marketing pages are server components with small client
islands (mobile menu, FAQ accordions, studio steps). The console and studio are
fully client. All animation work stays in client components — SSR/hydration
boundaries are preserved (`CountUp` renders final value server-side first).

## 4. Functional behavior that must be preserved (hard constraints)

1. Consumer checkout flow: Upload → Print Options → Preview → Payment →
   Confirmation — no payment state transitions or order submission logic change.
2. Financial values are authoritative: price bar/breakdown must always render the
   real computed amount — no animated totals that could read as a different price
   at any frame (count-ups only on **noncritical statistics**).
3. All existing ARIA contracts (roles, aria-pressed, aria-live regions,
   roving tabindex in segmented control) stay intact.
4. 44px minimum touch targets, `*:focus-visible` global ring, iOS 16px input text.
5. Reduced-motion: global CSS rule already collapses animation; new JS-driven
   effects must check `useReducedMotion()` and skip.
6. No timers driving business logic; animations never gate an action.

## 5. Baseline test results (pre-implementation)

| Check | Result |
|---|---|
| `bun run typecheck` | PASS (0 errors) |
| `bun run lint` | 0 errors, 21 warnings (pre-existing unused eslint-disable directives) |
| `bun run test:unit` | 1379 passed / 39 skipped; **4 test files fail — pre-existing, all require live PostgreSQL** (absent in sandbox): `console/seed-safety`, `payments/payment-connection-loss-phase4`, `payments/payment-webhook-concurrency-phase3`, `pipeline/upload-sessions-realtime` |
| Dev server | Ready on :3000, no hydration errors on `/` |
| `interactions.test.tsx` | PASS (baseline for new motion tests) |

## 6. Known issues discovered before implementation

1. `src/components/interactions/` primitives exist but are referenced by only 4
   files (`portal/order-timeline`, `shop/dashboard`, `admin`, tests) — the shared
   motion layer is underused; most pages have no motion at all.
2. Buttons (`clear/button`, `auth-ui` buttons, console buttons) have no press
   feedback (no active scale) — hover color only.
3. `clear/upload-dropzone` changes border color on dragover but has no
   transition timing — instant snap, no scale/soft feedback.
4. Auth pages have no animated tab/segment transitions between login/signup
   mode switches (state swap is instant).
5. No icon morphing anywhere (eye toggle is an instant icon swap; accordion
   chevron does not rotate).
6. Console view switches are instant conditional renders — no directional
   feedback, though the console has a view-history stack making direction
   meaningful.
7. Studio step changes (`SmartPrintStudio`) render instantly — no directional
   slide between steps.
8. `clear/segmented-control` already slides (200ms) — good; `SlidingPillTabs`
   (240ms spring) exists — reuse both; do not duplicate.
9. Number displays (dashboard stats) are static in most views; `shop/dashboard`
   already uses `CountUp` — extend pattern to console overview only where
   noncritical.
10. No `prefers-reduced-motion` handling needed for new CSS (global rule covers
    it) but JS effects (spotlight, magnetic) need explicit guards.

## 7. Safety rules for this implementation

- No large-scale refactoring; small, isolated, reversible changes.
- Reuse `clear/`, `auth/`, `ui/`, `interactions/` kits — never duplicate.
- Transform/opacity only for new animations (no layout property animation).
- Every new JS effect: cleanup on unmount, reduced-motion guard, touch-device
  guard where pointer-based.
- No fake loading states; no animation that could misrepresent a payment or
  order state; no undo for irreversible operations.
- Existing tests must keep passing; new motion tests target
  `src/components/interactions/` colocated test file pattern.
