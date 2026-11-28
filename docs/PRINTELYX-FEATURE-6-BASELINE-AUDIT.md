# PRINTELYX FEATURE 6 — BASELINE AUDIT

> Generated: 2026-11-28 · Branch: `main` · Baseline commit: `b4345d9` (fix: resolve checkout Invalid request error + UPI payment failure guidance)

## 1. Repository state

- Next.js 16.1.3 (App Router, Turbopack), React 19, TypeScript 5, Tailwind 4, Prisma 6 (PostgreSQL in prod / SQLite fallback for dev container), zod 4.
- Auth: `@clerk/nextjs ^7.10.10` (Google OAuth) + custom JWT (email/password) + NextAuth v4 present.
- Deploy: Vercel (auto-deploy from `main`). `vercel.json` pins `DATABASE_PROVIDER=prisma`, storage `supabase`, cache `memory`, cron `0 4 * * *`.
- Working tree at audit start: clean (only an untracked screenshot in `upload/`).

## 2. Route inventory (verified)

| Area | Routes |
|---|---|
| Customer | `/`, `/s/[shopSlug]`, `/shops/[slug]` (redirect→/s), `/find-a-shop`, `/track`, `/orders`, `/orders/[id]` (redirect→shop), `/profile`, `/scan`, `/o/[token]`, `/download-app`, `/offline`, `/welcome`, `/onboarding` |
| Auth | `/auth/login`, `/auth/signup`, `/auth/success`, `/auth/verify`, `/sso-callback`, `/shop/login`, `/shop/register`, `/shop/forgot-password`, `/shop/reset-password`, `/shop/setup` |
| Shopkeeper | `/shop/dashboard|orders|payments|print-jobs|printer|settings|services|staff|customers|reports|devices|billing|qr-poster|walk-in` |
| Admin | `/admin/login|shops|orders|analytics|monitoring` |
| Info | `/about`, `/pricing`, `/how-it-works`, `/help`, `/contact`, `/terms`, `/privacy`, `/refund-policy` |

API surface: 60+ routes under `/api/v1/*` (auth, uploads init/chunk/complete/status, files, quote, specs, orders, payment, customer, shops, admin, agents, companion, cron, webhooks) plus `/api/shops/nearby`.

## 3. Architecture summary

- **Container pattern** (`src/lib/container.ts`): composition root; Prisma DB adapter with in-memory dev fallback; storage adapters (supabase prod / memory dev); JWT auth; socket.io relay; memory cache/queue.
- **Upload pipeline**: `init` → (creates draft order + printFile + UploadSession) → `PUT chunk` ×N (sha256-verified, 2MB, Postgres BYTEA) → `complete` (assembles, strips EXIF via sharp, `storage.put`, printFile→converting, `processUpload` page count) → poll `files/[fileId]`.
- **Pricing**: server-authoritative. `quoteOrder` (order-flow.ts) → `planPrintJob` (rule lookup per size×mode×sides×paperType) → `computeOrderPrice` (slabs, addons, urgent). Fallback path applies `min_order_value` (default ₹5) when rules are missing — currently invisible in the UI.
- **SmartPrintStudio** (5-step: upload → settings → preview → payment → confirmation) is the active customer flow (ShopOrderPage → SmartPrintStudioLazy → dynamic import, ssr:false).
- **Discovery**: homepage + `/find-a-shop` are client components; `/api/shops/nearby` (in-memory geo, N+1 per-shop queries, offset pagination over a 500-row cap) and `/api/v1/shops` (name search).

## 4. Defect register (root causes verified by parallel code audit)

| # | Defect | Root cause | Key files |
|---|---|---|---|
| 1 | Upload shows 0% → "session not found or expired" | **Split-brain session store**: sticky per-instance `dbStoreMissing` flag (upload-sessions.ts:88-108) → init on instance A (legacy Map) + chunk on instance B (DB) → 404. Client retries non-recoverable 404/410 (skip-list too narrow), never calls the existing `uploadStatus` resume API; no fetch timeout; refresh marks unfinished files "ready" | `src/lib/pipeline/upload-sessions.ts`, `uploads/*/route.ts`, `studio-api.ts`, `SmartPrintStudio.tsx:191-274` |
| 2 | Homepage "Couldn't load shops" | No fetch timeout; nearby non-ok silently falls through; only 429 retried once; 60s sessionStorage cache serves stale errors | `src/app/page.tsx:127-222` |
| 3 | Find-a-shop hangs, zero shops, no error | No timeout; N+1 nearby queries; aborted request never clears `loading` (finally checks `!aborted`); envelope shape never checked (`?? []` masks missing data) | `src/app/find-a-shop/page.tsx:492-581`, `api/shops/nearby/route.ts:300-327` |
| 4 | Duplicate shop listings | Discovery rails (colour/open-now) fetch separately with no cross-section exclusion; "Load more" appends without id-dedup over re-sorted offset pagination; registration permits duplicate shop names | `find-a-shop/page.tsx:524,626-627,1012-1076`, `nearby/route.ts` |
| 5 | Shop cards lack info | Homepage uses plain link rows (no logo/address/price/services); ShopCard already has most fields but no phone/services detail; fallback shops lose openStatus/services | `page.tsx:243-247`, `discovery/ShopCard.tsx` |
| 6 | Profile: no hours/phone/full address | `businessHours` (string, shopkeeper-written) never synced to `openingHours` (Json, customer-read); seed hours in wrong shape; phone never rendered as text; `city/state/pincode` fetched but never passed through | `shop/settings/page.tsx:527`, `s/[shopSlug]/page.tsx:79-129`, `ShopOrderPage.tsx:293-322`, `opening-hours.ts:64-85` |
| 7 | ₹2 printed → ₹5 total, unexplained +₹3 | Fallback path clamps to `min_order_value` (500 paise, order-flow.ts:140) with **no min-order-adjustment line item**; registration creates zero PriceRules → every self-registered shop hits the fallback | `order-flow.ts:111-152`, `auth/register/route.ts:246-329`, `StepPreview.tsx:304-355` |
| 8 | Sides (duplex) selector missing | Gated by `supportsDuplex = doubleBwPrice != null` (Lazy:83); self-registered shops lack a DOUBLE price rule; `ShopOrderPage` doesn't pass `pricingConfig` so defaults always apply. Backend fully supports duplex | `SmartPrintStudioLazy.tsx:83`, `StepPrintSettings.tsx:385-397`, `ShopOrderPage.tsx:363-372` |
| 9 | Google buttons don't start OAuth | Google "buttons" are plain `<a href="/profile?signin=1">` anchors; `?signin=1` never parsed; real OAuth only via CustomerGoogleButton on /profile | `auth/login/page.tsx:154-164`, `auth/signup/page.tsx:99-112`, `profile/clerk-customer-signin.tsx:38-56` |
| 10 | Google sign-in appears frozen | Same as #9 — lands on /profile; if a shopkeeper JWT exists, no Google button renders at all; no loading feedback | `profile/page.tsx:104-178` |
| 11 | Tracking rejects order numbers | `/track` accepts only `/o/<token>` URLs or 32+ hex tokens; no orderNumber→token resolver; order numbers are only 4 digits (~6000 possible) — too weak as a sole lookup key | `track/track-client.tsx:23-48`, `order-flow.ts:238` |
| 12 | Text spacing/entities | Three literal `&apos;` in JS string literals (change-password-card.tsx:73, shop/reset-password:69, page.tsx:366). "deleted24 hours"/"Pay₹5to" bugs not present in current code | see files |
| 13 | Payment page header clipped | Sticky summary rail (`lg:sticky lg:top-24`) has no `max-h`/`overflow-y-auto` — Pay button below fold on short viewports | `StepPayment.tsx:583-587` |
| 14 | Signup shows shopkeeper copy | "Next, you'll set up your print shop" (signup:176-178) shown to all; form funnels to /shop/register; no customer email signup exists | `auth/signup/page.tsx:72-78,110,176-178` |
| 15 | Footer "Find a shop" → homepage | `site-footer.tsx:25` href `/` instead of `/find-a-shop` | `components/clear/site-footer.tsx:25` |

## 5. Risk assessment

- **Highest risk**: Defect 1 (split-brain upload store) — data-integrity + revenue path. Fix must keep DB-path compatibility; must not delete sessions before storage.put succeeds.
- **Security-sensitive**: Defect 11 (order numbers are guessable — 4 digits). Resolution requires combining order number + phone verification, not exposing tokens by number alone.
- **Backward-compat**: hours sync (Defect 6) must read both legacy formats; pricing fix (Defect 7) must not change totals, only expose the adjustment.

## 6. Implementation sequence

1. Quick wins first: 12, 13, 14, 15, 9+10 (auth anchors), 11 (tracking copy+resolver), 8 (duplex gate + prop threading), 7 (min-order line + registration default rules), 6 (hours sync + phone + address), 5 (homepage cards), 4 (dedup), 2+3 (timeouts + error states), 1 (upload reliability: client fixes + server non-sticky fallback + resume).
2. UI polish pass, tests, docs, commit.
