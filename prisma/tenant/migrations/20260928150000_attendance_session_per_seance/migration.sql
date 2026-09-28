-- Roll call per séance: a class may have one attendance session PER SÉANCE per
-- day. Idempotent (re-runs on top of an aligned schema) — mirrors the attendance
-- plugin's runtime migration 0004_session_per_seance.
ALTER TABLE "attendance__session" ADD COLUMN IF NOT EXISTS "seance_id" TEXT;
ALTER TABLE "attendance__session" DROP CONSTRAINT IF EXISTS "attendance__session_class_id_date_key";
DROP INDEX IF EXISTS "attendance__session_class_id_date_key";
CREATE UNIQUE INDEX IF NOT EXISTS "uniq_attendance__session_class_date_seance"
  ON "attendance__session" ("class_id", "date", COALESCE("seance_id", ''));
