-- Subscription catalogue (Phase E) + drop of the orphaned legacy
-- "Subscription" table.
--
-- Additive tables (docs/ecosystem/07-DATABASE-API-DESIGN.md §2, catalogue
-- portion only — billing models are Phase G):
--
--   Plan        — sellable plan identity + the DRAFT working copy of the
--                 entitlements map (features + quotas as JSON TEXT).
--   PlanVersion — immutable published commercial terms. publishedAt IS NULL
--                 marks a DRAFT STAGING row (created lazily to hold the
--                 working price set); a non-null publishedAt freezes the row
--                 forever — the repository layer exposes no update path for
--                 published versions (immutability contract, roadmap Phase E:
--                 "version immutability enforced in repo layer").
--   PlanPrice   — the versioned price book (integer paise; regionCode NULL =
--                 default/all regions; Phase F extends promotions on top).
--
-- UNIQUE("planId", "version") is the version-bump replay guard: publishing
-- computes max(version)+1 per plan inside the publish transaction, and the
-- constraint backstops any concurrent publish race.
--
-- DropTable "Subscription": the legacy model had ZERO call sites — verified
-- in the Stage-1 audit (docs/ecosystem/01-CURRENT-SYSTEM-AUDIT.md §9) and
-- re-verified before this migration across src/, prisma/ and scripts/
-- (no route, service, seed or script ever read or wrote prisma.subscription;
-- the only DDL references were this schema, the historical migrations that
-- created it, and the dev-only setup-database bootstrap SQL, updated in the
-- same change). Production never wrote a row through any code path, so the
-- drop is deferred-safe: nothing references the table and no data migration
-- is required. Its Phase-G successor (ShopSubscription, wired to live
-- billing) will be created by that phase's migration.

-- CreateTable
CREATE TABLE "Plan" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "entitlementsJson" TEXT NOT NULL DEFAULT '{}',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Plan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanVersion" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "entitlementsJson" TEXT NOT NULL DEFAULT '{}',
    "publishedAt" TIMESTAMP(3),
    "publishedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlanVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanPrice" (
    "id" TEXT NOT NULL,
    "planVersionId" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "billingPeriod" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "saleAmountPaise" INTEGER,
    "regionCode" TEXT,
    "effectiveFrom" TIMESTAMP(3),
    "effectiveTo" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlanPrice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Plan_key_key" ON "Plan"("key");

-- CreateIndex
CREATE INDEX "Plan_status_sortOrder_idx" ON "Plan"("status", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "PlanVersion_planId_version_key" ON "PlanVersion"("planId", "version");

-- CreateIndex
CREATE INDEX "PlanVersion_planId_version_idx" ON "PlanVersion"("planId", "version");

-- CreateIndex
CREATE INDEX "PlanPrice_planVersionId_billingPeriod_idx" ON "PlanPrice"("planVersionId", "billingPeriod");

-- AddForeignKey
ALTER TABLE "PlanVersion" ADD CONSTRAINT "PlanVersion_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanPrice" ADD CONSTRAINT "PlanPrice_planVersionId_fkey" FOREIGN KEY ("planVersionId") REFERENCES "PlanVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- DropTable (orphaned legacy — zero call sites, never written; see header)
DROP TABLE "Subscription";
