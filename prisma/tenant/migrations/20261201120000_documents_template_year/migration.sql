-- Feedback #694: a generated-PDF template may belong to ONE academic year; a year without its
-- own falls back to the school-wide row in documents__generated_template. Shared by every year
-- (packages/contracts/src/table-placement.ts), keyed by the year id, no FK.
-- Mirrors the documents plugin migration 0016_generated_template_year. Idempotent.

CREATE TABLE IF NOT EXISTS documents__generated_template_year (
  kind              TEXT NOT NULL,
  academic_year_id  TEXT NOT NULL,
  original_name     TEXT NOT NULL,
  mime_type         TEXT,
  size_bytes        INTEGER NOT NULL,
  data              BYTEA NOT NULL,
  placeholders      JSONB NOT NULL DEFAULT '[]'::jsonb,
  uploaded_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT documents__generated_template_year_pkey PRIMARY KEY (kind, academic_year_id)
);
