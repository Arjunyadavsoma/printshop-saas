# Device Linking — Security Threat Model

**Date:** 2026-12-01 · **Scope:** credential storage & lifecycle for the account-login + device-link program (Phases 2–5). Sync/jobs/printing safety threat models live in the engineering sync program and are not repeated. *(Renamed from `SECURITY-THREAT-MODEL.md`; the verification hooks in §6 are implemented and green — see `IMPLEMENTATION-REPORT.md`.)*

## 1. Assets & trust boundaries

| Asset | Lives in | Protected by |
|---|---|---|
| Account password | user's memory → TLS only | never persisted client-side; bcrypt/hash server-side; rate-limited login |
| Account session (access + single-use refresh) | SaaS DB (`RefreshToken` jti rows) + PrintEXE DPAPI bundle | DPAPI CurrentUser; DB rotation state; 15-min access TTL |
| Device token (plaintext) | PrintEXE DPAPI bundle **only** | DPAPI; never in UI, logs, diagnostics, or server storage |
| Device token hash (`v2:` HMAC) | SaaS `PrintAgent.tokenHash` | pepper (`DEVICE_TOKEN_PEPPER`, env-only, boot-validated); timing-safe compare |
| machineId (client GUID) | PrintEXE DPAPI bundle + SaaS `PrintAgent.machineId` | **non-secret by design** — dedupe hint only; credential never derived from it |
| Local print queue + uncertain records | SQLCipher DB | existing local-first architecture |
| Pairing tickets (recovery path) | SaaS `PairingTicket` (hash-only, 5-min TTL) | single-use atomic consume; rate limit |

Trust boundaries: (B1) shopkeeper ↔ PrintEXE (local console — malware boundary); (B2) PrintEXE ↔ SaaS (TLS); (B3) SaaS ↔ DB; (B4) SaaS ↔ shop dashboard (account session).

## 2. Threat enumeration (STRIDE over the linking lifecycle)

| ID | Threat | Vector | Existing/planned control | Residual |
|---|---|---|---|---|
| S1 | Credential theft at rest (shop PC) | malware reads credential file | DPAPI CurrentUser + atomic writes; **no plaintext ever on disk** | local malware with user privileges can call DPAPI in-process — accepted (industry-standard posture; TPM path documented as future upgrade) |
| S2 | Credential theft in transit | network sniffing/MITM | HTTPS-only; token crosses the wire exactly twice in its life (issuance response + as Bearer on each call — standard bearer model inside TLS) | none beyond TLS assumptions |
| S3 | Server DB leak | SQL dump exfiltration | tokens stored only as peppered HMAC — leak yields no usable credential; password hashes (bcrypt) separate table | pepper is the load-bearing secret — §3 |
| S4 | Token replay after unlink | stolen token used post-revocation | revocation = row delete (hash gone) → every future call 401 `DEVICE_TOKEN_INVALID`; grace window applies ONLY to authenticated rotation, never to deletion | none |
| S5 | Rogue device registration | attacker with a stolen account session registers their PC | registration requires valid account JWT; entitlement caps; machine-dedupe 409; per-account/per-IP rate limits; audit `device.registered`; unlink is visible in dashboard device list | a compromised *account* can link a device — inherent to account authority; mitigated by device list visibility + revoke |
| S6 | Forged shop authorization | client sends another shop's ID at registration | **server derives shop from the session** (`getByOwner`); client-supplied shop identity ignored (contract test) | none |
| S7 | Silent device replacement | malware on PC auto-repairs/re-links endlessly | **removed silent auto-repair** (Phase 4); re-link is explicit + confirmed + audited; slot-freeing is user-visible | none |
| S8 | Entitlement bypass via races | concurrent registrations exceed plan | pre-check + post-insert reconciliation (shipped) + transactional write (Phase 2) | none known |
| S9 | Pairing-ticket brute force (recovery path) | guessing 64-hex tickets | 2^256 space, 5-min TTL, atomic single-use consume, 10/min/IP rate limit, hash-only storage | none |
| S10 | Pepper rotation invalidates fleet | operator changes `DEVICE_TOKEN_PEPPER` | v2 versioned hashes; legacy verification retained; rotation only via authenticated `/companion/token/rotate`; **pepper changes are forbidden without explicit authorization** (production-safety rule); documented impact: un-rotated devices fail with `DEVICE_TOKEN_INVALID` — recoverable only by re-link | operational discipline |
| S11 | Token enumeration oracle | attacker probes register/heartbeat to learn which tokens exist | `DEVICE_TOKEN_INVALID` deliberately covers unknown/deleted/rotated-away identically; constant-time comparisons everywhere | none |
| S12 | Secrets in logs/diagnostics | verbose logging of auth flows | `DeviceTokenRedactor`; server logs categories only (`unknown-token` etc.); **this program adds no new secret-bearing log fields**; machineId logged freely (non-secret) | none |
| S13 | Session fixation/cross-identity confusion | device token used on account routes or vice versa | separate guards (`withAuth` vs `withDeviceAuth`) with disjoint principal types; customer identity a third disjoint table (existing) | none |
| S14 | Clock manipulation | device fakes time to extend leases/presence | server clock is authoritative for presence/lease predicates (existing DB-clock rule); client clock only affects local display | none |
| S15 | Reconstructing shop data via machineId | machineId correlation across shops | machineId scoped per shop row, non-secret, carries no authorization; dedupe only within `(shopId, machineId)` | privacy note: machineId is a correlatable identifier — acceptable (it never grants access and is server-side scoped) |
| S16 | DoS on registration/heartbeat | flooding endpoints | existing rate-limit helper; per-account + per-IP bounds (Phase 2); MeshCentral-style hygiene | standard Vercel edge absorption |

## 3. Pepper management (SaaS)

- `DEVICE_TOKEN_PEPPER` ≥ 16 chars, environment-only, **fail-fast at boot in production** (`AUTH_CONFIGURATION_ERROR` — operator problem, not client 401).
- Never logged, never returned, never committed. Changing it invalidates every non-rotated device hash — treated as a **controlled migration** (rotate fleet through `/companion/token/rotate` first; verify with `SELECT count(*) FROM "PrintAgent" WHERE "tokenHash" NOT LIKE 'v2:%'` before removing legacy verification). This program **does not touch** the production pepper.

## 4. Password handling rules (restated, binding for Phase 3 UI)

HTTPS only · never logged · never persisted client-side · never in diagnostics/crash reports · never sent to device endpoints · never usable as a device credential · no password values in UI error text (only "invalid email or password").

## 5. What this program deliberately does NOT introduce

- No second password system, no parallel auth provider (SaaS account auth is reused as-is).
- No custom cryptography (platform primitives only: `crypto.randomBytes`, HMAC-SHA256, `timingSafeEqual`, DPAPI, SQLCipher).
- No file-based device keypairs (research verdict: zero security gain over current model at real migration cost; TPM path documented as the only future justification).
- No new network ingress (no broker, no P2P, no relay) — existing REST + Socket.IO only.

## 6. Verification hooks (consumed by Phase 6 test plan)

Security tests must prove: passwords never persisted; tokens never logged (log-scan fixture); hashes never returned by any endpoint (response-shape fixtures); cross-shop registration rejected; revoked device rejected; disabled device stays disabled (no auto-enable path exists client-side); pepper absence fails boot; device credential not derived from password (different entropy sources, verifiable by inspection); refresh replay handled; registration cannot bypass entitlement (concurrency fixture); **no automatic re-pair after network error** (fault-injection fixture); unlink requires account session + tenant match.
