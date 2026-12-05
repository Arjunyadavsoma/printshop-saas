/**
 * Shared TLS normalization for build-time Postgres connections.
 *
 * WHY THIS EXISTS (2026-12-06 build outage): scripts/run-sql-file.mjs and
 * scripts/verify-auth-schema.mjs connect with node-postgres during the
 * Vercel build to run the idempotent ensure-*.sql scripts and the
 * auth-schema verification gate. Managed poolers (Neon, Supabase
 * PgBouncer) present certificates whose chain Node's TLS verifier rejects
 * ("self signed certificate in certificate chain"), while Prisma's engine
 * connects fine from the same build (it does not verify the chain for
 * sslmode=require). The build tooling must therefore use unverified TLS.
 *
 * The original fix passed `ssl: { rejectUnauthorized: false }` in the
 * pg.Client config object. That worked while node-postgres let the config
 * object override values derived from the URL. pg >= 8.14 (with
 * pg-connection-string 2.7) inverted that precedence: ConnectionParameters
 * does
 *     config = Object.assign({}, config, parse(connectionString))
 * so the URL parse result OVERRIDES the config object. sslmode=require is
 * a verify-full alias pre-v3 (the deprecation warning names 'prefer',
 * 'require', and 'verify-ca'), so parse() yields ssl:{}, Node's
 * tls.connect defaults rejectUnauthorized back to true, and every
 * ensure-*.sql step fails the build — exactly the 2026-12-06 outage.
 *
 * The fix: rewrite the URL's sslmode to "no-verify" BEFORE constructing
 * the Client. pg-connection-string maps no-verify to
 * ssl: { rejectUnauthorized: false } under EVERY pg version / precedence
 * order, so the connection is TLS-encrypted without chain verification —
 * matching the app's Prisma connection posture. Callers keep the
 * config-object ssl as belt-and-braces for older pg versions.
 *
 * Scope: build-time tooling only. The runtime app connects via Prisma's
 * engine (which does not verify for sslmode=require), so it is unaffected;
 * postgres-verify.mjs uses in-process PGlite; pg-migrate-prod.sh uses the
 * psql CLI (libpq sslmode=require does not verify the chain).
 */

/** True when the URL explicitly opts out of SSL (sslmode=disable). */
export function isSslDisabled(rawUrl) {
  return /sslmode=disable/i.test(rawUrl || '');
}

/**
 * Returns the URL with its sslmode normalized to no-verify.
 *   - sslmode=disable → returned untouched (caller then skips the ssl config).
 *   - any other sslmode → rewritten in place (every occurrence, so duplicate
 *     sslmode params cannot reintroduce verification).
 *   - no sslmode → one is appended so SSL stays enabled but unverified,
 *     preserving the always-on-SSL posture the callers previously had via
 *     an unconditional ssl:{ rejectUnauthorized:false } config object.
 */
export function withNoVerifySsl(rawUrl) {
  if (!rawUrl || isSslDisabled(rawUrl)) return rawUrl;
  if (/[?&]sslmode=/i.test(rawUrl)) {
    return rawUrl.replace(/([?&])sslmode=[^&]*/gi, '$1sslmode=no-verify');
  }
  return rawUrl + (rawUrl.includes('?') ? '&' : '?') + 'sslmode=no-verify';
}
