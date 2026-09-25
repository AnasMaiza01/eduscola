-- Diploma obtained before enrolling + its year (students plugin
-- 0017_student_previous_diploma, feedback #450). Idempotent — re-runs on
-- tenants the runtime provisioner already migrated (prisma/README.md).
ALTER TABLE "students__student" ADD COLUMN IF NOT EXISTS "previous_diploma" TEXT;
ALTER TABLE "students__student" ADD COLUMN IF NOT EXISTS "previous_diploma_year" INTEGER;
