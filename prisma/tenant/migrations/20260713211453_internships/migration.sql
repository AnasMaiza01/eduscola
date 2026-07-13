-- CreateTable
CREATE TABLE IF NOT EXISTS "internships__internship" (
    "id" BIGSERIAL NOT NULL,
    "student_id" TEXT NOT NULL,
    "supervisor_teacher_id" TEXT,
    "company" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "description" TEXT,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "compensation" DECIMAL,
    "status" TEXT NOT NULL DEFAULT 'planned',
    "report_submitted" BOOLEAN NOT NULL DEFAULT false,
    "evaluation_grade" DECIMAL,
    "validated" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "internships__internship_pkey" PRIMARY KEY ("id")
);
