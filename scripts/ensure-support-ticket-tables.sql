-- Ensure the SupportTicket table exists (P0 support system).
--
-- Same rationale as ensure-customer-tables.sql: `prisma db push` can refuse
-- on the production database because of unrelated schema drift, so the new
-- table is created idempotently here. The SQL mirrors the SupportTicket
-- model in prisma/schema.prisma exactly.
--
-- Run by scripts/vercel-build.sh via scripts/run-sql-file.mjs (fail-closed).

CREATE TABLE IF NOT EXISTS "SupportTicket" (
  "id" TEXT NOT NULL,
  "ticketRef" TEXT NOT NULL,
  "accessToken" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "phone" TEXT,
  "category" TEXT NOT NULL,
  "orderRef" TEXT,
  "subject" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'open',
  "internalNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "resolvedAt" TIMESTAMP(3),

  CONSTRAINT "SupportTicket_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SupportTicket_ticketRef_key" ON "SupportTicket" ("ticketRef");
CREATE INDEX IF NOT EXISTS "SupportTicket_status_createdAt_idx" ON "SupportTicket" ("status", "createdAt");
CREATE INDEX IF NOT EXISTS "SupportTicket_email_createdAt_idx" ON "SupportTicket" ("email", "createdAt");
