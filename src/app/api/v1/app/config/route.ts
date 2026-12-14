import { type NextRequest } from 'next/server';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { withRateLimit } from '@/lib/api/with-auth';

/**
 * GET /api/v1/app/config — public app/version bootstrap config.
 *
 * Consumed by the Windows PrintEXE agent and the Android apps on startup to
 * learn the version floor policy: the minimum agent version below which the
 * agent must self-update or refuse to serve, the latest released agent
 * version, the agent download landing page, and the minimum Android app
 * versions for the consumer and shopkeeper apps.
 *
 * Public + rate-limited (same posture as /api/v1/qr): no auth, no DB, no
 * per-user data — the response is a pure function of environment config, so
 * it is safe for an unauthenticated client bootstrap call.
 *
 * Every value is environment-overridable so staging/production can roll the
 * version floor forward WITHOUT a code deploy. Empty or whitespace-only env
 * values fall back to the default (a misconfigured env var must not blank
 * the version gate the clients depend on). Env vars (documented contract):
 *
 *   APP_CONFIG_MIN_AGENT_VERSION         (default "1.0.0") — minimum
 *   PrintEXE agent version; below this the agent must update before serving.
 *   APP_CONFIG_LATEST_AGENT_VERSION      (default "1.1.0") — latest released
 *   agent version for "update available" nudges.
 *   APP_CONFIG_AGENT_DOWNLOAD_URL        (default
 *   "https://github.com/Arjunyadavsoma/printshop-saas/releases/latest") —
 *   where the agent download/update page lives.
 *   APP_CONFIG_MIN_CONSUMER_APP_VERSION  (default "1.0.0") — minimum
 *   Android consumer app version.
 *   APP_CONFIG_MIN_SHOPKEEPER_APP_VERSION (default "1.0.0") — minimum
 *   Android shopkeeper app version.
 */

const DEFAULTS = {
  minAgentVersion: '1.0.0',
  latestAgentVersion: '1.1.0',
  agentDownloadUrl: 'https://github.com/Arjunyadavsoma/printshop-saas/releases/latest',
  minConsumerAppVersion: '1.0.0',
  minShopkeeperAppVersion: '1.0.0',
} as const;

/** Read an env override; a missing/blank value falls back to the default. */
function envOr(key: string, fallback: string): string {
  const value = process.env[key];
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

export const GET = withRateLimit('app-config', 60, 60, async (_req: NextRequest) => {
  try {
    return ok({
      minAgentVersion: envOr('APP_CONFIG_MIN_AGENT_VERSION', DEFAULTS.minAgentVersion),
      latestAgentVersion: envOr('APP_CONFIG_LATEST_AGENT_VERSION', DEFAULTS.latestAgentVersion),
      agentDownloadUrl: envOr('APP_CONFIG_AGENT_DOWNLOAD_URL', DEFAULTS.agentDownloadUrl),
      minConsumerAppVersion: envOr('APP_CONFIG_MIN_CONSUMER_APP_VERSION', DEFAULTS.minConsumerAppVersion),
      minShopkeeperAppVersion: envOr('APP_CONFIG_MIN_SHOPKEEPER_APP_VERSION', DEFAULTS.minShopkeeperAppVersion),
    });
  } catch (cause) {
    return fail(toAppError(cause));
  }
});
