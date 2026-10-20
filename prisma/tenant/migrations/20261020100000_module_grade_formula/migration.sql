-- Feedback #543: a subject's own grade formula; NULL = its filière's.
-- Idempotent — mirrors the modules plugin's runtime migration 0008_module_grade_formula.
ALTER TABLE "modules__module" ADD COLUMN IF NOT EXISTS "grade_formula" TEXT;
