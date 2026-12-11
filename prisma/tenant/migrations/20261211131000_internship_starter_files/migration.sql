-- Feedback #736: documents the office offers students at the start of an internship.
-- Shared, school-wide, no FK. New name (internships__document was dropped on 2026-11-30).
-- Mirrors the internships plugin migration v3_0004_starter_files. Idempotent.

CREATE TABLE IF NOT EXISTS internships__starter_file (
  id          BIGSERIAL PRIMARY KEY,
  title       TEXT NOT NULL,
  filename    TEXT NOT NULL,
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL DEFAULT 0,
  data        BYTEA NOT NULL,
  uploaded_by TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
