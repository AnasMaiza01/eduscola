-- Twin of plugins/programs 0006_code_active_unique_index. programs__program.code
-- was a plain UNIQUE(code) since 0001 — that blocks a soft-deleted program's
-- code forever, with no restore path, even after the plugin's own codeTaken()
-- check learns to ignore deleted rows. Mirrors modules' own
-- modules__module_code_active_key (20260815174229_iteam_database_parity +
-- 20260815180000_modules_code_key_cleanup) exactly, including dropping a
-- same-named standalone index some tenants may carry instead of a table
-- constraint.
ALTER TABLE "programs__program" DROP CONSTRAINT IF EXISTS "programs__program_code_key";
DROP INDEX IF EXISTS "programs__program_code_key";
CREATE UNIQUE INDEX IF NOT EXISTS "programs__program_code_active_key"
  ON "programs__program" ("code") WHERE "deleted_at" IS NULL;
