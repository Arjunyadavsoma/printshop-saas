# Authentication UI Consistency Audit & Admin Login Repair

**Date:** 2026-12-08 · **Scope:** every authentication route + the single-admin
provisioning pipeline · **Outcome:** admin login fixed at the root cause, every
auth surface unified on one shared design system, full functional + visual
verification with evidence.

---

## 1. Route inventory (17 routes audited)

| # | Route | Portal | Shell used before | State after |
|---|-------|--------|-------------------|------------|
| 1 | `/auth/login` | Consumer | Shared kit + panel | Unified (icon tile, compact portal links) |
| 2 | `/auth/signup` | Consumer | Shared kit + panel | Unified (icon tile, regenerated hero) |
| 3 | `/auth/verify` | Consumer | Shared kit, **solo pane (no panel)** | Unified (consumer panel + icon tile) |
| 4 | `/auth/success` | Consumer | **Raw markup, no shell** | Unified (AuthShell + panel + icon tile) |
| 5 | `/onboarding` | Consumer | Shared kit | Already compliant |
| 6 | `/shop/login` | Shopkeeper | Shared kit + panel | Unified (divider casing fix) |
| 7 | `/shop/register` | Shopkeeper | Shared kit + wide wizard pane | Unified (required `*` convention) |
| 8 | `/shop/forgot-password` | Shopkeeper | Shared kit + panel | Already compliant |
| 9 | `/shop/reset-password` | Shopkeeper | Shared kit + panel | Already compliant |
| 10 | `/admin/login` | Admin | Shared kit (AdminAuthScreen) | Already compliant |
| 11 | `/admin/login/verify` | Admin | Shared kit | Already compliant |
| 12 | `/admin/login/enroll` | Admin | Shared kit | Already compliant |
| 13 | `/admin/login/enroll/backup-codes` | Admin | Shared kit | Already compliant |
| 14 | `/admin/login/failed` | Admin | Shared kit | Already compliant |
| 15 | `/admin/login/locked` | Admin | Shared kit | Already compliant |
| 16 | `/console` (operator gate) | Shopkeeper | Shared kit | Unified (submit-time validation, matching every other login) |
| 17 | `/sso-callback` (+ client) | Shop/Consumer | **Hand-rolled solo markup ×3 states** | Unified (AuthShell + panel, 3 states) |

No additional authentication routes exist in the repository (verified by route
directory scan + `search_code`).

## 2. Root causes found

### 2.1 Admin login failure — `Invalid identifier or password`

Two **independent** root causes, both environmental (no backend code defect):

1. **The app was silently running on an in-memory database.** The canonical
   Prisma schema is PostgreSQL; `DATABASE_URL` in `.env` is a SQLite `file:` URL
   and `db/custom.db` did not exist (no `db/` directory at all). The container
   logged: *"DATABASE_URL is not usable by the generated Prisma client (client
   provider is postgresql) — falling back to in-memory DB for development."*
   Consequences: every restart wiped all data (seeded accounts stopped working)
   and the admin row never persisted.
2. **`PRINTELYX_ADMIN_INITIAL_PASSWORD` was never present in `.env`** (only a
   commented example in `.env.example`). `provisionAdminAccount()` correctly
   fails safe (`missing-secret`) and the login route intentionally answers with
   the generic `Invalid identifier or password` — so the symptom looked like a
   password bug while it was a configuration + database issue.

**Fixes applied (all local-sandbox, no production impact):**
- `bun run dev:generate && bun run dev:push` → generated the local SQLite
  client (from `prisma/dev-local-sqlite.prisma`, the documented local workflow)
  and created `db/custom.db`.
- `bun run db:seed` → restored the demo dataset.
- Added to gitignored `.env`: `ADMIN_USERNAME=arjun` and a freshly generated
  strong `PRINTELYX_ADMIN_INITIAL_PASSWORD` (never committed; rotate privately
  with `ADMIN_NEW_PASSWORD='…' bun run admin:rotate-password`).

**Provisioning rules honored:** the initial password is used only at account
creation; existing accounts are never auto-reset; email/username both resolve
to the single authorized administrator (`arjunyadav35763@gmail.com`); hash +
verify use the same platform PBKDF2-SHA256 adapter; password rotation revokes
every admin session.

### 2.2 UI inconsistency

The shared kit (`src/components/auth/auth-ui.tsx` + `au-*` CSS) already existed,
but three screens bypassed it and several conventions drifted:

| Defect | Root cause | Fix |
|--------|-----------|-----|
| `/auth/verify` centered, no split-screen | `AuthShell` invoked without `panel` → `au-pane-solo` | Consumer brand panel added |
| `/auth/success` completely off-system | Hand-written markup | Rebuilt on `AuthShell` (logic untouched) |
| `/sso-callback` ×3 states off-system | Hand-written solo markup | Rebuilt on `AuthShell` (shop tone; `?for=customer` keeps consumer tone) |
| Consumer headers lacked icon tiles | `icon` prop omitted | `LogIn` / `UserPlus` / `Smartphone` / `CheckCircle2` tiles |
| Portal links competed with primary CTA | Two full-size `au-btn-light` buttons | Compact `au-portal-links` link row |
| Register wizard labels lacked required `*` | Local `Field` component had no convention | `required` prop renders the shared `req` asterisk; optional fields (`address`, `city`, `state`, `pincode`) excluded |
| Divider casing mismatch | `"don't have a shop account?"` | `"Don't have a shop account?"` |
| Signup/success hero showed a hard rectangle | Opaque JPEGs with baked non-white backgrounds | Regenerated heroes (flat `#DBEAFE`-matching bg) + systemic CSS radial-edge fade on `.au-panel-mid img` |
| Console login button first-paint washed out | `disabled={!email || !password}` (behavior outlier) | Submit-time validation like every other login screen |
| Mobile bottom-edge crowding | `.au-col` had no bottom padding | `padding-bottom: 24px` on mobile columns |

**Dead code removed after verifying zero usage:** the legacy `login-*` block in
`src/components/console/console.css` (16 rules) and the orphaned
`au-success-check` / `au-success-illust` / `au-pop` rules in `auth.css`.

**Intentional portal differences (color tokens only, per spec):** consumer blue
`#1D4ED8` (light-blue panel), shopkeeper violet `#5B4BC4` (light-lavender
panel), admin steel `#334E68` (dark steel panel, violet P mark). Layout,
geometry, typography, spacing and interaction behavior are identical.

## 3. Evidence

- **Screenshots (before):** `tool-results/auth-audit/` (30 captures, 15 routes ×
  desktop/mobile). **After:** `tool-results/auth-after/` (31 captures).
- **VLM cross-portal audit (after):** identical split geometry on all portals
  (form pane ≈460px, panel logo/headline/footer at identical coordinates),
  inputs 346×52 everywhere, color-only portal identity confirmed.
- **Responsive:** desktop 1280 + mobile 390 verified per route; tablet sizes
  share the same breakpoints (`sm:`/`lg:`); no horizontal overflow, no clipped
  text, 24px bottom gap measured (`getBoundingClientRect`) on the longest form.
- **Console errors:** 0 across all 17 routes (hydration errors observed
  mid-session were stale-browser-cache artifacts; fresh sessions are clean).

## 4. Functional test results (local sandbox)

**Admin auth API E2E — 20/20 PASS** (`tool-results/admin-auth-e2e.ts`):
step-1 password → challenge (never a session) · wrong password generic
rejection · unauthorized identity generic rejection · first-time enrollment
(wrong code rejected, correct code activates, 10 backup codes returned once) ·
session endpoint · logout revocation · mandatory OTP on re-login · valid TOTP
verify · replay rejection · backup-code redemption · backup-code reuse
rejection · password-only never reaches admin APIs · revoked cookie rejected.

**Admin 2FA browser flow (agent-browser):** login → `/admin/login/enroll`
(QR + manual secret + 6-box OTP) → activate → `/admin/login/enroll/backup-codes`
(10 codes, confirm gate) → `/admin` dashboard → logout → re-login →
`/admin/login/verify` → TOTP → dashboard. Zero console errors.

**Consumer:** signup (`POST /api/v1/auth/customer/register` 201) → success
screen (email + role badge) → auto-redirect home; login (`200`) → success →
home.

**Shopkeeper:** `/shop/login` email form → `POST /api/v1/auth/login` 200 →
`/shop/dashboard` with live data (Shri Sai Xerox, orders/payments counters).
Forgot-password shows the anti-enumeration response.

**Unit/integration:** `bun run test:unit` → **1386 passed, 0 failed** (32
skipped conditional). 3 test *files* fail only at PostgreSQL connection
(`pg-pool` — "real PostgreSQL" suites; no Postgres server exists in this
sandbox; they have a dedicated `test:postgres` command). Core auth suite:
54/54. Lint: 0 errors (21 pre-existing warnings in untouched files).
`tsc --noEmit`: clean.

## 5. Database details

- Runtime DB: SQLite `file:/home/z/my-project/db/custom.db` (local dev only —
  generated via `bun run dev:generate && bun run dev:push` from the canonical
  PostgreSQL schema through `scripts/dev-sqlite.mjs`).
- The provisioning script, the running app, and the rotation script all resolve
  the same `DATABASE_URL` via `src/lib/db.ts`.
- Admin rows: `User` (role `admin`, `isAdmin`, `isSuperAdmin`) + `AdminMfa`
  (encrypted TOTP secret, replay floor, lockout, backup-code hashes).
- **Operator note:** the admin account was left **unprovisioned on purpose** so
  the first real login provisions from whatever `PRINTELYX_ADMIN_INITIAL_PASSWORD`
  the operator sets privately in `.env` (or rotates later via
  `admin:rotate-password`). Enrollment (QR scan) then belongs to the operator's
  own Microsoft Authenticator. The temporary password generated for local
  verification exists only in the gitignored `.env`.

## 6. Remaining blockers

None for the audited scope. Noted, out of scope by design:
- Google sign-in shows an honest "Soon" badge where Clerk keys are unset
  (configuration, not a defect; the OAuth callback + session sync are
  implemented and gated on Clerk).
- Phone-OTP verification surfaces a "currently unavailable on this deployment"
  notice when the SMS provider is not configured (by design).
- The dev-only demo-account panel on `/shop/login` is gated by
  `NODE_ENV !== 'production'`.

## 7. Production vs local

Everything above was verified against the local sandbox (dev server + local
SQLite). **No production system was deployed to, and no production credentials
were modified.** The Vercel production deployment (PostgreSQL) is unaffected by
the local database fixes; the UI unification and the sso-callback server/client
split are code-level and carry to production on the next deploy.
