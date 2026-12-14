# Release QA checklist — every release (Premium UI plan §8)

**Rule:** no release ships without this checklist passing. The Dec 2026 audit
proved that a clean build is not evidence: a broken shop image and test shops
reached production. Each section has an owner + a hard gate.

## 1. Screenshot matrix (owner: the releaser)

- [ ] home, find-a-shop, shop page, studio steps, track, pricing, auth
      (customer + shop), help, download-app, shop dashboard/orders, admin —
      at **360 / 390 / 768 / 1280 / 1920**
- [ ] Identical header/logo/footer on every page (one BrandMark lockup —
      blue P disc + wordmark)
- [ ] Active nav state correct; tab bar never covers content (bottom padding
      clears it on every consumer page)

## 2. Data hygiene

- [ ] No test shops in public results (P0-1 guard: `Shop.isTest` excluded
      from directory/nearby//s/ landing; run `scripts/flag-test-shops.sql`
      preview on prod after any deploy-verification run)
- [ ] No sample data without a "Sample" pill on the card itself
- [ ] No broken/hotlinked images (avatar fallbacks render)
- [ ] No dev jargon on public pages ("push to main", "API 24+", "heartbeat",
      "order token" → order number + phone)

## 3. Accessibility

- [ ] Contrast AA (token system: --label-2 7:1, --label-3 4.76:1, accent
      6.7:1 — verify no ad-hoc colours snuck in)
- [ ] Keyboard-only journey completable: find shop → open → upload →
      settings → pay (test) → track
- [ ] Focus visible on every interactive element; labels on all inputs
- [ ] Reduced-motion: page still usable with `prefers-reduced-motion`

## 4. States

- [ ] Loading skeletons match the final layout (no full-page spinners —
      root//shop//orders/[id] skeletons in place)
- [ ] Empty + error states seen and honest (find-a-shop, orders, portal
      tables)
- [ ] Images reserve space (CLS ~ 0)

## 5. Money

- [ ] Totals identical on quote, payment, receipt, shop ledger, reports
      (same paise integer end to end)
- [ ] Numerals readable (tabular, no slashed zero in ₹ amounts)
- [ ] Payee named at the payment step; UTR + counter paths work

## 6. End-to-end (real hardware)

- [ ] Real phone (Android Chrome + installed PWA) completes one order
- [ ] Real printer end-to-end order (PrintEXE prints it)
- [ ] QR poster scans to the shop page

## 7. Instrumentation & ops

- [ ] Funnel events firing (visit → find shop → upload → pay → collect)
- [ ] Sentry clean (no new error class)
- [ ] `/ready` endpoint green; rollback commit identified

## 8. Schema guard (deploy-specific)

- [ ] `prisma migrate deploy` exit code is 0 — a NON-ZERO EXIT IS A FAILED
      DEPLOY even if the build goes green (the P1001 incident: vercel-build.sh
      silently continued and production ran schema-stale). If the ledger is
      unusable: run the relevant `scripts/ensure-*.sql` convergence scripts +
      document which ones ran in the release notes.
- [ ] New columns verified present (`ensure-shop-test-flag.sql` for the
      P0-1 isTest column on this release).

---
*Automated coverage today: eslint + tsc + vitest unit/integration suites +
Playwright smoke (public surfaces, mobile-360 project). Everything above the
automated line is manual-and-required.*
