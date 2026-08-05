-- Exams & Grades module (iteam parity): per-exam ABSENCE ledger and per-class
-- results PUBLICATION flag. Idempotent per CLAUDE.md / prisma/README.md — the
-- runtime provisioner's plugin migrations 0004_exam_details/0004_grade_details
-- mirror this (same columns, guarded).
CREATE TABLE IF NOT EXISTS "exams__absence" (
    "exam_id"    BIGINT NOT NULL REFERENCES "exams__exam"("id") ON DELETE CASCADE,
    "student_id" TEXT NOT NULL,
    "reason"     TEXT,
    "marked_at"  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY ("exam_id", "student_id")
);

CREATE TABLE IF NOT EXISTS "grades__publication" (
    "class_id"     TEXT NOT NULL,
    "published"    BOOLEAN NOT NULL DEFAULT false,
    "published_at" TIMESTAMPTZ,
    "updated_at"   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY ("class_id")
);
