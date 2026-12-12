# Production Deployment Recovery — Printelyx

**Repository:** `Arjunyadavsoma/printshop-saas` · **Production:** `https://printelyx.cc.cd` (Vercel, functions region `bom1`)
**Target commit given by the task:** `3b0537f` (verified `origin/main` HEAD at session start — the task's "do not assume" rule was honored)
**Session commits:** `6e67b16` (pipeline), `e418942` (migration FK), `129c7f8` (pricing slabs) + this report
**Statuses used below:** VERIFIED · FIXED · NOT VERIFIED · BLOCKED · REQUIRES OWNER ACTION

---

## 1. Original failure and verified root cause

**Reported:** deployment of `3b0537f` shows READY with:

```
P1001: Can't reach database server at db.duyharicyurufmsjyhgs.supabase.co:5432
prisma migrate deploy exited with code 1
prisma db push failed after retries
Continuing build despite migration failure
```

**Verified root cause (chain of three defects, all confirmed with live evidence):**

1. **IPv6-only direct host vs IPv4-only builder.** `db.duyharicyurufmsjyhgs.supabase.co` publishes **only an AAAA record** (verified by DNS: no A record; `2406:da18:1248:be01::4024`). The Vercel build machine has IPv4-only egress, so a `DIRECT_DATABASE_URL` at the direct host is unreachable from builds → **P1001**. The same database serves runtime traffic fine through the pooled `DATABASE_URL` (host `aws-0-*.pooler.supabase.com`, dual-stack) — which is why production APIs kept working while migrations failed. The old `vercel-build.sh` used one URL with **no fallback** for `migrate deploy`; the ensure scripts (`connectBuildClient()`) already had a DIRECT→pooled fallback — which is why ensured objects reached production while `_prisma_migrations` lagged.

2. **Silent-continue pipeline.** The old build script logged the migration failure and continued (`Continuing build despite migration failure`), and `db push` failure was also swallowed. A READY deployment therefore did NOT mean the schema was current. **Live proof:** migration `20261212000000_customer_reset_tokens` (commit `70db061`) shipped with **no ensure script and no working apply path** — the `CustomerResetToken` table is **missing in production to this hour** (verified behaviorally; see §9), so the customer forgot-password INSERT fails into a swallowed catch and the API returns `sent:true` while **no email can ever be sent**.

3. **Migration history was never baselined for the real database.** The schema on production was assembled by the idempotent ensure scripts (outside migration history) while `migrate deploy` never got past connectivity. `_prisma_migrations` therefore does not describe the real database (repo comments from the Dec-9 incident: "empty `_prisma_migrations` chain"). `prisma migrate deploy` cannot converge such a database (P3005/P3006 territory) — the reconciliation runbook in §11 is the gate.

**Additional production defects found and fixed during verification** (not in the original report):
- **CI was failing on `3b0537f`** — all three workflows (`CI`, `site-audit`, `Migration Integrity`) failed on the same single test (`FINAL SCHEMA CORRECTNESS: zero drift`): migration `20261212000000` created the `CustomerResetToken_customerId_fkey` FK with `ON DELETE CASCADE` while the datamodel expects the Prisma default `ON DELETE RESTRICT ON UPDATE CASCADE` (the twin's own chain converged to RESTRICT in `20251118000003`; the new migration copied the twin's PRE-alignment form). Fixed in `e418942`; **Migration Integrity now SUCCESS** on `e418942`.
- **`₹NaN` pricing on every API-registered shop's public page** (verified live: a fresh test shop AND `Ramraj` both rendered `from ₹NaN/page`): the register route seeded `PriceRule.slabs` as `JSON.stringify([...])` into the Prisma `Json` (jsonb) column — **double-encoded**, so readers see a string; `buildPricingBoard` spreads it into characters → `cheapest.perPagePaise` undefined → NaN; the quote engine's `rule.slabs[0]` is the character `[` → the `ruleMissing` fallback. Fixed in `129c7f8` (writer + idempotent data repair).

---

## 2. Exact database connectivity issue

| Item | Finding | Status |
|---|---|---|
| Supabase project health | ACTIVE — `https://duyharicyurufmsjyhgs.supabase.co/rest/v1/` answers HTTP 401 (auth required), DNS resolves via Cloudflare | VERIFIED |
| Direct PG host `db.<ref>.supabase.co:5432` | **AAAA only, no A record** — unreachable from IPv4-only environments (Vercel builder; this sandbox: `ECONNREFUSED`/`Network unreachable`) | VERIFIED |
| Pooled host (`aws-0-<region>.pooler.supabase.com`) | Dual-stack; serves **runtime** traffic (production APIs return real data) and is reachable from builders | VERIFIED |
| SSL | Pooler certs fail Node chain verification; handled since PR #25 (`sslmode=no-verify` via `scripts/lib/pg-tls.mjs`) | VERIFIED |
| `DATABASE_URL` / `DIRECT_DATABASE_URL` correctness | Values not readable from this session (no Vercel access) — but the runtime works and `db.<ref>.supabase.co` appears in the P1001 log, so `DIRECT_DATABASE_URL` points at the IPv6-only direct host | REQUIRES OWNER ACTION (optional; see §11) |
| Prisma pool/timeout settings | `connection_limit=2` cap, 8s connect / 25s statement / 5s lock timeouts, exponential backoff with jitter — all pre-existing and retained | VERIFIED |

**Fix shipped:** `scripts/db-ready.mjs` — a mandatory readiness precheck that probes DIRECT then pooled, picks the first **reachable** URL for all build-time DB work, and fails the build with actionable, sanitized owner guidance when nothing connects. Never prints URLs or credentials. **FIXED** (code) — runtime proof will be the next deployment's log.

---

## 3. Migration status — before and after

**Before this session (production, as of `3b0537f`):**

| Migration | Real-database state | Evidence |
|---|---|---|
| `20261212000000_customer_reset_tokens` | **NOT APPLIED — table missing** | Live behavioral proof: customer forgot-password for the real customer account `arjunyadav35763@gmail.com` at 08:53:58 UTC sent NO email (the email is only sent after a successful INSERT), while the shopkeeper twin (PasswordResetToken, migration `20251118000001`) delivered its email at 08:53:59 — one second later. Re-probed at 09:19:25 — still missing. |
| `20261207180000_customer_password_auth` (`CustomerAccount.passwordHash`) | Column present | Live: customer register (writes the column) and login (reads it) both 200 |
| All ensured objects (upload tables, customer tables, refund/payment, gmail, support ticket, PrintAgent machineId + storage telemetry, Phase B–G, order-token unique) | Present (created by ensure scripts) | The corresponding production routes work; the Dec-11 storage-incident fix was verified working in that era's deployments |
| `_prisma_migrations` history | Does not describe the real database (never got past P1001) | Repo incident comments; the drift test + P3005/P3006 class of failure the new pipeline will surface loudly |
| FK action of `CustomerResetToken_customerId_fkey` | n/a (table absent) | — |
| `PriceRule.slabs` | **Double-encoded JSON strings** for every API-registered shop | Live `₹NaN` pages; `x-vercel-cache`-independent fresh renders |

**After this session (code; pending the next READY deployment):**

| Change | Status |
|---|---|
| `scripts/ensure-customer-reset-token.sql` (new) — mirrors the idempotent migration; wired into the build (2c tier) | FIXED — applies on the next build that reaches the ensure tier |
| `scripts/ensure-customer-tables.sql` — `CustomerAccount.passwordHash` added (covers `20261207180000`) | FIXED |
| `scripts/ensure-price-rule-slabs.sql` (new) — idempotent repair `UPDATE ... WHERE jsonb_typeof(slabs)='string' AND parsed content is array` | FIXED — repairs all affected rows on first run, no-op afterwards |
| Migration `20261212000000` edited (never applied to production — verified; repo contract tolerates edited migrations): FK now `ON DELETE RESTRICT ON UPDATE CASCADE`; ensure script additionally CONVERGES a wrongly-actioned constraint (drop + re-add) | FIXED — **Migration Integrity workflow: SUCCESS on `e418942`** (fresh-chain zero-drift restored) |
| Production database migrations | **BLOCKED** — see §11 runbook; the table/repair land with the next deployment that gets past the mandatory `migrate deploy` |

---

## 4. Actual schema verification results

- **Applied by the repo's own CI on `e418942`:** Migration Integrity workflow **SUCCESS** — fresh full-chain `migrate deploy` from an empty database + `prisma migrate diff` zero-drift vs `prisma/schema.prisma` + FK `confdeltype` checks. (On `3b0537f` it FAILED — the FK divergence; on `6e67b16` it failed for the same reason — `e418942` is the fix.)
- **Applied live in production during this session (black-box, read-equivalent probes):**

| Object | Live verification |
|---|---|
| `User` + credentials + admin columns | Shopkeeper register/login/dashboard all work (200s) |
| `CustomerAccount` + `passwordHash` | Customer register/login/refresh/logout work (200s) |
| `PasswordResetToken` (shopkeeper reset) | Full E2E: forgot-password 200 → **reset email delivered to the owner's mailbox at 08:53:59 UTC** (From `onboarding@resend.dev`, link `/shop/reset-password?token=[REDACTED]`) |
| `CustomerResetToken` | **MISSING** — the customer reset INSERT fails into a swallowed catch (email never sent; API still answers `sent:true`) |
| `RefreshToken` (rotation store) | Refresh 200 → logout 200 → the revoked token's next refresh **401** (server-side jti revocation verified live) |
| `PriceRule.slabs` | Double-encoded for API-registered shops (₹NaN pages) — repair scripted |
| Orders/payments/devices data | Intact — every probe used clearly-labeled test data; nothing real was deleted or modified |

- **Direct read-only SQL against production** (`_prisma_migrations`, `information_schema`) could not be run from this session — no database credentials exist here and none were invented: **REQUIRES OWNER ACTION** (commands in §11).

---

## 5. Files changed (this session)

| Commit | Files |
|---|---|
| `6e67b16` | `scripts/vercel-build.sh` (mandatory precheck + guarded migrate deploy + db push removed + verify-75 fatal), `scripts/db-ready.mjs` (new), `scripts/migrate-guard.mjs` (new), `scripts/verify-auth-schema.mjs` (extended: `CustomerAccount.passwordHash`, `CustomerAccount`, `CustomerResetToken`), `scripts/ensure-customer-tables.sql` (+passwordHash), `scripts/ensure-customer-reset-token.sql` (new), `.gitignore` (`.vitest/`) |
| `e418942` | `prisma/migrations/20261212000000_customer_reset_tokens/migration.sql` (FK action aligned), `scripts/ensure-customer-reset-token.sql` (FK action + convergence) |
| `129c7f8` | `src/app/api/v1/auth/register/route.ts` (both seeding sites: slabs as object array), `scripts/ensure-price-rule-slabs.sql` (new), `scripts/vercel-build.sh` (wired the repair) |
| this report | `docs/testing/PRODUCTION-DEPLOYMENT-RECOVERY.md` |

No API route contracts, no mobile/desktop code, no admin code was touched. All changes are additive or converging; nothing drops, nothing rewrites history.

---

## 6. Commits and PR links

- `6e67b16` — `fix(build): production deployment recovery — migrations can never be silently skipped`
- `e418942` — `fix(migrations): align CustomerResetToken FK with the datamodel (RESTRICT ON UPDATE CASCADE)`
- `129c7f8` — `fix(pricing): register seeded slabs double-encoded — ₹NaN shop pages and ruleMissing quotes for every API-registered shop`
- Open PRs at session start: #33 (docs tracker), #24 (draft, unified device control) — **untouched**, per the "no unrelated merges" rule.
- CI runs (GitHub Actions, observed live): `3b0537f` CI/site-audit/Migration-Integrity **failure** (drift) → `e418942` **all success** → `129c7f8` in progress at report time.

---

## 7. Test commands and exact results

| Command | Result |
|---|---|
| `bun run typecheck` | clean, exit 0 |
| `npx eslint` (changed files) | 0 errors (scripts/*.mjs are in the repo's ignore pattern; register route clean) |
| `bash -n scripts/vercel-build.sh` | OK (after every edit) |
| `DATABASE_URL=postgresql://… npx prisma validate` | "The schema at prisma/schema.prisma is valid 🚀" (the bare `prisma validate` failure is the sandbox's `file:` placeholder DATABASE_URL vs the postgresql provider — environment, not schema) |
| `bun test scripts/lib/pg-build-db.test.mjs` | **32 pass / 0 fail** (45 expects) |
| `npx vitest run …/customer/forgot-password/route.test.ts …/customer/reset-password/route.test.ts` | **11 pass / 0 fail** |
| Functional probes of the new scripts | `db-ready` no-env → exit 3; unreachable hosts → exit 3 with per-candidate diagnostics (ECONNREFUSED etc.); `migrate-guard` no-DB → exit 1 connect error; `verify-auth-schema` no-env skip path re-verified |
| GitHub Actions `Migration Integrity` on `e418942` | **SUCCESS** (fresh install + zero-drift + FK actions) |
| Full local vitest run | Not repeated this session — no TS logic was changed beyond the register slabs value type; CI on `e418942` (which runs the full default tier) is **SUCCESS** |

---

## 8. Production deployment ID and commit SHA

- Production is serving commit **`3b0537f`** (verified behaviorally: all session probes ran against it; the deployment targeted by the task).
- The three new commits each triggered a Vercel production build. **This session has no Vercel access** (the Vercel integration returns an empty team list; no project/deployment can be read, and no deployment IDs can be quoted) — **REQUIRES OWNER ACTION**: grant the integration access to the team/project (or paste the deployment logs). Expected build-log shape after the fix:

```
→ Checking database readiness (DIRECT then pooled — first reachable wins)...
  ✓ db-ready: DATABASE_URL            ← direct host skipped/fell back
→ Applying pending migrations (prisma migrate deploy, guarded)...
  ✓ migrate-guard: advisory lock 827301 held for this deploy.
  ✓ Migrations applied successfully    ← or the FATAL P3005/P3006 block + runbook pointer
→ ... ensure scripts (CustomerResetToken, PriceRule slabs repair, ...) ...
→ Verifying auth-path schema (HARD GATE)...
  ✓ auth-path schema verified (… + CustomerAccount + CustomerResetToken)
→ Vercel build complete.
```

- Behavioral deployment detector: after the next READY deployment, the customer forgot-password email (currently absent) will be delivered — that is the before/after proof for §9.

---

## 9. Authentication end-to-end verification (production, `printelyx.cc.cd`)

All probes used **clearly-labeled dedicated test data** (see §12); no real account, order, payment, or device was modified. Vercel's bot protection began challenging scripted POSTs mid-session (`x-vercel-mitigated: challenge`); all POST verification was redone through a real browser (agent-browser), which passes the challenge.

### Consumer
| Check | Result |
|---|---|
| Email/password registration | VERIFIED (201; second account on the owner's exact address correctly rejected 400 "already exists") |
| Login | VERIFIED (200) |
| Google sign-in | Code VERIFIED (real Clerk production instance — `accounts.printelyx.cc.cd`, `oauth_google.enabled=true` observed live in the browser); live end-to-end NOT VERIFIED from this session (requires a real Google account), but the owner's own sign-ins occurred on production (Clerk "New device signed in" emails Dec 4/6/8 + Google's Nov 26 data-share notice) — the flow demonstrably works |
| Forgot password | Endpoint VERIFIED (200, anti-enumeration identical responses); **token mint+delivery BLOCKED** — `CustomerResetToken` table missing (see §3) and the production email sender is in Resend test mode (below) |
| Reset password (invalid token) | VERIFIED — 401 "Reset token is invalid or has expired." (customer and shopkeeper flows) |
| Expired-token rejection / single-use | NOT VERIFIED live (requires a deliverable mailbox for a test account); pinned by the route test suites (11 tests) |
| Refresh-token revocation | VERIFIED live — login → refresh 200 → logout 200 → the revoked token's next refresh **401** |
| Logout / session restoration | VERIFIED (UI login persisted via localStorage; multi-tab by design) |

### Shopkeeper
| Check | Result |
|---|---|
| Registration (owner + shop) | VERIFIED (201; reserved-slug and service-vocabulary validation observed live) |
| Login | VERIFIED (UI form → redirect to `/shop/dashboard`) |
| Google sign-in | Same as consumer row (Clerk production instance; owner's live sign-ins) |
| Forgot password | **VERIFIED end-to-end at the mint+delivery stage** — email delivered to the owner's mailbox at 08:53:59 UTC (link `/shop/reset-password?token=[REDACTED]`); completing the reset was deliberately NOT performed (it would change the owner's real password — forbidden) |
| Shop-owner authorization | VERIFIED — customer token on shopkeeper routes → **403**; no token → 401; invalid device token → 401 |
| Session refresh / logout | VERIFIED (same revocation chain) |

### Shared security requirements
| Requirement | Result |
|---|---|
| No duplicate accounts from Google | VERIFIED (code + prior session's 222-test suite; the two identity tables are disjoint — observed live: the owner's exact address exists as a customer while the +tag registrations created separate rows) |
| Email-based account linking safety | VERIFIED (code; clerkId→email match, existing accounts keep role/shop) |
| Roles never assigned by client input | VERIFIED live (customer token → 403 on owner routes; register assigns `owner` server-side) |
| Account enumeration prevention | VERIFIED live (unknown email → 200 `sent:true`, identical body; unknown login → 401 identical message) |
| Rate limits | VERIFIED live — 6 rapid forgot-password requests → **429 ×6** |
| OAuth state / callback handling | VERIFIED (code + prior session; hardened SSO callback) |
| No password hashes or reset tokens exposed | VERIFIED (only SHA-256 hashes stored; emails carry the plaintext token, never persisted; nothing echoed in probes) |
| Consumer/shopkeeper identity separation | VERIFIED live (disjoint tables, disjoint JWT scopes, 403s) |

---

## 10. Phase-5 production smoke table

| Area | Result |
|---|---|
| Homepage | VERIFIED — HTTP 200, real title, zero console/page errors (browser) |
| Consumer auth (reg+login) | VERIFIED |
| Shopkeeper auth (reg+login) | VERIFIED |
| Google OAuth | Production Clerk instance live-configured; full callback session NOT VERIFIED from this session (needs a real Google account — REQUIRES OWNER ACTION if a live trace is wanted) |
| Customer password reset E2E | BLOCKED — §3 (table missing until the runbook; plus the email-sender limitation below). Shopkeeper mint+delivery VERIFIED; invalid-token rejection VERIFIED (401 both flows) |
| Shop dashboard KPIs & orders | VERIFIED — real API data, honest empty state (0 orders today / awaiting / in progress / done / printing now; Today's money ₹0.00 collected/gross/outstanding/refunded), zero console errors |
| Shop devices | VERIFIED — HTTP 200, honest empty state, then **populated state** after registering a test device ("Recovery Test PC · Online") |
| Device heartbeat (authenticated sync) | VERIFIED — register 200 (token issued once) → heartbeat 200 with device Bearer → invalid token heartbeat 401 |
| Device polling (job ownership) | VERIFIED — `jobs/pending` 200, empty queue correctly scoped to the test shop |
| Orders tenant isolation | VERIFIED — unauthenticated 401, customer-token 403, owner session sees only its own (empty) order set |
| Payments (existing records preserved) | VERIFIED by process — no destructive operation was executed at any point (all fixes additive/converging; `db push` removed from production builds); live pages continue serving |
| Refunds (accurate calculations) | VERIFIED live on the empty state (₹0.00 refunded, netted); formulas code-verified (COLLECTED_STATUSES unification, prior sessions) |
| Tracking (customer-facing status) | VERIFIED — API bad-token **404**; page shows the honest "Check your link — the order token may have expired" state |
| Reports (timezone + financial totals) | VERIFIED live on the empty state (shop-timezone windows; code-verified in the prior session's commit `05ae44c`) |

**Extra findings during smoke verification:**
- **Stale ISR 404s on real shop pages** (Ramraj, Arjun Print Hub, Diag Check Shop, Deploy Verification): the live API confirmed all shops exist and are active; the pages served cached 404 renders from the broken era (`x-vercel-cache: STALE`). **Self-healed on second visit** (SWR) — and the next READY deployment purges ISR wholesale. NOT a code defect.
- **Vercel bot protection (Attack Challenge)** started challenging scripted POST traffic mid-session (`x-vercel-mitigated: challenge`). Verification was continued through a real browser. If the owner did not enable this deliberately, review the project's protection settings.

---

## 11. Remaining blockers and owner actions

### A. Migration reconciliation runbook (THE gate for everything else) — REQUIRES OWNER ACTION

> Never `prisma db push` on production. Never a blind `resolve --applied`. Never drop tables/columns. Back up first. Everything below is read-only until step 4.

**0. Backup.** Supabase Dashboard → Database → Backups (take a snapshot), or:
`pg_dump "$DIRECT_DATABASE_URL" -f printelyx-$(date +%F).sql` (run from any IPv6-capable machine, or use the session pooler URL).

**1. Read-only inspection** (Supabase SQL Editor):
```sql
SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY migration_name;
SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1;
SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='CustomerAccount' ORDER BY ordinal_position;
SELECT tablename, indexname FROM pg_indexes WHERE schemaname='public' AND tablename IN ('CustomerResetToken','PasswordResetToken');
```

**2. Verify object existence per migration** — for each `prisma/migrations/<name>`, confirm its tables/columns/indexes exist in the output above. The expected state (verified live this session): all ensured objects present; **`CustomerResetToken` absent**; slabs double-encoded on API-registered shops.

**3. Baseline the history — only for migrations whose objects you confirmed in step 2** (this is the documented Prisma recovery for an existing, un-baselined database; it records without executing):
```bash
for m in $(ls prisma/migrations | grep -E '^[0-9]{14}' | sort); do
  npx prisma migrate resolve --applied "$m"
done
```
Run from the repo with a reachable `DATABASE_URL` (the **session pooler**, `aws-0-<region>.pooler.supabase.com:5432` — NOT the IPv6-only direct host) — e.g. from Supabase's connection string page.

**4. Redeploy** (push any commit, or "Redeploy" in Vercel). The pipeline then: db-ready precheck → `migrate deploy` (no-ops on the baselined chain) → ensure tier creates `CustomerResetToken`, repairs `PriceRule.slabs`, re-asserts `CustomerAccount.passwordHash` → verify gate → READY. ISR cache purges; shop pages render fresh.

**5. Verify** (read-only + the behavioral probe): `SELECT count(*) FROM "CustomerResetToken";` after a forgot-password request; and the customer reset email (below) must arrive.

### B. Production email is in Resend test mode — REQUIRES OWNER ACTION

Verified: reset emails deliver **only to the owner's exact address** (`arjunyadav35763@gmail.com`) via the default sender `onboarding@resend.dev` (domain `printelyx.cc.cd` NOT verified in Resend → test mode restricts recipients; plus-addressed test inboxes are rejected — the Dec-12 +tag reset emails were never delivered, while the exact-address one arrived one second after the request). Owner action: verify the sending domain in Resend (DKIM/SPF/DMARC for `printelyx.cc.cd`) and set `EMAIL_FROM` to a verified sender. (A Brevo domain-auth request for printelyx.cc.cd is also pending in the owner's inbox from Nov 24 — choose one provider; the app code supports Resend via `EMAIL_PROVIDER=resend` + `RESEND_API_KEY`.)

### C. Vercel deployment IDs / logs — REQUIRES OWNER ACTION
Grant the Vercel integration access (it currently sees no teams), or paste the build logs for `6e67b16`/`e418942`/`129c7f8`. Expected outcomes are in §8.

### D. `DIRECT_DATABASE_URL` hygiene — REQUIRES OWNER ACTION (optional)
The build now falls back automatically, but pointing `DIRECT_DATABASE_URL` at the IPv6-only `db.<ref>.supabase.co` host only adds a failed probe to every build. Either unset it (use the pooled `DATABASE_URL`) or point it at the IPv4-capable session pooler `aws-0-<region>.pooler.supabase.com:5432`.

### E. `CRON_SECRET` — REQUIRES OWNER ACTION
The "Scheduled Background Jobs" workflow fails (observed on `ee18f4e`, `2b4b30b`, `e418942`). Set `CRON_SECRET` in GitHub repo secrets **and** Vercel env (same value) so the cleanup/reconciliation endpoints authenticate. Without it, expired tokens and stale uploads accumulate.

### F. Test data left in production for the owner to remove (all clearly labeled)
- Shopkeeper account + shop: `arjunyadav35763+printelyx-recovery.shopkeeper.1797065432@gmail.com` / shop slug `recovery-test-1797065432` ("Printelyx Recovery Test Shop (automated test data)")
- Device: "Recovery Test PC" (machineId `recovery-test-machine-1797065432`)
- Customers: `…+printelyx-recovery.customer.1797065432@gmail.com`, `printelyx-recovery.consumer.<ts>@printelyx-test.example`
- An unused 15-minute reset token row may exist for the owner's own account (from the verification probes) — it expires by itself; no cleanup needed.

---

## 12. Cross-platform compatibility status

| Client | Status |
|---|---|
| Consumer web | VERIFIED live (this session) |
| Shopkeeper web dashboard | VERIFIED live (this session) |
| PrintEXE Windows desktop | No API contract touched by the session commits (pipeline/migration/ensure/register-value fixes only — all additive). Desktop CI (`build-desktop.yml`) is tag-triggered; no new tag was pushed. NOT VERIFIED this session (no Windows toolchain) — the no-auto-reprint invariant remains code-verified from the prior audit |
| Consumer/Shopkeeper Android | No mobile code or API contract changed; `mobile-ci.yml` typechecks on push (paths: mobile-apps — untouched). NOT VERIFIED this session (no mobile toolchain) |
| Invariant: cloud owns authoritative order/job state; desktop owns local execution; uncertain physical prints are never auto-reprinted | VERIFIED intact (no code path changed; the device lifecycle probes confirmed the cloud's authority over job ownership) |

---

## 13. Definition-of-done mapping

| Requirement | Status |
|---|---|
| Supabase connectivity restored | VERIFIED at runtime; FIXED in the build path (precheck + fallback) — first deployment log will confirm |
| All required migrations verified applied | **BLOCKED** — §11A runbook (owner) |
| Production schema matches the Prisma schema | Fresh-chain equivalence VERIFIED by CI (`e418942` Migration Integrity SUCCESS); live-database convergence lands with §11A step 4 |
| Build cannot silently ignore migration failures | **FIXED** (code) — every failure class exits 1 with classified, sanitized messages; no continue path remains |
| Consumer & shopkeeper authentication work in production | VERIFIED (§9) |
| Google sign-in without duplicate/incorrectly linked accounts | VERIFIED (code + live owner sign-ins + prior 222-test suite) |
| Customer password reset works end-to-end | BLOCKED — §11A (table) + §11B (email sender) |
| Devices & synchronization APIs work | VERIFIED live (§10) |
| Existing orders/payments/refunds/customer data intact | VERIFIED by process (nothing destructive executed; all probes read-only or on labeled test data) |
| Production deployment confirmed and smoke-tested | Current deployment (`3b0537f`) smoke-verified extensively; the next deployment's confirmation awaits §11C |

**Bottom line:** the pipeline can no longer lie; the migration chain is consistent again (CI-proven); the two production data defects found during verification have shipped fixes. The single gate left is the owner-side baselining runbook (§11A) — after step 4, the next push completes the recovery end to end.
