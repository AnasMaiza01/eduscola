-- A class is a GROUP following a programme, scoped by academic YEAR; its
-- subjects (each with its own teacher) live in classes__class_course_teacher,
-- and each (class, course) has its own uploaded files.
--   classes   0008_class_academic_year
--   materials 0002_material_class
--
-- Idempotent, because it re-runs on top of tenants the runtime provisioner has
-- already brought up to date — see prisma/README.md.
--
-- ADD-only on purpose: classes__class.course_id/teacher_id/start_date/end_date
-- stay NOT NULL (they are filled as a mirror of the first assigned subject and
-- from the chosen year's own dates). Relaxing them would emit
-- `ALTER TABLE … DROP NOT NULL` into a later align diff, which
-- scripts/prisma-migrate-tenants.sh refuses outright.
ALTER TABLE "classes__class"
  ADD COLUMN IF NOT EXISTS "program_id"       TEXT,
  ADD COLUMN IF NOT EXISTS "level"            TEXT,
  ADD COLUMN IF NOT EXISTS "academic_year_id" TEXT;

CREATE INDEX IF NOT EXISTS "idx_classes__class_academic_year"
  ON "classes__class" ("academic_year_id");

ALTER TABLE "materials__material"
  ADD COLUMN IF NOT EXISTS "class_id" TEXT;

CREATE INDEX IF NOT EXISTS "materials__material_class_idx"
  ON "materials__material" ("class_id", "course_id", "created_at" DESC);
