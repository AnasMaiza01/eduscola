-- AlterTable
ALTER TABLE "exams__exam" ADD COLUMN IF NOT EXISTS     "invigilators" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN IF NOT EXISTS     "room_id" TEXT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "exams__seating" (
    "exam_id" BIGINT NOT NULL,
    "student_id" TEXT NOT NULL,
    "seat_number" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exams__seating_pkey" PRIMARY KEY ("exam_id","student_id")
);

-- AddForeignKey (skipped when the runtime provisioner already added it)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
     WHERE c.conname = 'exams__seating_exam_id_fkey' AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "exams__seating" ADD CONSTRAINT "exams__seating_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams__exam"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
END $$;
