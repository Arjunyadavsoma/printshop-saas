# PRINTELYX DESIGN SYSTEM

The single design foundation for all three portals. Canonical token source:
`src/app/globals.css` (SKYLEARn/Clear v3). Component libraries: `src/components/clear/*`
(consumer-grade, mobile-first) + `src/components/ui/*` (shadcn primitives)
+ `src/components/portal/*` (shop/admin data surfaces). History:
`docs/ux/DESIGN_SYSTEM.md`, `docs/design-revamp/DESIGN_SYSTEM.md`.

## 1. Portal identities (one product, three voices)

| Portal | Primary | Accent | Surfaces | Layout bias | Density |
|---|---|---|---|---|---|
| **Consumer marketplace** | Sky Deep `#1D4ED8` (`--sky-deep`) | Sky `#3B82F6` for non-text accents | White/neutral, generous padding | Mobile-first, bottom tab bar on mobile | 16px+ body, roomy cards |
| **Shopkeeper portal** | Steel `#334E68` (`--shop-steel`) | Violet `#5B4BC4` (`--shop-accent`) for CTAs/links/active nav/focus rings | White surfaces, 1px outlines, dense tables | Desktop-first, sidebar; tablet collapses gracefully | 14–15px tables, compact rows |
| **Admin portal** | Steel foundation | Controlled violet accents (marks, active states) | Same steel family, denser | Desktop-first, wide tables, safe mobile overflow | Densest; every number binds to real data |

WCAG anchors documented in `globals.css`: `#5B4BC4` 6.47:1 with white text;
`#334E68` 15.6:1; `#1D4ED8` 6.7:1+.

## 2. Tokens (consumed via CSS vars — never hardcode)

- **Color**: `--sky/-deep/-soft`, `--sun` (rewards ONLY), `--leaf` (success),
  `--coral` (gentle errors), `--berry` (info tints), `--ground`, `--surface`,
  `--label/-2/-3` (ink scale), `--hairline`, `--track`, `--fill`;
  shop overrides: `--shop-steel`, `--shop-accent(-press/-soft)`, `--shop-ink`;
  auth tones: `auth.css` `data-tone="consumer|shop|admin"`.
- **Shadows**: `--shadow-xs/card/card-hover/pop` — flat surfaces with 1px
  outline borders are the default; elevation is earned (hover, modals only).
- **Typography**: body = Atkinson Hyperlegible (`--font-body`, dyslexia-friendly,
  400/700); display = Nunito (`--font-display`); mono for IDs/codes. Never mix
  in a third family. Headings hierarchy: 28/22/16/14 with named weights — no
  off-scale sizes.
- **Radii**: `--radius-*` scale (cards 16, controls 8–10, pills full).
- **Focus**: `focus-visible` rings from `--color-ring`; every interactive
  element must show one — no exceptions.
- **Motion**: 150–250ms; `prefers-reduced-motion` honored globally
  (`tw-animate-css` + manual guards). No scroll-jacking, no parallax.

## 3. Geometry rules

- Content max width: consumer 1152px; shop/admin fluid with 24px gutters.
- Touch targets ≥ 44px on consumer mobile; portal table rows ≥ 40px.
- Breakpoints: 320/375/390/425 (mobile) · 768/1024 (tablet) · 1280/1440/1920
  (desktop) — all pages must survive the full range without horizontal scroll
  (tables may scroll within their own container, never the page).

## 4. Component selection rules

1. Consumer flows use `clear` components first (48 available).
2. Data-heavy portal surfaces use shadcn/ui tables + `portal/*` wrappers.
3. Cards only when grouping genuinely helps — not as a default layout unit.
4. One CTA style per surface: PrimaryButton (portal accent), never two
   competing primaries.
5. Empty/error/loading: `empty-state` / `error-state` / `skeleton` — never
   blank screens, never spinners-as-content.

## 5. Copy rules

- Sentence case everywhere. No exclamation marks in UI chrome.
- Numbers: real data or absent — fabricated metrics are a defect.
- Statuses use the platform vocabulary (`ready`, `needs review`,
  `printing`) — never invent states.

## 6. AI-surface policy

No chat UI exists. Any future AI surface must land backend-first
(see `PRINTELYX_COMPONENT_INTEGRATION.md`); simulated responses are a
release blocker.
