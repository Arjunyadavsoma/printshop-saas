-- CustomerAccount: email + password sign-in (2026-12-07 account separation).
-- Google (Clerk) remains the primary customer path; this column backs the
-- SECONDARY email+password path for customers without Google. Null for
-- Google-only accounts. Independent of User.passwordHash by design —
-- the two identity tables never share or compare credentials.
ALTER TABLE "CustomerAccount" ADD COLUMN "passwordHash" TEXT;
