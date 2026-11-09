ALTER TABLE documents__document_type
  ADD COLUMN IF NOT EXISTS editor_template JSONB;
