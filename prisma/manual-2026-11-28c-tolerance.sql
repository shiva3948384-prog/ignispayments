-- Per-merchant underpayment tolerance + the per-payment coin snapshot of it.
--
-- Apply with:
--   npx prisma db execute --schema prisma/schema.postgres.prisma \
--     --file prisma/manual-2026-11-28c-tolerance.sql
--
-- (Or paste into the Supabase SQL editor.)

-- Merchant: tolerance in USD (18 dp string, "0" = exact amount required).
ALTER TABLE "Merchant" ADD COLUMN IF NOT EXISTS "toleranceUsd" TEXT NOT NULL DEFAULT '0';

-- Payment: the same tolerance converted to the buyer's coin at creation.
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "toleranceAmount" TEXT NOT NULL DEFAULT '0';

-- Make PostgREST pick up the new columns immediately.
NOTIFY pgrst, 'reload schema';
