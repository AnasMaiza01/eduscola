-- The target tenant schema (t_<tenantId>) is selected by the ?schema= parameter
-- on the connection URL at deploy time; Prisma pins search_path to it, so all
-- statements below are intentionally schema-unqualified.

-- CreateTable
CREATE TABLE "admissions__applicant" (
    "id" BIGSERIAL NOT NULL,
    "first_name" TEXT NOT NULL,
    "last_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "program_id" TEXT NOT NULL,
    "preferred_start_date" DATE,
    "status" TEXT NOT NULL DEFAULT 'submitted',
    "documents" JSONB NOT NULL DEFAULT '[]',
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admissions__applicant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance__record" (
    "session_id" BIGINT NOT NULL,
    "student_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'absent',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance__record_pkey" PRIMARY KEY ("session_id","student_id")
);

-- CreateTable
CREATE TABLE "attendance__session" (
    "id" BIGSERIAL NOT NULL,
    "class_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "time" TIME(6),
    "teacher_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance__session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "blog__post" (
    "id" BIGSERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "excerpt" TEXT,
    "cover_image" TEXT,
    "published_at" TIMESTAMPTZ(6),
    "author" TEXT,
    "tags" JSONB NOT NULL DEFAULT '[]',
    "views" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "blog__post_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "classes__class" (
    "id" BIGSERIAL NOT NULL,
    "course_id" TEXT NOT NULL,
    "teacher_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "room" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL,
    "schedule" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hours_per_week" DECIMAL NOT NULL DEFAULT 0,

    CONSTRAINT "classes__class_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "classes__class_student" (
    "class_id" BIGINT NOT NULL,
    "student_id" TEXT NOT NULL,
    "enrolled_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "classes__class_student_pkey" PRIMARY KEY ("class_id","student_id")
);

-- CreateTable
CREATE TABLE "contact__inquiry" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "subject" TEXT,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'new',
    "reply" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact__inquiry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "courses__course" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "credits" DECIMAL NOT NULL DEFAULT 0,
    "teacher_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "program_id" TEXT,
    "module_id" TEXT,

    CONSTRAINT "courses__course_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exams__exam" (
    "id" BIGSERIAL NOT NULL,
    "class_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "start_time" TIME(6) NOT NULL,
    "end_time" TIME(6) NOT NULL,
    "room" TEXT,
    "coefficient" DECIMAL NOT NULL DEFAULT 1,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exams__exam_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feedback__feedback" (
    "id" BIGSERIAL NOT NULL,
    "user_id" TEXT,
    "tenant_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "page_url" TEXT,
    "screenshot_url" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "resolution_log" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feedback__feedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "grades__grade" (
    "id" BIGSERIAL NOT NULL,
    "class_id" TEXT NOT NULL,
    "student_id" TEXT NOT NULL,
    "value" DECIMAL NOT NULL,
    "type" TEXT,
    "coefficient" DECIMAL NOT NULL DEFAULT 1,
    "date" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "teacher_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "grades__grade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "iso_competency__audit" (
    "id" BIGSERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "scope" TEXT NOT NULL,
    "findings" TEXT,
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "corrective_actions" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "iso_competency__audit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "iso_competency__competency" (
    "id" BIGSERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "level" TEXT,
    "category" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "iso_competency__competency_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "iso_competency__course_competency" (
    "competency_id" BIGINT NOT NULL,
    "course_id" TEXT NOT NULL,
    "weight" DECIMAL,

    CONSTRAINT "iso_competency__course_competency_pkey" PRIMARY KEY ("competency_id","course_id")
);

-- CreateTable
CREATE TABLE "iso_competency__iso_requirement" (
    "id" BIGSERIAL NOT NULL,
    "clause" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "evidence" JSONB NOT NULL DEFAULT '[]',
    "kpi" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "iso_competency__iso_requirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "iso_competency__student_competency" (
    "student_id" TEXT NOT NULL,
    "competency_id" BIGINT NOT NULL,
    "level" TEXT NOT NULL,
    "assessed_by" TEXT,
    "notes" TEXT,
    "assessed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "iso_competency__student_competency_pkey" PRIMARY KEY ("student_id","competency_id")
);

-- CreateTable
CREATE TABLE "modules__module" (
    "id" BIGSERIAL NOT NULL,
    "program_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "semester" INTEGER NOT NULL,
    "credits" DECIMAL NOT NULL DEFAULT 0,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules__module_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parents__parent" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parents__parent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parents__student_parent" (
    "parent_id" BIGINT NOT NULL,
    "student_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parents__student_parent_pkey" PRIMARY KEY ("parent_id","student_id")
);

-- CreateTable
CREATE TABLE "payments__payment" (
    "id" BIGSERIAL NOT NULL,
    "student_id" TEXT NOT NULL,
    "amount" DECIMAL NOT NULL,
    "due_date" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'unpaid',
    "payment_date" DATE,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments__payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "programs__program" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "duration_years" INTEGER NOT NULL DEFAULT 3,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "programs__program_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheduling__academic_year" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scheduling__academic_year_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheduling__calendar_event" (
    "id" BIGSERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "type" TEXT NOT NULL,
    "description" TEXT,
    "start_time" TIME(6),
    "end_time" TIME(6),
    "color" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scheduling__calendar_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheduling__room" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL,
    "equipment" JSONB NOT NULL DEFAULT '[]',
    "description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scheduling__room_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheduling__timetable_slot" (
    "id" BIGSERIAL NOT NULL,
    "class_id" TEXT NOT NULL,
    "day_of_week" INTEGER NOT NULL,
    "start_time" TIME(6) NOT NULL,
    "end_time" TIME(6) NOT NULL,
    "room_id" TEXT,
    "term" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scheduling__timetable_slot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "students__student" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "program_id" TEXT,
    "applicant_id" TEXT,

    CONSTRAINT "students__student_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teacher_payments__payment" (
    "id" BIGSERIAL NOT NULL,
    "teacher_id" TEXT NOT NULL,
    "amount" DECIMAL NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "total_hours" DECIMAL NOT NULL DEFAULT 0,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'unpaid',
    "payment_date" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "teacher_payments__payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teacher_payments__rate" (
    "id" BIGSERIAL NOT NULL,
    "teacher_id" TEXT NOT NULL,
    "rate_per_hour" DECIMAL NOT NULL,
    "effective_date" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "teacher_payments__rate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teachers__teacher" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "subject" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "teachers__teacher_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_ping__ping_log" (
    "id" BIGSERIAL NOT NULL,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "test_ping__ping_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transcripts__transcript" (
    "id" BIGSERIAL NOT NULL,
    "student_id" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "generated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transcripts__transcript_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "admissions__applicant_email_key" ON "admissions__applicant"("email");

-- CreateIndex
CREATE UNIQUE INDEX "attendance__session_class_id_date_key" ON "attendance__session"("class_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "blog__post_slug_key" ON "blog__post"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "iso_competency__competency_code_key" ON "iso_competency__competency"("code");

-- CreateIndex
CREATE UNIQUE INDEX "modules__module_code_key" ON "modules__module"("code");

-- CreateIndex
CREATE UNIQUE INDEX "parents__parent_email_key" ON "parents__parent"("email");

-- CreateIndex
CREATE UNIQUE INDEX "programs__program_code_key" ON "programs__program"("code");

-- CreateIndex
CREATE UNIQUE INDEX "scheduling__room_code_key" ON "scheduling__room"("code");

-- CreateIndex
CREATE UNIQUE INDEX "teacher_payments__rate_teacher_id_effective_date_key" ON "teacher_payments__rate"("teacher_id", "effective_date");

-- AddForeignKey
ALTER TABLE "attendance__record" ADD CONSTRAINT "attendance__record_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "attendance__session"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "classes__class_student" ADD CONSTRAINT "classes__class_student_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes__class"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "iso_competency__course_competency" ADD CONSTRAINT "iso_competency__course_competency_competency_id_fkey" FOREIGN KEY ("competency_id") REFERENCES "iso_competency__competency"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "iso_competency__student_competency" ADD CONSTRAINT "iso_competency__student_competency_competency_id_fkey" FOREIGN KEY ("competency_id") REFERENCES "iso_competency__competency"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "parents__student_parent" ADD CONSTRAINT "parents__student_parent_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "parents__parent"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
