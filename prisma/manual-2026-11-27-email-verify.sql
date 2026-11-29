-- Email verification for merchants (Brevo).
ALTER TABLE "Merchant" ADD COLUMN IF NOT EXISTS "emailVerified" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Merchant" ADD COLUMN IF NOT EXISTS "verifyTokenHash" TEXT;
ALTER TABLE "Merchant" ADD COLUMN IF NOT EXISTS "verifyTokenExpiresAt" TIMESTAMP(3);

-- Pre-verify every account that existed before this feature so nobody is locked
-- out. New signups after this migration start unverified.
UPDATE "Merchant" SET "emailVerified" = true WHERE "emailVerified" = false;