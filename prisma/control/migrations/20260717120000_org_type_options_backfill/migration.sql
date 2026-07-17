-- Org type: widen the allowed set and back-fill existing tenants — additive.
--
-- Written idempotently: the runtime provisioner (control-plane migration
-- 0021_org_type_options_backfill) may have already applied the same SQL at boot,
-- and `prisma migrate deploy` must land on the identical result.
--
-- The CHECK constraint is dropped-then-readded so re-running yields the same
-- definition. The five original values keep working; institute, college,
-- language_school, online_academy and research_center are added.
--
-- The back-fill only touches NULL/empty rows — it never overwrites a type a
-- tenant already chose. 'university' is the agreed default for pre-existing
-- tenants, which had NULL because org_type did not exist when they signed up.
ALTER TABLE "tenants" DROP CONSTRAINT IF EXISTS "tenants_org_type_chk";
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_org_type_chk"
  CHECK ("org_type" IS NULL OR "org_type" IN (
    'university','faculty','school','training_center',
    'institute','college','language_school','online_academy','research_center',
    'other'));
UPDATE "tenants" SET "org_type" = 'university'
  WHERE "org_type" IS NULL OR "org_type" = '';
