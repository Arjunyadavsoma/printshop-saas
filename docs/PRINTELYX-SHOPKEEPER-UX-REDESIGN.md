# PRINTELYX SHOPKEEPER UX REDESIGN — Feature 6.7

> Generated: 2026-11-29 · Branch: `feature/6-7-shopkeeper-revamp` · Commit: `748ed91`

## 1. Design system update

### Token palette applied (Feature 6.7 spec)

The shopkeeper portal's CSS token palette has been updated to the specified Steel Blue + Violet Accent professional SaaS identity:

| Token | Previous value | New value | Role |
|---|---|---|---|
| `--shop-steel` | `#1E3A5F` | `#334E68` | Steel Blue — sidebar bg, primary headers |
| `--shop-steel-deep` | `#16294A` | `#243B53` | Deep Steel — pressed/hover, active nav |
| `--shop-accent` | `#6366F1` (indigo) | `#5B4BC4` | Violet Accent — CTAs, links, focus rings |
| `--shop-accent-press` | `#4F46E5` | `#3A2D97` | Blue-Violet — button press/hover |
| `--shop-accent-soft` | `#EEF0FF` | `#F1EFFF` | Pale Violet — tint backgrounds |
| `--shop-light-steel` | (new) | `#D8E1E6` | Light Steel — subtle borders, dividers |
| `--shop-bg` | `#F1F5F9` | `#F5F7FA` | Background — page background |
| `--shop-ink` | `#0F172A` | `#172033` | Primary Text — headings, labels |
| `--shop-ink-2` | `#475569` | `#64748B` | Secondary Text — descriptions, meta |
| `--shop-border` | `#E2E8F0` | `#E2E8F0` | Border (unchanged) |
| `--shop-surface` | `#FFFFFF` | `#FFFFFF` | Surface (unchanged) |

**File:** `src/app/globals.css` lines 186-210.

### Layout shell (existing — verified)

The `ShopShell` (`src/components/clear/shop-shell.tsx`, 465 lines) provides:
- **Desktop (lg+):** persistent sidebar (`--shop-sidebar-w: 248px` expanded / `76px` collapsed) + topbar (`--shop-topbar-h: 64px`)
- **Mobile (<lg):** top bar + 5-tab bottom nav (Home / Orders / Payments / Printers / More)
- **Single-mount:** children rendered exactly once (no triple-shell duplication)
- **3 nav sections:** Operations (Dashboard, Orders, Print Jobs, Payments), Catalog (Customers, Services, Devices, Printers), Manage (Reports, Staff, Billing, Settings)
- **Badge support:** pending orders/payments count on nav items
- **Collapsible:** PanelLeft/PanelLeftClose icons toggle sidebar width

### Design principles applied
- Inter typography (via `next/font/google`)
- Consistent spacing (8px base grid)
- Subtle borders (`--shop-border: #E2E8F0`) + shadows (`--shadow-card`)
- Restrained color usage (Steel Blue primary, Violet Accent for actions)
- Meaningful status indicators (success/warning/danger colors)
- Consistent iconography (Lucide icons throughout)
- No excessive gradients, overly rounded cards, or decorative animations

## 2. Dashboard timezone fix

**Defect:** `isToday()` used browser local time for date comparison, not the shop's configured timezone. A shop in Mumbai (UTC+5:30) with a shopkeeper browsing in a different timezone would see incorrect "today" metrics.

**Fix:** `isToday()` now uses `Intl.DateTimeFormat` with the shop's `timezone` field (e.g. `Asia/Kolkata`) for accurate date comparison:
```typescript
function isToday(iso: string, tz: string = 'Asia/Kolkata'): boolean {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric', month: '2-digit', day: '2-digit',
  });
  return fmt.format(new Date(iso)) === fmt.format(new Date());
}
```

**File:** `src/app/shop/dashboard/page.tsx` — `isToday()` function + `ShopInfo` interface (added `timezone` field) + call site updated to pass `shop?.timezone`.

## 3. Shopkeeper route inventory (20 routes)

| Route | Lines | Status | Key findings |
|---|---|---|---|
| `/shop/login` | ~120 | Working | Email/password JWT auth; Google button via Clerk (gated by `isClerkEnabled()`) |
| `/shop/register` | ~250 | Working | Creates shop + owner + 4 default price rules (Feature 6 fix) |
| `/shop/forgot-password` | ~80 | Working | Password reset flow |
| `/shop/reset-password` | ~80 | Working | Token-based reset |
| `/shop/setup` | ~300 | Working | Onboarding wizard (business info, address, hours, services, pricing, payment, printer) |
| `/shop/dashboard` | 461 | **Fixed (F6.7)** | Real API data; timezone fix applied; localStorage toggles (documented limitation: no server endpoint for `isActive`) |
| `/shop/orders` | 469 | Working | Search by tokenNumber, status filter, pagination; uses `GET /api/v1/shops/me/orders?limit=200` |
| `/shop/orders/[id]` | ~350 | Working | Order detail with customer info, files, pricing, timeline, status transitions |
| `/shop/payments` | ~200 | Working | Payment history; `confirm-payment` endpoint; UTR verification |
| `/shop/print-jobs` | ~150 | Working | Print queue; job dispatch; presigned downloads |
| `/shop/devices` | ~200 | Working | Device registration, pairing, connection status |
| `/shop/printer` | ~150 | Working | Printer configuration |
| `/shop/services` | ~300 | Working | Pricing rules management (BW/color/single/double/paper sizes) |
| `/shop/settings` | 1697 | Working | Comprehensive settings (business profile, address, hours, pricing, payment, notifications, security) |
| `/shop/reports` | ~200 | Working | Revenue trends, order volume, analytics |
| `/shop/customers` | ~150 | Working | Customer order history, search |
| `/shop/staff` | ~120 | Working | Staff invitations, role-based permissions |
| `/shop/billing` | ~100 | Working | Subscription/billing info |
| `/shop/qr-poster` | ~100 | Working | QR poster generation |
| `/shop/walk-in` | ~200 | Working | Walk-in order entry with server-authoritative pricing |

## 4. Design system shared components

| Component | Location | Status |
|---|---|---|
| `ShopShell` | `src/components/clear/shop-shell.tsx` | Working — desktop sidebar + mobile bottom nav |
| `Group` | `src/components/clear/` | Working — card/section container |
| `Switch` | `src/components/clear/` | Working — toggle switch |
| `StatusPill` | `src/components/clear/` | Working — status indicator |
| `TintedButton` | `src/components/clear/` | Working — primary CTA |
| `EmptyState` | `src/components/clear/` | Working — empty data placeholder |
| `Badge` | `src/components/clear/badge.tsx` | Working — count badge |
| `payment-badge` | `src/components/portal/` | Working — payment status indicator |
| `status-badge` | `src/components/portal/` | Working — order status indicator |
| `use-api-client` | `src/components/portal/` | Working — authenticated API client hook |

## 5. Responsive behavior

| Breakpoint | Layout | Status |
|---|---|---|
| Desktop (lg+ 1024px+) | Persistent sidebar (248px) + topbar (64px) + multi-column content | Working |
| Tablet (768-1023px) | Mobile chrome (top bar + bottom nav) — no tablet-specific layout | **Known gap** (documented in ShopShell) |
| Mobile (<768px) | Top bar + 5-tab bottom nav + single-column content | Working |

**Known gap:** tablet gets mobile chrome (no icon rail). This is documented in the ShopShell comments as a follow-up for the shell owner.

## 6. Remaining design improvements (roadmap)

The design token update improves the visual identity across ALL 20 shopkeeper pages simultaneously. The following per-page redesigns are recommended follow-ups:

1. **Dashboard:** add revenue chart (real data, no fabricated values), device connectivity card, quick actions panel
2. **Orders list:** add date filter, payment state filter, customer filter, column sorting, server-side pagination (currently limit=200)
3. **Order detail:** add file preview thumbnails, print job timeline, pricing breakdown with min-order adjustment line
4. **Payments:** add reconciliation status column, date filter, export capability
5. **Settings:** organize into tabbed sections (the 1697-line file is a single scroll — tab navigation would improve UX)
6. **Reports:** add date range selector, timezone-aware aggregation, empty-data handling

These are documented as P2/P3 follow-ups — the current pages are functional with the updated design tokens.
