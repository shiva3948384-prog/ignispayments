-- Production additive migration for cross-chain pay-in / any-asset payout.
-- Run this in the Supabase SQL editor of the project the LIVE Worker uses.
-- It is idempotent: safe to run more than once. No drops, no data deletes.

-- Merchant 2FA columns (required by the current Prisma schema/auth queries).
ALTER TABLE "Merchant" ADD COLUMN IF NOT EXISTS "twoFactorEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Merchant" ADD COLUMN IF NOT EXISTS "twoFactorRecovery" TEXT;
ALTER TABLE "Merchant" ADD COLUMN IF NOT EXISTS "twoFactorSecret" TEXT;

-- Cross-chain pay-in fields. The accounting fields stay in USDT; payin* is the
-- buyer's original asset/amount.
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "payinAddress" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "payinAmount" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "payinCurrencyId" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "payinDecimals" INTEGER;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "payinExtraId" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "payinNetwork" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "payinSymbol" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "provider" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "providerRef" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "providerStatus" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "providerToAmount" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "quoteExpiresAt" TIMESTAMP(3);

-- Any-asset payout fields.
ALTER TABLE "Withdrawal" ADD COLUMN IF NOT EXISTS "currencyId" TEXT NOT NULL DEFAULT 'USDT.BEP20';
ALTER TABLE "Withdrawal" ADD COLUMN IF NOT EXISTS "depositTxid" TEXT;
ALTER TABLE "Withdrawal" ADD COLUMN IF NOT EXISTS "network" TEXT NOT NULL DEFAULT 'BEP20';
ALTER TABLE "Withdrawal" ADD COLUMN IF NOT EXISTS "payinAddress" TEXT;
ALTER TABLE "Withdrawal" ADD COLUMN IF NOT EXISTS "payinAmount" TEXT;
ALTER TABLE "Withdrawal" ADD COLUMN IF NOT EXISTS "provider" TEXT;
ALTER TABLE "Withdrawal" ADD COLUMN IF NOT EXISTS "providerRef" TEXT;
ALTER TABLE "Withdrawal" ADD COLUMN IF NOT EXISTS "quoteExpiresAt" TIMESTAMP(3);
ALTER TABLE "Withdrawal" ADD COLUMN IF NOT EXISTS "quotedAmount" TEXT;

CREATE INDEX IF NOT EXISTS "Payment_provider_status_idx" ON "Payment"("provider", "status");
CREATE INDEX IF NOT EXISTS "Withdrawal_providerRef_idx" ON "Withdrawal"("providerRef");
