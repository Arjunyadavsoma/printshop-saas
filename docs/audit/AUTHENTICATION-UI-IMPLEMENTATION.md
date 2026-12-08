# Authentication UI Implementation Tracker (Phases 4–6)

**Date:** 2026-12-08
**Scope:** Consumer + shopkeeper authentication only (admin excluded by instruction).
**Principle:** ONE design system (`src/components/auth/auth-ui.tsx` + `src/app/auth.css`), role-specific content and restrained accents. No duplicate consumer/shopkeeper implementations.

---

## 1. Shared component inventory

Canonical surface after this session (`src/components/auth/auth-ui.tsx`):

| Requested name | Provided by | Notes |
|---|---|---|
| AuthPageLayout | `AuthPageLayout` (alias of AuthShell) | Same props, same system |
| AuthResponsiveShell | `AuthResponsiveShell` (alias of AuthShell) | Mobile column → desktop split at 1024px |
| AuthBrand | `AuthBrand` | P mark + wordmark + portal label |
| AuthHeader | `AuthHeader` (existing v2) | Icon tile + title + subtitle |
| AuthCard | `AuthCard` | Bordered surface (`.au-card`) |
| AuthTabs | `AuthTabs` (new) | Segmented control, ≥44px targets, ARIA tablist |
| AuthTextField | `AuthTextField` (existing v2) | 52px height, icon, error/hint, aria-invalid + describedby |
| PasswordField | `PasswordField` (existing v2) | Includes visibility toggle |
| PasswordVisibilityToggle | `PasswordVisibilityToggle` | Standalone 44px show/hide control |
| PasswordStrengthIndicator | `PasswordStrengthIndicator` (alias of AuthStrengthMeter) | 5-segment meter, aria-live |
| GoogleAuthButton | `GoogleAuthButton` (new) | Official G mark + provider row, optional "Soon" pill |
| PrimaryAuthButton | `PrimaryAuthButton` (existing v2) | 52px, loading spinner, aria-busy |
| AuthDivider | `AuthDivider` (existing v2) | |
| AuthErrorMessage | `AuthErrorMessage` (new) | `role=alert` |
| AuthSuccessMessage | `AuthSuccessMessage` (new) | `role=status` |
| AuthLoadingState | `AuthLoadingState` (new) | Spinner + message, `role=status` |
| AuthFooter | `AuthFooter` (existing v2) | Pinned to pane bottom |
| AuthLegalLinks | `AuthLegalLinks` (new) | Privacy · Terms row |

Identity: consumer tone Sky Deep `#1D4ED8`; shopkeeper tone Violet `#5B4BC4` as a restrained role accent within the same geometry (52px inputs/buttons, 14px input radius, 12px button radius, mobile column ≤420px / wide ≤640px, desktop split ≥1024px). Contrast ratios documented in `auth.css` (accent ≥6.4:1 on white; admin panel inks ≥5.8:1).

## 2. Page-by-page checklist and evidence

All measurements executed with agent-browser against the running dev server (Next.js 16, port 3000). Overflow check: `document.documentElement.scrollWidth <= clientWidth`.

### /auth/login — Consumer login
- [x] Unified shell (tone=consumer), brand panel illustration desktop, in-column illustration mobile
- [x] Real backend: `POST /api/v1/auth/customer/login`; customer-only table (role isolation)
- [x] Inline validation on empty submit verified: "Email is required | Password is required"
- [x] Password visibility toggle verified (Show/Hide + aria-pressed)
- [x] Remember-me + Forgot password link; portal links (shopkeeper/admin) clearly secondary
- [x] Clerk Google button only when BOTH Clerk keys set (dead-button defect fixed previously)
- [x] No overflow at 320/360/375/390/430/768/1024/1280/1440/1920
- [x] Screenshots: `screenshots/consumer-login-320.png`, `-390.png`, `-1440.png`

### /auth/signup — Consumer registration
- [x] Only fields the account model requires (name, email, phone, password) — no invented fields
- [x] Real backend: `POST /api/v1/auth/customer/register` (CustomerAccount, never a shopkeeper User)
- [x] Terms checkbox links to real /terms and /privacy; guest-ordering note honest
- [x] Shopkeeper path clearly separated (divider + secondary CTA to /shop/register)
- [x] No overflow at all 10 widths; screenshot `screenshots/consumer-signup-1440.png`

### /auth/verify + /auth/success — Verification / OAuth callback states
- [x] Both render in the unified shell; no overflow at all 10 widths
- [x] Success screen shows the REAL email from the API response, never fabricated state

### /shop/login — Shopkeeper login
- [x] Unified shell (tone=shop) — same geometry as consumer, violet accent
- [x] Refactored this session to canonical components: `GoogleAuthButton` (with honest "Soon" when Clerk unconfigured) + `AuthLegalLinks`
- [x] Real error surfacing verified in browser: invalid credentials → "Invalid email or password" (from the real API, not a mock)
- [x] Email form expands in place (aria-expanded verified); demo accounts dev-only (production: hidden)
- [x] No overflow at all 10 widths; screenshots `shopkeeper-login-320/-390/-1440.png`

### /shop/register — Shopkeeper onboarding wizard (4 steps)
- [x] Wide-pane shell; step indicator + wizard flow preserved functionally
- [x] **Stepper 320px overflow FIXED this session** (steps flex below 480px, labels unclipped — verified `stepperOverflow:false, anyClipped:false` at 320px)
- [x] Step navigation verified in browser: Account → Business advance with real validation gating the Continue button
- [x] Shopkeeper fields (shop name, slug, UPI, address, services, payment methods) unchanged functionally
- [x] No overflow at all 10 widths; screenshots `shopkeeper-register-320.png`, `-1440.png`

### /shop/forgot-password — Reset request
- [x] Anti-enumeration response verified in browser: "Check your email. If an account exists for nonexistent@test.dev, you'll receive a reset link…" (identical for unknown emails)
- [x] Rate-limit note honest (5 requests / 15 minutes)
- [x] No overflow at all 10 widths

### /shop/reset-password — New password
- [x] Strength meter, match validation, no auto-login after reset (redirect to login) — preserved
- [x] No overflow at all 10 widths

### Homepage hero (out of auth scope but part of "mobile perfect")
- [x] **320px 7px overflow FIXED this session** (grid blowout root cause; see baseline finding #4)
- [x] `screenshots/homepage-320.png`

## 3. Overflow matrix (70/70 pass)

Pages × widths measured (each `ok` = scrollWidth == clientWidth after full load):

| Width | /auth/login | /auth/signup | /auth/verify | /shop/login | /shop/register | /shop/forgot | /shop/reset |
|---|---|---|---|---|---|---|---|
| 320 | ok | ok | ok | ok | ok | ok | ok |
| 360 | ok | ok | ok | ok | ok | ok | ok |
| 375 | ok | ok | ok | ok | ok | ok | ok |
| 390 | ok | ok | ok | ok | ok | ok | ok |
| 430 | ok | ok | ok | ok | ok | ok | ok |
| 768 | ok | ok | ok | ok | ok | ok | ok |
| 1024 | ok | ok | ok | ok | ok | ok | ok |
| 1280 | ok | ok | ok | ok | ok | ok | ok |
| 1440 | ok | ok | ok | ok | ok | ok | ok |
| 1920 | ok | ok | ok | ok | ok | ok | ok |

Public pages re-checked at 320/375 after the hero fix: `/`, `/pricing`, `/find-a-shop`, `/help`, `/how-it-works`, `/contact`, `/about` — all ok.

## 4. Accessibility spot-checks (browser-verified)

- [x] Every input has a visible `<label for>`; errors use `role=alert` with `aria-describedby` wiring
- [x] Password toggles announce state ("Show password"/"Hide password", `aria-pressed`)
- [x] Focus-visible outlines on all interactive elements (2px accent, offset 2px)
- [x] `prefers-reduced-motion` disables all auth animations
- [x] Inputs are 52px, primary/provider buttons 52px, toggles 44px, back button 44px, tabs ≥44px — all ≥44px touch targets
- [x] 16px input font (prevents iOS focus auto-zoom)
- [x] Safe-area insets respected (`.au-screen.safe`, footers, onboarding nav)
- [x] OTP inputs shrink responsively (420px and 359px breakpoints)

## 5. Security behaviors preserved (Phase 5)

- Server-side role assignment only: consumer endpoint reads CustomerAccount; shopkeeper endpoint reads User. A consumer cannot gain shopkeeper permissions via any frontend field (verified by the account-separation design + the customer endpoint's table scope).
- Password reset responses are anti-enumeration (verified in browser).
- No new endpoints, no changed auth contracts, no tokens added to localStorage beyond the existing app JWT pair.
- Rate limiting on sensitive endpoints unchanged (server-side).

## 6. Verification commands executed

- `bun x tsc --noEmit` → 0 errors (was 2 errors before this session's fixes)
- `bun run lint` → 0 errors, 21 warnings (pre-existing, unchanged count)
- `bun x vitest run` → **1379 passed, 39 skipped, 0 failed** unit tests (4 "real PostgreSQL" files require a live DB — they run in CI's dedicated postgres job)
- `bun x vitest run src/lib/repositories/ src/lib/payments/webhook.service.test.ts src/lib/payments/payments.test.ts` → 31/31 passed
- Browser: 70/70 overflow matrix, interactive flows (login submit, password toggle, wizard advance, forgot-password), console error checks clean

## 7. Remaining items (honest list)

1. Playwright + axe full-suite runs happen in CI (site-audit workflow); the 9 previously observed site-audit failures were addressed in commit `76614b1` (homepage overflow, pricing contrast, map semantics) — re-run on the PR to confirm green.
2. CRON_SECRET owner action (baseline finding #11).
3. Production deployment SHA owner action (baseline finding #12).
4. Real-device checks (iOS Safari safe-area, Android keyboards) recommended once deployed to preview.
