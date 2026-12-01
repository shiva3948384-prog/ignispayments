-- =============================================================================
-- ROUND 3 AUDIT-ONLY SCHEMA — persistent financial reference (disposable DB).
-- =============================================================================
-- Applied ONLY by scripts/audit/postgres-round3.ts to a throw-away
-- embedded PostgreSQL cluster. This file is NOT a Prisma migration and is NOT
-- applied to production. The live Prisma schema is untouched.
--
-- Everything is integer minor units: NUMERIC(38,0), never float. The account
-- chart is seeded by the harness from src/lib/audit/persistent/accounts.ts.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS audit;
SET search_path TO audit, public;

-- ---------------------------------------------------------------------------
-- Chart of accounts
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit.audit_account (
  code          TEXT PRIMARY KEY,
  category      TEXT NOT NULL,
  normal_side   TEXT NOT NULL CHECK (normal_side IN ('debit', 'credit')),
  merchant_owned BOOLEAN NOT NULL DEFAULT false,
  revenue       BOOLEAN NOT NULL DEFAULT false,
  expense       BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS audit_account_category_code
  ON audit.audit_account (category, code);

-- ---------------------------------------------------------------------------
-- Journal: immutable, idempotent, balanced per entry
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit.audit_journal_entry (
  id              BIGSERIAL PRIMARY KEY,
  idempotency_key TEXT NOT NULL,
  event_type      TEXT NOT NULL,
  merchant_id     TEXT REFERENCES public."Merchant"(id) ON DELETE RESTRICT,
  reference       TEXT,
  currency        TEXT NOT NULL CHECK (length(currency) > 0),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT audit_journal_entry_idempotency_unique UNIQUE (idempotency_key)
);

CREATE INDEX IF NOT EXISTS audit_journal_entry_merchant_time
  ON audit.audit_journal_entry (merchant_id, created_at);

CREATE TABLE IF NOT EXISTS audit.audit_journal_line (
  id            BIGSERIAL PRIMARY KEY,
  entry_id      BIGINT NOT NULL REFERENCES audit.audit_journal_entry(id) ON DELETE RESTRICT,
  account_code  TEXT NOT NULL REFERENCES audit.audit_account(code) ON DELETE RESTRICT,
  merchant_id   TEXT,
  debit_minor   NUMERIC(38,0) NOT NULL DEFAULT 0 CHECK (debit_minor >= 0),
  credit_minor  NUMERIC(38,0) NOT NULL DEFAULT 0 CHECK (credit_minor >= 0),
  CONSTRAINT audit_journal_line_one_side
    CHECK ((debit_minor > 0 AND credit_minor = 0) OR (credit_minor > 0 AND debit_minor = 0))
);

CREATE INDEX IF NOT EXISTS audit_journal_line_entry
  ON audit.audit_journal_line (entry_id);
CREATE INDEX IF NOT EXISTS audit_journal_line_account
  ON audit.audit_journal_line (account_code);
CREATE INDEX IF NOT EXISTS audit_journal_line_merchant
  ON audit.audit_journal_line (merchant_id);

-- Reject any mutation of posted history (auditability).
CREATE OR REPLACE FUNCTION audit.reject_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'AUDIT_HISTORY_IMMUTABLE:%', TG_TABLE_NAME
    USING ERRCODE = '23514';
END $$;

DROP TRIGGER IF EXISTS audit_journal_entry_immutable ON audit.audit_journal_entry;
CREATE TRIGGER audit_journal_entry_immutable
  BEFORE UPDATE OR DELETE ON audit.audit_journal_entry
  FOR EACH ROW EXECUTE FUNCTION audit.reject_mutation();

DROP TRIGGER IF EXISTS audit_journal_line_immutable ON audit.audit_journal_line;
CREATE TRIGGER audit_journal_line_immutable
  BEFORE UPDATE OR DELETE ON audit.audit_journal_line
  FOR EACH ROW EXECUTE FUNCTION audit.reject_mutation();

-- Deferred constraint trigger: the whole entry must balance at COMMIT.
CREATE OR REPLACE FUNCTION audit.assert_entry_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  total_debit  NUMERIC(38,0);
  total_credit NUMERIC(38,0);
BEGIN
  SELECT COALESCE(SUM(debit_minor), 0), COALESCE(SUM(credit_minor), 0)
    INTO total_debit, total_credit
    FROM audit.audit_journal_line
   WHERE entry_id = NEW.entry_id;
  IF total_debit <> total_credit THEN
    RAISE EXCEPTION 'UNBALANCED_ENTRY:% debit=% credit=%',
      NEW.entry_id, total_debit, total_credit
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS audit_entry_balanced ON audit.audit_journal_line;
CREATE CONSTRAINT TRIGGER audit_entry_balanced
  AFTER INSERT ON audit.audit_journal_line
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION audit.assert_entry_balanced();

-- ---------------------------------------------------------------------------
-- Merchant balances (mirror of the liability journal; non-negative)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit.audit_balance (
  merchant_id    TEXT NOT NULL REFERENCES public."Merchant"(id) ON DELETE RESTRICT,
  currency       TEXT NOT NULL,
  available_minor NUMERIC(38,0) NOT NULL DEFAULT 0 CHECK (available_minor >= 0),
  reserved_minor  NUMERIC(38,0) NOT NULL DEFAULT 0 CHECK (reserved_minor >= 0),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, currency)
);

-- ---------------------------------------------------------------------------
-- Withdrawals (F-06)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit.audit_withdrawal (
  id              TEXT PRIMARY KEY,
  merchant_id     TEXT NOT NULL REFERENCES public."Merchant"(id) ON DELETE RESTRICT,
  currency        TEXT NOT NULL DEFAULT 'USDT',
  amount_minor    NUMERIC(38,0) NOT NULL CHECK (amount_minor > 0),
  status          TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','processing','confirming','paid','failed','uncertain')),
  idempotency_key TEXT NOT NULL,
  provider_ref    TEXT,
  tx_hash         TEXT,
  attempts        INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  lease_until     TIMESTAMPTZ,
  uncertainty_reason TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT audit_withdrawal_idempotency_unique UNIQUE (idempotency_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS audit_withdrawal_tx_hash_unique
  ON audit.audit_withdrawal (tx_hash) WHERE tx_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS audit_withdrawal_claim
  ON audit.audit_withdrawal (status, lease_until);

-- ---------------------------------------------------------------------------
-- Refunds (F-09)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit.audit_refundable (
  payment_id     TEXT PRIMARY KEY REFERENCES public."Payment"(id) ON DELETE RESTRICT,
  merchant_id    TEXT NOT NULL REFERENCES public."Merchant"(id) ON DELETE RESTRICT,
  currency       TEXT NOT NULL,
  captured_minor NUMERIC(38,0) NOT NULL CHECK (captured_minor >= 0),
  refunded_minor NUMERIC(38,0) NOT NULL DEFAULT 0
                 CHECK (refunded_minor >= 0 AND refunded_minor <= captured_minor)
);

CREATE TABLE IF NOT EXISTS audit.audit_refund (
  id              TEXT PRIMARY KEY,
  payment_id      TEXT NOT NULL REFERENCES audit.audit_refundable(payment_id) ON DELETE RESTRICT,
  merchant_id     TEXT NOT NULL REFERENCES public."Merchant"(id) ON DELETE RESTRICT,
  currency        TEXT NOT NULL,
  amount_minor    NUMERIC(38,0) NOT NULL CHECK (amount_minor > 0),
  status          TEXT NOT NULL DEFAULT 'reserved'
                  CHECK (status IN ('reserved','processing','paid','failed','uncertain')),
  idempotency_key TEXT NOT NULL,
  tx_hash         TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT audit_refund_idempotency_unique UNIQUE (idempotency_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS audit_refund_tx_hash_unique
  ON audit.audit_refund (tx_hash) WHERE tx_hash IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Automatic payouts (F-07)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit.audit_auto_payout_run (
  id              TEXT PRIMARY KEY,
  merchant_id     TEXT NOT NULL REFERENCES public."Merchant"(id) ON DELETE RESTRICT,
  run_day         DATE NOT NULL,
  currency        TEXT NOT NULL,
  amount_minor    NUMERIC(38,0) NOT NULL CHECK (amount_minor > 0),
  idempotency_key TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT audit_auto_payout_idempotency_unique UNIQUE (idempotency_key)
);

-- ---------------------------------------------------------------------------
-- Mass payouts (F-19 / NEW-01)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit.audit_payout_batch (
  id                  TEXT PRIMARY KEY,
  merchant_id         TEXT NOT NULL REFERENCES public."Merchant"(id) ON DELETE RESTRICT,
  status              TEXT NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending','processing','completed','partially_completed','failed','rejected','uncertain')),
  funding_currency    TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  idempotency_key     TEXT NOT NULL,
  recipient_count     INTEGER NOT NULL CHECK (recipient_count BETWEEN 1 AND 500),
  principal_minor     NUMERIC(38,0) NOT NULL CHECK (principal_minor >= 0),
  fee_flat_minor      NUMERIC(38,0) NOT NULL CHECK (fee_flat_minor >= 0),
  fee_gas_minor       NUMERIC(38,0) NOT NULL CHECK (fee_gas_minor >= 0),
  fee_swap_minor      NUMERIC(38,0) NOT NULL CHECK (fee_swap_minor >= 0),
  fee_liquidity_minor NUMERIC(38,0) NOT NULL CHECK (fee_liquidity_minor >= 0),
  total_debit_minor   NUMERIC(38,0) NOT NULL CHECK (total_debit_minor >= 0),
  fee_snapshot        JSONB NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT audit_payout_batch_idempotency_unique UNIQUE (idempotency_key)
);

CREATE TABLE IF NOT EXISTS audit.audit_payout_item (
  batch_id     TEXT NOT NULL REFERENCES audit.audit_payout_batch(id) ON DELETE CASCADE,
  idx          INTEGER NOT NULL CHECK (idx >= 0),
  recipient    TEXT NOT NULL,
  currency     TEXT NOT NULL,
  network      TEXT NOT NULL,
  amount_minor NUMERIC(38,0) NOT NULL CHECK (amount_minor > 0),
  status       TEXT NOT NULL DEFAULT 'queued'
               CHECK (status IN ('queued','processing','confirming','completed','failed','uncertain')),
  provider_ref TEXT,
  tx_hash      TEXT,
  error        TEXT,
  PRIMARY KEY (batch_id, idx)
);

CREATE UNIQUE INDEX IF NOT EXISTS audit_payout_item_tx_hash_unique
  ON audit.audit_payout_item (batch_id, tx_hash) WHERE tx_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS audit.audit_payout_job (
  job_id    TEXT PRIMARY KEY,
  batch_id  TEXT NOT NULL REFERENCES audit.audit_payout_batch(id) ON DELETE CASCADE,
  item_idx  INTEGER NOT NULL,
  status    TEXT NOT NULL DEFAULT 'enqueued'
            CHECK (status IN ('enqueued','removed','orphan')),
  attempts  INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  lease_until TIMESTAMPTZ,
  FOREIGN KEY (batch_id, item_idx) REFERENCES audit.audit_payout_item(batch_id, idx) ON DELETE CASCADE,
  CONSTRAINT audit_payout_job_unique_item UNIQUE (batch_id, item_idx)
);

-- ---------------------------------------------------------------------------
-- Webhook replay protection (NEW-02)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit.audit_webhook_event (
  id            BIGSERIAL PRIMARY KEY,
  merchant_id   TEXT NOT NULL REFERENCES public."Merchant"(id) ON DELETE RESTRICT,
  event_id      TEXT NOT NULL,
  event_type    TEXT NOT NULL,
  signature_ts  BIGINT NOT NULL,
  payload_sha256 TEXT NOT NULL CHECK (length(payload_sha256) = 64),
  status        TEXT NOT NULL
                CHECK (status IN ('accepted','duplicate','stale','future','invalid_signature','forbidden')),
  received_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT audit_webhook_event_unique UNIQUE (merchant_id, event_id)
);

-- ---------------------------------------------------------------------------
-- Provider operations / uncertainty reconciliation
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit.audit_provider_op (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL CHECK (kind IN ('WITHDRAWAL','REFUND','EXCHANGE','PAYOUT')),
  idempotency_key TEXT NOT NULL,
  state           TEXT NOT NULL DEFAULT 'pending'
                  CHECK (state IN ('pending','accepted','completed','failed','uncertain')),
  provider_ref    TEXT,
  tx_hash         TEXT,
  uncertainty_reason TEXT,
  attempts        INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT audit_provider_op_idempotency_unique UNIQUE (idempotency_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS audit_provider_op_tx_hash_unique
  ON audit.audit_provider_op (tx_hash) WHERE tx_hash IS NOT NULL;

-- ---------------------------------------------------------------------------
-- F-08: operator-profit forwarding. The surplus must be decremented atomically
-- (compare-and-set) so two concurrent forwards can never send the same profit.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit.audit_operator_float (
  id           TEXT PRIMARY KEY,
  profit_minor NUMERIC(38,0) NOT NULL DEFAULT 0 CHECK (profit_minor >= 0),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit.audit_operator_forward (
  id              TEXT PRIMARY KEY,
  amount_minor    NUMERIC(38,0) NOT NULL CHECK (amount_minor > 0),
  idempotency_key TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT audit_operator_forward_idempotency_unique UNIQUE (idempotency_key)
);