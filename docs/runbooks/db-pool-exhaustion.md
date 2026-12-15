# Runbook — Database pool exhaustion (DQ-001 / EMAXCONNSESSION)

**Symptom:** Vercel deploy fails during the build with
`(EMAXCONNSESSION) max clients reached in session mode - max clients are
limited to pool_size: 15`, or production requests return intermittent
HTTP 500s in bursts (cold-start races).

**Observed incidents:** 2026-12-07 (runtime 500s) and 2026-12-15 (three
consecutive deploys ERROR; `pg_stat_activity` showed 15 idle Supavisor
sessions, the oldest idle ~40 days).

## Root cause

The runtime `DATABASE_URL` pointed at the Supabase **session-mode pooler**
(`aws-0-<region>.pooler.supabase.com:5432`, pool size 15). Every Vercel
serverless instance constructs its own PrismaClient, and Prisma's default
pool size (num_cpus × 2 + 1) opens multiple dedicated session-mode
connections per instance. Serverless instances leak/hold sessions
indefinitely (idle sessions accumulated for ~40 days) until the pooler
rejects every new connection — including the build's.

## Permanent fix (deployed in code, apply the env change)

1. **Runtime `DATABASE_URL` → transaction pooler :6543.** In the Vercel
   dashboard set:

   ```
   DATABASE_URL=postgresql://postgres.<project-ref>@aws-0-<region>.pooler.supabase.com:6543/postgres?sslmode=require
   ```

   `src/lib/db.ts` (DQ-001 fix) automatically appends
   `pgbouncer=true&connection_limit=1&pool_timeout=10&connect_timeout=10`
   to any transaction-pooler URL — Prisma must run in pgBouncer mode on
   transaction mode (prepared statements are not safe to share across
   pool sessions), and one connection per serverless instance is the
   whole point of transaction pooling: sessions are held only for the
   duration of a transaction, so idle-session accumulation cannot happen.

   > **DDL does not work through the transaction pooler** (Supabase
   > transaction mode does not support DDL / advisory locks reliably).
   > That is why the BUILD path stays on the session pooler — see below.

2. **Build/migrate path stays on the session pooler :5432 (or a valid
   DIRECT_DATABASE_URL).** `scripts/vercel-build.sh` pins one probed
   URL (`PRINTSHOP_BUILD_DB_URL`, DQ-002 fix) for the whole build and
   runs `prisma migrate deploy` and the ensure-*.sql scripts through it
   with `connection_limit=2`.

3. **Fix or unset `DIRECT_DATABASE_URL`.** The observed production value
   was malformed (a doubled `@` in the username segment) and IPv6-only —
   every build wasted minutes retrying it. Either correct it to the
   session-pooler URL:

   ```
   DIRECT_DATABASE_URL=postgresql://postgres.<project-ref>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require
   ```

   …or unset it so the pooled `DATABASE_URL` path runs. `scripts/db-ready.mjs`
   now detects the malformed shape and skips it with a named error instead
   of probing it.

## Immediate relief (unblock a deploy when the pooler is saturated)

Run in the Supabase SQL editor (owner role) to terminate idle sessions:

```sql
-- Inspect first: who is holding the 15 slots?
SELECT pid, usename, application_name, state,
       now() - state_change AS in_state_for,
       now() - xact_start  AS xact_age
FROM pg_stat_activity
WHERE datname = current_database()
ORDER BY in_state_for DESC;

-- Terminate sessions idle for > 5 minutes (never touches 'active').
SELECT pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE datname = current_database()
  AND state = 'idle'
  AND usename != 'supabase_admin'
  AND now() - state_change > interval '5 minutes';
```

After terminating idle sessions, re-run the failed deploy. If deploys
continue to fail, check Supabase status (the pooler itself may be
degraded) before repeating.

## Monitoring (recommended)

- **Pool-usage alert:** check `pg_stat_activity` count for
  `state != 'idle'` + total; alert when sessions ≥ 70 % of the pooler
  size (≥ 11 of 15) sustained for 10 minutes. On the Hobby plan the
  cheapest working implementation is a GitHub Actions cron (the repo
  already runs scheduled workflows) hitting a Supabase RPC or a
  read-only endpoint and filing an issue on threshold breach.
- **Deploy gate:** three consecutive deploys with EMAXCONNSESSION in the
  build log = escalate to the permanent fix above (env change), not just
  another terminate-backend round.

## Verification (acceptance from the audit)

- 5 consecutive deploys READY with zero manual DB intervention.
- `pg_stat_activity` idle sessions < 5 sustained for 7 days.
- Runtime `DATABASE_URL` host:port ends in `pooler.supabase.com:6543`;
  build `DIRECT_DATABASE_URL` (if kept) parses as a valid postgres URL
  and is IPv4-reachable from the Vercel builder.
