-- Align older tenant schemas that named the finance template default flag
-- is_default_for_kind. Renaming preserves any selected default.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'documents__document_type'
       AND column_name = 'is_default_for_kind'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'documents__document_type'
       AND column_name = 'is_default_for_finance'
  ) THEN
    ALTER TABLE documents__document_type RENAME COLUMN is_default_for_kind TO is_default_for_finance;
  END IF;
END $$;

ALTER TABLE documents__document_type
  ADD COLUMN IF NOT EXISTS is_default_for_finance BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS idx_documents__document_type_default_per_kind
  ON documents__document_type (pdf_kind) WHERE is_default_for_finance = true;
