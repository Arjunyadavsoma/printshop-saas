-- FCM push tokens for the mobile apps (app-release program, Task 2-b).
--
-- POST /api/v1/devices/push-token upserts one row per FCM registration
-- token, called by both Android apps (consumer + shopkeeper) whenever the
-- FCM SDK mints or rotates a token, so the backend can fan out push
-- notifications to the right installs later.
--
-- Deliberately NO foreign keys: the same table serves BOTH identity
-- systems. A customer JWT records userId = "CustomerAccount"."id",
-- shopId NULL, role 'customer'; a shop-side JWT records
-- userId = "User"."id", shopId = "Shop"."id", role 'owner'|'staff'|'admin'.
-- An FK to either table would make the other identity impossible to record
-- (customers and shop-side users live in separate tables by design — see
-- the CustomerAccount migration note).
--
-- The UNIQUE index on token IS the upsert key: re-registration of the same
-- token (app update, re-login, role switch on the same install) updates
-- appVersion/userId/shopId/role/lastSeenAt in place instead of duplicating.
-- lastSeenAt doubles as the registration heartbeat for a future
-- stale-token sweep — FCM rotates tokens and an install that has not
-- re-registered within the rotation window is gone.
--
-- Additive only (CREATE TABLE + indexes): no ALTER on existing tables, no
-- data migration, no destructive operations. Fresh installs get the table
-- from the migration chain; production applies DDL surgically (see
-- scripts/ensure-*.sql + docs/DATABASE_MIGRATION_AUDIT.md) the same way the
-- CustomerAccount / SupportTicket tables were applied before their
-- migrations landed.

-- CreateTable: PushToken
CREATE TABLE "PushToken" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "app" TEXT NOT NULL,
    "appVersion" TEXT,
    "deviceName" TEXT,
    "userId" TEXT,
    "shopId" TEXT,
    "role" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PushToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex: PushToken
CREATE UNIQUE INDEX "PushToken_token_key" ON "PushToken"("token");
CREATE INDEX "PushToken_shopId_idx" ON "PushToken"("shopId");
CREATE INDEX "PushToken_userId_idx" ON "PushToken"("userId");
