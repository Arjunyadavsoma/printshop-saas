# Printelyx Homepage — Implementation Report

Date: 2026-02-14 · Branch: `main` (base `025e3be`)

## 1. Initial audit

`docs/homepage/BASELINE-AUDIT.md`. Key finding: `/` was the gated
shopkeeper Operator Console — the public marketplace had no marketing
surface at all. Stack verified: Next.js 16.1.1 / React 19 / Tailwind 4 /
Clear design system + shadcn-ui / Atkinson Hyperlegible + Nunito fonts.

## 2. Industry research

`docs/homepage/INDUSTRY-RESEARCH.md`. Live-inspected (headless Chromium):
Shopify, Stripe, Linear, Notion, Vercel, Printful. Uber Eats and DoorDash
were bot-blocked and are documented as such (patterns cited from public
knowledge, honestly marked). Seven principles extracted and applied.

## 3. Design decisions

- **Reuse, don't invent**: the existing Clear tokens (accent `#1D4ED8`,
  tint `#DBEAFE`, navy ink `#0F172A`, 1120px container, 48px touch
  targets) already ARE the requested blue-and-white identity.
- **Honest product visuals**: AI-generated hero imagery was produced,
  VLM-inspected, and **rejected** (garbled pseudo-text on screens). The
  hero/showcase visuals are real HTML/CSS miniatures of the actual
  product UI (same tokens, same structure: ShopCard, dot timeline, B&W /
  Colour / Mix presets, price bar), labelled "Illustrative preview".
  Zero image payload, sharp at every density, no fake data.
- **Audience separation**: customer journey primary (hero + 3 showcase
  rows); shopkeeper section `#for-shops` on a contrasting light-blue
  surface with its own CTAs; both auth entry points always in the header.
- **Console preserved, not deleted**: the Operator Console moved from `/`
  to `/console` unchanged (one new file, zero console-code edits), linked
  from the shopkeeper section.

## 4. Final homepage structure (in order)

1. Marketing header — sticky, hairline-on-scroll; desktop: logo · How it
   works · For print shops · Why Printelyx · Help · Log in · Shopkeeper
   login · Find-a-shop pill; mobile: logo + Find-a-shop pill + menu.
2. Hero — eyebrow, H1 "Your documents. Printed locally. Without the
   hassle.", description, primary "Find a print shop" + secondary "I run
   a print shop", 3 trust indicators, browser+phone product composition.
3. How it works — 3 numbered steps, icon-centre-to-icon-centre connector.
4. Customer benefits (`#why-printelyx`) — "Everything printing should be."
   4 cards.
5. Product showcase — 3 alternating rows (Discover / Configure / Track),
   each with an accurate UI miniature.
6. Shopkeeper section (`#for-shops`) — "Run a print shop?", 6 real
   capabilities, print-queue miniature, primary + secondary CTA + console
   link.
7. Trust strip — 4 evidence-backed items (0% commission, transparent
   pricing, real local network, 24h file deletion). No fabricated stats.
8. FAQ — 9 questions, real answers (formats, Mix mode, pricing, tracking,
   PrintEXE, no-customer-software), accessible accordions.
9. Final CTA — blue panel, both audience CTAs + pricing link.
10. Footer — the existing shared SiteFooter (every public route linked).

## 5. Components created

| File | Responsibility |
| --- | --- |
| `src/components/homepage/marketing-header.tsx` | client: nav + accessible mobile menu (focus management, Escape) |
| `src/components/homepage/hero-section.tsx` | server: hero copy, CTAs, trust row |
| `src/components/homepage/hero-visual.tsx` | server: browser + phone composition |
| `src/components/homepage/how-it-works.tsx` | server: 3 steps |
| `src/components/homepage/benefits.tsx` | server: 4 benefit cards |
| `src/components/homepage/showcase.tsx` | server: 3 alternating feature rows + miniatures |
| `src/components/homepage/shopkeeper.tsx` | server: shopkeeper section + queue mock |
| `src/components/homepage/trust-strip.tsx` | server: honest trust row |
| `src/components/homepage/faq.tsx` | server: FAQ (client Accordion children) |
| `src/components/homepage/final-cta.tsx` | server: closing conversion panel |
| `src/app/page.tsx` | server: assembly + metadata + JSON-LD + skip link |
| `src/app/console/page.tsx` | the unchanged Operator Console, moved from `/` |

## 6. Existing components reused

- `SiteFooter` (clear/site-footer) — homepage footer, unchanged.
- `Accordion` (clear/accordion) — FAQ (one fix: titles wrap instead of
  `truncate`, an improvement for all its callers).
- Design tokens, type utilities, focus-visible ring, fonts — all reused;
  no new tokens, no new dependencies.

## 7. Routes connected (all verified live, HTTP 200 + clicked through)

`/find-a-shop` (primary CTA, header + hero + final) · `/shop/register`
("I run a print shop", "Explore Printelyx for shops") · `/shop/login`
(shopkeeper login) · `/auth/login` (Log in) · `/auth/signup` (footer) ·
`/console` (operator console) · `/how-it-works` · `/pricing` · `/help` ·
`/about` · `/contact` · `/track` · `/download-app` · `/terms` ·
`/privacy` · `/refund-policy` · in-page anchors `#for-shops`,
`#why-printelyx`. Logo → `/` from external pages.

## 8. Responsive behaviour

Screenshots at 320/360/390/430/640/768/1024/1280/1440/1920 in
`docs/homepage/screenshots/`. Mobile-first: single-column hero (copy →
CTAs → visual), stacked phone below the browser card; tablet: 2-up
benefit grids, single-column showcase; desktop: 1120px container,
two-column hero, alternating showcase, 4-up benefits. VLM QA passed at
every width (no overflow/clipping/overlap).

## 9. Accessibility

- **axe-core audit: 0 violations** (serious + moderate + minor) at
  320/390/1280. Fixed during the audit: 11 color-contrast nodes (mockup
  micro-text on tinted surfaces, opacity-dimmed card), 1
  label-content-name-mismatch (logo aria-label vs visible text).
- Skip link (first Tab stop, scrolls past the sticky header via
  `scroll-mt-16`); semantic landmarks (banner/main/section/contentinfo,
  each section `aria-labelledby`); single H1; logical heading order.
- Mobile menu: focus moved in on open, Escape closes, focus returns to
  the toggle, `aria-expanded`/`aria-controls` wired.
- FAQ accordions: WAI-ARIA pattern, keyboard operable.
- Keyboard-only navigation verified (Tab order: skip link → logo → nav).
- `prefers-reduced-motion`: existing Clear handling + the queue mock's
  pulse dot gets `motion-reduce:animate-none`.

## 10. SEO

Homepage-local metadata: title "Printelyx — Find Local Print Shops and
Order Printing Online"; description; canonical `https://printelyx.cc.cd`;
Open Graph (1200×630 image with alt); Twitter summary_large_image. Valid
JSON-LD: `Organization` + `WebSite` with a `SearchAction` targeting the
real `?q=` search on `/find-a-shop`. robots.txt allows `/` (protected
areas already disallowed). Verified rendered in HTML.

## 11. Performance (dev server measurements — not production claims)

| Metric | Mobile 390 | Desktop 1280 |
| --- | --- | --- |
| TTFB | 235 ms | 194 ms |
| FCP | 667 ms | 387 ms |
| CLS (full scroll) | **0** | **0** |
| JS transferred | 1.12 MB (dev, unminified, incl. shared root-layout chunks) |
| CSS | 42 KB |

The homepage itself is server-rendered; client JS is limited to the
mobile menu, FAQ accordions, and the shared root layout providers. No
images ship (all visuals are CSS). Lighthouse was not run (no production
build in this environment); numbers above are honest dev-mode
measurements.

## 12. Functional test results

- FAQ expand/collapse: PASS (aria-expanded true/false, answer region
  renders, collapses back).
- Mobile menu open → links present → Escape closes → focus restored: PASS.
- Header "Find a shop" → `/find-a-shop` (real discovery page renders): PASS.
- "I run a print shop" / "Explore Printelyx for shops" → `/shop/register`: PASS.
- "Log in" → `/auth/login` ("Welcome Back"): PASS.
- "Shopkeeper login" → `/shop/login` ("Sign in to your shop"): PASS.
- "Open the operator console" → `/console` (login-gated console renders): PASS.
- "See how pricing works" → `/pricing`: PASS.
- Logo → `/`: PASS. Skip link → main: PASS. Tab order: PASS.
- All 16 linked routes: HTTP 200.
- Browser console: zero errors, zero warnings on fresh sessions
  (a hydration warning seen mid-development was diagnosed as a stale
  Turbopack CSS chunk + HMR artifact, not a code defect — verified clean
  on fresh sessions).

## 13. Visual test screenshots

`docs/homepage/screenshots/`: `w320 … w1920` (10 full-page widths),
`mobile-390-hero.png`, `mobile-390-menu.png`, `desktop-1440-hero.png`.

## 14. Build result

- ESLint: **0 errors** (22 pre-existing warnings, all in the unrelated
  `src/components/ui/map.tsx`).
- TypeScript (`tsc --noEmit`): **clean**.
- Dev server: compiles and serves `/` and `/console` without errors.
- Production build: **not run** (this environment forbids
  `next build`; Vercel CI builds on push).

## 15. Git commit

Committed on `main` (see `git log` — "feat(homepage): public marketing
homepage at /, operator console moved to /console"). Files changed:
`src/app/page.tsx` (rewritten), `src/app/console/page.tsx` (new),
`src/components/homepage/*` (10 new), `src/components/clear/accordion.tsx`
(wrap fix), `docs/homepage/*` (audit, research, report, screenshots).

## 16. Push status

**Pushed**: `93168a7` → `origin/main` (`025e3be..93168a7`). Production
(`printelyx.cc.cd`) updates only when the repo's Vercel deployment of
this commit runs — no manual deployment was performed.

## 17. Remaining limitations (honest)

- **Not deployed**: production (`printelyx.cc.cd`) is untouched — no
  deployment was authorised/performed; the change goes live only when
  the repo's Vercel deployment runs.
- **Lighthouse not run**: no production build available here; CWV
  targets are not claimed as achieved.
- **find-a-shop and other public pages** still use the slim `SiteHeader`
  app chrome rather than the new marketing header — consistent with
  their role as app pages, but a future task could unify them.
- The `?q=` search action is wired to the real page, but shop data
  availability depends on the production database.
- Playwright browsers in this environment are a different version than
  the installed `@playwright/test` expects; audits were executed with
  the available chromium build + agent-browser + axe-core injected
  directly.
