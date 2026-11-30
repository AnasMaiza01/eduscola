-- Internship type study path (plugin migration 0025_type_study_path, 2026-11-30).
-- Which cycle (programme level) and year of study a type opens to, and when it usually takes
-- place. Nullable: a type without a year stays open to every student, as before. Idempotent:
-- the plugin's runtime migration adds the same columns.
ALTER TABLE internships__type
  ADD COLUMN IF NOT EXISTS cycle      TEXT,
  ADD COLUMN IF NOT EXISTS study_year INTEGER,
  ADD COLUMN IF NOT EXISTS period     TEXT;
