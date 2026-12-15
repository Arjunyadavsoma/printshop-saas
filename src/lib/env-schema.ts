/**
 * DQ-019 fix — the environment manifest, single source of truth.
 *
 * The audit found 77 env vars used in code while .env.example documented
 * 17 — the drift class that broke reset links (NEXT_PUBLIC_APP_URL absent
 * while code fell back to an empty string). This module is the generated
 * manifest: every var the code reads, with scope and required-ness, plus
 * ONE boot-time validation that names every missing REQUIRED var in a
 * single fail-fast error (the container's scattered per-provider checks
 * each name only their own var; this gate guarantees the operator sees the
 * complete list in one deploy log line instead of discovering them one
 * failed boot at a time).
 *
 * The manifest ALSO drives scripts/check-env-manifest.mjs (CI diff of
 * code-vs-.env.example) — update both together when adding a var.
 */

export type EnvScope = 'server' | 'public' | 'build' | 'dev-tooling' | 'ci';

export interface EnvVarSpec {
  /** Variable name exactly as code reads it. */
  name: string;
  /** Where it is used / who must see it. */
  scope: EnvScope;
  /** Required in production for the app to boot or a core flow to work. */
  requiredInProduction: boolean;
  /** Short human description. */
  description: string;
  /** Example value for .env.example (never a real secret). */
  example: string;
}

export const ENV_MANIFEST: readonly EnvVarSpec[] = [
  // ── Core infrastructure (required in production) ──
  { name: 'DATABASE_URL', scope: 'server', requiredInProduction: true, description: 'PostgreSQL connection string. Recommended on Vercel: the Supabase TRANSACTION pooler (:6543) — src/lib/db.ts appends pgbouncer=true&connection_limit=1 automatically.', example: 'postgresql://postgres.REF@aws-0-region.pooler.supabase.com:6543/postgres?sslmode=require' },
  { name: 'JWT_ACCESS_SECRET', scope: 'server', requiredInProduction: true, description: 'HMAC secret for access JWTs.', example: 'generate_with_openssl_rand_hex_32' },
  { name: 'JWT_REFRESH_SECRET', scope: 'server', requiredInProduction: true, description: 'HMAC secret for refresh JWTs (must differ from access).', example: 'generate_a_different_openssl_rand_hex_32' },
  { name: 'ACCESS_TOKEN_TTL_SECONDS', scope: 'server', requiredInProduction: false, description: 'Access-JWT TTL (default 900).', example: '900' },
  { name: 'REFRESH_TOKEN_TTL_SECONDS', scope: 'server', requiredInProduction: false, description: 'Refresh-JWT TTL (default 2592000 = 30 days).', example: '2592000' },
  { name: 'ANDROID_CERT_SHA256', scope: 'server', requiredInProduction: false, description: 'Android signing-cert SHA-256 (colon-separated hex) for the /.well-known/assetlinks.json App Links file.', example: 'AA:BB:CC:...' },
  { name: 'DEVICE_TOKEN_PEPPER', scope: 'server', requiredInProduction: true, description: 'HMAC pepper for device-credential verifiers (>= 16 chars; legacy-format device hashes keep verifying until rotation).', example: 'generate_with_openssl_rand_hex_32' },
  { name: 'PAYMENT_ENCRYPTION_KEY', scope: 'server', requiredInProduction: true, description: 'AES-256-GCM key (base64, 32 bytes) encrypting shop payment credentials at rest.', example: 'openssl_rand_32_base64' },

  // ── Infrastructure selectors (documented defaults) ──
  { name: 'DATABASE_PROVIDER', scope: 'server', requiredInProduction: false, description: 'prisma (default) | memory (dev only — FATAL in production).', example: 'prisma' },
  { name: 'STORAGE_PROVIDER', scope: 'server', requiredInProduction: false, description: 'supabase | s3 | r2 | local | memory | disabled (memory is FATAL in production).', example: 'supabase' },
  { name: 'CACHE_PROVIDER', scope: 'server', requiredInProduction: false, description: 'memory (default) | upstash | redis.', example: 'memory' },
  { name: 'REALTIME_PROVIDER', scope: 'server', requiredInProduction: false, description: 'memory | pubnub (production relay).', example: 'memory' },
  { name: 'LOG_LEVEL', scope: 'server', requiredInProduction: false, description: 'Log verbosity for the JSON logger.', example: 'info' },

  // ── Supabase storage ──
  { name: 'SUPABASE_URL', scope: 'server', requiredInProduction: false, description: 'Supabase project URL (required when STORAGE_PROVIDER=supabase).', example: 'https://YOUR_PROJECT.supabase.co' },
  { name: 'SUPABASE_SERVICE_ROLE_KEY', scope: 'server', requiredInProduction: false, description: 'Supabase service-role key (sb_secret_...) — required when STORAGE_PROVIDER=supabase.', example: 'sb_secret_YOUR_SECRET_KEY' },
  { name: 'SUPABASE_STORAGE_BUCKET', scope: 'server', requiredInProduction: false, description: 'Supabase storage bucket name (required when STORAGE_PROVIDER=supabase).', example: 'printshop-uploads' },
  { name: 'AWS_S3_BUCKET', scope: 'server', requiredInProduction: false, description: 'S3 bucket (STORAGE_PROVIDER=s3).', example: 'printshop-uploads' },
  { name: 'AWS_ACCESS_KEY_ID', scope: 'server', requiredInProduction: false, description: 'S3 access key (STORAGE_PROVIDER=s3).', example: '' },
  { name: 'AWS_SECRET_ACCESS_KEY', scope: 'server', requiredInProduction: false, description: 'S3 secret key (STORAGE_PROVIDER=s3).', example: '' },
  { name: 'AWS_REGION', scope: 'server', requiredInProduction: false, description: 'S3 region (STORAGE_PROVIDER=s3).', example: 'ap-south-1' },
  { name: 'AWS_ENDPOINT_URL_S3', scope: 'server', requiredInProduction: false, description: 'Custom S3 endpoint (R2-style S3 API).', example: '' },
  { name: 'R2_ACCOUNT_ID', scope: 'server', requiredInProduction: false, description: 'Cloudflare account id (STORAGE_PROVIDER=r2).', example: '' },
  { name: 'R2_BUCKET', scope: 'server', requiredInProduction: false, description: 'R2 bucket (STORAGE_PROVIDER=r2).', example: 'printshop-uploads' },
  { name: 'R2_ACCESS_KEY_ID', scope: 'server', requiredInProduction: false, description: 'R2 access key.', example: '' },
  { name: 'R2_SECRET_ACCESS_KEY', scope: 'server', requiredInProduction: false, description: 'R2 secret key.', example: '' },
  { name: 'STORAGE_LOCAL_DIR', scope: 'server', requiredInProduction: false, description: 'Local storage directory (STORAGE_PROVIDER=local).', example: './uploads' },
  { name: 'EMAIL_PROVIDER', scope: 'server', requiredInProduction: false, description: 'Email adapter selector (stub default).', example: 'stub' },
  { name: 'UPSTASH_REDIS_REST_URL', scope: 'server', requiredInProduction: false, description: 'Upstash REST URL (CACHE_PROVIDER=upstash).', example: 'https://xxx.upstash.io' },
  { name: 'UPSTASH_REDIS_REST_TOKEN', scope: 'server', requiredInProduction: false, description: 'Upstash REST token (CACHE_PROVIDER=upstash).', example: '' },
  { name: 'REDIS_URL', scope: 'server', requiredInProduction: false, description: 'Redis URL (CACHE_PROVIDER=redis — accepts the standard Upstash names too).', example: 'rediss://...' },
  { name: 'REDIS_TOKEN', scope: 'server', requiredInProduction: false, description: 'Redis token (CACHE_PROVIDER=redis).', example: '' },
  { name: 'REALTIME_EMIT_URL', scope: 'server', requiredInProduction: false, description: 'Realtime relay emit endpoint (REALTIME_PROVIDER=socketio).', example: 'http://127.0.0.1:3004/emit' },
  { name: 'LOGGER_PROVIDER', scope: 'server', requiredInProduction: false, description: 'Logger selector: json (default) | stub.', example: 'json' },

  // ── Base URLs ──
  { name: 'APP_BASE_URL', scope: 'server', requiredInProduction: false, description: 'Absolute https base for presigned download URLs, email links, QR payloads. Strongly recommended — empty-string fallbacks are a DQ-020 bug class ( Sprint 2 gives it one helper + boot warning).', example: 'https://printelyx.cc.cd' },
  { name: 'NEXT_PUBLIC_APP_URL', scope: 'public', requiredInProduction: false, description: 'Client-visible absolute base URL (reset links etc.). Must match APP_BASE_URL.', example: 'https://printelyx.cc.cd' },

  // ── Auth: admin / cron / clerk ──
  { name: 'CRON_SECRET', scope: 'server', requiredInProduction: false, description: 'Shared secret for /api/v1/cron/* — MUST equal the GitHub Actions secret used by the scheduler workflows (cron endpoints fail closed 401 without it).', example: 'generate_with_openssl_rand_hex_32' },
  { name: 'SETUP_KEY', scope: 'server', requiredInProduction: false, description: 'One-time key gating first-run setup endpoints.', example: '' },
  { name: 'ADMIN_ACCESS_KEY', scope: 'server', requiredInProduction: false, description: 'Bootstrap admin access key (legacy admin path).', example: '' },
  { name: 'ADMIN_USERNAME', scope: 'server', requiredInProduction: false, description: 'Legacy admin login username (seeded admin).', example: 'admin' },
  { name: 'ADMIN_EMAIL', scope: 'server', requiredInProduction: false, description: 'Admin account email for alerts/seed.', example: 'admin@printelyx.cc.cd' },
  { name: 'ADMIN_PASSWORD', scope: 'server', requiredInProduction: false, description: 'Admin seed password (rotate after first login; ADMIN_NEW_PASSWORD is the change path).', example: 'change_me_immediately' },
  { name: 'ADMIN_NEW_PASSWORD', scope: 'server', requiredInProduction: false, description: 'New password for the admin change-password endpoint.', example: '' },
  { name: 'ADMIN_SESSION_SECRET', scope: 'server', requiredInProduction: false, description: 'Signing secret for the DB-backed admin 2FA session cookie (admin login fails without it; the app itself boots).', example: 'generate_with_openssl_rand_hex_32' },
  { name: 'ADMIN_SESSION_TTL_HOURS', scope: 'server', requiredInProduction: false, description: 'Admin session cookie TTL in hours.', example: '8' },
  { name: 'PRINTELYX_ADMIN_INITIAL_PASSWORD', scope: 'server', requiredInProduction: false, description: 'Initial password for the printelyx admin bootstrap script.', example: '' },
  { name: 'CLERK_SECRET_KEY', scope: 'server', requiredInProduction: false, description: 'Clerk secret (if Clerk auth is enabled).', example: 'sk_live_...' },
  { name: 'CLERK_WEBHOOK_SECRET', scope: 'server', requiredInProduction: false, description: 'Clerk webhook signing secret.', example: 'whsec_...' },
  { name: 'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', scope: 'public', requiredInProduction: false, description: 'Clerk publishable key for client auth.', example: 'pk_live_...' },
  { name: 'GOOGLE_CLIENT_ID', scope: 'server', requiredInProduction: false, description: 'Google OAuth client id (customer sign-in).', example: 'xxx.apps.googleusercontent.com' },
  { name: 'GOOGLE_CLIENT_SECRET', scope: 'server', requiredInProduction: false, description: 'Google OAuth client secret.', example: 'GOCSPX-...' },
  { name: 'GOOGLE_REDIRECT_URI', scope: 'server', requiredInProduction: false, description: 'Google OAuth redirect (must be registered in Google console).', example: 'https://printelyx.cc.cd/api/v1/auth/customer/google/callback' },

  // ── OTP ──
  { name: 'OTP_ENABLED', scope: 'server', requiredInProduction: false, description: 'Server-side OTP feature flag (keep in sync with NEXT_PUBLIC_OTP_ENABLED — desync is a known trap).', example: 'false' },
  { name: 'OTP_PROVIDER', scope: 'server', requiredInProduction: false, description: 'OTP delivery provider.', example: 'stub' },
  { name: 'NEXT_PUBLIC_OTP_ENABLED', scope: 'public', requiredInProduction: false, description: 'Client-visible OTP flag — must match OTP_ENABLED.', example: 'false' },

  // ── Payments ──
  { name: 'PHONEPE_MERCHANT_ID', scope: 'server', requiredInProduction: false, description: 'PhonePe merchant id.', example: 'MERCHANTID' },
  { name: 'PHONEPE_SALT_KEY', scope: 'server', requiredInProduction: false, description: 'PhonePe salt key.', example: '' },
  { name: 'PHONEPE_SALT_INDEX', scope: 'server', requiredInProduction: false, description: 'PhonePe salt index (1).', example: '1' },
  { name: 'PHONEPE_WEBHOOK_USERNAME', scope: 'server', requiredInProduction: false, description: 'PhonePe webhook basic-auth username.', example: '' },
  { name: 'PHONEPE_WEBHOOK_PASSWORD', scope: 'server', requiredInProduction: false, description: 'PhonePe webhook basic-auth password.', example: '' },
  { name: 'RAZORPAY_KEY_ID', scope: 'server', requiredInProduction: false, description: 'Razorpay key id.', example: 'rzp_live_...' },
  { name: 'RAZORPAY_KEY_SECRET', scope: 'server', requiredInProduction: false, description: 'Razorpay key secret.', example: '' },
  { name: 'RAZORPAY_WEBHOOK_SECRET', scope: 'server', requiredInProduction: false, description: 'Razorpay webhook signing secret.', example: '' },
  { name: 'PAYTM_MERCHANT_ID', scope: 'server', requiredInProduction: false, description: 'Paytm merchant id.', example: '' },
  { name: 'PAYTM_MERCHANT_KEY', scope: 'server', requiredInProduction: false, description: 'Paytm merchant key.', example: '' },
  { name: 'PAYTM_WEBSITE', scope: 'server', requiredInProduction: false, description: 'Paytm website identifier.', example: 'WEBSTAGING' },
  { name: 'TOROPAY_API_KEY', scope: 'server', requiredInProduction: false, description: 'ToroPay API key.', example: '' },
  { name: 'TOROPAY_MODE', scope: 'server', requiredInProduction: false, description: 'ToroPay mode (test|live).', example: 'test' },
  { name: 'TOROPAY_RETURN_URL', scope: 'server', requiredInProduction: false, description: 'ToroPay return URL.', example: 'https://printelyx.cc.cd/api/v1/payments/toropay/callback' },
  { name: 'TOROPAY_WEBHOOK_SECRET', scope: 'server', requiredInProduction: false, description: 'ToroPay webhook signing secret.', example: '' },

  // ── Realtime / email / misc server ──
  { name: 'REALTIME_EMIT_SECRET', scope: 'server', requiredInProduction: false, description: 'Shared secret guarding the realtime emit endpoint.', example: '' },
  { name: 'STORAGE_CAPABILITY_SECRET', scope: 'server', requiredInProduction: false, description: 'Capability-token secret for direct storage URLs.', example: '' },
  { name: 'EMAIL_FROM', scope: 'server', requiredInProduction: false, description: 'From address for transactional email.', example: 'Printelyx <noreply@printelyx.cc.cd>' },
  { name: 'SENTRY_DSN', scope: 'server', requiredInProduction: false, description: 'Sentry DSN (error tracking — DQ-040 wires it).', example: 'https://...@sentry.io/...' },
  { name: 'GMAIL_ALLOWED_SENDERS', scope: 'server', requiredInProduction: false, description: 'Comma list of bank/bank-alias senders accepted by the Gmail UTR reconciliation.', example: 'noreply@bank.example' },
  { name: 'CORS_ALLOWED_ORIGINS', scope: 'server', requiredInProduction: false, description: 'Comma list of extra allowed CORS origins.', example: '' },
  { name: 'TRUSTED_PROXY', scope: 'server', requiredInProduction: false, description: 'Trusted proxy CIDR/IP for correct x-forwarded-for parsing.', example: '' },
  { name: 'QR_HOST_ALLOWLIST', scope: 'server', requiredInProduction: false, description: 'Comma list of hosts the printed-QR generator accepts (CL-090; defaults to the app host).', example: 'printelyx.cc.cd,www.printelyx.cc.cd' },
  { name: 'GEN1_SYNC_SUNSET', scope: 'server', requiredInProduction: false, description: 'ISO date after which Gen-1 sync/pull answers 410 Gone (CL-032 sunset enforcement).', example: '' },

  // ── Public support ──
  { name: 'NEXT_PUBLIC_SUPPORT_EMAIL', scope: 'public', requiredInProduction: false, description: 'Support email shown in the UI/footer.', example: 'support@printelyx.cc.cd' },
  { name: 'NEXT_PUBLIC_SUPPORT_WHATSAPP', scope: 'public', requiredInProduction: false, description: 'WhatsApp support number shown in the UI.', example: '+910000000000' },

  // ── Build / deploy tooling ──
  { name: 'DIRECT_DATABASE_URL', scope: 'build', requiredInProduction: false, description: 'Vercel build-time direct DB URL — must be the IPv4 session pooler (aws-0-<region>.pooler.supabase.com:5432); the direct db.<ref> host is IPv6-only and a malformed value wastes ~10 build minutes (DQ-002).', example: 'postgresql://postgres.REF@aws-0-region.pooler.supabase.com:5432/postgres?sslmode=require' },
  { name: 'PRINTSHOP_BUILD_DB_URL', scope: 'build', requiredInProduction: false, description: 'Internal: the probe result pinned by vercel-build.sh for the whole build (single probe, cached — DQ-002).', example: '' },
  { name: 'PRINTEXE_API_URL', scope: 'build', requiredInProduction: false, description: 'PrintEXE build/test API base.', example: 'https://printelyx.cc.cd' },
  { name: 'PRINTEXE_DEMO', scope: 'build', requiredInProduction: false, description: 'PrintEXE build demo flag.', example: '1' },
  { name: 'PRINTEXE_PAIRING_TICKET', scope: 'build', requiredInProduction: false, description: 'PrintEXE build pairing ticket.', example: '' },

  // ── Dev tooling (print-agent demo / test harness) ──
  { name: 'PRINT_AGENT_API_URL', scope: 'dev-tooling', requiredInProduction: false, description: 'Print-agent demo target URL.', example: 'http://localhost:3000' },
  { name: 'PRINT_AGENT_DEVICE_TOKEN', scope: 'dev-tooling', requiredInProduction: false, description: 'Print-agent demo device token.', example: '' },
  { name: 'PRINT_AGENT_AGENT_ID', scope: 'dev-tooling', requiredInProduction: false, description: 'Print-agent demo agent id.', example: '' },
  { name: 'PRINT_AGENT_NAME', scope: 'dev-tooling', requiredInProduction: false, description: 'Print-agent demo device name.', example: 'Demo PC' },
  { name: 'PRINT_AGENT_SHOP_SLUG', scope: 'dev-tooling', requiredInProduction: false, description: 'Print-agent demo shop slug.', example: 'demo-shop' },
  { name: 'PRINT_AGENT_PAIRING_TICKET', scope: 'dev-tooling', requiredInProduction: false, description: 'Print-agent demo pairing ticket.', example: '' },
  { name: 'PRINT_AGENT_CONFIG', scope: 'dev-tooling', requiredInProduction: false, description: 'Print-agent demo config JSON path.', example: '' },
  { name: 'PRINT_AGENT_QUEUE', scope: 'dev-tooling', requiredInProduction: false, description: 'Print-agent demo queue mode.', example: '' },
  { name: 'PRINT_AGENT_REALTIME_URL', scope: 'dev-tooling', requiredInProduction: false, description: 'Print-agent demo realtime URL.', example: '' },
  { name: 'PRINT_AGENT_DEMO', scope: 'dev-tooling', requiredInProduction: false, description: 'Print-agent demo enable flag.', example: '1' },
  { name: 'PRINTER_NAME', scope: 'dev-tooling', requiredInProduction: false, description: 'Default printer for local print-agent tests.', example: '' },

  // ── CI / tests ──
  { name: 'TEST_DATABASE_URL', scope: 'ci', requiredInProduction: false, description: 'Throwaway Postgres for Postgres-backed vitest runs.', example: 'postgresql://localhost:5432/printshop_test' },
  { name: 'MIGRATION_TEST_SERVER_URL', scope: 'ci', requiredInProduction: false, description: 'Migration test target server URL.', example: 'http://localhost:3000' },
] as const;

/** Names required in production (NODE_ENV=production) — the boot gate. */
export const REQUIRED_IN_PRODUCTION: readonly string[] = ENV_MANIFEST
  .filter((v) => v.requiredInProduction)
  .map((v) => v.name);

/**
 * DQ-019 boot gate — fail fast naming EVERY missing required var.
 *
 * Called once from the container build (production only). The
 * scattered per-provider validations stay (they check value QUALITY);
 * this one guarantees the complete missing-list surfaces in a single
 * error instead of one boot-crash per var.
 *
 * Vercel build-time env (DIRECT_DATABASE_URL etc.) and NODE_ENV itself
 * are intentionally not gated here — the build script owns those.
 */
export function validateRequiredEnv(env: Record<string, string | undefined> = process.env): string[] {
  const missing = REQUIRED_IN_PRODUCTION.filter((name) => {
    const v = env[name];
    return v === undefined || v === null || v.trim() === '' || /^generate_(a_)?(different_)?(with_)?openssl/.test(v.trim());
  });
  return missing;
}

/** Render the .env.example body for the manifest (used by the CI check to
 *  keep the two in sync and by operators as reference). */
export function manifestToEnvExample(): string {
  const groups: Record<string, EnvVarSpec[]> = {};
  for (const v of ENV_MANIFEST) {
    const group =
      v.requiredInProduction ? 'Required in production'
      : v.scope === 'public' ? 'Public (client-visible)'
      : v.scope === 'build' ? 'Build / deploy tooling'
      : v.scope === 'dev-tooling' ? 'Dev / demo tooling (never set in production)'
      : v.scope === 'ci' ? 'CI / tests'
      : 'Server (optional)';
    (groups[group] ??= []).push(v);
  }
  const lines: string[] = [];
  for (const [group, vars] of Object.entries(groups)) {
    lines.push(`# ── ${group} ──`);
    for (const v of vars) {
      lines.push(`# ${v.description}${v.requiredInProduction ? ' REQUIRED in production.' : ''}`);
      lines.push(`${v.name}=${v.example}`);
      lines.push('');
    }
  }
  return lines.join('\n');
}
