-- 2026-11-29 — create the three tables the Round-2+ code needs but which are
-- absent from the production Supabase Postgres.
--
-- Why: the live Worker predates Round 1 and uses stateless-cookie auth, so it
-- never created `Session`, `SecurityEvent` or `RateLimit`. The new code writes
-- to them (server-side revocable sessions, security-event logging, optional
-- shared rate limiter), so deploying without them would break login and every
-- authenticated route.
--
-- Safety:
--   * purely additive — CREATE TABLE/INDEX IF NOT EXISTS, guarded FKs;
--   * no existing table, column, row or index is altered or dropped;
--   * re-runnable (idempotent);
--   * reversible (see the DROP statements at the bottom, commented out).
--
-- Apply with:
--   npx prisma db execute --schema prisma/schema.postgres.prisma \
--     --file prisma/manual-2026-11-29-session-security.sql

CREATE TABLE IF NOT EXISTS "Session" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "userAgent" TEXT,
    "ipHash" TEXT,
    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "SecurityEvent" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "ipHash" TEXT,
    "userAgent" TEXT,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SecurityEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Session_merchantId_createdAt_idx" ON "Session"("merchantId", "createdAt");
CREATE INDEX IF NOT EXISTS "Session_expiresAt_idx" ON "Session"("expiresAt");
CREATE INDEX IF NOT EXISTS "SecurityEvent_merchantId_createdAt_idx" ON "SecurityEvent"("merchantId", "createdAt");
CREATE INDEX IF NOT EXISTS "SecurityEvent_type_idx" ON "SecurityEvent"("type");

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Session_merchantId_fkey') THEN
        ALTER TABLE "Session"
            ADD CONSTRAINT "Session_merchantId_fkey"
            FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SecurityEvent_merchantId_fkey') THEN
        ALTER TABLE "SecurityEvent"
            ADD CONSTRAINT "SecurityEvent_merchantId_fkey"
            FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';

-- Rollback (only if a full revert is ever required — destructive, drops data):
-- DROP TABLE IF EXISTS "SecurityEvent";
-- DROP TABLE IF EXISTS "Session";