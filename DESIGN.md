---
name: Printelyx Shopkeeper Console
description: Desktop-first print-shop operating console — steel-blue brand foundation, blue-violet interactive accents, white data surfaces.
colors:
  steel: "#334E68"
  steel-deep: "#243B53"
  accent: "#5B4BC4"
  accent-press: "#3A2D97"
  accent-soft: "#F1EFFF"
  light-steel: "#D8E1E6"
  surface: "#FFFFFF"
  bg: "#F5F7FA"
  ink: "#172033"
  ink-2: "#64748B"
  ink-3: "#94A3B8"
  border: "#E2E8F0"
  side-border: "rgba(255, 255, 255, 0.10)"
  side-text: "rgba(255, 255, 255, 0.72)"
  side-text-on: "#FFFFFF"
  success: "#16A34A"
  warning: "#D97706"
  danger: "#DC2626"
typography:
  display:
    fontFamily: "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.3
  overline:
    fontFamily: "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0.06em"
rounded:
  control: "10px"
  control-sm: "8px"
  card: "14px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  sidebar:
    backgroundColor: "{colors.steel}"
    textColor: "{colors.side-text}"
    width: "248px"
    height: "100dvh"
  sidebar-collapsed:
    backgroundColor: "{colors.steel}"
    width: "76px"
  nav-item:
    textColor: "{colors.side-text}"
    rounded: "{rounded.control}"
    height: "36px"
  nav-item-active:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.side-text-on}"
    rounded: "{rounded.control}"
    height: "36px"
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.side-text-on}"
    rounded: "{rounded.pill}"
    height: "40px"
  button-primary-hover:
    backgroundColor: "{colors.accent-press}"
  count-pill:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.side-text-on}"
    rounded: "{rounded.pill}"
    height: "18px"
  status-pill:
    rounded: "{rounded.pill}"
    typography: "{typography.label}"
  kpi-card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.card}"
    padding: "16px"
---

# Design System: Printelyx Shopkeeper Console

## Overview

**Creative North Star: "The Steel Counter"**

The shopkeeper console is a calm operating counter in steel and paper: one deep steel-blue surface (the sidebar) carries the brand and the wayfinding; everything the shopkeeper works in — orders, payments, printers — happens on white surfaces laid on a soft grey ground. Blue-violet is reserved for interaction: it marks the active destination, the primary action, the focus ring, and nothing else. [user-pinned direction, implemented as the --shop-* token set]

This system governs the shopkeeper portal only — every route under /shop/* including login and register. The customer storefront and admin console use the consumer Clear system and its own tokens; shopkeeper work never restyles them, and consumer blue (#2563EB) never appears on shopkeeper surfaces. [user-pinned scope]

Density is a feature, not a compromise: 36px navigation rows, compact tables, a 64px topbar. The premium enterprise feel comes from precision — one shell, consistent tokens, tabular numerals, real data — not from decoration or generous empty margins. [user-pinned: premium enterprise]

**Key Characteristics:**
- One steel surface per screen: the sidebar (248px, collapsing to a 76px icon rail).
- Blue-violet marks interactive state only (active nav, primary actions, links, focus).
- White data surfaces on a soft grey ground (#F5F7FA); data never floats on dark or tinted backgrounds.
- Desktop-first operating layout (sidebar chrome at 1024px and up; mobile top bar + 5-tab bottom nav below).
- Compact, calm density: 36px rows, 64px topbar, tabular numerals for money and counts.
- Real data only — empty shops show real zeros, never demo numbers.

## Colors

A steel-and-paper identity with a single violet interactive accent.

### Primary
- **Steel Blue** (#334E68): the sidebar foundation and brand surface. The only deep color allowed to fill a large area.
- **Deep Steel** (#243B53): pressed/hover depth on the steel surface.
- **Light Steel** (#D8E1E6): subtle dividers where steel meets steel.

### Secondary
- **Violet Accent** (#5B4BC4): active navigation, primary actions, links, focus rings — the interactive voice of the console.
- **Blue-Violet Press** (#3A2D97): hover/pressed state on accent.
- **Pale Violet** (#F1EFFF): selected-row tints and highlighted backgrounds.

### Neutral
- **Surface** (#FFFFFF): cards, tables, panels, the topbar.
- **Background** (#F5F7FA): the content-area ground.
- **Ink** (#172033): headings and important content.
- **Ink-2** (#64748B): secondary content and descriptions.
- **Ink-3** (#94A3B8): metadata, placeholders, hints.
- **Border** (#E2E8F0): card, table, and divider hairlines.

### Named Rules
**The Steel Is Structure Rule.** Steel fills exactly one thing per screen: the sidebar and its brand mark. It is never a content background, never a button, never a heading color.

**The Violet Means Interactive Rule.** Blue-violet appears only on what is clickable, active, or focused. If it is not interactive, it is not violet.

**The Status Trinity Rule.** Success #16A34A, Warning #D97706, Danger #DC2626 are the only status colors, and every status pill carries a text label — status is never color alone.

## Typography

**Display Font:** Inter (with system-ui fallback)
**Body Font:** Inter (with system-ui fallback)
**Label Font:** Inter at 11-12px semibold for labels and pills; ui-monospace only for identifiers.

**Character:** One family, sized by role. The enterprise feel comes from weight discipline (600 for structure, 400-500 for reading) and tabular figures wherever money or counts appear.

### Hierarchy
- **Display** (600, 24px / 30px on wider screens, line-height 1.2, tracking -0.025em): page headings (h1).
- **Title** (600, 15px, tracking -0.01em): topbar page title, card and section headings.
- **Body** (400-500, 14px, line-height 1.5): table content, descriptions, form fields.
- **Label** (600, 12px): status pills, buttons, table headers.
- **Overline** (600, 11px, +0.06em, uppercase): sidebar section headings ("Operations", "Catalog", "Manage") and the "Shop" identity label.

### Named Rules
**The Tabular Money Rule.** Every amount and count uses tabular figures (font-feature "tnum"); numeric table columns are right-aligned.

## Layout

A three-part application shell: a sticky steel sidebar (248px expanded, 76px collapsed, preference persisted per device) | a 64px white topbar (sticky, "/" separator + page title, "View customer app" link, shop-initial avatar) | the content area on #F5F7FA with white surfaces.

- At 1024px and up (lg): sidebar + topbar chrome. The dashboard runs a 4-column KPI grid at 1280px and up, stepping down as the viewport narrows; tables run full-width with sticky headers on long lists.
- Below 1024px: mobile chrome — compact top bar plus a five-tab bottom navigation (Home, Orders, Payments, Printers, More); tables become readable cards or controlled horizontal scrolling; forms collapse to one column. No shopkeeper functionality is removed.
- Spacing rhythm: Tailwind's 4px base scale; section spacing 24px; card padding 16px.
- The shell mounts each page exactly once and switches chrome with CSS visibility only (`hidden lg:flex` / `lg:hidden`), never by mounting the page per breakpoint.

## Elevation & Depth

Flat by default; depth is a response, not a decoration. The steel sidebar and the topbar cast no shadows. Cards sit on the ground with a hairline border and a barely-there shadow; only floating layers get real elevation.

### Shadow Vocabulary
- **shadow-xs** (`0 1px 2px 0 rgb(16 24 40 / 0.05)`): resting micro-elements.
- **shadow-card** (`0 1px 3px 0 rgb(16 24 40 / 0.07), 0 1px 2px -1px rgb(16 24 40 / 0.06)`): cards and panels.
- **shadow-pop** (`0 10px 30px -8px rgb(16 24 40 / 0.18), 0 4px 10px -4px rgb(16 24 40 / 0.08)`): menus, popovers, dialogs.
- **Accent focus glow** (`0 0 0 3px rgba(91, 75, 196, 0.18)`): keyboard focus rings and the brand mark. (Known drift: shop-shell.tsx still hardcodes the legacy indigo rgba(99,102,241,0.18) on the brand mark; align to the accent's rgba on the next pass.)

### Named Rules
**The Flat Chrome Rule.** Chrome (sidebar, topbar, navigation) is flat. Shadows belong to floating layers and focus states only.

## Shapes

Controls are quietly rounded; identity elements are precise. Navigation items and icon controls: 10px radius (small controls 8px). Cards and grouped surfaces: 14px. Status pills, count pills, and the shop avatar: full pill (9999px). Primary buttons follow the shared Clear button family — fully rounded pills. The brand mark is an 8px-rounded square with an accent fill and glow. Icons are Lucide at 20px with strokeWidth 1.75 in chrome.

## Components

### Sidebar
Deep steel (#334E68), full height, sticky; 248px expanding to a 76px icon rail. Brand row (64px, flush with the topbar): accent mark + "Printelyx" in white 15px semibold. Shop identity overline ("SHOP" 10px uppercase) + shop name (13px). Three grouped sections — Operations (Dashboard, Orders, Print Jobs, Payments), Catalog (Customers, Services, Devices, Printers), Manage (Reports, Staff, Billing, Settings) — with 11px uppercase section headings and 36px rows (40px when collapsed), 10px radius, Lucide icons at 20px / strokeWidth 1.75. Active item: violet fill, white text, aria-current="page". Inactive: white at 72%, hover white at 6%. Pending-count pills (18px, pill, 11px tabular semibold): violet for orders, warning for payments. Collapsed state shows 7px dot indicators ringed in steel, with icon tooltips. Sign-out pinned in the footer above a hairline.

### Topbar
64px, white surface, bottom hairline, sticky. Left: sidebar collapse toggle (36px, 10px radius), a "/" separator, and the page title (15px semibold, tracking-tight). Right: "View customer app" link (13px medium, 8px hover tile) and the shop-initial avatar (36px circle, violet fill, pressing to #3A2D97).

### Mobile chrome
Below 1024px: compact top bar plus a five-tab bottom navigation — Home, Orders, Payments, Printers, More — using the same steel/violet accent logic, comfortable touch targets, and the full feature set.

### Buttons
From the shared Clear button family: primary is the violet accent fill (#5B4BC4) with white text and a pill radius, pressing to #3A2D97; tinted variant for secondary actions; destructive variant (surface, danger text, hairline border) for cancel/remove; text variant for inline tertiary actions. Focus: accent glow. Icon-only chrome controls use a 10px radius.

### Status pills
Rounded-full, 12px semibold (from the shared StatusPill), one per order state — To confirm (awaiting_payment), Queued (paid), Printing, Ready, Collected, Cancelled, Refunded — each with its text label always present. Incumbent tints come from the shared Clear tint tokens: warning tint for to-confirm, accent tint for printing, success tint for ready/collected, danger tint for errors and refunds. Direction note: as surfaces are touched, the printing pill's shared consumer accent tint should migrate to the shopkeeper pale violet (--shop-accent-soft, #F1EFFF), keeping the --shop-* set the only palette on shopkeeper surfaces.

### Data tables
The core shopkeeper surface: orders, print jobs, payments, customers, staff, devices. Clear column headers (12px label weight), consistent row heights, hairline row separators (#E2E8F0), right-aligned tabular numerals, readable status pills, row actions, and search/filter/sort where the backend supports it (orders: date, payment method, sort), pagination where lists grow. Sticky headers on long lists. Avoid oversized cards where a table is more efficient.

### KPI cards
White, 14px radius, hairline border, shadow-card, 16px padding; only backend-supported metrics; large semibold tabular values; an empty shop shows real zeros.

### Realtime and audit surfaces
A live/connecting indicator on the dashboard (realtime socket), order activity fed by socket events, and the payment-event audit table (search, provider/status filters, pagination, signature indicator) — all real data, no simulated feeds.

### Empty states
Real zeros with honest one-line explanations (for example, the "open for orders" toggles persisting locally because no owner endpoint writes them yet), never fabricated demo content.

## Do's and Don'ts

### Do:
- **Do** read every value from the --shop-* tokens in src/app/globals.css; never hardcode a hex in a shopkeeper component.
- **Do** design at 1280px and up first, then adapt down; mobile keeps every function.
- **Do** use tabular figures and right alignment for all money and counts.
- **Do** mount each page exactly once inside the shared shell.
- **Do** show only real backend data; real zeros over invented stats.
- **Do** keep visible keyboard focus (accent glow) on every interactive element.

### Don't:
- **Don't** use consumer blue (#2563EB), Clear accent tokens, or any color outside the --shop-* set on shopkeeper surfaces.
- **Don't** fill content surfaces with steel or violet; white is where data lives.
- **Don't** convey status by color alone; every pill carries its label.
- **Don't** restyle the customer storefront or admin console from shopkeeper work.
- **Don't** remove functionality on mobile to simplify layout.
- **Don't** stretch a mobile layout to desktop — the desktop console is the primary experience.

## Where it lives

- Tokens: `src/app/globals.css` — `:root` block, `--shop-*` custom properties (light theme only).
- Shell: `src/components/clear/shop-shell.tsx` (ShopSidebar, ShopTopBar, ShopBottomTabBar; single-mount contract).
- Status language: `src/components/clear/status-pill.tsx`, payment badges, order status labels in `src/app/shop/**`.
- Canonical written spec: `docs/PRINTELYX-SHOPKEEPER-VISUAL-IDENTITY.md` (note: its section 2 hex table predates the Feature 6.7 palette tune; the values in globals.css are normative).
- Consumer and admin surfaces use the separate Clear system (`docs/PRINTELYX-CONSUMER-DESIGN-SYSTEM.md`) — out of scope here.
