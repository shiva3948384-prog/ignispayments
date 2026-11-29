-- Merchant auto-withdraw: a USDT-BEP20 payout address + an on/off switch.
--
-- Apply with:
--   npx prisma db execute --schema prisma/schema.postgres.prisma \
--     --file prisma/manual-2026-11-28d-autowithdraw.sql
--
-- (Or paste into the Supabase SQL editor.)

ALTER TABLE "Merchant" ADD COLUMN IF NOT EXISTS "payoutAddress" TEXT;
ALTER TABLE "Merchant" ADD COLUMN IF NOT EXISTS "autoWithdraw" BOOLEAN NOT NULL DEFAULT false;

NOTIFY pgrst, 'reload schema';
