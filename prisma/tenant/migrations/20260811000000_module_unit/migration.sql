-- Unit (UE) grouping for the semester-based study plan (Academics page).
-- `unit` is a free-text label on modules__module; null = unassigned (shown in
-- the page's "Uncategorized" section). Idempotent so it coexists with the
-- runtime provisioner (CLAUDE.md / prisma/README.md convention).
--
-- Backfill: tenants migrated from iTeam link their modules to
-- modules__module_group (created by the iteam_full_fidelity migration) — reuse
-- that name so the study plan renders grouped from day one. The group table
-- does not exist on runtime-provisioned tenants, hence the guarded UPDATE.
ALTER TABLE "modules__module"
  ADD COLUMN IF NOT EXISTS "unit" text;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
     WHERE table_schema = current_schema() AND table_name = 'modules__module_group'
  ) THEN
    UPDATE "modules__module" m
       SET "unit" = g.name
      FROM "modules__module_group" g
     WHERE m."unit" IS NULL AND g.id::text = m.module_group_id;
  END IF;
END $$;
