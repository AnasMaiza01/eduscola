-- Deliberation PV workflow (Evaluations module): a full
-- draft→submitted→reviewed→validated→published status layered on the
-- pre-existing pv_validated boolean, which stays for back-compat. Idempotent
-- per CLAUDE.md / prisma/README.md — mirrors the deliberation plugin's own
-- runtime migration 0002_pv_status (same column, guarded).
ALTER TABLE "deliberation__deliberation" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'draft';

UPDATE "deliberation__deliberation" SET "status" = 'validated' WHERE "pv_validated" = true AND "status" = 'draft';
