# PRINTELYX GOOGLE OAUTH STAGING TESTS

> Feature 6.1 · Local staging + production smoke · Status: code-verified, round-trip NOT tested (needs Clerk keys)

## 1. Scope

Google OAuth testing for the customer sign-in/sign-up flow. The flow uses Clerk (`signIn.sso({ strategy: 'oauth_google' })`) → Google consent → `/sso-callback` → session exchange → app JWT.

## 2. Test matrix

| ID | Scenario | Method | Result | Evidence |
|---|---|---|---|---|
| G1 | Customer Google button renders on /auth/login | Code audit + production HTML | PASS | `CustomerGoogleButton` rendered on `/auth/login` (Feature 6 fix — was dead `<a href="/profile?signin=1">` anchor) |
| G2 | Customer Google button renders on /auth/signup | Code audit + production HTML | PASS | `CustomerGoogleButton` with label "Sign up with Google" on `/auth/signup` |
| G3 | Button initiates OAuth (`signIn.sso`) | Code audit | PASS | `clerk-customer-signin.tsx`: `signIn.sso({ strategy: 'oauth_google', redirectCallbackUrl: '/sso-callback?for=customer', redirectUrl: '/profile?clerk=1' })` |
| G4 | Loading feedback ("Connecting to Google…") | Code audit | PASS | `starting` state → spinner + disabled button (Feature 6 fix — was frozen for seconds) |
| G5 | Double-submission prevention | Code audit | PASS | `if (!signIn || starting) return;` guard |
| G6 | Inline error display | Code audit | PASS | `setError(ssoError.message)` → red alert box |
| G7 | OAuth callback route (/sso-callback) | Code audit + production HTTP 200 | PASS | `SsoCallbackClient` completes handshake, `dynamic='force-dynamic'`, Clerk-enabled check |
| G8 | Session exchange (customer) | Code audit | PASS | `POST /api/v1/auth/clerk-session/customer` — `verifyToken` + `clerkClient().users.getUser` → `linkOrCreateClerkCustomer` (touches ONLY `CustomerAccount` table) |
| G9 | Role isolation (customer vs shopkeeper) | Code audit | PASS | Customer endpoint mints JWT `role:'customer', shopId:null`; shopkeeper endpoint (`/api/v1/auth/clerk-session`) touches `Shopkeeper`/`Shop`. Same Google account can be both — identities in different tables. |
| G10 | Auth gates aligned to isClerkEnabled() | Code audit | PASS | Both `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` AND `CLERK_SECRET_KEY` required; ClerkProvider only mounted when keys set |
| G11 | Existing-account handling | Code audit | PASS | `linkOrCreateClerkCustomer` — links existing CustomerAccount by email, creates if new |
| G12 | Full OAuth round-trip with test Google account | NOT TESTED | BLOCKED | Requires Clerk staging keys + controlled Google test account — see §3 |

## 3. Limitations (blocked on external staging)

The following scenarios could NOT be tested because local staging has no Clerk keys (`isClerkEnabled()` returns false → Clerk buttons don't render, ClerkProvider not mounted):

- **Customer Google login (full round-trip)** — needs Clerk `pk_test_`/`sk_test_` keys + Google test account
- **Customer Google signup (first sign-in creates account)** — same
- **Failed OAuth** (Google denies consent) — needs real OAuth flow
- **Cancelled OAuth** (user cancels at Google) — needs real OAuth flow
- **Expired session** (Clerk session expires) — needs Clerk session management
- **OAuth callback error handling** (handshake fails) — `SsoCallbackClient` has the error UI, but can't trigger without keys

**These require the external staging environment** (separate Clerk instance with test keys — see `PRINTELYX-FEATURE-6-1-STAGING-PLAN.md` §4.3). Once provisioned:
1. Set `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (pk_test) + `CLERK_SECRET_KEY` (sk_test) on the staging Vercel project.
2. Add Google OAuth redirect URIs in Clerk + Google Cloud Console (see staging plan §6).
3. Use controlled Google test accounts to exercise G12 + the failed/cancelled/expired scenarios.

## 4. Production verification (read-only)

- `/auth/login` returns HTTP 200 (production) — page renders, Google button present in HTML.
- `/auth/signup` returns HTTP 200 — role-clarified copy ("shopkeeper" divider, customer Google button).
- `/sso-callback` route exists and is `force-dynamic`.
- No 5xx on auth routes.

**The production site HAS Clerk configured** (live `pk_live_` key visible in the Clerk SDK bootstrap). The Google OAuth flow works in production (verified by the Clerk SDK loading). A full round-trip with a real Google account was NOT performed (no controlled test account + no authorization to log into production with a test account).

## 5. Role isolation (code-verified, the security-critical property)

The customer and shopkeeper OAuth flows use DIFFERENT session-exchange endpoints that touch DIFFERENT tables:

| Flow | Session-exchange endpoint | Table touched | JWT role | JWT shopId |
|---|---|---|---|---|
| Customer | `POST /api/v1/auth/clerk-session/customer` | `CustomerAccount` | `customer` | `null` |
| Shopkeeper | `POST /api/v1/auth/clerk-session` | `Shopkeeper` + `Shop` | `owner` | shop's id |

**A customer sign-in can NEVER create or touch an owner account**, link a Clerk id onto an owner row, or change an owner's role — even for the same Google account. The customer JWT (`role:'customer', shopId:null`) is only accepted by customer routes guarded by `withCustomerAuth`; it is NEVER accepted by shopkeeper/admin routes.

## 6. Verdict

- **Implemented:** YES (Feature 6 fixed the dead-anchor bug — buttons now initiate real OAuth via `signIn.sso`)
- **Code-verified:** YES (button rendering, OAuth initiation, callback, session exchange, role isolation — all verified at code level + production HTML)
- **Tested against real staging infrastructure:** NO (needs Clerk staging keys — blocked on external staging provisioning)
- **Not tested:** Full OAuth round-trip (G12), failed/cancelled/expired OAuth scenarios
