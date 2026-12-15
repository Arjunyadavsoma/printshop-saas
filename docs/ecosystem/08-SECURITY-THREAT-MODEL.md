# Deliverable 9 — Security Threat Model

**Baseline.** The device-layer threat model was completed during the device-linking program (`docs/device-linking/THREAT-MODEL.md`, source-level, threat-by-threat). This document (a) summarizes the accepted device-layer residuals, (b) adds the **subscription-layer** threat model, and (c) states the authorization matrix and audit requirements for the whole initiative.

---

## 1. Device security (summary — residuals accepted by ADR-001)

| Threat | Mitigation (shipped) | Residual |
|---|---|---|
| Credential theft (local) | DPAPI CurrentUser; per-PID atomic writes; redactors | Compromised Windows user can extract blob → impersonation until revocation (only TPM keys fix; deferred trigger) |
| Credential replay | TLS + bearer + per-agent rate limit + revocation dual-path | None material |
| Rotation races | Optimistic-lock rotation + 10-min read-only overlap + single-flight client | Interrupted rotation beyond 10 min → explicit re-link (safe-side) |
| Device impersonation / cross-shop | Server-side shop resolution; tenant checks on every route (404 no-existence-leak); hash-only storage | None known |
| Account switching | Session/device credential independence (R1–R5); shop resolved server-side per call | None known |
| Revoked-device reconnect | Row delete → hash gone; socket kick + heartbeat self-discovery; relay revocation list (TTL 30 min > 15-min agent JWT) | Relay restart clears in-memory list — bounded by agent JWT TTL (documented) |
| WebSocket authorization | Room join only via verified access/agent JWT or order token; channels restricted (`shop:*`, `order:*`); emit secret timing-safe | None material |
| Command injection | Allowlist + per-type zod payload validation + idempotency + expiry + terminal-state protection | New command types must repeat the pattern (checklist in Deliverable 4 §8) |
| Info leakage | No enumeration oracles (uniform 401s); diagnostics exclude token material; audit logs store hashes/prefixes | None known |

**New device-layer items from this audit:** (1) PrintEXE credential dual-format collision (fix before v1.0.3 — could manufacture a false "revoked" state); (2) register null-serialization 400s (availability, not confidentiality); (3) password reset not revoking refresh tokens (fix: enumerate user's jtis from `RefreshToken` table — now feasible).

## 2. Subscription security (new)

| Threat | Vector | Mitigation (design) |
|---|---|---|
| Coupon enumeration | Guessing codes | High-entropy generated codes; generic `COUPON_INVALID` for unknown/expired/exhausted (indistinguishable); rate limit quote endpoint 20/min/shop |
| Coupon abuse / self-assigned discounts | Shopkeeper applies discounts not meant for them | Eligibility resolved **server-side** from shop identity + verified address + DB campaign rules; `CouponRedemption @@unique(campaign, shop)` per-shop guard; global cap via conditional-update counters; private campaigns by explicit shop allowlist |
| Price tampering | Client submits a final amount | Client never submits amounts — quote API computes; checkout uses the **server snapshot**; provider amount must equal snapshot or checkout fails closed |
| Shop ID manipulation | Acting on another shop's subscription | Shop resolved from the JWT server-side (existing pattern); subscription routes tenant-scoped; cross-tenant reads 404 |
| Region spoofing | Forging location for regional offers | Region matched against the **verified shop address** (server data); client-submitted location fields never used for eligibility; GPS never used for billing |
| Duplicate redemption | Concurrent checkouts with one coupon | Unique constraint + conditional counter updates inside the checkout transaction (same pattern as rev allocation) |
| Payment replay / forged webhooks | Fake or replayed provider events | Raw-body signature verification (timing-safe); `SubscriptionWebhookEvent @@unique(provider, eventId)`; state-machine conditional transitions reject stale/out-of-order; **no activation from redirects or client-reported status** |
| Subscription privilege escalation | Free shop granting itself pro features | Entitlements resolved server-side from ShopSubscription + overrides; enforcement fail-closed at chokepoints; overrides restricted to the platform team with reason + audit |
| Entitlement bypass via devices | PrintEXE using cached entitlements after downgrade | Snapshot is advisory; every mutation/gated read re-verifies server-side; `entitlementsRev` bump forces refresh; expiry restricts features, never deletes data (so bypass attempts have low blast radius and high audit visibility) |
| Unauthorized custom pricing | Unauthorised actor setting ShopContract | Permission flag `set_shop_prices` + mandatory reason + re-auth for high-risk + before/after audit |
| Platform-team credential compromise | Full commercial control | Secrets hygiene + restricted access; step-up re-auth on publish/refund/suspend; append-only audit (see Open Decision #6 for the historical admin RBAC design) |
| Refund abuse | Double refunds / refunding uncollected money | Reuse `Refund @@unique(provider, providerRefundId)`; refunds tied to paid `SubscriptionPayment`; permission + re-auth |
| Invoice tampering | Editing issued invoices | Invoices immutable after issue (void + reissue only); snapshots drive amounts |
| Trial abuse | Re-trialing repeatedly | Trial eligibility from subscription history (newSubscribersOnly + per-shop first-subscription record); server-computed |

## 3. Authorization model (every sensitive operation verifies)

| Operation | Authenticated account | Session | Shop membership | Shop role | Platform permission | Device ownership | Subscription entitlement |
|---|---|---|---|---|---|---|---|
| Quote/plans/checkout | ✅ | ✅ (JWT exp) | ✅ (server-resolved) | owner (staff read) | — | — | — |
| Device register/rotate/revoke | ✅ | ✅ | ✅ | owner (register); owner (revoke via dashboard) | — | ✅ (device-auth paths) | device-limit gate |
| Commands | ✅/device | ✅ | ✅ | operator/owner (console tiers) | — | ✅ | — |
| Commercial mutations (platform team) | ✅ platform team | ✅ | — | — | ✅ per-action flag (+re-auth high-risk) | — | — |
| Entitlement-gated reads | ✅ | ✅ | ✅ | any | — | — | ✅ fail-closed |
| Webhook processing | — (signature) | — | — | — | — | — | — |

Least privilege throughout: staff role read-only in console (existing); staff cannot manage subscriptions (owner-only); devices never mint or manage commerce.

## 4. Audit requirements (append-only from normal interfaces)

Actions to audit (existing `AuditLog` shape, extended): device registered/revoked/rotated/disabled/stale-offline (✅ existing); printer config desired/acknowledged/failed (new); command lifecycle (✅ existing — extend to new types); plan published/archived/version-scheduled; price changed; coupon created/modified/disabled; campaign created/paused/revoked; shop offer granted (shop, reason, before, after, window); entitlement override granted/expired; subscription suspended/resumed/cancelled/extended (platform-team actor); refund initiated/completed; role/permission changes. Every commercial record carries `before/after` values in metadata (JSON, no secrets). Sensitive audit rows are never editable through any app route (no update path exists — keep it that way).

## 5. Residual risks (accepted, documented)

1. DPAPI blob exfiltration until revocation (device layer — TPM future trigger).
2. Relay-restart revocation-list window ≤ 15 min (bounded by agent JWT TTL).
3. Razorpay is a single point of dependency for subscription rails (fallback: prepaid terms — designed in).
4. In-app GST invoicing correctness depends on professional tax review (Open Decision #2) — invoices are mutable-by-void-only to limit blast radius.
5. Vercel memory-realtime (production) reduces push security *availability* (devices poll) — no confidentiality impact; fix by hosting the realtime service persistently (Open Decision #7).
