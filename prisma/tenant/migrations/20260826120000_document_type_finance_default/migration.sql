-- Twin of plugins/documents 0007_document_type_finance_default. Written
-- idempotently so it coexists with the runtime tenant provisioner.

-- Which template WINS when several active, template-bearing types share the
-- same pdf_kind on the Finances page's template picker — before this, the gap
-- was resolved by whichever type had the lowest id, with no way for an Admin
-- to choose. Scoped to pdf_kind (not one flag per tenant): a receipt template
-- and an invoice template are necessarily different files.
ALTER TABLE documents__document_type
  ADD COLUMN IF NOT EXISTS is_default_for_finance BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS idx_documents__document_type_default_per_kind
  ON documents__document_type (pdf_kind) WHERE is_default_for_finance = true;
