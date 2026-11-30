/**
 * Device-health derivation — honest presence labels for the shopkeeper
 * dashboard and the device control center.
 *
 * A device is:
 *   - 'disabled'  — shopkeeper disabled it (isEnabled=false). Token still
 *                   valid but rejected by withDeviceAuth; jobs stay queued.
 *   - 'online'    — heartbeated within the staleness window.
 *   - 'stale'     — marked online but the last heartbeat predates the window
 *                   (crash or network loss in the last cron cycle). The
 *                   reconcileStaleDevices sweep will flip isOnline→false.
 *   - 'offline'   — no heartbeat ever, or isOnline=false.
 *
 * Never reports "ready" merely because a device row exists — presence is
 * heartbeat-driven.
 *
 * Phase 8 — "show current device health" + "explicit unknown/unavailable
 * states".
 */

/** A device is considered stale if no heartbeat for 90s (3× the 15s cadence). */
export const DEVICE_STALE_MS = 90 * 1000;

export type DeviceHealth = 'online' | 'stale' | 'offline' | 'disabled';

export function deriveHealth(
  isOnline: boolean,
  isEnabled: boolean,
  lastSeenAt: Date | null,
  now: number = Date.now(),
): DeviceHealth {
  if (!isEnabled) return 'disabled';
  if (!lastSeenAt) return 'offline';
  const ageMs = now - lastSeenAt.getTime();
  if (ageMs <= DEVICE_STALE_MS) return 'online';
  // Heartbeat is stale — distinguish a stale 'online' flag from an honest
  // 'offline'. The reconcileStaleDevices sweep will reconcile isOnline.
  return isOnline ? 'stale' : 'offline';
}
