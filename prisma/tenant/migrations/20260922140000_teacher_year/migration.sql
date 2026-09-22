-- Teachers per academic year, as MEMBERSHIP (teachers plugin 0003_teacher_year).
-- A teacher's id stays stable across years; this table says which years they
-- are on file for. Backfill: every existing teacher into the active year and
-- every earlier one; a later, already-created year stays empty (carry-over
-- fills it). Idempotent — re-runs on tenants the runtime provisioner already
-- migrated (prisma/README.md), and the backfill only fires on an empty table.
CREATE TABLE IF NOT EXISTS "teachers__teacher_year" (
  "teacher_id"       BIGINT NOT NULL,
  "academic_year_id" TEXT NOT NULL,
  "created_at"       TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "teachers__teacher_year_pkey" PRIMARY KEY ("teacher_id", "academic_year_id")
);

CREATE INDEX IF NOT EXISTS "idx_teachers__teacher_year_year" ON "teachers__teacher_year"("academic_year_id");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'teachers__teacher_year_teacher_id_fkey') THEN
    ALTER TABLE "teachers__teacher_year"
      ADD CONSTRAINT "teachers__teacher_year_teacher_id_fkey"
      FOREIGN KEY ("teacher_id") REFERENCES "teachers__teacher"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
END $$;

DO $$
DECLARE has_deleted boolean;
BEGIN
  IF to_regclass('scheduling__academic_year') IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM teachers__teacher_year) THEN RETURN; END IF;
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'scheduling__academic_year' AND column_name = 'deleted_at'
  ) INTO has_deleted;
  EXECUTE format($q$
    INSERT INTO teachers__teacher_year (teacher_id, academic_year_id)
    SELECT t.id, y.id::text
      FROM teachers__teacher t
      CROSS JOIN scheduling__academic_year y
     WHERE t.deleted_at IS NULL %s
       AND y.start_date <= COALESCE(
         (SELECT MAX(start_date) FROM scheduling__academic_year WHERE is_active %s),
         y.start_date)
    ON CONFLICT DO NOTHING
  $q$,
    CASE WHEN has_deleted THEN 'AND y.deleted_at IS NULL' ELSE '' END,
    CASE WHEN has_deleted THEN 'AND deleted_at IS NULL' ELSE '' END);
END $$;
