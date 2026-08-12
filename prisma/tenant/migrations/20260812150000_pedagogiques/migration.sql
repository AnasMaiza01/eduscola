-- Pédagogiques: courses__course gains the "fiche matière" descriptive fields
-- (objectives/learning_outcomes/teaching_methods/bibliography) — genuinely
-- new. semester/level/heures_cours/heures_tp/heures_projet/
-- heures_travail_personnel/regime already exist on every current tenant (an
-- iteam-fidelity sync that reached the DB before it reached this migration
-- history); declared here too so a brand-new tenant gets them at provision
-- time and so this migration's own history stays complete.
ALTER TABLE "courses__course"
  ADD COLUMN IF NOT EXISTS "semester" text,
  ADD COLUMN IF NOT EXISTS "level" text,
  ADD COLUMN IF NOT EXISTS "heures_cours" numeric,
  ADD COLUMN IF NOT EXISTS "heures_tp" numeric,
  ADD COLUMN IF NOT EXISTS "heures_projet" numeric,
  ADD COLUMN IF NOT EXISTS "heures_travail_personnel" numeric,
  ADD COLUMN IF NOT EXISTS "regime" text,
  ADD COLUMN IF NOT EXISTS "objectives" text,
  ADD COLUMN IF NOT EXISTS "learning_outcomes" text,
  ADD COLUMN IF NOT EXISTS "teaching_methods" text,
  ADD COLUMN IF NOT EXISTS "bibliography" text;

-- Teacher absences: affected class + optional replacement teacher.
ALTER TABLE "teacher_sessions__attendance"
  ADD COLUMN IF NOT EXISTS "class_id" text,
  ADD COLUMN IF NOT EXISTS "replacement_teacher_id" text;

-- Complaints (Réclamations) — new plugin.
CREATE TABLE IF NOT EXISTS "complaints__complaint" (
  id            BIGSERIAL PRIMARY KEY,
  student_id    TEXT NOT NULL,
  type          TEXT NOT NULL DEFAULT 'other',
  subject       TEXT NOT NULL,
  message       TEXT NOT NULL,
  course_id     TEXT,
  teacher_id    TEXT,
  status        TEXT NOT NULL DEFAULT 'open',
  response      TEXT,
  responded_by  TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_complaints__complaint_student" ON "complaints__complaint" ("student_id");
CREATE INDEX IF NOT EXISTS "idx_complaints__complaint_status" ON "complaints__complaint" ("status");
