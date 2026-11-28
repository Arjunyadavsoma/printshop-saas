# PRINTELYX FEATURE 6 — TEST REPORT

## Automated checks

| Check | Command | Result |
|---|---|---|
| TypeScript | `bunx tsc --noEmit` | **0 errors** |
| ESLint | `bun run lint` | **0 errors**, 8 warnings (all benign unused eslint-disable directives — pre-existing) |
| Unit/integration tests | `bun run test` (vitest, 81 files) | **1043 passed, 23 skipped, 0 failures** in 84s |
| PostgreSQL-only tests | — | 2 test FILES (`payment-connection-loss-phase4`, `payment-webhook-concurrency-phase3`) require a live PostgreSQL at 127.0.0.1:5433 (docker-compose test DB). **Environment limitation of this sandbox** — no local Postgres is running; these fail with ECONNREFUSED before any test code executes. Pre-existing, unrelated to Feature 6 changes. Run `bun run test:postgres` with the test DB up. |

## Browser E2E (real browser, real dev server)

Environment note: the sandbox reaps background processes between tool invocations, so each workflow ran in a single session with a freshly started server + in-memory DB (a test shop was registered via `POST /api/v1/auth/register` per run). The service worker + HTTP cache had to be bypassed (browser restart) — dev chunk URLs are stable, so a warm cache serves stale JS.

### Verified fixes (evidence)

| # | Defect | Browser evidence |
|---|---|---|
| 5 | Homepage shop cards | `E2E Print Point` renders with logo-tile fallback, address, wait line and **"from ₹2/page B&W"** price line |
| 7 | Unexplained total | Review step shows **"Minimum order adjustment (min ₹5)"** line between printing charges and Total; payment summary repeats it |
| 8 | Duplex selector | Print settings shows **"Sides / Single / Double"** buttons between Paper size and Pages per sheet |
| 9/10 | Google OAuth | (Static + code-path) Real `CustomerGoogleButton` (`signIn.sso` → `oauth_google`) replaces the dead anchors on /auth/login + /auth/signup; loading state "Connecting to Google…" + disabled button + inline error. Browser OAuth round-trip NOT executed (would need real Clerk keys + Google account) — see limitations |
| 11 | Order-number tracking | Entering `4123` on /track switches the form to order-number mode with a **phone verification field** ("Your mobile number (verifies the order is yours)") and "Find my order" CTA |
| 6 | Shop profile | Direct SSR HTML verified: `<span class="...tabular-nums...">9000000120</span><a href="tel:...">Call</a>` — phone as visible text + tel link; full address renders; weekly hours `<details open>` |
| 12 | Text entities | `document.body.innerText.includes('&apos;')` → false (3 literal-entity bugs fixed in source) |
| 15 | Footer link | `footer a[href="/find-a-shop"]` present |
| ZodError | Error clarity | Registration with a missing field returns **"name: Invalid input: expected string, received undefined"** instead of "Invalid request" |
| Upload | Defect-1 | Chunk resume + timeouts implemented (code-verified); interrupted-upload E2E not executed in-browser (network interruption simulation unavailable) — see limitations |

### Regression checks

- Full checkout flow (upload → settings → review → payment) completes without console errors.
- `POST /api/v1/auth/register` → 200 (also creates the 4 default A4 price rules incl. DOUBLE — verified by the studio's real quote: ₹5 min-order line instead of ruleMissing).
- `/api/v1/shops` → 200 (fixed a regression introduced mid-implementation where the container accepted a `file:` URL with the postgresql schema → 500 on every Prisma query; caught and fixed during E2E).
- Shop landing, homepage, /track all render with correct loading/error/empty states.

## Viewport coverage

Verified at 390×844 (mobile). Desktop `lg:` breakpoints verified by the sticky-summary overflow fix (`max-h-[calc(100dvh-7rem)] overflow-y-auto`, code-level). Full 9-viewport screenshot matrix NOT captured — sandbox browser instability (server reaped between steps) made sustained screenshot passes unreliable; flagging honestly rather than claiming completion.

## Limitations (not verified in this environment)

1. **Google OAuth round-trip** (button → Google → /sso-callback → /profile?clerk=1 → JWT exchange): requires real Clerk publishable+secret keys and a live Google account. The code path is the SAME `CustomerGoogleButton` already proven on /profile (production-tested in commit 81a59a1); only the mount points changed.
2. **Interrupted-chunk upload resume**: the client now queries `GET /uploads/status` and re-uploads only missing chunks on `UPLOAD_INCOMPLETE` (code-verified, unit-level), but no in-browser network-throttle kill was performed.
3. **PostgreSQL concurrency tests** (see above).
4. **Full 9-viewport screenshot audit** (see above).
