-- Twin of plugins/payments 0011_scholarship_percentage_status, 0012_receipt and
-- 0013_invoice. Written idempotently so it coexists with the runtime tenant
-- provisioner, which stands brand-new tenants up from the plugin manifests.

-- A proportional award ("50% of tuition") cannot be stored as a flat amount at
-- grant time: the fees it discounts are not all known yet, and a figure derived
-- once goes stale the moment another fee is charged. `status` suspends an award
-- without destroying the record of it.
ALTER TABLE payments__scholarship ADD COLUMN IF NOT EXISTS percentage NUMERIC;
ALTER TABLE payments__scholarship ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

-- The RECEIPT LEDGER: money actually received against a charge. Before this,
-- payments__payment.status = 'partial' recorded THAT a fee was part-settled but
-- never how much, so no report could say what the school had really collected
-- and every balance counted a 90%-settled fee as fully owed.
-- FK to the charge (a receipt without one is meaningless; charges are only ever
-- soft-deleted, so nothing legitimately orphans a receipt), but NEVER to
-- students — cross-plugin references are not FKs in this codebase.
CREATE TABLE IF NOT EXISTS payments__receipt (
  id             BIGSERIAL PRIMARY KEY,
  payment_id     BIGINT NOT NULL REFERENCES payments__payment(id) ON DELETE CASCADE,
  student_id     TEXT NOT NULL,
  amount         NUMERIC NOT NULL CHECK (amount > 0),
  received_on    DATE NOT NULL DEFAULT CURRENT_DATE,
  method         TEXT NOT NULL DEFAULT 'cash',
  reference      TEXT,
  note           TEXT,
  receipt_number TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_payments__receipt_payment ON payments__receipt (payment_id);
CREATE INDEX IF NOT EXISTS idx_payments__receipt_student ON payments__receipt (student_id);
CREATE INDEX IF NOT EXISTS idx_payments__receipt_date ON payments__receipt (received_on);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_payments__receipt_number ON payments__receipt (receipt_number);

-- Multi-line invoices. payments__payment.invoice_number numbers ONE charge and
-- can never render more than one line, so a bill listing "tuition + lab +
-- library" needs its own entity. Items are a table, not a JSONB blob, because a
-- line REFERENCES the charge it bills — that is what lets marking an invoice
-- paid settle the real charges, and inside a blob it would be unqueryable.
CREATE TABLE IF NOT EXISTS payments__invoice (
  id             BIGSERIAL PRIMARY KEY,
  student_id     TEXT NOT NULL,
  invoice_number TEXT NOT NULL,
  total          NUMERIC NOT NULL DEFAULT 0,
  issued_on      DATE NOT NULL DEFAULT CURRENT_DATE,
  due_date       DATE,
  status         TEXT NOT NULL DEFAULT 'draft',
  notes          TEXT,
  deleted_at     TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_payments__invoice_number ON payments__invoice (invoice_number);
CREATE INDEX IF NOT EXISTS idx_payments__invoice_student ON payments__invoice (student_id);

CREATE TABLE IF NOT EXISTS payments__invoice_item (
  id          BIGSERIAL PRIMARY KEY,
  invoice_id  BIGINT NOT NULL REFERENCES payments__invoice(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  amount      NUMERIC NOT NULL,
  payment_id  BIGINT REFERENCES payments__payment(id) ON DELETE SET NULL,
  position    INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_payments__invoice_item_invoice ON payments__invoice_item (invoice_id);

-- Twin of plugins/teacher-payments 0007_payment_deductions. `amount` stays the
-- GROSS figure so a payslip can show gross, deductions and net; net is derived
-- on read and never stored, so the two cannot drift apart.
ALTER TABLE teacher_payments__payment ADD COLUMN IF NOT EXISTS deductions NUMERIC NOT NULL DEFAULT 0;
