-- Payment lifecycle extras (cancel / partially-paid redirects / refunds) and
-- two new models: Refund and PaymentLink.
--
-- Apply with:
--   npx prisma db execute --schema prisma/schema.postgres.prisma \
--     --file prisma/manual-2026-11-28-refunds-links.sql

-- ---------------------------------------------------------------------------
-- Payment: merchant redirects, description, refund ledger, cancellation
-- ---------------------------------------------------------------------------
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "description" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "cancelUrl" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "partiallyPaidUrl" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "refundedAmount" TEXT NOT NULL DEFAULT '0';
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP(3);

-- ---------------------------------------------------------------------------
-- Refund: a merchant asking to send USDT back to a buyer
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "Refund" (
  "id"          TEXT NOT NULL,
  "merchantId"  TEXT NOT NULL,
  "paymentId"   TEXT NOT NULL,
  "amount"      TEXT NOT NULL,
  "address"     TEXT NOT NULL,
  "status"      TEXT NOT NULL DEFAULT 'pending',
  "txid"        TEXT,
  "reason"      TEXT,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMP(3),
  CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Refund_merchantId_createdAt_idx"
  ON "Refund" ("merchantId", "createdAt");
CREATE INDEX IF NOT EXISTS "Refund_paymentId_idx" ON "Refund" ("paymentId");
CREATE INDEX IF NOT EXISTS "Refund_status_idx" ON "Refund" ("status");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Refund_merchantId_fkey') THEN
    ALTER TABLE "Refund"
      ADD CONSTRAINT "Refund_merchantId_fkey" FOREIGN KEY ("merchantId")
      REFERENCES "Merchant" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Refund_paymentId_fkey') THEN
    ALTER TABLE "Refund"
      ADD CONSTRAINT "Refund_paymentId_fkey" FOREIGN KEY ("paymentId")
      REFERENCES "Payment" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- PaymentLink: reusable hosted payment link
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "PaymentLink" (
  "id"          TEXT NOT NULL,
  "merchantId"  TEXT NOT NULL,
  "amount"      TEXT NOT NULL,
  "title"       TEXT,
  "description" TEXT,
  "currency"    TEXT,
  "successUrl"  TEXT,
  "cancelUrl"   TEXT,
  "callbackUrl" TEXT,
  "active"      BOOLEAN NOT NULL DEFAULT true,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentLink_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "PaymentLink_merchantId_createdAt_idx"
  ON "PaymentLink" ("merchantId", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaymentLink_merchantId_fkey') THEN
    ALTER TABLE "PaymentLink"
      ADD CONSTRAINT "PaymentLink_merchantId_fkey" FOREIGN KEY ("merchantId")
      REFERENCES "Merchant" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Make PostgREST pick up the new columns/tables immediately.
NOTIFY pgrst, 'reload schema';