ALTER TABLE documents__document_request
  ADD COLUMN IF NOT EXISTS edited_document_filename TEXT,
  ADD COLUMN IF NOT EXISTS edited_document_mime_type TEXT,
  ADD COLUMN IF NOT EXISTS edited_document_size_bytes INTEGER,
  ADD COLUMN IF NOT EXISTS edited_document_data BYTEA;
