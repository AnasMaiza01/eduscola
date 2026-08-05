-- Academic hierarchy management (Phase 3): adds module tutorial hours + a
-- prerequisites list. Idempotent so it coexists with the runtime provisioner
-- and can be replayed safely (CLAUDE.md / prisma/README.md convention).
ALTER TABLE "modules__module"
  ADD COLUMN IF NOT EXISTS "heures_td"      numeric,
  ADD COLUMN IF NOT EXISTS "prerequisites"  text;
