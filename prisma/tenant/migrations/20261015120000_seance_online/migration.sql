-- An online (Teams) séance sits in no room. Idempotent — mirrors the planning
-- plugin's runtime migration 0003_seance_online.
ALTER TABLE "planning__seance" ADD COLUMN IF NOT EXISTS "is_online" BOOLEAN NOT NULL DEFAULT false;
