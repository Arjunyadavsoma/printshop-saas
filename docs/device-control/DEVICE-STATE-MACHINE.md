# Device State Machine — Fleet-Side and Agent-Side Lifecycle

**Program:** Printelyx Unified Multi-Device Control · **Phases:** 5/9/13
**Canonical sources:** fleet presence — `src/lib/api/with-auth.ts` (`withDeviceAuth` presence refresh) + `src/lib/queue/claim-service.ts` (`reconcileStaleDevices`); agent lifecycle — `PrintShopCompanion.Infrastructure/Linking/DeviceLinkState.cs`

---

## 1. The three state planes (deliberately separate)

Program brief §11's five-state-machine principle applies to the device lifecycle too — three planes exist and never collapse into one another:

1. **Fleet-side presence** (SaaS, server clock): is the device responding *right now*? Derived, never stored as truth.
2. **Fleet-side administrative verdicts** (SaaS, durable rows): enabled/disabled, credential valid/revoked. Authitative, monotonic.
3. **Agent-side link lifecycle** (PrintEXE, observable coordinator): what the device itself is doing about its credentials and connectivity.

A device can be `offline` (plane 1) while `enabled` (plane 2) while `Linked` (plane 3) — the UI must render all three honestly and never infer one from another (e.g. offline ≠ unlinked ≠ disabled).

## 2. Fleet-side presence (ADR-8)

| State | Derivation | Meaning |
|---|---|---|
| `fresh` | heartbeat/poll within **45 s** (grace window = 1.5× the 30 s server-recommended heartbeat) | Live. |
| `stale` | last seen 45 s – 5 min | Degraded — dashboards label data freshness, never claim "offline". |
| `offline` | no contact ≥ 5 min, and the 90 s stale-device sweep has flipped `isOnline=false` | "Offline or not responding" — the UI NEVER says "powered off" (impossible to know; program brief §12.2). |

- `connectedToControl` boolean on the devices DTO: live socket session OR a poll inside the grace window.
- Last-known data pattern: every printer/queue payload carries its observation timestamp; the dashboard renders "as of X" labels.
- Reconnect grace prevents flapping offline/online on transient drops (Headscale pattern).
- Batch presence bitmasks (RustDesk pattern): **deferred** until the relay is deployed in production (documented deferral, ADR-8.4).

## 3. Fleet-side administrative verdicts

| Verdict | Storage | Effect |
|---|---|---|
| `enabled` | `PrintAgent.isEnabled` | Normal operation. |
| `disabled` | `isEnabled=false` | Every mutating device call → 403 `DEVICE_DISABLED` (recoverable; the agent's 60 s watch resumes automatically on re-enable). |
| `revoked` | row deleted (token hash gone) | Every device call → 401 `DEVICE_TOKEN_INVALID`; jobs requeued; commands deleted; relay kick where deployed. Re-link is explicit. |
| rotation overlap | `prevTokenHash` + 10-min window | Old credential read-only allowlist only; in-flight requests survive. |

## 4. Agent-side link lifecycle (DeviceLinkPhase — 13 states)

The coordinator is a deliberately dumb observable: callers with HTTP context classify verdicts and call `Transition`; the UI and service-start decisions read the state, never parallel flags. Transitions T1–T22 (prior program, regression-locked) + T23–T30 (this program).

### Link/auth lifecycle (T1–T22 domain)

| State | Meaning | Credentials on disk |
|---|---|---|
| `SignedOut` | No session, no device credential | — |
| `Authenticating` | Sign-in in flight | — |
| `AuthenticatedUnlinked` | Session valid, device not linked (State A — Link page) | session |
| `LinkingDevice` | register → persist → validate in flight (State B) | session |
| `Linked` | Linked + validated; heartbeat/sync/socket running (State C) | session + device token |
| `Reconnecting` | Transient network/5xx during a cloud op; bounded backoff, active retry | preserved |
| `SessionExpired` | Refresh chain dead (State D) | device token preserved |
| `DeviceRejected` | 401 `DEVICE_TOKEN_INVALID` (State E) — kill-switch trips CloudWorkGate (Incident C closure) | session + queue preserved |
| `DeviceDisabled` | 403 `DEVICE_DISABLED` (State E) | preserved |
| `NetworkUnavailable` | Backend unreachable at startup/during ops | preserved |

### Target-state extensions (this program, T23–T30)

| State | Meaning | Entry / exit |
|---|---|---|
| `Updating` | The auto-updater is applying an update (Installing→Restarting window) | Entered from any state when the swap begins; a FAILED install restores the prior phase; success ends in app restart (fresh state on relaunch). In-flight prints finish first (ADR-14.4). |
| `Offline` | **Prolonged** cloud disconnection — distinct from Reconnecting's bounded active retry | Promoted from Reconnecting/NetworkUnavailable when the outage outlasts 2 minutes (60 s evaluation tick; the marker comes from SyncEngine connectivity observations). Local-only operation; returns to Linked on restore. **Never overrides auth verdicts** (T27). |
| `RecoveryRequired` | The local queue DB was quarantined after corruption; a fresh queue was created | `DatabaseRecoveryState.StatusChanged` (Degraded/StorageFailing/Recovered) → surfaced so the shopkeeper knows local queue history reset. Printing continues; Healthy → Linked. |

### Invariants (regression-locked by tests)

1. Network errors are never credential verdicts (R5) — only confirmed 401/403 transition to rejected/disabled states.
2. An existing unexpired credential **wakes** and never re-enrolls (ADR-2) — restarts/reconnects never touch the enrollment path.
3. Local data (queue, identity, uncertain outcomes) is preserved through every cloud failure (§26 rule 15).
4. Offline promotion requires an observed outage (T28) and cannot mask rejection/disable verdicts (T27).
5. The status payload (last server-validated device status) persists through Updating (T24).

## 5. Command lifecycle (orthogonal, see COMMAND-REFERENCE.md)

`requested → delivered → accepted → executing → succeeded | failed | outcome_unknown` (+ `expired | cancelled | rejected`). Terminal-state protection absorbs replays; `outcome_unknown` is never re-executed. Kept strictly separate from all three device planes above — a command can be `executing` while the device is `Reconnecting`, and neither fact falsifies the other.
