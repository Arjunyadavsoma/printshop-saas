-- RefreshToken: durable, serverless-shared rotation state for single-use
-- refresh tokens (jwt jti). Production runs on Vercel with
-- CACHE_PROVIDER=memory, so the previous cache-based replay guard was
-- per-instance: /auth/refresh landed on a different lambda than the login
-- that issued the jti and rejected perfectly valid tokens ("invalid,
-- expired, or already used"). Rotation state now lives in PostgreSQL.
--
-- Additive only: brand-new table, no FK, no existing table touched.
CREATE TABLE "RefreshToken" (
    "jti" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefreshToken_pkey" PRIMARY KEY ("jti")
);

-- Daily cleanup-cron sweep (expired rows) + rotation lookups by jti (PK).
CREATE INDEX "RefreshToken_expiresAt_idx" ON "RefreshToken"("expiresAt");
