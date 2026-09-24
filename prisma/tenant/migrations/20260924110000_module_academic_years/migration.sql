-- A module may be valid for SEVERAL academic years (modules plugin
-- 0007_module_academic_years, feedback #417). academic_year_id stays as the
-- mirror of the set's first entry. Idempotent — re-runs on tenants the runtime
-- provisioner already migrated (prisma/README.md).
ALTER TABLE "modules__module" ADD COLUMN IF NOT EXISTS "academic_year_ids" TEXT[];

UPDATE "modules__module" SET "academic_year_ids" = ARRAY["academic_year_id"]
 WHERE "academic_year_id" IS NOT NULL AND "academic_year_ids" IS NULL;
