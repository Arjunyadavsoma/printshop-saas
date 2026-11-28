# PRINTELYX FEATURE 6 — IMPLEMENTATION REPORT

## 1. Executive summary

All 15 reported customer-facing defects were individually investigated (root causes identified via four parallel code audits), and every confirmed defect has a fix. The highest-risk fix is the upload pipeline (Defect 1): the split-brain session store (sticky per-instance `dbStoreMissing` flag) that caused "Upload session not found or expired" was eliminated, session deletion moved after `storage.put`, chunk-level resume implemented client-side, and every upload API call given a timeout. Pricing is now transparent (the invisible ₹5 minimum-order clamp renders as an explicit line), the duplex selector renders (bad UI gate removed), Google buttons actually start OAuth, order numbers work on /track (with phone verification), and the shop profile shows phone/address/hours. One regression introduced mid-implementation (container accepting `file:` URLs against the postgresql schema → 500s) was caught during browser E2E and fixed. 1043 unit tests pass; typecheck and lint are clean.

**Remaining (not code):** the live production database still has shops with zero PriceRule rows (they hit the transparent fallback with the visible min-order line); the Vercel cron for upload cleanup is daily (`0 4 * * *`) while the route doc claims hourly — recommend switching to hourly in `vercel.json`.

## 2. Defect matrix

| # | Defect | Root cause | Files changed | Verification |
|---|---|---|---|---|
| 1 | Upload 0% → "session not found or expired" | Sticky per-instance `dbStoreMissing` split the session store across lambda instances (init on A→legacy Map, chunk on B→DB→404); client retried unrecoverable 404/410; no timeouts; session deleted before `storage.put`; draft-restore marked unfinished files "ready" | `upload-sessions.ts`, `uploads/complete/route.ts`, `studio-api.ts`, `SmartPrintStudio.tsx` | code + unit tests; interrupted-upload E2E not performed (limitation) |
| 2 | Homepage "Couldn't load shops" | No fetch timeout; 200-without-shops treated as empty; only 429 retried; silent nearby fallthrough | `page.tsx` fetchShops | browser: shop + price renders |
| 3 | Find-a-shop hangs, zero shops, no error | No timeout; `finally` skipped clearing loading when aborted; envelope shape never checked | `find-a-shop/page.tsx` fetchShops | code; page renders states |
| 4 | Duplicate shop listings | Rails fetched separately with no cross-section exclusion; "Load more" appended without id-dedup over re-sorted offset pagination | `find-a-shop/page.tsx` (append dedup + `shopIdsInResults` rails exclusion) | code |
| 5 | Shop cards lack info | Homepage rows were name+chip only | `page.tsx` shop rows (logo tile, address, wait, distance, from-price) | browser: "E2E Print Point" + "from ₹2/page B&W" |
| 6 | Profile: no hours/phone/full address | `businessHours` never synced to `openingHours`; phone never rendered as text; city/state/pincode fetched but never passed; hours parser rejected the seeded `{mon:['09:00','21:00']}` shape; hours hidden behind collapsed details | `shops/me/route.ts`, `opening-hours.ts`, `ShopOrderPage.tsx`, `page.tsx` | SSR HTML: phone as text + tel link, full address, `<details open>` |
| 7 | ₹2 printed, ₹5 total, ₹3 unexplained; "pricing rules missing" | Fallback clamped to `min_order_value` (₹5) invisibly; registration created ZERO PriceRule rows → every self-registered shop hit the fallback | `order-flow.ts` (minOrderAdjPaise + minOrderValuePaise), `StepPreview.tsx`, `StepPayment.tsx`, `types.ts`, `auth/register/route.ts` (4 default A4 rules) | browser: "Minimum order adjustment (min ₹5)" line on review + payment |
| 8 | Sides selector missing | `supportsDuplex = doubleBwPrice != null` gate (self-registered shops lack a DOUBLE rule); ShopOrderPage didn't pass pricingConfig/paperSizes/paymentMethods | `SmartPrintStudioLazy.tsx` (default true + override prop), `ShopOrderPage.tsx`, `page.tsx` | browser: "Sides / Single / Double" renders |
| 9 | Google buttons don't start OAuth | Buttons were plain `<a href="/profile?signin=1">` anchors; `?signin=1` never parsed | `auth/login/page.tsx`, `auth/signup/page.tsx` (real `CustomerGoogleButton`), `clerk-customer-signin.tsx` (className/label props + loading) | code; OAuth round-trip needs live keys (limitation) |
| 10 | Google sign-in appears frozen | Same as 9 + no loading feedback | `clerk-customer-signin.tsx` ("Connecting to Google…" + disabled + error) | code |
| 11 | Tracking rejects order numbers | /track accepted only /o/<token> URLs and 32+hex tokens; no orderNumber resolver; 4-digit numbers too weak alone | NEW `api/v1/o/lookup/route.ts` ((orderNumber, phone)→token, 20/min, uniform 404), `track-client.tsx` (mode switch + phone field) | browser: phone field appears for order number |
| 12 | Text spacing/entities | 3 literal `&apos;` in JS string literals | `change-password-card.tsx`, `shop/reset-password/page.tsx`, `page.tsx` | browser: no literal entities |
| 13 | Payment header clipped | Sticky summary rail had no max-h/overflow → Pay button below fold on short viewports | `StepPayment.tsx` | code |
| 14 | Signup shows shopkeeper copy | "set up your print shop" hint shown to all; divider ambiguous | `auth/signup/page.tsx` (role-clarified subtitle, divider "(shopkeeper)", both-paths hint) | code |
| 15 | Footer "Find a shop" → homepage | `href: '/'` | `site-footer.tsx` | browser: `/find-a-shop` link present |

## 3. Design improvements

- Homepage shop rows upgraded to compact info cards (logo tile with letter-initial fallback, address, live wait/distance, starting B&W price) — same data as the find-a-shop ShopCard, nothing fabricated.
- Existing approved blue-and-white design system preserved throughout (no palette changes); all additions use the existing tokens/classes.

## 4. Backend / API changes

- **NEW** `POST /api/v1/o/lookup` — (orderNumber, phone) → tracking token; rate limit 20/min; uniform 404 for order-miss and phone-miss (no enumeration oracle).
- `POST /api/v1/auth/register` — seeds 4 default A4 PriceRules (BW/COLOR × SINGLE/DOUBLE, slabs `[{minPages:1}]`), best-effort non-blocking.
- `PATCH /api/v1/shops/me` — syncs `businessHours` → `openingHours` on every businessHours patch.
- `quoteOrder` — returns `minOrderAdjPaise` + `minOrderValuePaise` (fallback path); totals unchanged.
- Uploads: `finishSession` marks `'completed'` (no delete); **NEW** `cleanupSession(uploadId)` called by the complete route after `storage.put`; re-finishing a completed session is idempotent; `fallbackToLegacy` no longer latches; janitor sweeps `'completed'` leftovers.
- ZodError envelope: first issue's field+message surfaced (e.g. `customerPhone: Enter a 10-digit Indian mobile number`).

## 5. Database changes

None (no schema changes, no migrations). The `openingHours` sync is application-level on the existing Json column; default price rules are rows, not schema.

## 6. Performance / reliability

- Every homepage/find-a-shop/upload API call now has a timeout (10–15s fetches, 30s per 2MB chunk, 15s complete).
- No-retry list extended to permanent upload errors (no more 7s dead-air retries).
- Chunk-level resume on `UPLOAD_INCOMPLETE` (uses the previously dead `uploadStatus` API).
- ISR (revalidate=60) on the shop landing retained (504 fix from previous work).

## 7. Security

- Order-number lookup REQUIRES the order's phone (4-digit numbers are enumerable; phone+number is not). Uniform 404 prevents distinguishing wrong-number from wrong-phone.
- Payment verification unchanged (server-authoritative; UTR is never proof of payment).
- Auth gates aligned to `isClerkEnabled()` (both keys) — no buttons without a mounted ClerkProvider.
- No secrets committed; no auth weakening; tenant isolation untouched.

## 8. Remaining limitations

1. Google OAuth end-to-end round-trip unverified (needs live Clerk keys + Google account).
2. Interrupted-upload browser simulation not performed (code + unit-level only).
3. PostgreSQL concurrency tests need the local docker test DB (`bun run test:postgres`).
4. Full 9-viewport screenshot matrix not captured (sandbox server instability).
5. Production data: existing shops with zero price rules keep hitting the (now transparent) fallback; the new default-rules seeding only applies to new registrations.
6. `vercel.json` upload-cleanup cron is daily (`0 4 * * *`) — recommend hourly.

## 9. Git

Branch `main`, baseline `b4345d9`. This commit: all Feature 6 changes. Typecheck 0 errors; lint 0 errors; 1043 unit tests pass.
