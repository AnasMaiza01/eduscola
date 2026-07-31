-- The cash plugin's tables (the Prisma twin of the cash plugin's `0001_cash`
-- manifest migration).
--
-- Written with IF NOT EXISTS on purpose: the runtime provisioner applies the
-- plugin manifest migration to tenants it creates, so these tables often
-- already exist by the time this runs. A plain CREATE TABLE would abort the
-- migration for every such tenant.
CREATE TABLE IF NOT EXISTS "cash__expense" (
  "id"          BIGSERIAL PRIMARY KEY,
  "description" TEXT NOT NULL,
  "amount"      NUMERIC NOT NULL,
  "category"    TEXT NOT NULL DEFAULT 'other',
  "status"      TEXT NOT NULL DEFAULT 'pending',
  "paid_at"     TIMESTAMPTZ,
  "paid_by"     TEXT,
  "notes"       TEXT,
  "created_at"  TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "cash__transaction" (
  "id"             BIGSERIAL PRIMARY KEY,
  "type"           TEXT NOT NULL,
  "amount"         NUMERIC NOT NULL,
  "description"    TEXT NOT NULL,
  "category"       TEXT,
  "reference_type" TEXT,
  "reference_id"   TEXT,
  "balance_after"  NUMERIC NOT NULL DEFAULT 0,
  "created_at"     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "cash__installment_plan" (
  "id"                BIGSERIAL PRIMARY KEY,
  "label"             TEXT NOT NULL,
  "total_amount"      NUMERIC NOT NULL,
  "installment_count" INTEGER NOT NULL,
  "start_date"        DATE NOT NULL,
  "description"       TEXT,
  "created_at"        TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "cash__installment" (
  "id"         BIGSERIAL PRIMARY KEY,
  "plan_id"    BIGINT NOT NULL REFERENCES "cash__installment_plan"("id") ON DELETE CASCADE,
  "amount"     NUMERIC NOT NULL,
  "due_date"   DATE NOT NULL,
  "paid_at"    TIMESTAMPTZ,
  "notes"      TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "cash__installment_plan_id_idx" ON "cash__installment" ("plan_id");
