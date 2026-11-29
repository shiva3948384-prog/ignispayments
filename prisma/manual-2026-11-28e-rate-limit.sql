-- Distributed rate limiting: shared fixed-window counter.
--
-- The `RateLimit` table is part of the Prisma schema (created by db push /
-- the versioned baseline). This file adds the atomic `rate_limit_hit` RPC the
-- application calls when `RATE_LIMIT_STORE=db`. Keeping the function as manual
-- SQL means it is only installed on purpose and never silently by a schema push.
--
-- Apply with:
--   npx prisma db execute --schema prisma/schema.postgres.prisma \
--     --file prisma/manual-2026-11-28e-rate-limit.sql
--
-- (Or paste into the Supabase SQL editor.) Safe to run more than once: the
-- table uses IF NOT EXISTS and the function is CREATE OR REPLACE.
--
-- Callers pass an ISO timestamp for `p_now` (see src/lib/ratelimit-store.ts),
-- so the function compares windows against application time, not the database
-- clock; count/resetAt are returned as text/number and coerced in TypeScript.

CREATE TABLE IF NOT EXISTS "RateLimit" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "resetAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RateLimit_pkey" PRIMARY KEY ("key")
);

CREATE OR REPLACE FUNCTION rate_limit_hit(
    p_key text,
    p_window_ms integer,
    p_now timestamptz
)
RETURNS TABLE ("count" integer, reset_at timestamptz)
LANGUAGE plpgsql AS $$
DECLARE
    v_count integer;
    v_reset timestamptz;
BEGIN
    INSERT INTO "RateLimit" ("key", "count", "resetAt")
    VALUES (p_key, 1, p_now + make_interval(secs => (p_window_ms / 1000.0)::double precision))
    ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE
            WHEN "RateLimit"."resetAt" <= p_now THEN 1
            ELSE "RateLimit"."count" + 1
        END,
        "resetAt" = CASE
            WHEN "RateLimit"."resetAt" <= p_now
                THEN p_now + make_interval(secs => (p_window_ms / 1000.0)::double precision)
            ELSE "RateLimit"."resetAt"
        END
    RETURNING "RateLimit"."count", "RateLimit"."resetAt"
    INTO v_count, v_reset;

    RETURN QUERY SELECT v_count, v_reset;
END;
$$;

NOTIFY pgrst, 'reload schema';
