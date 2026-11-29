# PRINTELYX × PrintEXE — TECHNICAL INTEGRATION GUIDE

**Document version:** 1.0
**Verified source revision:** `2e18ca8adf375e04bab6ad8cf0cf64665c48c6bc` (printshop-saas, branch `main`)
**Generated:** 2026-11-29
**Audience:** The Windows PrintEXE coding agent (companion application implementers)
**SaaS production URL:** `https://printelyx.cc.cd`
**Companion contract version:** 1.1 (`src/lib/contracts/companion.ts`, artifact `docs/integration/companion-v1.schema.json`)

> **How to read this document.** Every endpoint, field, event name, and state in this guide was extracted from the SaaS source at the revision above. Where something is NOT implemented, it is explicitly marked **NOT IMPLEMENTED — DO NOT CALL**. Source file references are given beside each claim so you can verify. Nothing in this document is invented.

---

## 1. Executive Summary

Printelyx is a local print-shop marketplace. Customers upload documents, configure printing (pages, color/B&W, single/double-sided, copies, paper), pay online or at the counter, and track their order through a 128-bit tracking token. Shopkeepers manage orders through a web dashboard. **PrintEXE** is the Windows companion application that receives print jobs from the SaaS and executes them on physical Windows printers.

The integration contract between the SaaS and PrintEXE is:

1. **Pairing** — the shopkeeper generates a one-time 64-hex pairing ticket on the dashboard (`POST /api/v1/companion/pairing/begin`); PrintEXE exchanges it for a long-lived 64-hex device token (`POST /api/v1/companion/pair`).
2. **Authenticated polling + push** — PrintEXE authenticates every REST call with `Authorization: Bearer <deviceToken>`. Jobs arrive by realtime push (`job.dispatch` over Socket.IO) and/or polling (`GET /api/v1/agents/jobs/pending`).
3. **Claiming** — PrintEXE atomically claims a job (`POST /api/v1/agents/jobs/{id}/status {status:"printing"}`); first-claim-wins.
4. **Download + verify** — the job payload contains a presigned download URL (900 s TTL) and a SHA-256 checksum; PrintEXE must verify before printing.
5. **Receipt** — after a successful download, PrintEXE reports receipt with the checksum (`POST /api/v1/agents/jobs/{id}/received`).
6. **Outcome reporting** — `completed` / `failed` / `needs_review` (uncertain outcome — paper may or may not have printed; NEVER auto-retried).
7. **Commands + printers** — the shopkeeper can issue commands (`GET/POST /api/v1/companion/commands`) and PrintEXE reports its printer inventory (`POST /api/v1/shop/printers/sync`).

The most important honest limitation of the current SaaS (contract v1.1): **the pull payload reports file-level settings, not task-level settings.** A studio-flow order (per-page color modes, duplex, copies chosen by the customer) writes truthful values onto `PrintJob` task rows, but the legacy `/agents/jobs/pending` payload returns `PrintFile.duplex/copies/colorMode/paperSize`, which stay at their defaults (`false/1/bw/a4`) in that flow. Section 10 documents this gap precisely, and §11 tells PrintEXE how to work with it today.

---

## 2. System Architecture

### 2.1 Component map

```
┌────────────┐   upload/config/pay    ┌──────────────────────────────────────┐
│  Customer  │ ─────────────────────▶ │  Printelyx SaaS (Vercel, bom1)        │
│  web app   │ ◀─── track /o/[token] │  Next.js 16 + React 19                │
└────────────┘                       │  ├─ /api/v1/* route handlers          │
                                     │  ├─ domain services (order-flow,      │
┌────────────┐   manage /shop/*      │  │  print.service, task-builder,      │
│ Shopkeeper │ ────────────────────▶ │  │  dispatcher-gate, claim-service)  │
│  web app   │ ◀── realtime events   │  ├─ Prisma 6 → PostgreSQL (Supabase)│
└────────────┘                       │  └─ Storage adapter → Supabase bucket│
                                     └──────────┬───────────────────────────┘
                                                │ presigned URLs (900s)        Socket.IO relay (mini-service :3003 ws / :3004 emit)
┌────────────┐   device token + poll  ┌─────────▼──────────────┐
│  PrintEXE  │ ─────────────────────▶ │  job dispatch, status  │
│ (Windows)  │ ◀── job.dispatch push   │  receipts, commands    │
└─────┬──────┘                         └───────────────────────┘
      │ download + verify SHA-256
      ▼
   Physical Windows printers (WINDOWS_QUEUE / LAN_IPP / RAW9100 paths)
```

### 2.2 Responsibility split

| Component | Owns | Source refs |
|---|---|---|
| Customer app (`src/app/(customer)` + `/o/[token]`) | Upload, print config, quote, checkout, payment, tracking, timeline | `src/components/studio/*`, `src/app/o/[token]/page.tsx` |
| Shopkeeper app (`src/app/shop/*`) | Registration/login, dashboard, orders, payments (+ Feature 9 audit), services, printers, devices, jobs, settings, QR poster, walk-in | `src/app/shop/*` |
| API layer | All business logic. Envelope `{success, data?, error?}` + `x-request-id` header. Auth via `withAuth` (JWT, roles), `withDeviceAuth` (device token), `withOrderAccess` (order token), rate limits | `src/lib/api/with-auth.ts`, `src/lib/api/envelope.ts` |
| Domain services | `order-flow.ts` (quote→place→pay→track), `print.service.ts`, `task-builder.ts`, `dispatcher-gate.ts`, `claim-service.ts`, `delivery-coordinator.ts`, `phonepe-v2-webhook.ts`, upload pipeline | `src/lib/**` |
| Repositories | The only layer touching the DB adapter; tenant-scoped | `src/lib/repositories/*` |
| Prisma + PostgreSQL | All state. Models in §7 | `prisma/schema.prisma` |
| Storage | Supabase bucket `printshop-uploads`; private objects; presigned URLs; SHA-256 | `packages/adapters/src/storage/supabase.adapter.ts` |
| Realtime relay | Socket.IO server `:3003` (JWT auth, rooms `shop:<shopId>`) + HTTP `/emit` `:3004` (secret auth) for server-side publishing | `mini-services/realtime-service/index.ts` |
| Payments | UpiDeepLink (manual UTR, default), PhonePe v2, Paytm, Razorpay, ToroPay adapters; webhooks; PaymentEvent audit | `src/lib/payments/*` |
| PrintEXE (this guide's reader) | Pairing, secure token storage (DPAPI), polling + realtime, claim, download+verify, print, outcome reporting, printer sync, command execution | repo `Arjunyadavsoma/PrintEXE` |

### 2.3 Customer → print workflow (end-to-end trace)

1. Customer opens shop `/s/[slug]`, uploads files through the chunked pipeline (`POST /api/v1/s/[slug]/uploads/init` → `PUT .../chunk?uploadId&index&checksum` → `POST .../complete`). Server normalizes everything to PDF (`processUpload`: PDF pass-through, images → flattened PDF, Office → `soffice` headless), extracts page count, stores at `shops/<shopId>/orders/<orderId>/pdf/...`, computes SHA-256 (`PrintFile.sha256`).
2. Customer configures each file (`PUT /api/v1/s/[slug]/specs`) — page modes per page (`color|bw|skip`), copies, `sides: SINGLE|DOUBLE`, `pagesPerSheet`, paper size/type, collate.
3. Quote (`POST /api/v1/s/[slug]/quote`) — server-authoritative pricing (PriceRule slabs × pages × copies + addons + urgent + minimum-order adjustment).
4. Place (`POST /api/v1/s/[slug]/orders`) — server re-quotes; `clientTotalPaise` mismatch → 409 `PRICES_CHANGED`. Order `awaiting_payment` (UPI) or `queued` (counter). Order gets `orderNumber` (4000–9999), `pickupCode` (1000–9999), 128-bit `customerToken`.
5. Payment — UTR submission (`submitPayment`) → shopkeeper confirm (`confirmPayment`) or PhonePe webhook → order `paid` → `queued`.
6. Task building (`src/lib/dispatch/task-builder.ts`) — for each ready file, planner splits per-page modes into `color_set`/`bw_set`/`full` tasks, builds pre-imposed task PDFs, creates `PrintJob` rows (`status:'queued'`, `idempotencyKey = {orderId}:{fileId}:{kind}`).
7. Dispatch — realtime `job.dispatch` to the shop channel (if an agent heartbeated within 30 s) and/or pull by PrintEXE (`GET /api/v1/agents/jobs/pending`, dispatcher-gated, ≤10).
8. PrintEXE claims (`POST status {status:'printing'}` — atomic first-claim-wins), downloads the file (presigned URL, 900 s), verifies SHA-256, prints, reports receipt + outcome.
9. On all-files-completed, SaaS marks the order `ready` (publishes `order.ready`). Customer sees it on `/o/[token]` (poll + timeline `GET /api/v1/o/[token]/timeline`).
10. Shopkeeper collects → `collected`. Files are deleted per retention (`Shop.retentionHours`, default 24 h; 15-min grace after agent receipt).

---

## 3. Universal API Conventions

- **Base URL (production):** `https://printelyx.cc.cd` — all routes under `/api/v1`.
- **Envelope:** every response is `{ "success": true, "data": ... }` or `{ "success": false, "error": { "code", "message", "details?" } }`. Every response carries an `x-request-id` header.
- **Error codes/status:** `VALIDATION_ERROR` 400, `UNAUTHORIZED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `RATE_LIMITED` 429, `INTERNAL_ERROR` 500, `ADAPTER_ERROR` 502 (`packages/core/src/errors/app-error.ts`).
- **Device auth:** `Authorization: Bearer <deviceToken>` (64 hex chars). See §5.
- **Device rate limit (default):** 150 requests/min per device per path (token rotate: 5/min; pairing: 10/min/IP). Exceed → 429 `RATE_LIMITED`. Safe cadence demonstrated in code comments: 2 s job poll + 3 s command poll + 15 s heartbeat ≈ 60 req/min.
- **Socket.IO:** browser/companion endpoint via gateway path `/?XTransformPort=3003` in the sandbox; in production the relay is a separate mini-service. Authenticate by emitting `auth` with a JWT obtained from `POST /api/v1/agents/token` (see §9).

---

## 4. Device & Agent API Inventory

All routes below are real and source-verified. `src/lib/api/with-auth.ts` defines `withDeviceAuth`.

### 4.1 Pairing (no auth / shopkeeper auth)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api/v1/companion/pairing/begin` | Shopkeeper JWT (`owner`,`staff`), 5/min/IP | Mint a one-time 64-hex pairing ticket (5-min TTL). Response: `{ticket, pairingUrl: "printshop://pair?ticket=...&shop=...", expiresAt, shopId}` |
| POST | `/api/v1/companion/pair` | **None — the ticket IS the credential**, 10/min/IP | Exchange ticket → device token. Body: `{ticket (64 chars), deviceName (1..120), version?, os?, printerName?}`. Errors: 401 invalid/expired, 409 `PAIRING_TICKET_CONSUMED`/`UNAVAILABLE`, 403 `ENTITLEMENT_REQUIRED` (multi-device entitlement). Response: `{agentId, deviceToken (64 hex, shown once), shopId, shopName, protocolVersion: 1, warning}` |

### 4.2 Device-authenticated routes (`Authorization: Bearer <deviceToken>`)

| Method | Path | Purpose | Rate limit |
|---|---|---|---|
| POST | `/api/v1/agents/heartbeat` | Presence + capability report. Body (all optional): `{printerName?, version?, os?, appVersion?, platform?, capabilities?, agentName?, printersOnline? (0..50)}`. Response `{agentId, online:true, ts}`. Publishes `agent.heartbeat`. | default |
| GET | `/api/v1/agents/jobs/pending` | Pull up to 10 dispatchable jobs (see §6). Response `{jobs: PendingJob[], failedJobs: FailedJob[], agentId}`; all-storage-failure → 503 with `error.details={jobs, failedJobs, agentId, retryable:true}` | default |
| POST | `/api/v1/agents/jobs/{id}/status` | Claim/complete/fail/needs_review (see §6). Body: `{status: "printing"\|"completed"\|"failed"\|"needs_review", lastError?≤500, printerName?, attempt?: int≥1 (idempotency key, 24 h cache), ippJobId?≤120, detail?≤2000}` | default |
| POST | `/api/v1/agents/jobs/{id}/received` | Durable receipt after download. Body: `{deliveryAttemptId? (uuid), transferId? (uuid), checksum? (64-hex SHA-256), fileSize? (>0), receivedAt?}`. Response `{jobId, received:true, cleanupScheduled, message}` | default |
| POST | `/api/v1/agents/jobs/{id}/claim` | **MOBILE agents only** (403 for PC). Task-level claim with 60 s lease. Response `{taskId, leaseExpiresAt, signedFileUrl, taskDetails:{kind, copies, colorMode, paperSize, duplex, taskPdfStorageKey}}` | default |
| POST | `/api/v1/agents/jobs/{id}/lease/renew` | Extend lease +60 s (claiming agent only) | default |
| POST | `/api/v1/agents/jobs/{id}/release` | Release a mobile claim → back to `queued` | default |
| POST | `/api/v1/agents/jobs/{id}/pullback` | **MOBILE only.** Ask a PC agent to take the task back (creates `pullback_job` DeviceCommand, 5-min TTL) | default |
| POST | `/api/v1/agents/token` | Exchange device token → short-lived Socket.IO JWT. Response `{accessToken, expiresIn, shopId}`. Claims: `sub:"agent:<agentId>", shopId, role:"staff", type:"access"`, HS256, TTL `JWT_ACCESS_TTL` (900 s prod) | default |
| POST | `/api/v1/companion/token/rotate` | Rotate the device token. Body `{reason?≤120}`. Response `{agentId, deviceToken, rotatedAt, overlapExpiresAt (now+10 min), warning}`. 409 `ROTATION_CONFLICT` on concurrent rotate. Old token is read-only for 10 min (rotate/heartbeat/pending/commands-GET/sync-pull/sync-status only) → 403 `TOKEN_OVERLAP_READ_ONLY` | **5/min** |
| GET | `/api/v1/companion/commands` | Fetch pending commands (≤50, oldest first; batch flipped to `delivered`). Response `{agentId, commands: [{commandId, commandType, payload, issuedAt, expiresAt}]}` | default |
| POST | `/api/v1/companion/commands` | Report command result. Body `{commandId, status: "delivered"\|"accepted"\|"executing"\|"succeeded"\|"failed"\|"outcome_unknown", result?}`. `outcome_unknown` is terminal — never auto-retried | default |
| GET | `/api/v1/companion/shop-snapshot` | Read-only shop data for the desktop UI: shop info, ≤50 orders, analytics (entitlement-gated) | default |
| POST | `/api/v1/shop/printers/sync` | Report printers + paths (see §4.4) | default |
| GET | `/api/v1/sync/pull?cursor=&limit=` | Delta sync of `Shop, Order, PrintFile, PrintJob, PrintAgent, Customer` (limit 1..500 default 100). Response `{changes:[{entity,id,action:'upsert'|'delete',data,revision,updatedAt}], nextCursor, hasMore}` | default |
| POST | `/api/v1/sync/push` | Batch ≤100 changes; only `Customer` is pushable (server-authoritative entities are rejected with `reason`). LWW conflict when `existing.revision > baseRevision` | default |
| GET | `/api/v1/sync/status` | `{deviceId, shopId, syncCursor, lastSyncAt, lastPushAt, agentName, isOnline}` | default |
| GET | `/api/v1/ready` | **Public.** Readiness probe: DB + storage + realtime checks (used by monitoring) | 30/min/IP |

### 4.3 Shopkeeper-side device management (JWT `owner`/`staff`)

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/v1/agents/register` | Legacy manual device registration (mints a token; entitlement-gated). Body v2: `{name (1..120), kind?: 'PC'\|'MOBILE' (default PC), platform?, appVersion?, capabilities? (string[] or ≤2048 string), agentName?}` → `{agentId, deviceToken, shopId, shopName, kind, warning}` |
| DELETE | `/api/v1/agents/{id}` | Revoke device (requeues its queued jobs, deletes its commands). Publishes `agent.revoked` |
| GET | `/api/v1/shops/me/agents` | List agents |
| GET | `/api/v1/shops/me/devices` | List devices `{devices: [{id, name, isOnline, isEnabled, lastSeenAt, printerName, version, os, createdAt}]}` (no token material) |
| GET/PATCH/DELETE | `/api/v1/shops/me/devices/{deviceId}` | Detail (+ last 20 commands) / rename+enable-disable (PATCH `{name? , isEnabled?}`, owner-only) / revoke |
| POST | `/api/v1/shops/me/devices/{deviceId}/commands` | Issue command. Body: `{commandType ∈ {refresh_printers, pause, resume, cancel_job, retry_job, test_print, diagnostics}, payload? (≤16 KB), idempotencyKey?}`. Response includes `expiresAt` (5-min TTL). Publishes `device.command.issued` |
| GET | `/api/v1/shops/me/jobs?status=` | Job board. `status ∈ {queued, printing, completed, failed, needs_review, cancelled}` (400 otherwise), ≤100 newest-first |
| POST | `/api/v1/shops/me/jobs/{jobId}/resolve` | Operator resolution of `needs_review`. Body `{outcome: "completed"\|"failed", note?≤300}`. 409 `JOB_NOT_IN_NEEDS_REVIEW` otherwise |
| POST | `/api/v1/devices/register` | Opt an existing device into sync (upserts `DeviceSyncState`) |

### 4.4 Printer sync payload (`POST /api/v1/shop/printers/sync`)

```json
{
  "printers": [
    {
      "systemName": "HP LaserJet Pro M404 (required, 1..200)",
      "displayName": "Front counter HP (optional)",
      "printerUuid": "ipp uuid or mdns uuid (optional, used for merging)",
      "supportsColor": false,
      "supportsDuplex": true,
      "paperSizes": ["A4"],
      "paths": [
        {
          "kind": "WINDOWS_QUEUE",
          "uri": "windows:HP_LaserJet_Pro_M404",
          "status": "online",
          "capabilities": {}
        }
      ]
    }
  ]
}
```

`kind ∈ {WINDOWS_QUEUE, LAN_IPP, RAW9100}`; `status ∈ {online, offline, error, unknown}`. ≤50 printers. The server merges by `printerUuid` then `(shopId, systemName)`, upserts `PrinterPath` by `(printerId, agentId, kind)`, and marks a printer `ONLINE` if any path is online. **This data drives the dispatcher gate** — a job whose printer has no `WINDOWS_QUEUE` path from an online+enabled PC agent is NOT dispatched to `/agents/jobs/pending`.

---

## 5. Device Pairing & Authentication Contract

### 5.1 Token format & storage

- Device token: **64 hex chars** (`randomBytes(32).toString('hex')`). Returned exactly once; only a hash is stored.
- Stored hash: `v2:` + `HMAC-SHA256(DEVICE_TOKEN_PEPPER, token).hex` (`src/lib/api/device-token.ts`). Legacy devices (pre-Phase-C) verify against bare `HMAC-SHA256('print-agent-salt', token)`.
- Comparison: length-guarded `timingSafeEqual`.

### 5.2 Verification flow (per request, `withDeviceAuth`)

1. `Authorization: Bearer <token>` missing → 401 `Missing device token`.
2. Lookup by current hash → legacy hash → **previous hash** (only within 10 minutes of `tokenRotatedAt`).
3. `isEnabled === false` → 403 `DEVICE_DISABLED` ("disabled by the shopkeeper… re-enable it from /shop/devices").
4. Previous-credential policy: during the 10-min overlap the OLD token is read-only (rotate, heartbeat, jobs/pending, commands GET, sync pull/status). Anything else → 403 `TOKEN_OVERLAP_READ_ONLY`.
5. Per-device-per-path rate limit → 429.
6. Every authenticated call refreshes presence: `isOnline=true, lastSeenAt=now`.

### 5.3 What PrintEXE must store locally

- The device token (64 hex). **Windows: store under DPAPI-protected storage** (`ProtectedData`). Never plaintext. Never log it. PrintEXE already does this (`%AppData%\PrintEXE\device-token.dat`, DPAPI + SQLCipher queue per its HONEST-STATUS).
- The agentId, shopId, shopName (for UI display).
- Last command cursor / sync cursor if it uses `/sync`.

### 5.4 Lifecycle

| Event | Mechanism | Effect on PrintEXE |
|---|---|---|
| Pair | `POST /companion/pair` with ticket | Token issued; device `isOnline:true, isEnabled:true` |
| Heartbeat | `POST /agents/heartbeat` (or any authenticated call) | Presence refresh; considered offline if `lastSeenAt` older than 30 s (`isAnyOnline` stale threshold) |
| Rotate | `POST /companion/token/rotate` | New token; old token read-only 10 min; **PrintEXE must persist the new token immediately** |
| Disable | Shopkeeper PATCH `isEnabled:false` | All calls → 403 `DEVICE_DISABLED`. Show UI state; do NOT re-pair automatically |
| Revoke | DELETE device/agent | Token lookup fails → 401 `Unknown device token`. Return to the Setup/pairing screen |
| Entitlement | Registration/pairing when `multi_device` entitlement is missing | 403 `ENTITLEMENT_REQUIRED` (first device free) |

### 5.5 Socket.IO authentication for devices

Device tokens are NOT accepted by the Socket.IO relay directly. Get a JWT first:

```
POST /api/v1/agents/token   (Authorization: Bearer <deviceToken>)
→ { accessToken, expiresIn, shopId }
```

Then connect and emit `auth` with `{token: accessToken}`. The relay verifies HS256 with `JWT_ACCESS_SECRET`, checks `type:'access'` + `exp`, extracts `shopId`, and joins the socket to room `shop:<shopId>`. Re-exchange the JWT before `expiresIn − 60 s`.

**Security invariants:** never send the device token to any endpoint not listed above; never accept a `shopId` from local config as authorization (the SaaS never reads a client-supplied shopId on device routes — tenant scope always comes from the token); never log tokens (PrintEXE has a `DeviceTokenRedactor` — keep it wired).

---

## 6. Print-Job Lifecycle

### 6.1 Job states (`packages/core/src/domain/enums.ts`)

`queued · assigned · dispatched · received · printing · spooled · completed · printed · uncertain · failed · cancelled · needs_review`

The **PC path** actively uses `queued → printing → completed | failed | needs_review`. (Mobile queue-v2 adds `dispatched` + lease.)

### 6.2 Who creates jobs

1. `enqueueFilePrint(shopId, fileId)` — legacy one-file-one-job, called by payment webhooks and the shopkeeper "start" action. Duplicate guard: active-job pre-check + Postgres partial unique index `PrintJob_active_file_unique ON ("fileId") WHERE status IN ('queued','printing')` (`prisma/migrations/20251119000000`).
2. `buildTasksForOrder(orderId)` — studio flow (§2.3 step 6). Multiple tasks per file; dedup via `idempotencyKey = {orderId}:{fileId}:{kind}`.
3. Shopkeeper `POST /shops/me/orders/{id}/print` — direct creation (legacy).

### 6.3 State transitions (PC)

| From → To | Trigger | Mechanism |
|---|---|---|
| → `queued` | Task builder / webhook / manual | insert |
| `queued` → `printing` | **PrintEXE** `POST /agents/jobs/{id}/status {status:"printing"}` | Atomic `UPDATE ... WHERE id AND shopId AND status='queued'`. First claim wins; the loser gets `{jobId, status, applied:false, skipped:true, reason}` — treat as "another agent took it" |
| `printing` → `completed` | PrintEXE or operator resolve | Conditional update `WHERE status='printing'`; sets `completedAt`; file → `completed`; when all files completed → order `ready` + `order.ready` event |
| `printing`/`queued` → `needs_review` | PrintEXE `status:"needs_review"` (uncertain spooler outcome) or order-cancel or startup stale-job recovery (5 min threshold) | `lastError` recorded; **never auto-retried**; operator resolves via `POST /shops/me/jobs/{jobId}/resolve {outcome:"completed"\|"failed", note?}` |
| `printing`/`queued` → `failed` | PrintEXE `status:"failed"` (with `lastError`) or resolve failed | Unconditional update; `attempts+1`; file → `failed` |
| `needs_review` → `completed`/`failed` | Operator resolve only | 409 if job not in `needs_review` |

**Dispatch semantics:** pull is **at-least-once notification, exactly-one-claim**. Duplicate dispatch is prevented by the atomic claim, the partial unique index (legacy flow), and the `attempt` idempotency key on the status route (cache `job:status:{id}:{attempt}:{status}`, 24 h). When PrintEXE is offline, jobs simply stay `queued` (no dispatch loss). If PrintEXE crashes mid-job: on SaaS restart, `recoverStaleJobs()` moves `printing` jobs older than 5 minutes to `needs_review` — so **PrintEXE must expect `needs_review` on restart and treat it as an operator decision, not a retry instruction**.

**Uncertain outcome strategy (mandated):** if Windows reports the spooler accepted the job but the physical print result cannot be confirmed, report `needs_review` with `lastError` describing the uncertainty. NEVER report `completed` without spooler/print confirmation; NEVER auto-reprint `needs_review` jobs. If the shopkeeper resolves `completed`, the job is closed; if `failed`, a fresh print requires a new job (shopkeeper `retry_job` command / reprint).

### 6.4 Pending-job payload (`GET /api/v1/agents/jobs/pending`)

```json
{
  "jobs": [
    {
      "jobId": "uuid",
      "fileId": "uuid",
      "orderId": "uuid",
      "filename": "thesis.pdf",
      "downloadUrl": "https://... (presigned, 900 s TTL)",
      "copies": 1,
      "colorMode": "bw",
      "duplex": false,
      "paperSize": "a4",
      "pageRange": null,
      "pdfSha256": "64-hex or null"
    }
  ],
  "failedJobs": [
    { "jobId": "uuid", "fileId": "uuid|null", "code": "DOCUMENT_MISSING|JOB_INVALID|STORAGE_UNAVAILABLE", "message": "..." }
  ],
  "agentId": "uuid"
}
```

⚠️ **Contract v1.1 gap (critical to know):** these are **file-level** `PrintFile` values. In the studio flow the customer's real choices live on the `PrintJob` task rows (and in `taskPdfStorageKey` — the pre-imposed task PDF). File-level `duplex` stays `false`, `copies` stays `1`, `colorMode` stays `"bw"`, `paperSize` stays `"a4"` for studio orders even when the customer chose double-sided / 3 copies / color. See §10.3 for the definitive duplex mapping and §11 for the recommended PrintEXE behavior.

### 6.5 Idempotency on status reports

Send `attempt: 1, 2, 3…` (per job, per status). A duplicate `{id, attempt, status}` returns `{jobId, status, applied:false, idempotent:true}` instead of re-applying. This makes retries safe across crashes.

---

## 7. Database Architecture (Prisma → PostgreSQL/Supabase)

Key models PrintEXE interacts with (verbatim from `prisma/schema.prisma` at `2e18ca8`):

```prisma
model PrintAgent {
  id              String    @id @default(uuid())
  shopId          String
  name            String
  tokenHash       String            // v2:HMAC-SHA256(pepper, token)
  prevTokenHash   String?           // honored 10 min after tokenRotatedAt
  tokenRotatedAt  DateTime?
  lastSeenAt      DateTime?
  printerName     String?
  isOnline        Boolean   @default(false)
  version         String?
  os              String?
  isEnabled       Boolean   @default(true)
  kind            String    @default("PC")  // PC | MOBILE
  platform        String?
  appVersion      String?
  capabilities    String    @default("[]") // JSON array e.g. ["queue.v2","ipp.lan"]
  agentName       String?
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt
  pairingTickets  PairingTicket[]
  deviceCommands  DeviceCommand[]
  printerPaths    PrinterPath[]
  @@index([shopId, isOnline])
  @@index([shopId, kind])
}

model PrintJob {
  id                 String    @id @default(uuid())
  shopId             String
  fileId             String
  agentId            String?
  printerId          String?
  kind               String?    // color_set | bw_set | full
  sourcePages        Json?      // int[] original page numbers in this task
  taskPdfStorageKey  String?    // pre-imposed task PDF (duplex-ordered, n-up)
  sheetCount         Int?
  copies             Int?
  colorMode          String?
  paperSize          String?
  duplex             Boolean?
  pagesPerSheet      Int      @default(1)
  orientation        String?
  scale              String?
  setLabel           String?
  idempotencyKey     String    @unique   // {orderId}:{fileId}:{kind}
  dispatchedAt       DateTime?
  printedAt          DateTime?
  status             String    @default("queued")
  attempts           Int       @default(0)
  lastError          String?
  queuedAt           DateTime  @default(now())
  startedAt          DateTime?
  completedAt        DateTime?
  priority           Int       @default(0)    // 0 normal, 10 urgent
  position           String    @default("a0")
  isHeld             Boolean   @default(false)
  executorMode       String    @default("AUTO")  // AUTO | MANUAL_ONLY
  claimedByAgentId   String?   // mobile claim lease
  claimLeaseExpiresAt DateTime?
  version            Int       @default(1)   // optimistic concurrency
  lastExecutorKind   String?   // PC | MOBILE
}

model PrintFile {
  id               String     @id @default(uuid())
  orderId          String
  originalFilename String
  storageKey       String     // original upload object key
  mimeType         String
  sizeBytes        Int
  pageCount        Int?
  pageCountSource  String     @default("placeholder")
  copies           Int        @default(1)
  colorMode        String     @default("bw")
  pageRange        String?
  paperSize        String     @default("a4")
  duplex           Boolean    @default(false)
  pricePaise       Int        @default(0)
  status           String     @default("pending")
  pdfStorageKey    String?    // normalized single PDF
  pageWidthPt      Float?
  pageHeightPt     Float?
  checksum         String?
  spec             PrintSpec?
  sha256           String?    // B-010 pre-print verification hash
  printedAt        DateTime?
}

model PrintSpec {
  id            String   @id @default(uuid())
  orderFileId   String   @unique
  copies        Int      @default(1)
  paperSize     String   @default("A4")
  paperType     String   @default("PLAIN")
  orientation   String   @default("AUTO")
  sides         String   @default("SINGLE")  // SINGLE | DOUBLE
  duplexEdge    String   @default("long")   // ALWAYS 'long' today (see §10.3)
  pagesPerSheet Int      @default(1)
  scale         String   @default("FIT")
  collate       Boolean  @default(true)
  pageRangeText String?
  pageModes     Json     @default("[]")  // [{page, mode:"color"|"bw"|"skip"}]
}

model Printer {
  id             String  @id @default(uuid())
  shopId         String
  agentId        String?
  systemName     String           // Windows queue name
  displayName    String
  supportsColor  Boolean @default(false)
  supportsDuplex Boolean @default(false)
  paperSizes     Json    @default("[\"A4\"]")
  status         String  @default("OFFLINE") // ONLINE|OFFLINE|PAUSED|ERROR
  enabled        Boolean @default(true)
  printerUuid    String?
  @@unique([shopId, systemName])
}

model PrinterPath {
  id           String  @id @default(uuid())
  printerId    String
  agentId      String
  kind         String  // WINDOWS_QUEUE | LAN_IPP | RAW9100
  uri          String
  status       String  @default("unknown") // online|offline|error|unknown
  capabilities String  @default("{}")
  @@unique([printerId, agentId, kind])
}

model PairingTicket {
  id              String    @id @default(uuid())
  shopId          String
  agentId         String?
  createdByUserId String
  ticketHash      String    @unique   // sha256(ticket) — never the ticket itself
  status          String    @default("active") // active|consumed|expired|revoked
  expiresAt       DateTime            // 5 minutes
  consumedAt      DateTime?
  deviceName      String?
  deviceMetadata  String?
}

model DeviceCommand {
  id             String  @id @default(uuid())
  shopId         String
  agentId        String
  commandType    String  // refresh_printers|pause|resume|cancel_job|retry_job|test_print|diagnostics
  payload        String  // JSON
  status         String  @default("requested") // requested|delivered|accepted|executing|succeeded|failed|outcome_unknown|expired|cancelled
  initiatedBy    String
  result         String?
  idempotencyKey String  @unique
  expiresAt      DateTime          // 5 minutes
  deliveredAt    DateTime?
  executedAt     DateTime?
}
```

Related: `Order` (1→N `PrintFile` 1→N `PrintJob`), `UploadSession`/`UploadChunk`, `FileCleanupTask` (`after_receipt|after_collect|forced`, max 5 attempts), `PrintDeliveryAttempt` (created|dispatched|received|failed|expired + checksum audit), `DeviceSyncState`, `PriceRule` (slab-based: `slabs Json = [{minPages, perPagePaise}]`), `Addon`, `PaymentEvent` (Feature 9 audit: `@@unique([provider, eventId])`, `processingStatus`, `signatureValid`), `WebhookInbox` (durable recovery for verified-but-unmatched callbacks).

---

## 8. File Download & Integrity Contract

### 8.1 Storage layout (Supabase bucket `printshop-uploads`, private)

| Artifact | Key |
|---|---|
| Original upload | `shops/<shopId>/orders/<orderId>/orig/<fileId>_<filename>` |
| Normalized PDF | same key with `/orig/`→`/pdf/`, extension `.pdf` |
| Task PDF (imposed) | `shops/<shopId>/orders/<orderId>/tasks/<fileId>_<kind>.pdf` |
| Thumbnails | `.../thumbs/<fileId>/<base>-<page>.png` |

### 8.2 Download rules

- The pending-job `downloadUrl` is a **presigned URL, TTL 900 seconds**. It presigns `PrintFile.storageKey` — the **original uploaded bytes** (EXIF-stripped), not the normalized/task PDF.
- `pdfSha256` is the SHA-256 the server computed at upload-processing time (`PrintFile.sha256`; null if unavailable). **PrintEXE must verify the downloaded bytes against `pdfSha256` before printing.** If it is null, treat as trust-on-first-use and compute + report your own checksum via the receipt endpoint.
- Expired URL: re-poll `GET /agents/jobs/pending` (a fresh URL is generated each poll). Never cache URLs beyond TTL.
- Other download surfaces (for completeness): shopkeeper print-URL endpoint (JWT owner, 60 s TTL), customer file status (order token, thumbnails 900 s). PrintEXE should use ONLY the device-token surfaces.

### 8.3 Receipt + cleanup

After a successful download (before or after printing), report:

```
POST /api/v1/agents/jobs/{id}/received
{ "checksum": "<sha256-of-downloaded-bytes>", "fileSize": 12345 }
```

Effects: creates/updates `PrintDeliveryAttempt` (status `received`), compares checksums (mismatch → `errorCode:'checksum-mismatch'` audited), schedules `FileCleanupTask` (`after_receipt`, +15 min grace) — the original file is deleted from storage after the grace period. Idempotent: repeating with the same data returns the same result.

### 8.4 Local handling requirements for PrintEXE

- Store downloads in a controlled spool directory (PrintEXE: `Database/spool/…`).
- Verify SHA-256 + size; validate the file is a PDF (magic `%PDF-`).
- Never log presigned URLs (they are credentials).
- Delete local copies per your retention config; the cloud copy is deleted by the SaaS cron.

---

## 9. Realtime & Fallback Contract

### 9.1 Topology

- Server-side publishers call `getContainer().realtime.publish(channel, event, payload)` → `SocketIoRelayRealtimeAdapter` POSTs `{channel, event, payload}` to the relay `/emit` (port 3004, secret header). The relay broadcasts to the room named by the channel.
- Browsers/companions connect via Socket.IO (relay ws port 3003), then **must emit `auth`** with a JWT. Two accepted JWT types: shop-owner/staff JWT (dashboard) and **agent JWT from `POST /api/v1/agents/token`** (PrintEXE). The relay verifies HS256, checks `exp`/`type:'access'`, extracts `shopId` from claims, joins socket to room `shop:<shopId>`.
- Publish is best-effort: **realtime is a notification mechanism, NOT a durable queue. The REST API is always the source of truth.** Every event that matters must trigger a REST refresh.

### 9.2 Event catalog (all verified publishers)

Channel for all: `shop:<shopId>`.

| Event | Payload | Published when |
|---|---|---|
| `job.dispatch` | `{jobId, fileId, orderId, filename, downloadUrl, copies, colorMode, duplex, paperSize, pageRange}` (+`deliveryAttemptId` from the delivery coordinator) | A job becomes dispatchable (webhook/start/manual) |
| `job.printing` | `{jobId, fileId}` | Agent claims (`status:'printing'`) |
| `job.completed` | `{jobId, fileId}` | Agent/operator completes |
| `job.failed` | `{jobId, fileId, error}` | Agent/operator fails it |
| `job.needs_review` | `{jobId, fileId, error?}` | Uncertain outcome / cancel / stale recovery |
| `order.paid` | `{orderId, amountPaise?}` | Payment confirmed |
| `order.ready` | `{orderId}` | All files completed |
| `order.cancelled` | `{orderId, reason}` | Shopkeeper cancel |
| `order:new` | order summary | Order placed (Feature 8) |
| `order:ready` | order summary | Order ready (Feature 8) |
| `agent.heartbeat` | `{agentId}` | Heartbeat / pending-poll (poll = presence) |
| `agent.revoked` | `{agentId, agentName, cancelledJobs}` | Agent revoked |
| `delivery.received` | `{jobId, agentId, agentName, receivedAt, checksum}` | Receipt posted |
| `device.command.issued` | `{agentId, commandId, commandType}` | Command queued |
| `device.revoked` | `{agentId, deviceName, cancelledJobs}` | Device revoked |
| `device.token_rotated` | `{agentId, deviceName, rotatedAt}` | Token rotated |
| `sync.pushed` | `{count, deviceId}` | Sync push accepted |
| `agent.status` | `{agentId, online:true, kind, ts}` (queue-v2 envelope) | Heartbeat |
| `queue.updated` | `{taskId, action, ...}` (queue-v2 envelope) | Queue mutations (hold/release/pullback…) |
| `printer.status` | `{printerId, status, paths}` | Printers synced |

⚠️ The `job.dispatch` push payload has the same file-level limitation as the pull payload (§6.4). Do not print directly from a push event without claiming first — the claim is the synchronization point.

### 9.3 Recommended PrintEXE realtime strategy

1. Poll `GET /agents/jobs/pending` every ~2 s (this is the durable path AND refreshes presence).
2. Optionally connect Socket.IO (auth via `POST /agents/token` JWT; re-exchange before expiry) and treat `job.dispatch` as a "poll now" trigger — not as a print instruction.
3. Treat reconnect as: re-poll everything (missed events are not replayed).
4. If Socket.IO is unavailable, everything still works via polling (this is the guaranteed fallback).

---

## 10. Printing Configuration & Duplex Contract

### 10.1 Configuration fields (source of truth chain)

Customer UI (Studio `StepPrintSettings`) → `PUT /api/v1/s/[slug]/specs` body:

```json
{
  "orderId": "uuid", "orderToken": "128-hex", "fileId": "uuid",
  "pageRangeText": "1-5, 8",
  "copies": 3,
  "sides": "SINGLE",
  "pagesPerSheet": 1,
  "paperSize": "A4",
  "paperType": "PLAIN",
  "collate": true,
  "colorPages": [2, 4],
  "skipPages": [10]
}
```

Server resolves `pageRangeText` ∩ skips ∪ colors into `pageModes: [{page, mode:"color"|"bw"|"skip"}]` (the per-page source of truth). Persisted on `PrintSpec` (§7).

### 10.2 Pricing (context)

`PriceRule` is slab-based: `slabs: [{minPages, perPagePaise}]` matched on `(paperSize, colorMode, sides, paperType)`; order-level slabs sum pages across all files per pricing key. Addons: `PER_ORDER | PER_COPY | PER_SHEET`. Minimum order: legacy `pricingConfig.min_order_value` (paise) applied once at order level (`minOrderAdjPaise` surfaced in quotes). All money is integer paise; server recomputes at place time (`clientTotalPaise` mismatch → 409 `PRICES_CHANGED`).

### 10.3 DUPLEX — the exact contract (read carefully)

Field inventory:

| Layer | Field | Values | Notes |
|---|---|---|---|
| Customer UI | `settings.sides` | `SINGLE \| DOUBLE` | Studio step selector |
| Persisted spec | `PrintSpec.sides` | `SINGLE \| DOUBLE` | Written by specs route |
| Persisted spec | `PrintSpec.duplexEdge` | `'long'` **always** | Hardcoded at insert; never client-settable; never read by planner math; never sent to any agent |
| Legacy file | `PrintFile.duplex` | `Boolean` default `false` | Only written by the legacy `PATCH /orders/:id/files/:fileId`; **stays false in the studio flow** |
| Task | `PrintJob.duplex` | `Boolean?` | Set by the planner (`spec.sides === 'DOUBLE'`) — **the truthful value** |
| Pull payload | `duplex: boolean` | file-level value | ⚠️ `false` for studio orders |
| Mobile claim | `taskDetails.duplex` | task-level value | Truthful (mobile path only) |
| Planner | `PlannerSpec.duplexEdge?` | `'long'\|'short'` | Declared but never populated; comment: "display only, does not change math" |

**Definitive answers:**

1. **Long-edge vs short-edge: NOT distinguished anywhere in the customer→order→task→agent chain.** Everything duplex is long-edge-implied. The only trichotomy (`simplex|long-edge|short-edge`) exists in the unrelated browser loopback native-printer path. **Backward-compatible extension proposal for the SaaS team:** accept `duplexEdge: 'long'|'short'` in the specs route (validate, default `'long'`), copy it onto PrintJob rows, and include it in the agent payload — additive, no breaking change. Until then, PrintEXE should default to long-edge when the job says duplex.
2. **The pull payload's `duplex` field is unreliable for studio orders.** For studio flow orders it will read `false` even when the customer chose double-sided. The truthful task-level values (`kind, copies, colorMode, paperSize, duplex, sheetCount, pagesPerSheet, setLabel, sourcePages, taskPdfStorageKey`) exist on the PrintJob row but are **not exposed to PC agents by any endpoint today** (only mobile claim exposes `taskDetails`).
3. **The pre-imposed task PDF is the reliable execution artifact**: `taskPdfStorageKey` (if the SaaS exposes it in a future task-aware endpoint) is a PDF already imposed in duplex front/back order (blank-padded back sides) and n-up layout — printable page-sequentially on any duplex-capable printer without client-side imposition.
4. **When a printer doesn't support duplex:** the planner filters `(!duplex || supportsDuplex)`; if no eligible printer exists, the task is still created with `printerId: null` + warning and **stays queued** until a duplex-capable ONLINE printer appears. Nothing is dropped. PrintEXE should report `supportsDuplex` accurately in `/shop/printers/sync` so dispatch works.

---

## 11. Windows PrintEXE — Recommended Implementation Workflow

Based on the contract above (and consistent with the existing PrintEXE repository architecture):

1. **First launch / Setup screen** — no token. Show "Generate a pairing code from your shop dashboard → Devices → Add device."
2. **Pairing** — shopkeeper clicks *Add device* (`POST /companion/pairing/begin`) → dashboard shows the 64-char ticket + `printshop://pair?ticket=...` deep link. PrintEXE accepts paste OR deep link (it already registers the scheme). `POST /companion/pair {ticket, deviceName, version:"PrintEXE/0.7.x", os:"Windows 11", printerName}`. On success persist token under **DPAPI** immediately; display shopName.
3. **Heartbeat** — `POST /agents/heartbeat` every 15 s with `printerName` + optionally `printersOnline`. (Any authenticated call refreshes presence, but an explicit heartbeat keeps "online" accurate for the 30 s staleness window and drives dispatch decisions.)
4. **Printer sync** — on startup and on `refresh_printers` command and whenever the printer set changes: enumerate via `System.Printing`, `POST /shop/printers/sync` with `WINDOWS_QUEUE` paths (and `LAN_IPP`/`RAW9100` when applicable), truthful `supportsColor/supportsDuplex/paperSizes`.
5. **Command poll** — `GET /companion/commands` every ~3 s; execute the 7 command types; report via `POST /companion/commands {commandId, status, result}`. `outcome_unknown` when execution crashed mid-way (terminal, manual resolution only). Expired commands (5-min TTL) are dropped server-side.
6. **Job discovery** — poll `GET /agents/jobs/pending` every ~2 s. Optionally add Socket.IO (`POST /agents/token` → auth) and use `job.dispatch` as a poll trigger. Max 10 jobs per poll — drain repeatedly.
7. **Claim** — for each job: `POST /agents/jobs/{id}/status {status:"printing", attempt:N}`. If `skipped:true` → another agent claimed it; move on.
8. **Download** — GET `downloadUrl` (900 s TTL). Verify `%PDF-` magic, size, and SHA-256 against `pdfSha256` (or compute-and-report when null). Spool locally (SQLCipher queue already implements crash-safe replay with `UncertainSpooled`/`OutcomeUnknown` states — preserve that).
9. **Receipt** — `POST /agents/jobs/{id}/received {checksum, fileSize}` (after download).
10. **Print** — map payload → printer settings:
    - `colorMode: "color"` → color; `"bw"` → monochrome (grayscale).
    - `duplex: true` → two-sided, **long-edge** binding (see §10.3 — edge mode is not distinguished).
    - `paperSize` → paper source selection (`a4` → A4, etc.).
    - `copies` → copy count. `pageRange` → page selection when non-null.
    - ⚠️ For studio orders these file-level values may be defaults (§10.3) — print the file as given; the pre-imposed task path is the SaaS team's planned fix.
11. **Outcome** — spooler-confirmed success → `{status:"completed", attempt:N}`. Confirmed failure → `{status:"failed", lastError, attempt:N}`. **Uncertain (spooler accepted, no confirmation)** → `{status:"needs_review", lastError:"Uncertain spooler outcome", attempt:N}` — never auto-reprint.
12. **Reconnect/restart** — replay in-flight local jobs; on server conflict (`skipped`/404) trust the server. Treat server-side `needs_review` as operator-owned.
13. **Sign-out/revocation** — 401 `Unknown device token` → wipe local token, return to Setup. 403 `DEVICE_DISABLED` → show state, keep token, stop polling? No — keep heartbeating at a slow rate; re-enabled devices resume automatically.
14. **Diagnostics** — the `diagnostics` command should return agent version, printer inventory, last errors, queue stats. Never include tokens or presigned URLs in diagnostics (PrintEXE's redactor handles this — keep it).

---

## 12. Cross-Repository Compatibility Matrix

SaaS = printshop-saas @ `2e18ca8`. PrintEXE = Arjunyadavsoma/PrintEXE (inspected via GitHub; per its HONEST-STATUS.md, last contract sync v1.1, 2026-11-26/28).

| Contract | SaaS implementation | PrintEXE implementation | Compatible? | Required action |
|---|---|---|---|---|
| Pairing ticket exchange | `POST /companion/pairing/begin` + `POST /companion/pair` (64-hex, 5-min TTL, consume-once) | Implemented + tested vs fake backend | ✅ | Live pairing session still unverified — run one against staging |
| Device token (64 hex, Bearer) | v2 HMAC hash + 10-min prev-hash overlap | Bearer auth implemented | ✅ | — |
| Token rotation | `POST /companion/token/rotate` | Implemented | ✅ | Test the 10-min overlap window |
| Heartbeat | `POST /agents/heartbeat` (optional body) | 15 s timer | ✅ | — |
| Pending jobs | `GET /agents/jobs/pending` (+`pdfSha256`, `failedJobs` — PrintEXE tracks these) | 2 s poll | ✅ | — |
| Claim semantics | Atomic conditional update; `skipped:true` loser path | Implemented | ✅ | — |
| Status reporting (+ attempt idempotency) | `POST /jobs/{id}/status` v2 `attempt` key | Implemented | ✅ | — |
| Receipt + checksum audit | `POST /jobs/{id}/received` | Implemented | ✅ | — |
| Commands (7 types) | `GET/POST /companion/commands` (5-min TTL, `outcome_unknown` terminal) | Executor + dedup implemented | ✅ | — |
| Printer sync | `POST /shop/printers/sync` | Implemented | ✅ | **Verify base URL** — PrintEXE ships default `https://printshop-saas-three.vercel.app` (see below) |
| Realtime events | Catalog §9.2 | Socket.IO client + event names synced | ✅ | JWT exchange `POST /agents/token` must be used (not the device token) |
| Schema artifact | `docs/integration/companion-v1.schema.json` | Byte-identical copy + C# deserialization tests | ✅ | Regenerate both sides on any change |
| **Base URL** | Production: `printelyx.cc.cd` | Default: `printshop-saas-three.vercel.app` | ⚠️ | **The old vercel.app URL still serves (verified 200) — either CNAME or redirect is active. Verify which URL is canonical for the companion and update PrintEXE's default config.** |
| Contract drift | v1.1 schema omits `pdfSha256`; mis-types `failedJobs` as `printJob[]` | PrintEXE reads `pdfSha256` + `failedJobs` from the route shape | ⚠️ | Route code is authoritative; regenerate the schema artifact on the next contract revision |
| Pull payload = file-level | §6.4/§10.3 gap | PrintEXE maps file-level fields | ⚠️ | SaaS team should expose a task-aware PC endpoint (see §13) |
| Lease expiry (`uncertain`) | `checkLeaseExpiry()` defined but never invoked by any route/cron | n/a (PC agents don't claim with leases) | ⚠️ (mobile-only) | SaaS: wire the expiry checker or drop the dead code |

---

## 13. Missing Functionality & Required Backend Changes (for the SaaS team)

Prioritized list — **do not call any of these from PrintEXE today**:

1. **P1 — Task-aware PC job payload.** The PC pending endpoint should include task-level fields (`kind, sourcePages, sheetCount, pagesPerSheet, duplex, taskPdfStorageKey, setLabel, printerId`) or presign `taskPdfStorageKey` so PrintEXE can print the pre-imposed artifact. Today only mobile claim returns task data. Proposed: extend `PendingJob` additively (v1.2 of the companion contract — bump `CONTRACT_VERSION`, regenerate the schema artifact, update PrintEXE's copy in the same commit; its CI enforces byte-identity).
2. **P1 — Wire `checkLeaseExpiry()`** (mobile lease → `uncertain`) to the cleanup cron or startup recovery; currently dead code, so stale mobile claims block PC dispatch until manual release.
3. **P2 — PC printer-status lightweight endpoint** (`POST /agents/printers/status` for a single printer's health without a full sync).
4. **P2 — Realtime `job.cancel` channel** — order-cancel currently marks jobs `needs_review` but cannot stop an in-flight physical print (explicitly noted in the cancel route). A cancel push would let PrintEXE abort queued spooler work.
5. **P2 — `duplexEdge` plumbing** (§10.3) if short-edge binding matters for any shop.
6. **P3 — `prevTokenHash` clear** after the 10-minute overlap (cosmetic; replay-safe already).
7. **P3 — Reconcile upload size limits** (domain `MAX_UPLOAD_SIZE_BYTES` 25 MB vs chunked pipeline 50 MB/file, 200 MB/order).
8. **P3 — Contract registry regeneration** (pdfSha256 + failedJobs typing).

---

## 14. Integration Test Scenarios (for the Windows agent)

Run these against staging with a real pairing before claiming production readiness:

1. **Pairing happy path** — begin → pair → token persisted (DPAPI) → heartbeat 200.
2. **Pairing failure paths** — invalid ticket (401), consumed ticket (409), expired (401), entitlement limit (403).
3. **Token rotation** — rotate → new token works; old token works for read-only list for ≤10 min then 403; concurrent rotate → 409.
4. **Printer sync** — sync 2 printers (one duplex, one not) → dashboard shows them; a studio order needing duplex routes to the duplex printer only.
5. **Job pull + claim race** — two PrintEXE instances poll; exactly one claims (`skipped:true` for the other).
6. **Download integrity** — corrupt the local file → SHA-256 mismatch → do not print; report.
7. **Receipt idempotency** — POST received twice → same response, one audit row.
8. **Outcome reporting** — completed / failed / needs_review; needs_review → operator resolves both ways; verify no auto-reprint.
9. **Crash recovery** — kill PrintEXE mid-print → restart → in-flight replay → server shows needs_review after the 5-minute stale window; local UncertainSpooled preserved.
10. **Commands** — each of the 7 types including expiry (ignore >5 min) and `outcome_unknown` (terminal).
11. **Reconnect** — kill the network 60 s → restore → polling resumes; missed `job.dispatch` events recovered by poll.
12. **Revocation** — revoke from dashboard → next call 401 → PrintEXE returns to Setup; queued jobs requeued server-side (`cancelledJobs` in the event).
13. **Rate limits** — burst 200 rapid polls → expect 429 → back off and recover.
14. **Base URL** — verify against the canonical production URL (see §12 warning).

---

## 15. Deployment & Environment Requirements (SaaS side, for reference)

- **Runtime:** Vercel, region `bom1`; Node; Next.js 16 (Turbopack); cron via `vercel.json` (daily reconcile 02:00, cleanup 03:00, upload expiry 04:00 — GitHub Actions provide the higher-frequency schedules) + `Authorization: Bearer ${CRON_SECRET}`.
- **Database:** Supabase PostgreSQL (`DATABASE_URL`); Prisma 6; provider pinned in `vercel.json`.
- **Storage:** Supabase bucket (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET=printshop-uploads`).
- **Secrets (production, fail-fast):** `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `DEVICE_TOKEN_PEPPER`, `PAYMENT_ENCRYPTION_KEY`, `REALTIME_EMIT_SECRET`, `CRON_SECRET`, `PHONEPE_WEBHOOK_USERNAME/PASSWORD`, `APP_BASE_URL=https://printelyx.cc.cd`. Never print these values anywhere.
- **Realtime relay:** mini-service (`mini-services/realtime-service`) — in the sandbox it runs on :3003 (ws) / :3004 (emit) behind the gateway; production topology is documented in `docs/integration/DEPLOYMENT_AND_ROLLBACK.md`.
- **Production status (verified 2026-11-29):** `printelyx.cc.cd` is serving the release at `2e18ca8` — homepage 200, `/api/v1/health` 200, `/api/v1/ready` 200 with database+storage healthy, Feature 7 timeline route live (404 invalid-token), Feature 9 payment-events route live (401 auth-required), device endpoints live (401).

---

## 16. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| 401 `Missing device token` | No Authorization header | Send `Authorization: Bearer <token>` |
| 401 `Unknown device token` | Revoked, or >10 min after rotation with the old token | Re-pair (Setup screen). Check dashboard → Devices |
| 403 `DEVICE_DISABLED` | Shopkeeper disabled the device | Show state in UI; heartbeat at a slow rate; re-enable is shopkeeper's action |
| 403 `ENTITLEMENT_REQUIRED` | Multi-device entitlement missing | First device free; shop must upgrade |
| 403 `TOKEN_OVERLAP_READ_ONLY` | Old token used on a write endpoint within 10 min of rotation | Use the NEW token for writes |
| 429 `RATE_LIMITED` | >150 req/min/device/path | Back off; check for parallel pollers |
| `jobs` always empty | No `WINDOWS_QUEUE` path from an online+enabled PC agent for the job's printer; or job `isHeld`/`MANUAL_ONLY`; or mobile-claimed | Re-run `/shop/printers/sync`; check queue UI |
| 503 `STORAGE_UNAVAILABLE` | Supabase presign failing | Retry (retryable:true); check `/api/v1/ready` storage check |
| `skipped:true` on claim | Another agent claimed first | Normal race; move on |
| `pdfSha256` mismatch | Corrupt download / wrong artifact | Re-download once; then fail with `lastError` |
| Realtime silent | JWT expired (900 s) | Re-exchange via `POST /agents/token` before `expiresIn − 60 s` |

---

## 17. Complete Relevant File Inventory (SaaS side)

Classification and one-line purpose. (Generated via `git ls-tree`; paths verified at `2e18ca8`.)

### API routes (device/print surface)
- `src/app/api/v1/companion/pair/route.ts` — ticket → device token (unauthenticated, rate-limited)
- `src/app/api/v1/companion/pairing/begin/route.ts` — shopkeeper mints ticket
- `src/app/api/v1/companion/token/rotate/route.ts` — device token rotation
- `src/app/api/v1/companion/commands/route.ts` — GET pending / POST results
- `src/app/api/v1/companion/shop-snapshot/route.ts` — read-only desktop data
- `src/app/api/v1/agents/register/route.ts` — legacy manual registration
- `src/app/api/v1/agents/[id]/route.ts` — revoke agent
- `src/app/api/v1/agents/heartbeat/route.ts` — presence + capabilities
- `src/app/api/v1/agents/token/route.ts` — device token → socket JWT
- `src/app/api/v1/agents/jobs/pending/route.ts` — pull dispatch
- `src/app/api/v1/agents/jobs/[id]/status/route.ts` — claim/complete/fail/needs_review
- `src/app/api/v1/agents/jobs/[id]/received/route.ts` — receipt + checksum audit
- `src/app/api/v1/agents/jobs/[id]/claim|release|lease/renew|pullback/route.ts` — mobile claim path
- `src/app/api/v1/shop/printers/sync/route.ts` — printer + path upsert
- `src/app/api/v1/sync/pull|push|status/route.ts` — delta sync
- `src/app/api/v1/shops/me/devices/**` — device management + commands
- `src/app/api/v1/shops/me/jobs/**` — job board + resolve
- `src/app/api/v1/ready/route.ts`, `health/route.ts` — probes

### Domain services
- `src/lib/services/print.service.ts` — enqueue + dispatch publishing
- `src/lib/dispatch/task-builder.ts` — order → tasks (+ imposed PDFs)
- `src/lib/dispatch/dispatcher-gate.ts` — PC dispatch eligibility
- `src/lib/queue/claim-service.ts` — mobile claim/lease (+ unwired expiry checker)
- `src/lib/queue/queue-service.ts` — shopkeeper queue v2
- `src/lib/services/delivery-coordinator.ts` — dispatch attempts + cleanup scheduling
- `src/lib/services/durable-queue.ts` — startup stale-job recovery
- `src/lib/orders/order-flow.ts` — quote/place/pay/track/cancel
- `src/lib/payments/*` — adapters, webhooks, lifecycle, reconciliation
- `src/lib/pipeline/*` — chunked uploads, processing, page counts

### Contracts & auth
- `src/lib/contracts/companion.ts` — v1.1 machine-readable contract registry (single source of truth)
- `docs/integration/companion-v1.schema.json` — generated artifact (PrintEXE holds a byte-identical copy)
- `src/lib/api/with-auth.ts` — withAuth / withDeviceAuth / rate limits / x-request-id
- `src/lib/api/device-token.ts` — v2/legacy token hashing
- `src/lib/api/envelope.ts` — response envelope

### Data
- `prisma/schema.prisma` — all models (§7)
- `src/lib/repositories/*` — tenant-scoped data access

### Realtime
- `mini-services/realtime-service/index.ts` — Socket.IO relay (:3003 ws, :3004 emit)
- `packages/adapters/src/realtime/socketio-relay.adapter.ts` — server-side publish
- `src/lib/hooks/use-shop-realtime.ts` — dashboard listener (Feature 8)

### Existing integration docs (SaaS repo)
- `docs/integration/COMPANION_V1_CONTRACT.md` — human contract (v1.1)
- `docs/integration/PRINTEXE_API_CONTRACT.md` — ⚠️ STALE (73-char token + 3-value status enum; routes are authoritative)
- `docs/integration/PRINTEXE_AUTHENTICATION.md`, `PRINTEXE_PRINT_JOB_LIFECYCLE.md`, `PRINTEXE_REALTIME_EVENTS.md`, `PRINTEXE_ERROR_CODES.md`, `PRINTEXE_COMPATIBILITY_MATRIX.md`, `PRINTEXE_DEVICE_LIFECYCLE.md`, `SECURITY_REVIEW.md`, `DEPLOYMENT_AND_ROLLBACK.md`, `COMPANION_RUNTIME_VALIDATION.md`

---

## 18. Glossary

| Term | Meaning |
|---|---|
| Agent / device | A PrintEXE (or mobile) instance registered to a shop (`PrintAgent`) |
| Device token | 64-hex secret issued at pairing; hashed server-side |
| Pairing ticket | 64-hex one-time code (5-min TTL) the shopkeeper generates |
| Order token | 128-bit customer tracking credential (`/o/[token]`) |
| Task | A `PrintJob` row — one printer-executable unit (color_set / bw_set / full) |
| Pre-imposed task PDF | PDF already laid out in duplex front/back order + n-up (blank-padded) |
| Dispatcher gate | Rules deciding which queued tasks a PC agent may pull |
| needs_review | Uncertain physical outcome — operator must resolve; never auto-retried |
| Slab pricing | `[{minPages, perPagePaise}]` — tiered per-page rate by volume |
| Paise | 1/100 rupee; all money is integer paise |
| Presence | `isOnline` flag + `lastSeenAt` ≤ 30 s |
| Presigned URL | Time-limited (900 s) storage download credential |

---

*End of guide. Source revision `2e18ca8adf375e04bab6ad8cf0cf64665c48c6bc`. Generated from source-verified inspection; every endpoint table, field name, and event in this document corresponds to real code at that revision.*
