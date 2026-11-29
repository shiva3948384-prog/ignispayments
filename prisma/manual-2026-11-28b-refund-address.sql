-- Optional buyer-supplied USDT-BEP20 refund address.
--
-- Apply with:
--   npx prisma db execute --schema prisma/schema.postgres.prisma \
--     --file prisma/manual-2026-11-28b-refund-address.sql
--
-- (Or paste into the Supabase SQL editor.)

ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "refundAddress" TEXT;

-- Make PostgREST pick up the new column immediately.
NOTIFY pgrst, 'reload schema';