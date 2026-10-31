-- Prisma twin of plugins/documents 0008_generated_document_templates.
-- Runtime provisioning applies this table to each tenant schema.
CREATE TABLE IF NOT EXISTS documents__generated_template (
  kind          TEXT PRIMARY KEY,
  original_name  TEXT NOT NULL,
  mime_type      TEXT,
  size_bytes     INTEGER NOT NULL,
  data           BYTEA NOT NULL,
  placeholders   JSONB NOT NULL DEFAULT '[]'::jsonb,
  uploaded_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
