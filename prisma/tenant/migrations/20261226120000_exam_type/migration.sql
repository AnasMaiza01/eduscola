-- DS or exam, said when an exam is scheduled (feedback #773). Nullable: exams scheduled before
-- have none. Mirrors exams plugin 0006_exam_type. Idempotent: the runtime may have added it.

ALTER TABLE exams__exam ADD COLUMN IF NOT EXISTS exam_type TEXT;
