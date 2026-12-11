-- Feedback #734: files linked to a teacher, including a CV.
-- Shared table (packages/contracts/src/table-placement.ts). Mirrors teachers plugin 0004_teacher_files.
-- Idempotent: the runtime provisioner may have created it already.

CREATE TABLE IF NOT EXISTS teachers__file (
  id          BIGSERIAL PRIMARY KEY,
  teacher_id  BIGINT NOT NULL,
  title       TEXT,
  kind        TEXT NOT NULL DEFAULT 'file',
  filename    TEXT NOT NULL,
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL DEFAULT 0,
  data        BYTEA NOT NULL,
  uploaded_by TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS teachers__file_teacher_id_idx ON teachers__file (teacher_id);
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'teachers__file_teacher_id_fkey' AND connamespace = current_schema()::regnamespace
  ) THEN
    ALTER TABLE teachers__file
      ADD CONSTRAINT teachers__file_teacher_id_fkey
      FOREIGN KEY (teacher_id) REFERENCES teachers__teacher (id) ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
END $$;
