-- Feedback #505: Affectations de groupes (an evaluation split into groups, each with students and a room).
-- Idempotent — mirrors the exams plugin's runtime migration 0005_group_assignment.
CREATE TABLE IF NOT EXISTS "exams__group_assignment" (
    "id" BIGSERIAL NOT NULL,
    "label" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'exam',
    "start_date" DATE,
    "end_date" DATE,
    "class_id" TEXT NOT NULL,
    "academic_year_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "exams__group_assignment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "exams__group_assignment_group" (
    "id" BIGSERIAL NOT NULL,
    "assignment_id" BIGINT NOT NULL,
    "position" INTEGER NOT NULL,
    "room_id" TEXT,
    CONSTRAINT "exams__group_assignment_group_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "exams__group_assignment_group_assignment_id_position_key" UNIQUE ("assignment_id", "position")
);

CREATE TABLE IF NOT EXISTS "exams__group_assignment_member" (
    "assignment_id" BIGINT NOT NULL,
    "group_id" BIGINT NOT NULL,
    "student_id" TEXT NOT NULL,
    CONSTRAINT "exams__group_assignment_member_pkey" PRIMARY KEY ("assignment_id", "student_id")
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'exams__group_assignment_group_assignment_id_fkey') THEN
    ALTER TABLE "exams__group_assignment_group" ADD CONSTRAINT "exams__group_assignment_group_assignment_id_fkey"
      FOREIGN KEY ("assignment_id") REFERENCES "exams__group_assignment"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'exams__group_assignment_member_assignment_id_fkey') THEN
    ALTER TABLE "exams__group_assignment_member" ADD CONSTRAINT "exams__group_assignment_member_assignment_id_fkey"
      FOREIGN KEY ("assignment_id") REFERENCES "exams__group_assignment"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'exams__group_assignment_member_group_id_fkey') THEN
    ALTER TABLE "exams__group_assignment_member" ADD CONSTRAINT "exams__group_assignment_member_group_id_fkey"
      FOREIGN KEY ("group_id") REFERENCES "exams__group_assignment_group"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
END $$;
