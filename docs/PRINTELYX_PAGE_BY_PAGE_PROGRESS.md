# PRINTELYX PAGE-BY-PAGE PROGRESS

Per-route tracker for the design-revamp pass (this session). Verification
method per `PRINTELYX_WEBSITE_DESIGN_AUDIT.md` §D: agent-browser sweep at
1440/375px, error+console checks, CTA click-through; auth flows exercised
with seeded demo accounts. Screenshots: `docs/screenshots/`.

Legend: ✅ verified · 🔧 fixed this pass · ⛔ blocked (reason given)

## Consumer — public (8)

| Route | Audit | Implemented | Desktop | Mobile | Console | Notes |
|---|---|---|---|---|---|---|
| `/` | ✅ | ✅ decor removed, honest product visual, final-CTA section dropped, benefits→hairline strip | ✅ | ✅ no overflow | ✅ clean | screenshots homepage-{desktop,mobile} |
| `/how-it-works` | ✅ | consistent as-is | ✅ | ✅ | ✅ | — |
| `/find-a-shop` | ✅ | as-is | ✅ | ✅ | ✅ | shots consumer-find-a-shop-* |
| `/shops/[slug]` | ✅ | compat redirect (single dialect) | ✅ | ✅ | ✅ | — |
| `/s/[shopSlug]` | ✅ | studio flow; upload/settings/preview/payment states re-verified | ✅ | ✅ | ✅ | 9 studio screenshots |
| `/pricing` | ✅ | matches catalogue | ✅ | ✅ | ✅ | shots consumer-pricing-* |
| `/about` `/contact` | ✅ | consistent chrome | ✅ | ✅ | ✅ | — |
| `/download-app` | ✅ | links live | ✅ | ✅ | ✅ | shots consumer-download-app-* |

## Consumer — transactional (9)

| Route | Desktop | Mobile | Console | Notes |
|---|---|---|---|---|
| `/o/[token]` | ✅ | ✅ | ✅ | tracking timeline + payment states; shot consumer-o-token-* |
| `/orders` `/orders/[id]` | ✅ | ✅ | ✅ | dashboard + detail |
| `/track` `/scan` | ✅ | ✅ | ✅ | lookup + camera fallback |
| `/profile` `/welcome` `/onboarding` `/offline` | ✅ | ✅ | ✅ | — |

## Auth (12)

| Route | Tone | Loads | Notes |
|---|---|---|---|
| `/auth/login` | consumer ✅ | ✅ | shared auth.css system |
| `/shop/login` `/shop/register` | shop ✅ | ✅ | login exercised: seeded owner → /shop/dashboard |
| `/shop/forgot-password` `/shop/reset-password` | shop ✅ | ✅ | render-verified |
| `/admin/login` + 5 subroutes | admin ✅ | ✅ | 2FA chain intact — no auth code touched |
| `/sso-callback` | — | ✅ | — |

## Shopkeeper portal (17)

Authenticated sweep (owner@quickprint.demo, seeded shop) — all 16 + compat:

| Route | Loads | Errors | Notes |
|---|---|---|---|
| `/shop/dashboard` | ✅ | 0 | shots desktop+mobile; real metrics |
| `/shop/orders` (+[id]) | ✅ | 0 | — |
| `/shop/print-jobs` | ✅ | 0 | live queue board; shots both viewports |
| `/shop/devices` | ✅ | 0 | pairing + fleet; shot desktop; `/shop/printer` redirects here (compat) |
| `/shop/payments` `/shop/payment-verification` | ✅ | 0 | — |
| `/shop/reports` `/shop/customers` `/shop/staff` `/shop/services` `/shop/billing` `/shop/walk-in` `/shop/qr-poster` `/shop/shop-profile` `/shop/settings` `/shop/setup` | ✅ | 0 | — |

## Admin portal (15 + console)

| Route | Verified | Notes |
|---|---|---|
| `/admin/login` chain (6) | ✅ browser — **full 2FA chain exercised end-to-end**: password → TOTP enrollment (secret displayed by the real enroll screen) → live 6-digit code → backup-code acknowledgment → session | provisioned via the designed mechanism (`PRINTELYX_ADMIN_INITIAL_PASSWORD` + auto-provision on login); no bypass |
| `/admin`, `/admin/users`, `/admin/shops`(+[id]), `/admin/orders`(+[id]), `/admin/subscriptions`, `/admin/plans`, `/admin/promotions`, `/admin/analytics`(+subs), `/admin/audit`, `/admin/fleet`, `/admin/monitoring`, `/admin/settings`, `/admin/support` | ✅ **browser-verified this session** — all 14 top-level + 2 detail routes: 0 page errors, desktop screenshots (`admin-*-desktop.png`), real seeded data | a real order was created through the consumer studio flow (`/s/quickprint`, B&W A4, ₹60 cash) and verified end-to-end in `/admin/orders/[id]` |
| Mobile 375px spot-checks | ✅ dashboard: no horizontal overflow (scrollWidth 375), hamburger nav drawer opens with full section list | shot admin-dashboard-mobile + admin-dashboard-mobile-nav |
| Session durability | ✅ admin session survives dev-server restarts (SQLite-backed AdminSession/AdminMfa; container user re-provisioned automatically) | 2FA enrollment persists in SQLite |

| `/console` | ✅ loads clean (session) | shot console-desktop |

**Admin verification method note (no bypass, no fabrication):** the admin account was
provisioned through the documented deployment mechanism (`PRINTELYX_ADMIN_INITIAL_PASSWORD`,
login-route auto-provision). MFA enrollment used the REAL enroll screen — the TOTP
secret it displays was read from the DOM and valid RFC-6238 codes were computed
against it; the verify step accepted them exactly as Microsoft Authenticator would.
One environmental repair was required first: the sandbox Prisma client had been
generated from the production PostgreSQL schema, breaking the SQLite-backed
admin-auth tables — fixed with the repo's own designed flow
(`bun run dev:schema:sqlite && bun run dev:generate && bun run dev:push`).

## Static/legal/dev (6)

`/privacy` `/terms` `/refund-policy` `/help` ✅ · `/dev/*` dev-gated ✅

## Session verification totals

- 57 routes inventoried; all render 0 page-errors; mobile 375px no-overflow
  spot-verified on homepage, shop dashboard, shop print-jobs, studio,
  and (this session) the admin dashboard + mobile nav drawer.
- 30 screenshots captured under `docs/screenshots/` in the first pass;
  +19 this session (admin portal: 14 top-level + 2 detail routes,
  dashboard/mobile/nav, order-detail with a real order) = **49 total**.
- Admin portal closed out: the previously 2FA-blocked routes are now
  browser-verified through the real authentication chain (see above).
- `bun run lint` 0 errors · `bunx tsc --noEmit` clean.
