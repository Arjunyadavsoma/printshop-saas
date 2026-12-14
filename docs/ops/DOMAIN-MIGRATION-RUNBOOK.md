# P0-7 — First-party domain migration runbook (Sprint 5 prep)

**Status:** ready to execute the day the domain is purchased. Until then the
platform continues to run on `printelyx.cc.cd` and every step below is
pre-wired to a single env var flip.

The free-suffix domain undercuts the three moments of trust — documents
(UPI file uploads), money (UPI payments) and installs (APK / PrintEXE).
This runbook moves production to an owned domain with zero downtime and a
301 permanent-redirect chain so every QR poster, receipt and shared link
already printed keeps working.

## 0. Pre-purchase checklist

- [ ] Choose the domain: `printelyx.in` (India-first) or `printelyx.com`
      (global fallback). Buy for 3+ years with privacy protection.
- [ ] Confirm nothing in the codebase hardcodes `printelyx.cc.cd` except
      the env-var fallbacks (verified 2026-12-14: `NEXT_PUBLIC_APP_URL`
      drives sitemap/canonicals; search for `cc.cd` before executing and
      update any new stragglers).

## 1. Environment (one flip, everywhere)

Set on Vercel (production) — the single source the app already reads:

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_APP_URL` | `https://printelyx.in` |
| `NEXT_PUBLIC_SITE_URL` (if present) | same |

Derived automatically (no code change — all read `NEXT_PUBLIC_APP_URL`):
sitemap URLs, canonical/alternate links, QR poster generator base,
`sitemap.ts` `BASE_URL` fallback, metadata OG/twitter URLs.

## 2. DNS + TLS

- [ ] Add the domain in Vercel → assign to the production project.
- [ ] Vercel DNS (or CNAME `www` → `cname.vercel-dns.com`, A `@` →
      `76.76.21.21`). Wait for the certificate to issue (AutomaticACME).
- [ ] Verify `https://printelyx.in` serves 200 + the new cert.

## 3. Redirect the old host (301, forever)

- [ ] In Vercel → old project (or a redirect-only config), add domain
      rules: `printelyx.cc.cd/*` → `https://printelyx.in/:splat` with
      permanent semantics. If the old host is outside Vercel, use the
      registrar/Cloudflare redirect with path preservation.
- [ ] Curl checks (must be 301 to the SAME path):
  - `curl -sI https://printelyx.cc.cd/ | head -1`
  - `curl -sI https://printelyx.cc.cd/s/arjun-print-hub | head -1`
  - `curl -sI https://printelyx.cc.cd/o/<token> | head -1` (receipt QRs!)

## 4. Auth + deep links + integrations

- [ ] Clerk (if enabled): add `https://printelyx.in` to allowed origins
      + redirect URIs; delete the old host AFTER step 5 checks pass.
- [ ] Android `assetlinks.json`: serve at
      `https://printelyx.in/.well-known/assetlinks.json` (already at
      `public/.well-known/` — verify). Update the Android app's
      `autoVerify` domains + rebuild/release.
- [ ] PWA `start_url` is relative (`/`) — no change needed.
- [ ] UPI QR poster generator: prints `NEXT_PUBLIC_APP_URL` at
      generation time — **reprint posters** (see step 6).

## 5. Verification (before announcing)

- [ ] `https://printelyx.in` home renders; header/footer logo identical.
- [ ] Order a test print end-to-end on the new domain (upload → pay
      (test) → track).
- [ ] Old links: open a printed QR poster + an old `/o/` receipt link —
      both must land on the new domain at the SAME path.
- [ ] Android deep link: `adb shell am start -a android.intent.action.VIEW -d https://printelyx.in/s/<slug>`
      opens the app (not the browser picker).
- [ ] Google Search Console: add the new property; submit the sitemap;
      request indexing on the home + top shop pages.

## 6. Physical asset reprint plan

- [ ] Counter QR posters (every live shop) — generator at
      `/shop/qr-poster` prints the CURRENT domain; reprint + mail/WhatsApp
      each shop a fresh PDF in the same week.
- [ ] Old domain renews for +1 year solely to keep the 301 alive — set a
      calendar reminder to re-evaluate after 12 months of redirect-only
      traffic.

## 7. Rollback

Nothing is destructive: point `NEXT_PUBLIC_APP_URL` back to
`printelyx.cc.cd` and remove the redirect rules. Both hosts can serve
during the overlap window.

---
*Sprint 5 (Premium UI Improvement Plan §7) — domain migration is an
operational task gated on purchase; this runbook is the executable side.*
