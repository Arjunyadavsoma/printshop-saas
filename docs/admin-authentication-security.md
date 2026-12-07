# Printelyx — Admin Authentication & Security

**Status:** Implemented · single authorized administrator · mandatory Microsoft
Authenticator (TOTP) two-factor authentication.

This document describes the admin authentication architecture, setup,
environment variables, recovery procedure, security controls, and the test
evidence for the two-step admin login introduced in this change.

---

## 1. Architecture overview

```
┌───────────────────────────── Browser ─────────────────────────────┐
│  /admin/login          step 1 — username/email + password         │
│  /admin/login/verify   step 2 — 6-digit Authenticator code        │
│        │                 (or single-use backup code)              │
│  /admin/login/enroll   first-time setup (QR + manual secret)      │
│  /admin/login/enroll/backup-codes  one-time backup code reveal    │
│  /admin/login/locked   account temporarily locked screen          │
│  /admin/login/failed   generic authentication-failed screen       │
└──────────────┬────────────────────────────────────────────────────┘
               │ JSON + bearer challenge token (body)
               ▼
┌──────────────────── /api/v1/admin-auth/* ─────────────────────────┐
│ POST /login            password verify → pending-2FA challenge    │
│ POST /verify           TOTP verify      → admin session (cookie)  │
│ POST /verify/backup    backup-code      → admin session (cookie)  │
│ POST /enroll/confirm   activate 2FA     → session + backup codes  │
│ POST /logout           revoke session                                  │
│ GET  /session          session status (layout gate ping)           │
│ POST /rotate-password  explicit password rotation                   │
└──────────────┬────────────────────────────────────────────────────┘
               ▼
   DB: AdminMfa · AdminBackupCode · AdminAuthChallenge · AdminSession
   (Prisma — PostgreSQL in production, SQLite for local dev)
```

### Two mandatory steps — no password-only access

1. **Step 1 — password.** A successful password verification issues ONLY a
   short-lived (5-minute) **pending-2FA challenge** (signed token + DB row).
   It grants access to nothing except the verification/enrollment endpoints.
2. **Step 2 — Microsoft Authenticator.** A valid RFC 6238 six-digit code (or
   a single-use backup code) is required to obtain the admin session.

The admin session is a **signed, HTTP-only, SameSite=Lax cookie backed by a
DB row** (`AdminSession`) — logout, password rotation and lockout revoke it
server-side. A short-lived access JWT (15 min, **no refresh token is ever
issued for admins**) is additionally returned for the console's existing
`useApiClient` data layer; the refresh route refuses the admin role, so the
JWT can never be renewed into a long-lived chain.

### Defense in depth (who checks what)

| Layer | Check |
|---|---|
| Edge middleware (`src/middleware.ts`) | `/admin/*` pages require a validly-signed, unexpired session cookie — direct URL access redirects to `/admin/login` **before any console HTML is served**. Auth screens are exempt. |
| Admin layout (`src/app/admin/layout.tsx`) | Pings `GET /api/v1/admin-auth/session` (signature + DB revocation + user state) on every navigation; redirects to login when unauthenticated. |
| Every admin API route | `withAdminGate` (src/lib/admin/permissions.ts) and `withAuth` (src/lib/api/with-auth.ts) accept **either** a valid Bearer JWT **or** the admin session cookie (full DB validation). The cookie path additionally enforces an Origin/Referer CSRF check for mutations. |
| Data layer | Every query is scoped by the server-resolved principal. Client role flags are never trusted. |

---

## 2. Single authorized administrator

- Authorized email: **`arjunyadav35763@gmail.com`** (configurable via
  `ADMIN_EMAIL` for staging). Enforced server-side in
  `src/lib/admin-auth/identity.ts`.
- Optional username alias via `ADMIN_USERNAME` (e.g. `arjun`) — login accepts
  the email **or** the username; both resolve to the same single account
  (normalized: trimmed + lowercased).
- **Every other identity is rejected** at step 1 with the same generic
  "Invalid identifier or password." message — including accounts with valid
  customer/shopkeeper credentials. No existence oracle.
- There is **no public admin registration** — no UI, no API. Customer and
  shopkeeper registration cannot grant admin flags; the only code paths that
  set them are the trusted server-side provisioning (`provision.ts`) and its
  idempotent re-assertion at login.
- Duplicate admin accounts are structurally prevented: provisioning is keyed
  on the authorized email, and `AdminMfa.userId` is unique.

---

## 3. Environment variables (deployment configuration)

| Variable | Required | Purpose |
|---|---|---|
| `ADMIN_EMAIL` | No (defaults to the authorized address) | The single authorized admin email. |
| `ADMIN_USERNAME` | No | Optional username alias for login. |
| `PRINTELYX_ADMIN_INITIAL_PASSWORD` | **Yes** (for provisioning) | Initial password, used **only** when the account is first created. Never resets an existing password. Must be ≥12 chars with letters and numbers. |
| `ADMIN_SESSION_SECRET` | **Yes in production** | HMAC key for session/challenge tokens + HKDF root for TOTP-secret encryption. Generate: `openssl rand -base64 48`. |
| `ADMIN_SESSION_TTL_HOURS` | No (default 4) | Admin session lifetime (0.25–24h). |

Fail-safe behaviour:

- Missing/weak `PRINTELYX_ADMIN_INITIAL_PASSWORD` → **no account is created
  or modified**; admin login answers with the same generic failure as a wrong
  password (operator diagnosis via server log event
  `admin_auth_provision_refused`). No default password ever exists.
- Missing `ADMIN_SESSION_SECRET` in production → the admin login fails
  closed (sessions cannot be signed or verified).

### Provisioning (idempotent)

```bash
bun run admin:provision        # explicit operator run
```

Provisioning also runs lazily and idempotently on each admin login attempt:
first run creates the account (PBKDF2-SHA256, 600k iterations — the
platform's existing hashing standard), later runs only re-assert flags and
sync the username alias — **the password is never overwritten**.

### Password rotation (explicit only)

```bash
# In-app (requires a fully authenticated session + current password):
POST /api/v1/admin-auth/rotate-password { currentPassword, newPassword }

# Offline operator path (e.g. admin forgot the password):
ADMIN_NEW_PASSWORD='<new strong secret>' bun run admin:rotate-password
```

Both paths **revoke every active admin session**. Passwords are read from
the environment, never from argv (shell-history hygiene).

---

## 4. Security controls

| Control | Implementation |
|---|---|
| Password hashing | PBKDF2-SHA256, 600k iterations, per-user random salt (existing platform `JwtAuthAdapter`) — OWASP-recommended. |
| TOTP secret at rest | AES-256-GCM encrypted (`AdminMfa.totpSecretEnc`), key HKDF-derived from `ADMIN_SESSION_SECRET` with purpose `admin.totp.enc.v1`. Plaintext exists only in memory during verify/enroll; never logged; never returned after enrollment. |
| TOTP algorithm | RFC 6238 (HMAC-SHA1, 6 digits, 30 s period, ±1 step drift window) — Microsoft Authenticator compatible. Validated against the RFC §B test vectors. |
| OTP replay prevention | `AdminMfa.lastTotpCounter` is the highest accepted timestep; any code at or below it is rejected (audited as `admin_auth.otp.replayed`). |
| Backup codes | 10 codes, shown **once**; only SHA-256 hashes stored; redemption is an atomic conditional UPDATE (`usedAt IS NULL`) — concurrent replay loses by construction. |
| Pending-2FA challenges | Signed token (purpose-bound HMAC key) + DB row; 5-minute expiry; max 5 attempts; single-use (consumed atomically). The raw token is only ever stored in the client's sessionStorage and returned in request bodies — never a cookie, never logged. |
| Rate limiting | IP-level (login 10/min, verify 15/min via the platform's fixed-window limiter) + per-account lockout. |
| Lockout | 5 wrong passwords **or** 5 wrong OTP/backup codes → 15-minute lock (`AdminMfa.lockedUntil`), state persisted in the DB (survives restarts, not bypassable by cache clearing). The lock lifts automatically; there is nothing to reset. |
| CSRF | Session cookie is SameSite=Lax; cookie-authenticated mutations additionally require a matching Origin (or Referer) header. Bearer-authenticated requests are inherently CSRF-immune. |
| Cookies | `printelyx_admin_session` — HTTP-only, SameSite=Lax, `Secure` in production, Path=/, absolute expiry. |
| Session lifecycle | DB-backed (revocable). Logout revokes; password rotation revokes ALL; expiry enforced in both the signed token and the DB row. |
| Generic failures | Wrong password / unauthorized email / unprovisioned / missing secrets are byte-identical responses. Lockout is the only distinct response (required for UX, reachable only for the authorized identity). |
| Audit logs | `admin_auth.*` actions in the existing `AuditLog` table: login success/failed/locked, otp verified/failed/replayed, backup redeemed/reuse-rejected, enroll started/completed, session issued, logout, password rotated, provisioned, legacy_rejected. **Never logged:** passwords, OTP codes, backup codes, TOTP secrets, provisioning URIs, cookie values. |
| Legacy path removal | The old password-only env-admin login (`ADMIN_EMAIL`/`ADMIN_PASSWORD` → admin JWT) is **removed** from `/api/v1/auth/login`; the authorized email and any admin-flagged row are rejected there with the generic error; `/api/v1/auth/refresh` refuses the admin role, killing any legacy refresh chain. |

---

## 5. Admin login UI

Six dedicated screens (shared shell in
`src/app/admin/login/admin-auth-screen.tsx` — steel-blue brand panel on
desktop, single column on mobile, ≥44px touch targets, visible focus states,
semantic landmarks, live regions for countdown/errors):

1. **Admin Login** — identifier + password, show/hide password, validation,
   loading/error states, links back to customer/shopkeeper login.
2. **Authenticator Verification** — six-box OTP input (auto-advance, paste,
   backspace, numeric keyboard), backup-code alternative, attempt counter.
3. **First-Time Authenticator Setup** — QR code (server-generated
   `otpauth://` URI), manual secret with copy button, live-code activation.
4. **Backup Codes** — 10 codes once, copy-all, download `.txt`, mandatory
   "I saved them" confirmation before the dashboard opens.
5. **Authentication Failed** — generic restart screen (dead/expired challenge).
6. **Account Temporarily Locked** — live countdown of the remaining lockout.

Entry points ("Admin login") are placed in the existing Login sections:
`/auth/login` (customer) and `/shop/login` (shopkeeper). No registration
links exist anywhere in the admin UI.

---

## 6. Recovery procedure

- **Phone lost** → sign in with a backup code (step 2 → "Use a backup code
  instead"). Each code works exactly once.
- **All backup codes exhausted / phone lost + codes lost** → the operator
  runs `ADMIN_NEW_PASSWORD='…' bun run admin:rotate-password`, then the
  admin signs in with the new password and **re-enrolls** the authenticator:
  enrollment resets automatically because `rotateAdminPassword` does not
  touch 2FA — to force re-enrollment, the operator clears the MFA row:
  ```sql
  UPDATE "AdminMfa" SET "totpSecretEnc" = NULL, "enrolledAt" = NULL, "lastTotpCounter" = NULL;
  DELETE FROM "AdminBackupCode";
  ```
  The next login then takes the enrollment path with a fresh QR code.
- **Password forgotten** → operator password rotation (above).
- **Suspected session compromise** → rotate the password (revokes every
  session) and rotate `ADMIN_SESSION_SECRET` (invalidates all cookies and
  challenges; requires re-login everywhere).

---

## 7. Database changes (Prisma)

Four new models (see `prisma/schema.prisma` — PostgreSQL canonical; the
local-dev SQLite clone is regenerated via `bun run dev:schema:sqlite`):

- `AdminMfa` — one row per admin: username alias, encrypted TOTP secret,
  enrolledAt, lastTotpCounter (replay floor), failure counters, lockedUntil.
- `AdminBackupCode` — SHA-256 hashes + atomic single-use redemption.
- `AdminAuthChallenge` — pending-2FA challenges (token hash, purpose,
  attempts, expiry, consumedAt).
- `AdminSession` — server-side sessions (jti, expiry, revocation, IP, UA).

No existing table was altered; existing customer/shopkeeper flows are
untouched.

## 8. Changed files

- **New** `src/lib/admin-auth/` — `keys.ts` (HKDF key material),
  `token.ts` (Edge-safe signed tokens), `totp.ts` (RFC 6238),
  `totp-cipher.ts` (AES-256-GCM), `identity.ts` (authorized identity),
  `store.ts` (data access + policy constants), `session.ts` (session
  issue/verify/revoke + CSRF origin check), `flow.ts` (shared step-2 flow),
  `provision.ts` (idempotent provisioning + rotation), `audit.ts`,
  `constants.ts`.
- **New** `src/app/api/v1/admin-auth/` — login, verify, verify/backup,
  enroll/confirm, logout, session, rotate-password.
- **New** `src/app/admin/login/` — step-1 page (rewritten), verify/, enroll/,
  enroll/backup-codes/, locked/, failed/ + shared shell/client helpers.
- **Modified** `src/middleware.ts` (admin route gate), `src/app/admin/layout.tsx`
  (session-ping gate + admin logout), `src/lib/admin/permissions.ts` +
  `src/lib/api/with-auth.ts` (session-cookie fallback), `src/app/api/v1/auth/login/route.ts`
  (legacy env-admin path removed; admin identities rejected),
  `src/app/api/v1/auth/refresh/route.ts` (admin refresh refused),
  `src/app/auth/login/page.tsx` + `src/app/shop/login/page.tsx` (Admin login
  entries), `prisma/schema.prisma`, `.env.example`, `package.json`
  (`admin:provision`, `admin:rotate-password`), `packages/adapters/tsconfig.json`
  (adds the `@/*` path so bun can run the operator scripts),
  middleware/upload-lifecycle/printlatch tests (await the now-async middleware).

---

## 9. Test results (all 23 required scenarios)

Verified against the running application (curl for the API contract, the
agent browser for the UI, direct DB inspection for state; local dev
environment, authorized email + username alias configured):

| # | Scenario | Result |
|---|---|---|
| 1 | Correct email + correct password | ✅ challenge issued (mode `enroll` pre-enrollment, `verify` after) |
| 2 | Correct username + correct password | ✅ same account (case-insensitive alias) |
| 3 | Incorrect password | ✅ 401 generic; UI shows inline error |
| 4 | Unauthorized email (valid shopkeeper creds) | ✅ 401 generic, identical message |
| 5 | Correct password + incorrect OTP | ✅ 401 generic |
| 6 | Correct password + expired-window OTP (timestep −3) | ✅ 401 generic |
| 7 | Correct password + valid OTP | ✅ session cookie + dashboard |
| 8 | OTP replay (same code, same 30 s window) | ✅ rejected; audit `admin_auth.otp.replayed` |
| 9 | Missing/short OTP | ✅ 400 VALIDATION_ERROR |
| 10 | Repeated incorrect OTP (5×) | ✅ 403 `ADMIN_ACCOUNT_LOCKED` + retryAfterSeconds |
| 11 | First-time enrollment | ✅ QR + otpauth URI + manual secret; code activates 2FA |
| 12 | Enrollment then subsequent login | ✅ mode `verify` — every login requires a code |
| 13 | Backup-code recovery | ✅ session issued |
| 14 | Reuse of a consumed backup code | ✅ rejected (atomic single-use) |
| 15 | Session expiration/invalidation | ✅ expired, tampered, cross-purpose tokens and revoked sessions all rejected (401) |
| 16 | Logout + subsequent login | ✅ session dead (API 401), re-login works |
| 17 | Direct admin URL without auth | ✅ Edge middleware 307 → /admin/login |
| 18 | Customer JWT on admin APIs | ✅ 403 |
| 19 | Shopkeeper JWT on admin APIs | ✅ 403 (shopkeeper login itself unaffected) |
| 20 | Missing deployment secrets | ✅ generic 401, nothing created/modified, `admin_auth_provision_refused` logged |
| 21 | Duplicate provisioning | ✅ idempotent (created → exists → exists; exactly one admin row) |
| 22 | Password rotation | ✅ all sessions revoked (4), old password dead, new works, rotate-back works; weak password → 400; wrong current password → 401 |
| 23 | Mobile + desktop layouts | ✅ 375/390/768/1280/1440 px — no overflow, desktop split panel, ≥44px targets |

Additional verifications:

- **RFC 6238 vectors** — all five SHA-1 test vectors pass (6-digit
  truncations of 94287082, 07081804, 14050471, 89005924, 69279037).
- **CSRF** — cross-origin POST with a valid session cookie → 401, password
  unchanged.
- **Legacy password-only admin access** — authorized email rejected on
  `/api/v1/auth/login` (audited `admin_auth.legacy_rejected`); legacy admin
  rows rejected; `/api/v1/auth/refresh` refuses admin tokens.
- **Browser E2E** — full enrollment (login → QR → code → backup codes →
  dashboard with real data), logout, and verify-flow re-login all pass with
  **zero console errors**; dashboard metric cards load real data (shops,
  orders).
- **Audit trail** — all 13 `admin_auth.*` action types recorded.
- **Lint** — 0 errors (22 pre-existing warnings, unchanged).
- **Typecheck** — 0 errors.
- **Unit tests** — `bun run test:unit`: 1386 passed / 32 skipped; the only 3
  failing files are pre-existing "real PostgreSQL" integration tests that
  require a local PG cluster not present in this sandbox (`connection
  refused`), unrelated to this change.

## 10. Local development quickstart

```bash
# .env (local dev only — NEVER commit real secrets)
ADMIN_EMAIL=arjunyadav35763@gmail.com
ADMIN_USERNAME=arjun
PRINTELYX_ADMIN_INITIAL_PASSWORD=<strong local password>
ADMIN_SESSION_SECRET=<openssl rand -base64 48>

bun run dev:schema:sqlite && bun run dev:generate && bun run dev:push
bun run dev
# → http://localhost:3000/admin/login (enroll on first sign-in)
```

The sandbox's local admin password is held in the untracked `.env`; the
operator sets the real `PRINTELYX_ADMIN_INITIAL_PASSWORD` privately in the
deployment environment.
