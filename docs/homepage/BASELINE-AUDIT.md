# Printelyx Homepage — Baseline Audit

Date: 2026-02-14 · Auditor: homepage redesign task, Phase 0
Repo: `Arjunyadavsoma/printshop-saas` @ `main` @ `025e3be` (clean tree)

## 1. Stack (verified from `package.json`)

| Concern | Actual |
| --- | --- |
| Framework | Next.js 16.1.1 (App Router, Turbopack dev) |
| React | 19 |
| Language | TypeScript 5 (strict) |
| Styling | Tailwind CSS 4 (`@tailwindcss/postcss`) |
| Component library | Two coexisting systems: **shadcn/ui** (`src/components/ui/*`, Radix) and the product's own **Clear design system** (`src/components/clear/*`) |
| Icons | lucide-react |
| Motion | framer-motion 12 (already used by Clear accordion etc.) |
| Fonts | `next/font/google`: Atkinson Hyperlegible (body), Nunito (display), JetBrains Mono (mono) |
| Auth | JWT email+password (`POST /api/v1/auth/login`) + optional Clerk Google sign-in; light-only theme forced via next-themes `forcedTheme="light"` |
| DB | Prisma (PostgreSQL in prod/migrations) |
| Tests | Vitest (unit/integration) + Playwright (`test:e2e`, `test:audit` includes axe-core) |

## 2. Current homepage (`src/app/page.tsx`)

`/` is currently the **PRINTELYX Operator Console** — a shopkeeper-only
single-page workspace (client-side view routing) gated behind a login. It was
built in an earlier sandbox session that could expose only one route.

Consequences:

- There is **no public marketing homepage**. Unauthenticated visitors to `/`
  see only a login screen — the marketplace is invisible to new customers.
- The console is a real, working shopkeeper tool (backed by the secured
  `/api/console/*` API) and must be preserved, not deleted.

Decision for this task: move the console entry to a dedicated `/console`
route (one new file, zero code changes to the console itself) and build the
new public homepage at `/`. The real shopkeeper auth flow remains
`/shop/login` → `/shop/dashboard`; the homepage links to those, and the
shopkeeper section additionally links the console.

## 3. Route map (all verified to exist as real pages)

| Purpose | Route | Notes |
| --- | --- | --- |
| Customer login | `/auth/login` | real JWT login, role-aware redirect |
| Customer registration | `/auth/signup` | Clerk Google sign-up + handoff to shop wizard |
| Shopkeeper login | `/shop/login` | real, same credential store, Google optional |
| Shopkeeper registration | `/shop/register` | 1109-line real wizard (account → shop → services → pricing) |
| Shop onboarding/setup | `/shop/setup` | post-registration setup |
| Find a shop | `/find-a-shop` | real: geolocation + text search + service/open filters + map |
| Shop details / ordering | `/shops/[slug]`, `/s/[shopSlug]` | real shop page + order flow |
| Customer orders | `/orders`, `/orders/[id]` | real |
| Order tracking | `/track` | real lookup by order number |
| Customer profile | `/profile` | real |
| Shopkeeper dashboard | `/shop/dashboard` | real (orders, printers, devices, billing, staff, walk-in, reports…) |
| Operator console | `/` → moving to `/console` | this task |
| How it works | `/how-it-works` | real content page (InfoShell) |
| Pricing | `/pricing` | real |
| Help centre | `/help` | real |
| About / Contact | `/about`, `/contact` | real |
| Privacy / Terms / Refunds | `/privacy`, `/terms`, `/refund-policy` | real |
| Download app | `/download-app` | real |
| Customer onboarding carousel | `/onboarding` | real (3 screens) |

## 4. Verified product capabilities (homepage may only claim these)

- Location-aware nearby-shop discovery (lat/lng + radius 1–25 km, text search,
  service filter, open-now filter) — `GET /api/shops/nearby`.
- Upload formats: `.pdf .jpg .jpeg .png .webp .heic .docx .pptx .xlsx`.
- Per-page options: black-and-white / colour / mixed, page selection, preview.
- Per-page pricing shown before checkout (`pricingSummary` from the API).
- Payment: UPI direct to the shop — **0 % commission** (verified on /about).
- Order tracking until pickup, with pickup code; files auto-deleted
  **24 hours after pickup** (retention SLA mirrored by the cleanup cron).
- Shopkeeper side: orders, printers, print queue, devices (PrintEXE Windows
  companion), pricing, reports, staff, walk-in mode, QR poster.
- **No ratings/review system** — the API always returns `rating: null`,
  `reviewCount: 0`. The homepage must not fabricate ratings, counts,
  testimonials or shop numbers.

## 5. Existing reusable components

- `SiteFooter` (`clear/site-footer`) — brand + 4 link groups + copyright; used
  by all public pages. **Reuse as the homepage footer.**
- `SiteHeader` (`clear/site-header`) — slim app-chrome bar (Help/Track/Pricing
  links). Too minimal for the marketing homepage's nav + dual-auth needs → a
  dedicated marketing header is required (new, small, focused).
- `Accordion` (`clear/accordion`) — accessible WAI-ARIA accordion with
  reduced-motion support. **Reuse for FAQ.**
- `ConsumerTabBar`, `InfoShell`, `Chip`, `Sheet`, buttons etc. — available if
  needed.

## 6. Design tokens (existing — no new tokens invented)

From `globals.css` / `clear/tokens.ts`:

- Accent: `--accent #1D4ED8` (Sky Deep), press `#1E40AF`, tint `#DBEAFE`.
- Text: `--label #0F172A` (navy ink), `--label-2 #475569`, `--label-3 #64748B`.
- Surfaces: `--surface #F8FAFC`, elevated `#FFFFFF`, sunken `--fill #F1F5F9`.
- Hairline `#E2E8F0`; success `#16A34A`; danger `#DC2626`.
- Container: `max-w-[1120px]`; card radius 14–22 px; touch target ≥ 48 px.
- Type: Nunito display / Atkinson Hyperlegible body (both already loaded via
  `next/font` in the root layout — zero new font cost).

This is already the requested blue-and-white identity — the redesign uses it.

## 7. Current limitations being fixed

| Area | Problem |
| --- | --- |
| Public entry | `/` is a gated console; no marketing surface exists |
| Mobile | Console was desktop-first; no mobile marketing nav exists |
| SEO | Homepage title/description inherited from root layout defaults (console-era) |
| Conversion | No hero, no customer/shopkeeper journeys, no FAQ, no CTAs to real flows |
| Accessibility | Console login was the only thing a keyboard user could reach |

## 8. Proposed changes (Phase 2+ of this task)

1. New `/console` route hosting the unchanged Operator Console.
2. New public homepage at `/`: marketing header (desktop nav + accessible
   mobile menu), hero + product visual, 3-step how-it-works, benefit cards,
   product showcase, shopkeeper section, honest trust row, FAQ accordion,
   final CTA, existing `SiteFooter`.
3. Homepage-local metadata (title/description/OG/Twitter) + JSON-LD
   (Organization + WebSite only — both truthful).
4. Generated hero artwork in brand blues (Image-Generation skill), delivered
   through `next/image` with correct sizing and priority handling.
5. No new dependencies; no new design tokens; no route changes other than the
   console move.
