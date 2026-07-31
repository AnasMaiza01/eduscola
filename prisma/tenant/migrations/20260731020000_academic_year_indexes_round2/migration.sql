-- Round-2 academic-year columns + indexes (the Prisma twin of the manifest
-- migrations: modules 0002, courses 0004, attendance 0002, payments 0002,
-- teacher-payments 0002).
--
-- Written with IF NOT EXISTS on purpose: the runtime provisioner applies the
-- plugin manifest migrations to tenants it creates, so these columns/indexes
-- often already exist by the time this runs. A plain CREATE INDEX/ALTER would
-- abort the migration for every such tenant.
ALTER TABLE "modules__module" ADD COLUMN IF NOT EXISTS "academic_year_id" TEXT;
CREATE INDEX IF NOT EXISTS "idx_modules__module_academic_year" ON "modules__module" ("academic_year_id");

ALTER TABLE "courses__course" ADD COLUMN IF NOT EXISTS "academic_year_id" TEXT;
CREATE INDEX IF NOT EXISTS "idx_courses__course_academic_year" ON "courses__course" ("academic_year_id");

ALTER TABLE "attendance__session" ADD COLUMN IF NOT EXISTS "academic_year_id" TEXT;
CREATE INDEX IF NOT EXISTS "idx_attendance__session_academic_year" ON "attendance__session" ("academic_year_id");

ALTER TABLE "payments__payment" ADD COLUMN IF NOT EXISTS "academic_year_id" TEXT;
CREATE INDEX IF NOT EXISTS "idx_payments__payment_academic_year" ON "payments__payment" ("academic_year_id");

-- teacher-payments stores the year id as BIGINT (the scheduling year's own type).
ALTER TABLE "teacher_payments__payment" ADD COLUMN IF NOT EXISTS "academic_year_id" BIGINT;
CREATE INDEX IF NOT EXISTS "idx_teacher_payments__payment_academic_year" ON "teacher_payments__payment" ("academic_year_id");
