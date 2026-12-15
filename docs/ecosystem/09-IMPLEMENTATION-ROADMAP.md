# Deliverable 10 — Implementation Roadmap

**Reality-adjusted.** The Master Prompt's Phase A–J is the skeleton; this roadmap re-baselines it against the audited state (device ecosystem largely shipped; subscription platform greenfield). **Nothing here is executed in Stage 1.** Sequencing principle: fix what is broken first (they are all small, surgical fixes), catalogue before billing, billing before UX polish, entitlement enforcement before analytics.

---

## Phase 0 — Pre-flight repairs (small, surgical, unblock everything)

**Objective:** restore CI truthfulness and close known defects.
**Items:** (0.1) fix `branches: ain]` corruption in `site-audit.yml`, `migration-integrity.yml`, `build-android.yml`; (0.2) PrintEXE: null-omitting serializer on `agents/register` + null-strict fake assertion; (0.3) PrintEXE: resolve credential dual-format collision (separate bundle file or bundle-aware restore) + runtime restart-restore verification on a real Windows box; (0.4) PrintEXE: tag & release v1.0.3 (CI green since `41a11b5`; updater asset discipline); (0.5) SaaS: password reset revokes the user's refresh tokens (`RefreshToken` enumeration — table now exists).
**Files:** 3 workflow yamls; PrintEXE `HttpShopBackend.cs`, `LocalStorageLayout.cs`, `DeviceTokenStore.cs`; SaaS `auth/reset-password`, `me/password`.
**DB:** none. **API:** none. **Security:** all hardening. **Tests:** existing suites must stay green; add restart-restore e2e (PrintEXE test project), null-strict fake assertion, refresh-revocation test.
**Acceptance:** all five workflows fire on main; v1.0.3 install → link → restart → restore verified on Windows; reset-password test proves jti revocation.
**Rollback:** each item independent, revert per commit.

## Phase A — Device authentication foundation: **LARGELY COMPLETE (shipped)**

Remaining delta (folded into Phase 0 + Phase B): the four explicit Phase-A objectives of the Master Prompt (repair account/device boundaries ✅, remove auto-registration loops ✅, account-authorized registration ✅, credential persistence ✅, token rotation/recovery ✅, local queue preservation ✅, device authorization state ✅) are **shipped and production-verified** (ADR-001 + incident remediation). Nothing to rebuild.

## Phase B — Unified device synchronization (gaps only)

**Objective:** one sync system (outbox), presence normalization, snapshot subscription block.
**Work:** (B.1) presence constants module + tightened sweep (*/5 cron already exists); additive heartbeat fields `connectionState/updateState`; (B.2) `shop-snapshot` gains `subscription` block + `entitlementsRev`; new SyncEvent kinds (`subscription.updated`, `printer.config_changed`); (B.3) deprecate `sync/pull` for PrintEXE (telemetry counter → removal PR); repurpose `DeviceSyncState.syncCursor` to integer rev; (B.4) printer identity refinement (rename-vs-replace matching by uuid/driver+port).
**Files:** `src/lib/queue/claim-service.ts`, `agents/heartbeat`, `companion/shop-snapshot`, `sync/*` (deprecation), `src/lib/sync/outbox.ts`, printer sync service; PrintEXE `SyncEngine.cs`, heartbeat payload.
**DB:** Printer config columns (Phase C prerequisite optional), DeviceSyncState semantic change (compat), indexes on new event kinds. **API:** additive fields only. **Security:** snapshot block is entitlement-filtered (existing analytics gate pattern).
**Tests:** presence-tier unit tests; snapshot subscription-block contract test; delta-safety with new kinds; PrintEXE sync-engine tests.
**Acceptance:** PrintEXE renders subscription state from snapshot; single cursor in telemetry; presence labels consistent across agents/me, dashboard, console.
**Rollback:** additive fields are ignorable; deprecation staged behind telemetry.

## Phase C — Remote management (expansion of shipped command core)

**Objective:** close the command catalogue + desired/reported config.
**Work:** (C.1) new command types (rename_device, rename_printer, set_default_printer, enable/disable_printer, apply_printer_settings, restart_sync, refresh_cloud_connection, restart_application) each with payload schema, idempotency rule, expiry, authorization tier, audit action, terminal semantics; (C.2) desired-config columns + `agents/config/ack` endpoint + sync/ack reconciliation loop; (C.3) console/dashboard UX for the new commands (confirmations for restart).
**Files:** `DeviceCommand` emitters, `companion/commands`, `console/devices/[id]`, `shops/me/devices/[id]/commands`; PrintEXE `CommandPoller` handlers.
**DB:** Printer desired-config columns. **Security:** allowlist per type; re-auth for restart_application from web; commands audited (existing).
**Tests:** per-type payload validation matrix; ack idempotency; config-revision failure retains error (never claims success).
**Acceptance:** rename/set-default/apply-settings round-trip web→device→ack→web; failed config application reports actual state.
**Rollback:** new types additive (old clients ignore unknown command types — verified pattern).

## Phase D — Admin console foundation

> Historical note: this phase delivered the platform admin console, which has
> since been REMOVED from the product (see CHANGELOG). The platform now ships
> with the shopkeeper portal, the operator console and the customer app only;
> platform-team operations run against the database directly.

**Objective (as originally planned):** permission model + admin mutation capability + fleet views.
**Work:** admin permission flags (+ super-admin), step-up re-auth endpoint, Users & Roles, Devices & Printers fleet views (reuse audited analytics plumbing), audit extension, platform settings stub.
**Files (as originally planned):** `src/app/admin/*`, `src/app/api/v1/admin/*` (new routes), `withAuth` (permission helper), `admin-types.ts`.
**DB:** User permission columns / PlatformRole. **Security:** the §5 matrix of the security threat model, server-enforced.
**Tests:** permission matrix unit tests (every route × role × flag); re-auth window tests; route-inventory test extension.
**Acceptance:** non-permissioned actor cannot mutate (403 with audit); fleet views show honest presence.
**Rollback:** routes additive; feature-flag the nav.

## Phase E — Subscription catalogue

**Objective:** models + plan editor + versioned publishing.
**Work:** Deliverable 8 §2 models (catalogue portion) + migrations + seed (4 plans incl. free@0); FeatureDefinition registry; plan editor UX (draft/duplicate/publish/archive/diff/cohort preview); drop orphaned Subscription (deferred destructive step to end of E after zero-dep verification); entitlement resolution service v2 (plan + overrides → effective set) behind the existing `entitlements.ts` call sites.
**Files:** `prisma/schema.prisma` + migration; `src/lib/subscriptions/*` (resolver, catalogue repo); plans management API + UI.
**Security:** publish = high-risk (re-auth + audit); version immutability enforced in repo layer (no update path for published rows).
**Tests:** version immutability (attempt-update → rejection); grandfather default; entitlement resolution property tests; migration replay on disposable PG (CI tier).
**Acceptance:** publishing Pro v2 while Pro v1 subscribers keep v1 terms (verified by test); free plan maps installed base with zero behavior change.
**Rollback:** additive tables; code flag `SUBSCRIPTIONS_ENABLED` gates all new routes.

## Phase F — Pricing & promotions

**Objective:** price book + coupons + campaigns + regional + shop contracts + the deterministic resolver.
**Work:** PlanPrice region scoping; PromotionCampaign/rules/coupons; ShopContract; `resolvePrice` (Deliverable 5 §5) with persisted snapshots; quote API; coupon/campaign/regional/shop-offer management UX.
**Security:** Deliverable 9 §2 mitigations (enumeration, eligibility server-side, unique redemptions).
**Tests:** the resolver matrix (table-driven: contract>campaign>coupon precedence, caps, floors, region matching, new-vs-existing); concurrency (double-redemption race — follow the checkout-race flake-check pattern); tax hook stub.
**Acceptance:** E2E (test env): admin creates sale price + regional coupon → targeted shop sees exact server price; untargeted shop does not.
**Rollback:** feature-flag; campaigns disable-able instantly (status flip).

## Phase G — Billing integration

**Objective:** Razorpay subscription rails behind `SubscriptionPaymentProvider` + webhook core + invoices.
**Work:** adapter (checkout via Razorpay subscription create with mapped plan + our amount; state fetch; webhook verify); `ShopSubscription` lifecycle state machine + `SubscriptionPayment` + `SubscriptionWebhookEvent` processing (PaymentEvent discipline); reconciliation cron extension; invoices (number sequence, PDF, GST fields per Open Decision #2); prepaid-term path (no mandate); test-mode simulator (pattern: existing `payments/dev/*` simulators).
**Prerequisite (business):** Razorpay subscription enablement on the account (support ticket — start NOW; see Open Decision #1).
**Security:** signature fail-closed; dedup uniques; amount match fail-closed; no client-trusted activation.
**Tests:** webhook duplicate/out-of-order/invalid-signature suites (mirror existing `webhook-concurrency-phase3`); retry/halt transitions; prepaid expiry; refund replay guard.
**Acceptance:** Master-Prompt E2E scenario 2 steps 11–17 in test mode.
**Rollback:** provider flag; subscriptions created pre-rollback remain valid records (forward-compatible schema).

## Phase H — Entitlement enforcement

**Objective:** broaden fail-closed gates to the new quota surface.
**Work:** enforcement at printers/sync (printer count), staff invite (staff count), register/pair (device count — exists, now plan-driven); grace/suspension floors; `entitlementsRev` fan-out; expiry UX states (Deliverable 7 §1).
**Security:** never brick core order flow; every denial carries the upsell payload (fixes analytics-403 UX).
**Tests:** quota boundary matrix; expiry-preserves-data invariants (no cascade deletes — assert in test); grace transitions.
**Acceptance:** expired Pro shop with 3 devices: devices stay visible, 4th register blocked with renewal route; all data intact.
**Rollback:** enforcement behind per-feature flags.

## Phase I — Cross-platform subscription experience

**Objective:** shopkeeper UX complete on web + Windows.
**Work:** `/shop/billing` rebuild (Deliverable 7 §2); checkout + manage flows; PrintEXE snapshot block render + onboarding popup + status strip + web deep-links; notification integration; offer-frequency discipline (`nextOfferPromptAt`).
**Tests:** Playwright journeys (browse plans → quote → checkout test-mode → active → cancel-at-end → resume); PrintEXE UI tests for popup dismissal cooldown.
**Acceptance:** identical server numbers on web and Windows screenshots; popup never shows twice without a campaign change.
**Rollback:** page-level rollback; Windows block is additive.

## Phase J — Analytics & production readiness

**Objective:** real metrics + hardening + the full E2E certification.
**Work:** admin subscription analytics (methodology-annotated — Deliverable 6 §2), payment success dashboards, coupon performance; device reliability counters; production monitoring hooks (existing metrics route); the two Master-Prompt E2E scenarios end-to-end in staging; load sanity on heartbeat/snapshot with subscription block; security validation pass (Deliverable 9 checklist).
**Tests:** metric calculation unit tests with fixture data (documented methodology); E2E suites in CI (test payment env only — never a real transaction).
**Acceptance:** both E2E scenarios green in CI; dashboards show zero fabricated data (empty states honest); README §8 acceptance criteria met.
**Rollback:** analytics read-only (no rollback risk).

---

## Dependency graph

```
Phase 0 ─┬─> B ─┬─> C (config-ack pairs with printer commands)
         │       └────────────┐
         └─> D ─> E ─> F ─> G ─> H ─> I ─> J
                       (G needs Razorpay enablement started in parallel from day 1)
B/C independent of D–J; H needs E+F; I needs G+H; J needs all.
```

## Commit & release strategy

Per-phase branches (`phase/0-preflight`, `phase/e-catalogue`, …) merging to main behind feature flags; every phase ships its own docs update (`docs/ecosystem/IMPLEMENTATION-LOG.md`); PrintEXE releases tagged only when its phase set (0+B partial) is complete — v1.0.3 in Phase 0, v1.1.0 after B/C. SaaS deploys via the existing Vercel flow after CI (all five workflows live). No production-impacting action without explicit authorization (per the Master Prompt).
