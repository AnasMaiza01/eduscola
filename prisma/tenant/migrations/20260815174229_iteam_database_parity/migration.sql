-- iteam database parity (database-parity-report.md) — additive only.
--
-- Generated via `prisma migrate diff --from-config-datasource --to-schema
-- prisma/tenant/schema.prisma --script` and then hand-curated: the raw diff
-- also picked up several pre-existing, unrelated drift items between the live
-- t_acme tenant and schema.prisma (documented elsewhere in schema.prisma as
-- expected/benign drift, e.g. the internships__* FK comment) — those were
-- REMOVED from this file so this migration stays purely additive:
--   - 5x DROP CONSTRAINT on internships__application/internship/offer FKs
--     (real FKs that exist live but aren't modeled as Prisma @relations)
--   - 6x DROP INDEX unrelated to this change (idx_exams__exam_course,
--     idx_exams__exam_status, idx_grades__grade_course,
--     idx_scheduling__timetable_slot_class/day/room,
--     idx_students__student_previous, idx_students__student_request_status)
--   - DROP COLUMN "archived_at" on documents__document_request
--   - DROP COLUMN report_file_size/report_filename/report_payload/
--     report_uploaded_at on internships__internship (a real, unrelated file
--     upload feature)
--   - DROP TABLE internships__document (a real, unrelated table)
-- The ONE index drop that IS intentional (modules__module_code_key, replaced
-- by the partial-unique equivalent — see §D/F of the report) was kept.
--
-- IDEMPOTENT (2026-08-27): every statement below is guarded (IF NOT EXISTS /
-- pg_constraint check). This file was the one Prisma-generated migration that
-- was NOT, and it broke `scripts/prisma-migrate-tenants.sh` on every tenant
-- re-provisioned by the e2e suites: the script first ALIGNS such a tenant to
-- the full current template (which already carries these columns/tables),
-- baselines 0_init, then replays the later migrations — so a bare
-- `ADD COLUMN` here hit "already exists" and halted deploy.sh. Same
-- statements, same effect; only the guards were added (prisma/README.md rule).

-- DropConstraint (NOT DropIndex: "modules__module_code_key" backs a UNIQUE
-- table constraint, not a standalone index — `DROP INDEX` errors on those.)
ALTER TABLE "modules__module" DROP CONSTRAINT IF EXISTS "modules__module_code_key";

-- AlterTable
ALTER TABLE "admissions__applicant"
  ADD COLUMN IF NOT EXISTS "academic_year_id" TEXT,
  ADD COLUMN IF NOT EXISTS "bac_mention" TEXT,
  ADD COLUMN IF NOT EXISTS "bac_type" TEXT,
  ADD COLUMN IF NOT EXISTS "bac_year" INTEGER,
  ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "document_verification" JSONB,
  ADD COLUMN IF NOT EXISTS "level" TEXT,
  ADD COLUMN IF NOT EXISTS "previous_education" TEXT;

-- AlterTable
ALTER TABLE "attendance__record"
  ADD COLUMN IF NOT EXISTS "duration" TEXT,
  ADD COLUMN IF NOT EXISTS "justified" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "notes" TEXT;

-- CreateTable (this table previously existed only via the Prisma baseline —
-- t_scopet never got it, since no plugin ever created it at runtime until now.)
CREATE TABLE IF NOT EXISTS "classes__class_course_teacher" (
    "id" BIGINT NOT NULL,
    "class_id" TEXT,
    "course_id" TEXT,
    "teacher_id" TEXT,
    "cc_formula" TEXT,
    "semester" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "classes__class_course_teacher_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "classes__class_course_teacher" ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "documents__document_type"
  ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "template" TEXT;

-- AlterTable
ALTER TABLE "internships__internship"
  ADD COLUMN IF NOT EXISTS "attendance_sheet" TEXT,
  ADD COLUMN IF NOT EXISTS "company_contact_position" TEXT,
  ADD COLUMN IF NOT EXISTS "company_evaluation" TEXT,
  ADD COLUMN IF NOT EXISTS "convention_document" TEXT,
  ADD COLUMN IF NOT EXISTS "duration_weeks" INTEGER,
  ADD COLUMN IF NOT EXISTS "evaluation_document" TEXT,
  ADD COLUMN IF NOT EXISTS "is_paid" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "is_remote" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "notes" TEXT,
  ADD COLUMN IF NOT EXISTS "objectives" TEXT,
  ADD COLUMN IF NOT EXISTS "report_document" TEXT,
  ADD COLUMN IF NOT EXISTS "salary" DECIMAL(12,2),
  ADD COLUMN IF NOT EXISTS "skills" TEXT,
  ADD COLUMN IF NOT EXISTS "supervisor_comments" TEXT,
  ADD COLUMN IF NOT EXISTS "tasks" TEXT;

-- AlterTable
ALTER TABLE "scheduling__academic_year" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "teacher_payments__payment" ADD COLUMN IF NOT EXISTS "type" TEXT NOT NULL DEFAULT 'salary';

-- AlterTable
ALTER TABLE "teacher_sessions__attendance"
  ADD COLUMN IF NOT EXISTS "academic_year_id" TEXT,
  ADD COLUMN IF NOT EXISTS "course_id" TEXT,
  ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "duration" TEXT,
  ADD COLUMN IF NOT EXISTS "justified" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "teacher_sessions__session"
  ADD COLUMN IF NOT EXISTS "course_id" TEXT,
  ADD COLUMN IF NOT EXISTS "schedule_id" TEXT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "scheduling__equipment" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL DEFAULT 'other',
    "is_available" BOOLEAN NOT NULL DEFAULT true,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scheduling__equipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "scheduling__room_equipment" (
    "room_id" BIGINT NOT NULL,
    "equipment_id" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scheduling__room_equipment_pkey" PRIMARY KEY ("room_id","equipment_id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "teacher_payments__fee_configuration" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "calculation_type" TEXT NOT NULL DEFAULT 'hourly',
    "qualification" TEXT,
    "teacher_type" TEXT,
    "hourly_rate" DECIMAL(10,2),
    "monthly_salary" DECIMAL(10,2),
    "fixed_amount" DECIMAL(10,2),
    "academic_year_id" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "teacher_payments__fee_configuration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "courses__course_teacher" (
    "course_id" TEXT NOT NULL,
    "teacher_id" TEXT NOT NULL,

    CONSTRAINT "courses__course_teacher_pkey" PRIMARY KEY ("course_id","teacher_id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "import__file" (
    "id" BIGSERIAL NOT NULL,
    "original_name" TEXT NOT NULL,
    "stored_name" TEXT NOT NULL,
    "file_path" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "file_size" BIGINT NOT NULL,
    "file_format" TEXT NOT NULL,
    "academic_year_id" TEXT NOT NULL,
    "entity_type" TEXT,
    "tags" JSONB NOT NULL DEFAULT '[]',
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "import_result" JSONB,
    "uploaded_by_id" TEXT,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import__file_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "import__script" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "file_format" TEXT NOT NULL,
    "target_entity" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "sample_data" JSONB,
    "source_columns" JSONB,
    "usage_count" INTEGER NOT NULL DEFAULT 0,
    "last_used_at" TIMESTAMPTZ(6),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import__script_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "import__staging_workspace" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "academic_year_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'building',
    "statistics" JSONB NOT NULL DEFAULT '{}',
    "import_result" JSONB,
    "created_by_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import__staging_workspace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "import__staged_entity" (
    "id" BIGSERIAL NOT NULL,
    "workspace_id" BIGINT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "display_name" TEXT,
    "data" JSONB NOT NULL,
    "source_data" JSONB,
    "source_file_id" BIGINT,
    "source_row_number" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "errors" JSONB NOT NULL DEFAULT '[]',
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "ai_suggestions" JSONB NOT NULL DEFAULT '[]',
    "merge_history" JSONB NOT NULL DEFAULT '[]',
    "staged_relations" JSONB NOT NULL DEFAULT '{}',
    "imported_entity_id" BIGINT,
    "is_manually_modified" BOOLEAN NOT NULL DEFAULT false,
    "is_reviewed" BOOLEAN NOT NULL DEFAULT false,
    "conflict_with_id" BIGINT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import__staged_entity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "import__staged_file_import" (
    "id" BIGSERIAL NOT NULL,
    "workspace_id" BIGINT NOT NULL,
    "import_file_id" BIGINT NOT NULL,
    "primary_entity_type" TEXT,
    "config" JSONB NOT NULL,
    "ai_confidence" DECIMAL(3,2),
    "ai_warnings" JSONB NOT NULL DEFAULT '[]',
    "result" JSONB,
    "merge_decisions" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import__staged_file_import_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "import__file_stored_name_key" ON "import__file"("stored_name");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "import__staged_entity_workspace_id_entity_type_idx" ON "import__staged_entity"("workspace_id", "entity_type");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "import__staged_entity_workspace_id_entity_type_status_idx" ON "import__staged_entity"("workspace_id", "entity_type", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "import__staged_entity_workspace_id_fingerprint_idx" ON "import__staged_entity"("workspace_id", "fingerprint");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "classes__class_course_teacher_class_id_course_id_key" ON "classes__class_course_teacher"("class_id", "course_id");

-- CreateIndex (Prisma's schema DSL cannot express a WHERE clause, so this
-- partial-unique index is deliberately NOT declared in schema.prisma — it is
-- written here as the REAL partial-unique index, matching exactly what the
-- modules plugin's own runtime migration 0005 creates, so a future plugin
-- re-enable/upgrade cycle just no-ops on this already-existing index.
-- Verified no duplicate active codes exist on any current tenant.)
CREATE UNIQUE INDEX IF NOT EXISTS "modules__module_code_active_key" ON "modules__module"("code") WHERE "deleted_at" IS NULL;

-- students__student_email_active_key is intentionally NOT created here.
-- t_iteam_university has 10 pairs of active students sharing an email
-- (verified by query — a real data-quality issue in the imported dataset,
-- not introduced by this migration), which would make CREATE UNIQUE INDEX
-- fail and abort this entire migration transaction for that tenant. The
-- students plugin's own runtime migration 0009 still declares this index
-- (applies cleanly to any tenant without the conflict, and to new tenants
-- going forward); deploying it here platform-wide needs a data decision
-- first — see database-parity-report.md's follow-up note.

-- AddForeignKey (guarded: Postgres has no ADD CONSTRAINT IF NOT EXISTS)
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'scheduling__room_equipment_room_id_fkey') THEN
    ALTER TABLE "scheduling__room_equipment" ADD CONSTRAINT "scheduling__room_equipment_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "scheduling__room"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'scheduling__room_equipment_equipment_id_fkey') THEN
    ALTER TABLE "scheduling__room_equipment" ADD CONSTRAINT "scheduling__room_equipment_equipment_id_fkey" FOREIGN KEY ("equipment_id") REFERENCES "scheduling__equipment"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'import__staged_entity_workspace_id_fkey') THEN
    ALTER TABLE "import__staged_entity" ADD CONSTRAINT "import__staged_entity_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "import__staging_workspace"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'import__staged_entity_source_file_id_fkey') THEN
    ALTER TABLE "import__staged_entity" ADD CONSTRAINT "import__staged_entity_source_file_id_fkey" FOREIGN KEY ("source_file_id") REFERENCES "import__file"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'import__staged_file_import_workspace_id_fkey') THEN
    ALTER TABLE "import__staged_file_import" ADD CONSTRAINT "import__staged_file_import_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "import__staging_workspace"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'import__staged_file_import_import_file_id_fkey') THEN
    ALTER TABLE "import__staged_file_import" ADD CONSTRAINT "import__staged_file_import_import_file_id_fkey" FOREIGN KEY ("import_file_id") REFERENCES "import__file"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
END $$;
