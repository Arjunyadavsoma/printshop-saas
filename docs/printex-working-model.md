# PrintEXE Working Model — Web ↔ Desktop Agent Sync + Live Job Queue

Date: 2026-12-08 · Status: **verified end-to-end in the sandbox** (local dev only)

This document records what "the working model" is, the competitor research
that shaped it, the three production-grade bugs found and fixed while proving
it, and the exact evidence that the loop works today.

---

## 1. Architecture (as-built and verified)

```
Customer (browser)
  upload → spec → checkout → payment (UPI / PhonePe / Razorpay)
        │  POST /api/v1/shops/{slug}/orders … /checkout
        ▼
Next.js web app (:3000)
  payment webhook → applyPaymentTransition (SQLite/PG transaction)
  → planner.buildTasksForOrder → PrintJob rows (queued, idempotency keys)
  → dispatchToAgent → realtime publish 'job.dispatch'
        │                                   │
        │  HTTP API (agent, device-token)   │  emit relay (x-emit-secret)
        ▼                                   ▼
  ┌────────────────────────────┐   realtime mini-service (:3003 socket.io, :3004 /emit)
  │ PrintEXE agent (the "exe")│ ◄──────────┘  rooms: shop:<id>, order:<token>
  │  • print-agent (bun,      │
  │    cross-platform — this  │  socket.io push + 3s poll fallback
  │    sandbox demo binary)   │
  │  • native-printer (Node,  │
  │    Windows — windows-pdf- │  claim (status=printing, first-wins)
  │    printer-native)        │  download presigned PDF → SHA-256 verify
  └────────────┬──────────────┘  print (CUPS lp / SumatraPDF / demo mode)
               │                 report completed | failed | needs_review
               ▼                 → 'order.ready' when all files done
        PHYSICAL PRINTER
               ▲
Shopkeeper (browser, gateway :81)
  /shop/print-jobs  — LIVE PRINT QUEUE board (stats, device strip, filters,
                      search, hold/release, urgent, top, reprint, resolve)
  /shop/orders      — order board (kanban + table), now live via the same hook
  /shop/devices     — pairing (Gen-2 single-use ticket, 5-min TTL) + fleet
```

Everything is **outbound-only** from the shop PC (no inbound ports) — the
PrintNode model validated by the research below.

## 2. Research summary (what "must-have" means here)

Researched: PrintNode (agent+API architecture blueprint), Printix (enterprise
hardening), PaperCut (hold/release + rules), Printavo/DecoNetwork (shop
workflow layer), Printrove/Qikink/PrintStop/inkmonk (Indian market — no
desktop-agent product exists; open niche).

Must-have checklist implemented in this pass:

| Capability | Where |
|---|---|
| Pairing via short-lived single-use ticket | `/shop/devices` → `POST /v1/companion/pairing/begin` → agent `pair-ticket` |
| Heartbeat + 90s staleness → online/offline | agent 15s heartbeat; devices strip on queue board |
| Push dispatch (websocket) + poll fallback | socket.io `job.dispatch` + 3s pending poll |
| Atomic first-claim-wins | `POST /v1/agents/jobs/:id/status {printing}` |
| Checksum-verified downloads | agent verifies `pdfSha256` / `taskPdfSha256` (SHA-256) |
| Imposed task PDF (planner v1.2 contract) | agent prefers `taskDownloadUrl` + task settings |
| Hold / release / urgent / reorder / reprint | queue-service + new action API + board UI |
| Operator resolution of uncertain outcomes | needs_review/uncertain park → resolve (never re-queues) |
| Live queue board (no refresh) | `useShopRealtime` (all shop events) + 20s poll fallback |
| Offline resilience | jobs queue server-side; agent survives server restarts (fix §3.3) |
| Device command channel | `GET/POST /v1/companion/commands` (test_print, pause, resume, …) |
| Remote agent controls from the web | 10s command poll; unknown types REJECTED (never silently ignored) |

## 3. Bugs found while proving the loop (all fixed)

### 3.1 SQLite dev DB cannot take a PostgreSQL isolation level
`applyPaymentTransition` passed `isolationLevel: 'ReadCommitted'` to
`db.$transaction`. The SQLite connector rejects any isolation level with
"Conversion error: READ COMMITTED" — **every paid order in local dev 500'd**
and the payment was "held for retry". Fix: only pass the level when
`DATABASE_URL` is PostgreSQL (guard in lifecycle.service.ts). The PG
arbitration argument in the comment is unchanged — SQLite's single-writer
lock provides the same guarantee locally.

### 3.2 Dev fallback secret mismatch silenced ALL realtime publishes
`requireSecret('REALTIME_EMIT_SECRET')` returned the FIRST dev default
(`dev-access-secret-change-me`) for every missing key, while the relay
expects `dev-emit-secret`. Result: the app's socket.io emits were rejected
401 by the relay and **the operator board never refreshed live** (the agent
still worked via polling; the dashboard badge still showed connected — both
masked it). Fix: per-key dev defaults (`DEV_SECRET_BY_KEY`) matching each
consumer's expectation.

### 3.3 The agent daemon crashed on any network blip
`fetchPending` threw on `ConnectionRefused` (e.g. dev-server restart) and the
unhandled rejection **killed the whole agent process**. Fix: fetchPending
catches network errors (returns []); the poll interval wraps its body in
try/catch. The agent now rides out server restarts; jobs queue server-side
until it reconnects.

### 3.4 (Dev environment) memory storage wiped uploads on restart
Local dev defaulted to `STORAGE_PROVIDER=memory`, so a dev-server restart
orphaned every uploaded file (agents then 404 on download). The sandbox dev
environment now uses `STORAGE_PROVIDER=local` + `./storage-data` (gitignored)
so the working model survives restarts.

### 3.5 Queue snapshot ignored the documented order
`getQueue` sorted only by `isHeld` — urgent priority and operator reorders
were invisible to `GET /v1/shop/queue` consumers. Fix: the documented
composite order (`isHeld ASC, priority DESC, position ASC, createdAt ASC`)
applied in-memory after the fetch. Verified: an urgent job created later
sorts ahead of a normal one.

## 4. End-to-end evidence (sandbox, 2026-12-08)

Executed with the real stack — Next.js :3000, gateway :81, realtime
:3003/:3004, print-agent (demo mode), SQLite + local-disk storage:

1. **Pairing** — minted ticket on `/shop/devices` → agent `pair-ticket`
   consumed it → device `Shop-PC-Demo` registered.
2. **Order → payment** — anonymous customer order (A003), PDF upload,
   checkout ₹5.00, PhonePe simulated payment → `order marked paid`.
3. **Auto-print** — agent claimed the job in seconds, **verified the
   SHA-256 checksum**, "printed" (demo), reported completed → order
   `ready`.
4. **Live board** — with `/shop/print-jobs` open in the browser (through the
   gateway), a paid order's job appeared and its states streamed in WITHOUT
   refresh (badge: "Live"; counts went Done 3→4, All 4→5 live).
5. **Queue controls** — `hold` (job parked, agent never claimed it),
   `priority 10` (urgent job re-ordered to top), `release` (agent printed it
   seconds later), `reprint` (attempts 1→2, re-verified checksum, re-printed).
6. **Offline resilience** — restarted the dev server under the agent: it
   survived (§3.3), reconnected, resumed.
7. **Browser verification** — desktop 1440px + mobile 390px screenshots;
   0 page errors, 0 console errors on the queue board; sticky footer intact.

Engineering checks: `bun run lint` 0 errors; `tsc --noEmit` clean; unit
tests — 1386 passed, 0 failed (3 files skipped-fail are pre-existing
"real PostgreSQL" suites that need a live PG server — separate
`test:postgres` config; all queue + lifecycle + payments suites pass).

## 5. The two agents (which "exe" is which)

- **`mini-services/print-agent`** — the cross-platform reference agent (bun).
  `pair-ticket` (Gen-2 flow) / `setup` (legacy owner-login) / `start` /
  `status` / `test-printer`. `PRINT_AGENT_DEMO=1` skips the spooler. This is
  what runs in the sandbox demo and what Linux/macOS shops run.
- **`mini-services/native-printer`** — the Windows service (Node 22+,
  `windows-pdf-printer-native`, real spooler integration). NEW: `cloud` mode
  — `node index.js cloud --ticket=<ticket> --api=<site> [--demo=1]` pairs
  via the SAME Gen-2 ticket flow and pulls jobs from the cloud (the legacy
  browser→localhost `/v1/*` surface is unchanged for old setups). The
  downloadable ZIP from `/api/v1/downloads/native-printer` ships it;
  `/download-app` now documents both apps.

## 6. Local demo quickstart

```bash
bun run dev:generate && bun run dev:push     # SQLite schema (once)
bun run dev                                   # web app :3000 (gateway :81)
cd mini-services/realtime-service && bun run dev    # :3003/:3004
curl -X POST localhost:3000/api/v1/dev/seed          # demo shops + owner
# login owner@quickprint.demo / demo1234 → /shop/devices → Add device → copy ticket
cd mini-services/print-agent
PRINT_AGENT_DEMO=1 PRINT_AGENT_API_URL=http://localhost:3000 \
PRINT_AGENT_REALTIME_URL=http://localhost:3003 \
PRINT_AGENT_PAIRING_TICKET=<ticket> PRINT_AGENT_NAME=Shop-PC \
bun run src/index.ts pair-ticket
PRINT_AGENT_DEMO=1 PRINT_AGENT_API_URL=http://localhost:3000 \
PRINT_AGENT_REALTIME_URL=http://localhost:3003 bun run src/index.ts start
# place an order on /s/quickprint, pay, watch /shop/print-jobs (open via :81)
```

## 7. Remaining gaps (next passes)

- Unify the legacy webhook `enqueueFilePrint` path onto
  `buildTasksForOrder` so EVERY paid order produces planner tasks.
- Resolve the `pg-constraints.sql` partial-index conflict with the
  multi-task migration (prod Postgres only).
- Agent lease renewal (`/jobs/:id/lease/renew`) for very long prints.
- Printer capability inventory sync (agent → Printer rows) and
  per-printer routing in the agent.
- Webhook fan-out for B2B integrations (PrintNode-style, signed payloads).
