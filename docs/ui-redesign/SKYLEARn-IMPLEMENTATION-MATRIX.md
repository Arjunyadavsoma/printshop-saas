# SKYLEARn Implementation Matrix — Printelyx UI Transformation

Source of truth: `upload/skylearn-DESIGN (1).md` (read in full).
Transformation scope: **presentation layer only** — tokens, typography, radius, spacing,
motion, accessibility. Zero changes to API contracts, Prisma schema, migrations,
payment/printing logic, auth behavior, or data sources.

Baseline recorded before any change (commit `af4ff2a` + local `6d8646a`):
- `bun run typecheck` — PASS (0 errors)
- `bun run lint` — PASS (0 errors, 8 pre-existing warnings)
- `bun run test` — 1200 passed / 32 skipped / 0 test failures; 3 test FILES fail at
  beforeAll because they require a live PostgreSQL (`payment-connection-loss-phase4`,
  `payment-webhook-concurrency-phase3`, `upload-sessions-realtime`) — **pre-existing,
  environmental** (they run green in CI via `test:postgres`).

Repos:
- SaaS: `github.com/Arjunyadavsoma/printshop-saas` — main @ `af4ff2a` (remote) /
  local ahead 1 (artifact-only commit `6d8646a`, pushed with Batch A).
- PrintEXE: `github.com/Arjunyadavsoma/PrintEXE` — main @ `355d51d`, clean, synced.

---

## 1. Architecture facts (verified, not assumed)

| Layer | Mechanism | Files |
|---|---|---|
| Design tokens | CSS custom props in `:root` / `.dark` / `.shop-surface`, exposed to Tailwind 4 via `@theme inline` | `src/app/globals.css` |
| Fonts | `next/font/google` → CSS vars `--font-inter`, `--font-manrope` | `src/app/layout.tsx` |
| Consumer primitives | `src/components/clear/*` — consume `var(--accent)`, `var(--fill)` … | 45+ components |
| Admin/Merchant shadcn | `src/components/ui/*` — consume `bg-primary`, `bg-card`, `--sidebar-*`, `--brand-*` legacy mapping | 49 components |
| Admin shell | `AppShell` (sidebar+topbar) consuming legacy Square tokens | `src/components/layout/app-shell.tsx` |
| Merchant shell | `ShopShell` + `.shop-surface` scope remapping `--shop-*` tokens | `src/components/clear/shop-shell*.tsx` |
| Auth "halo" | dark identity tokens `--halo-*` + `auth.css` | `src/app/auth.css` |
| Consumer revamp flow | `.rv-*` scoped token block | `src/app/globals.css` (bottom) |
| PrintEXE theme | WPF resource dictionaries | `src/PrintShopCompanion.App/Themes/{Colors,Tokens,Components,Light,Dark,Fluent}.xaml` |

Tailwind 4 CSS-first: `@theme inline` in globals.css is authoritative;
`tailwind.config.ts` is v3-compat and not loaded (no `@config` directive).

## 2. Skylearn requirements → implementation strategy

### Colors (mandatory table)

| Token | Value | Implementation |
|---|---|---|
| Sky #3B82F6 | primary actions, active nav | `--accent`, `--brand`, `--primary`, `--sidebar-primary`, `--ring` |
| Sky Bright #60A5FA | hover, soft accents | hover states on primary (`hover:bg-[var(--accent-hover)]`) |
| Sky Deep #1D4ED8 | pressed/focused | `--accent-press`, `--accent-tint-text`, focus borders |
| Sky Soft #DBEAFE | active backgrounds | `--accent-tint`, `--brand-soft`, `--sidebar-accent` |
| Sun #FBBF24 | rewards/achievements ONLY | `--sun` — earnings stars, achievement badges; never primary |
| Sun Bright #FCD34D | achievement highlights | `--sun-bright` |
| Sun Deep #D97706 | sun interaction states | `--warning` stays #D97706 (warning text, AA) |
| Leaf #22C55E | success + progress fills | `--leaf` — progress bar fills, success icons |
| Leaf Soft #DCFCE7 | success backgrounds | `--success-tint` |
| Leaf Deep #16A34A | strong success indicators | `--success` |
| Coral #F87171 | gentle errors (borders/icons) | `--coral` |
| Coral Soft #FEE2E2 | error backgrounds | `--danger-tint` |
| Coral text ≥AA | error TEXT needs 4.5:1 → #B91C1C deep coral | `--danger`, `--danger-text` |
| Berry #A855F7 | secondary accents | `--berry` — analytics accent, tag pills |
| Background #FFFFFF | page background | `--ground` → #FFFFFF |
| Surface #F8FAFC | cards and panels | `--surface` → #F8FAFC |
| Surface Elevated #FFFFFF | dialogs, popovers | `--popover`, `--card-elevated` |
| Surface Sunken #F1F5F9 | inset wells | `--fill` |
| Ink #0F172A | primary text | `--label` (already exact) |
| Ink Muted #475569 | secondary text | `--label-2` (already exact) |
| Ink Subtle #94A3B8 | metadata | `--label-3` kept #64748B for AA (documented); `--ink-faint: #CBD5E1` disabled |
| Outline #E2E8F0 | borders/dividers | `--hairline`, `--border` (already exact) |
| Outline Strong #94A3B8 | strong borders | `--ink-subtle`, separators |

Contrast rules take precedence over raw token values where text is involved
(WCAG AA 4.5:1 minimum, target AAA where feasible) — documented per token.

### Typography

- Body: **Atkinson Hyperlegible** (400/700 + italic — Google Fonts). Body 16px min.
- Display: Hubot Sans is commercial (Monotype) → licensed fallback **Nunito**
  (Google Fonts, full variable weights, rounded terminals — the specified fallback).
- Mono: **JetBrains Mono** (Google Fonts) — scores, codes, timers, tabular data.
- Body letter-spacing 0.01em.
- Role adaptation: consumer = 16px+ body, 18px instructions; merchant/admin keep
  denser scales (caption 14px for table metadata is permitted for parent/teacher-
  equivalent dense layouts per "adapting density to the user role").

### Radius

- Inputs + small chips: 8px → `--radius-input: 8px`, `--radius-sm: 8px`
- Buttons: 16px → `--radius-button: 16px` (replaces 9999px pill)
- Cards: 20px → `--radius-card: 20px`, `--radius-xl: 20px`
- Modals: 28px → `--radius-sheet: 28px` (already), dialog `rounded-[28px]`
- Pills/avatars: 999px → `--radius-chip: 9999px` (unchanged)

### Elevation

- Card resting: 1px #E2E8F0 border + `0 8px 24px rgba(15,23,42,0.06)`; hover: lift.
- Active/selected card: 3px sky border + `0 12px 32px rgba(59,130,246,0.15)`.
- Modal: `0 24px 48px rgba(15,23,42,0.12)` + blurred backdrop.

### Spacing

- 4px base; scale 4/8/12/16/24/32/48/64/96/128. Container 1280px max, 24px desktop
  padding, 20px mobile padding. Section spacing 48px.

### Motion

- Standard 240ms, spring `cubic-bezier(0.34,1.56,0.64,1)`, progress 480ms ease-out,
  reduced-motion honored (existing global rule kept, durations → 120ms per spec).

### Accessibility

- Color never sole signal (existing status = color+icon+text patterns preserved).
- Focus: 2px sky outline globally; inputs get sky border + 4px sky-soft ring.
- Existing focus-visible, aria patterns, sr-only, reduced-motion rules preserved.

## 3. Screen inventory (Phase 1) — SaaS routes

### Consumer (`/`, `/find-a-shop`, `/s/[shopSlug]`, `/shops/[slug]`, `/o/[token]`)
| Route | Screen | Batch |
|---|---|---|
| `/` | Landing page | B |
| `/find-a-shop` | Discovery + search + nearby | B |
| `/s/[shopSlug]` | Shop storefront + order flow (upload→config→preview→pricing→checkout) | B/C |
| `/shops/[slug]` | Shop details page | B |
| `/o/[token]` | Public order tracking (payment + status) | C |
| `/orders`, `/orders/[id]` | Order history + details | D |
| `/auth/*` (login, signup, verify, success) | Consumer auth | J |
| `/profile` | Profile | D |
| `/track` | Track by code | D |
| `/scan` | QR scan | D |
| `/welcome`, `/onboarding` | Welcome/onboarding | D |
| `/about`, `/contact`, `/help`, `/how-it-works`, `/pricing`, `/privacy`, `/terms`, `/refund-policy`, `/download-app`, `/offline` | Info pages | D |
| `/sso-callback` | SSO callback | J |

### Merchant (`/shop/*`) — 20 routes
dashboard, orders + [id], print-jobs, printer, devices, walk-in, payments, billing,
customers, services, reports, staff, settings, setup, qr-poster, register, login,
forgot-password, reset-password (J for auth; E–G for the rest)

### Admin (`/admin/*`)
/, analytics, monitoring, orders + [id], shops + [id], login (J) — H/I

### Shared surfaces
ConsumerShell (tab bar, top nav), ShopShell (3 variants), AppShell (admin),
all `ui/` + `clear/` primitives, empty/error/loading states, toasts, dialogs — A.

## 4. PrintEXE inventory (Phase 1)

Views: MainWindow, LoginView, SetupView (pairing), OverviewView, DashboardView,
OrdersView, OrderDetailsView, PrintQueueView, PrintersView, SyncCenterView,
DiagnosticsView, SettingsView. Themes: Colors, Tokens, Components, Light, Dark,
Fluent, Converters. — Batches K–N (token dictionaries + per-view polish; WPF
compile verified on Windows CI `build-windows.yml`).

## 5. Batch status

| Batch | Scope | Status | Commit (SaaS main) |
|---|---|---|---|
| A | Tokens, fonts, primitives | DONE | 46f7eb5 (+ font fix 84a92ee) |
| B | Consumer nav + discovery | DONE | 2c87fc6 |
| C | Consumer ordering + payment | DONE | 24e54c0 |
| D | Consumer account/history/info | DONE | 6b80d10 |
| E–G | Merchant shell/dashboard/orders/queue/devices/settings (one audit scope) | DONE | 16722c0 |
| H–J | Admin shell + auth screens (all roles) | DONE | token cascade; final comment fix in 3f1b676 follow-ups |
| K–N | PrintEXE theme + typography + views | DONE | PrintEXE 5c927ab + 127f8be (XAML comment repair) |
| O | Responsive + a11y verification | DONE via CI | axe serious/critical = 0 on every public route × 4 viewports (site-audit 3f1b676 success); contrast regression fixed in 54461f6 |
| P | Final audit + regression | DONE | 3f1b676 (all green) + this document |

### Verification evidence (SaaS)

- `46f7eb5` CI success; site-audit failed (Turbopack next/font build bug with
  six static Nunito instances) → fixed in `84a92ee` (Nunito variable-mode
  import; isolated production build verified "Compiled successfully").
- `84a92ee`–`16722c0` site-audit failed on axe color-contrast (Sky #3B82F6
  renders 3.68:1 with white text — fails WCAG AA at normal sizes) → fixed in
  `54461f6` (action accent → Sky Deep #1D4ED8, 6.70:1; pure Sky reserved for
  non-text accents). Confirmed by the same run's green
  Build + Playwright + axe + placeholders + UTR journey steps.
- `54461f6` unit-tier failure: unhandled pg FATAL 57P01 on teardown from five
  pricing-tier pools without error listeners → fixed in `3f1b676` (same
  pattern as 6cee268). All 1228 tests passed throughout.
- **`3f1b676`: CI success + site-audit SUCCESS (full green: build, seeded DB,
  Playwright smoke at 360/390/768/1280, axe serious/critical = 0, placeholder
  sweep, UTR payment journey, unit tier 1228 passed, Lighthouse reported).**
- Local browser verification (pre-sandbox-wedge): homepage, /find-a-shop,
  /s/unknown (not-found), /o/fake-token (error state), /orders, /track,
  /pricing, /about, /help, /shop/login, /admin/login at 1280px and 360px —
  Atkinson body + Nunito headings live, Sky tokens cascading, no horizontal
  overflow, mobile tab bar clear of footer.

### Verification evidence (PrintEXE)

- `5c927ab`: SKYLEARn token transformation (Tokens/Colors/Light/Dark/
  Components.xaml, bundled Atkinson+Nunito OFL fonts, WebUiCatalog parity,
  converters, parity tests updated).
- `127f8be`: XML comment repair (double hyphens are illegal in XML comments —
  MC3000 cascaded into the resource audit). Local verification: all 7
  dictionaries parse; tools/xaml_audit.py = 0 errors (11 pre-existing
  intentional theme-swap warnings). Windows CI status recorded in the final
  audit document.

## 6. Verification plan per batch

1. `bun run typecheck` — must stay 0 errors.
2. `bun run lint` — must stay 0 errors.
3. `bun run test` — no new failures vs baseline (3 PG-file failures are pre-existing).
4. Browser screenshot verification (agent-browser) at 360px + 1280px for touched
   screens — inspect rendered result, not just build output.
5. `git diff` review for accidental backend/logic changes before every commit.
