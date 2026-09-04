-- Twin of plugins/students 0010_student_enrollment. Written idempotently so it
-- coexists with the runtime tenant provisioner (which creates the same objects
-- from the plugin manifest) and replays safely on an already-aligned schema.

-- One row per student per academic year: the per-year ENROLMENT state, held
-- apart from the student's identity. students__student currently mixes the two
-- (name/email/CIN are true for life; program_id/class_id/year/status are true
-- for one year only), and re-enrolment copies the whole row, linking the copy
-- back via previous_student_id.
--
-- ADDITIVE AND EMPTY: nothing reads or writes this table yet and no column is
-- removed from students__student, so every existing query is untouched.
-- Backfilling it is a deliberate separate step.

-- student_id is a REAL foreign key: this table is owned by the students plugin,
-- so the reference is intra-plugin and legal. academic_year_id / program_id /
-- cohort_id are cross-plugin references and stay plain TEXT with no FK, because
-- the scheduling, programs and classes plugins may not be installed for a tenant.
CREATE TABLE IF NOT EXISTS "students__enrollment" (
    "id"                        BIGSERIAL PRIMARY KEY,
    "student_id"                BIGINT NOT NULL REFERENCES "students__student"("id") ON DELETE CASCADE,
    "academic_year_id"          TEXT,
    "program_id"                TEXT,
    "cohort_id"                 TEXT,
    "status"                    TEXT NOT NULL DEFAULT 'registered',
    "level_year"                TEXT,
    "is_definitive"             BOOLEAN,
    "is_scholarship"            BOOLEAN,
    "is_redoublant"             BOOLEAN,
    "is_cancelled"              BOOLEAN,
    "is_complete"               BOOLEAN,
    "has_professional_activity" BOOLEAN,
    "pre_registration_date"     DATE,
    "previous_enrollment_id"    BIGINT REFERENCES "students__enrollment"("id") ON DELETE SET NULL,
    "source"                    TEXT NOT NULL DEFAULT 'app',
    "created_at"                TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at"                TIMESTAMPTZ NOT NULL DEFAULT now(),
    "deleted_at"                TIMESTAMPTZ
);

-- PARTIAL unique index, like students__student_email_active_key: a soft-deleted
-- enrolment must not block re-enrolling the same student into the same year.
-- Prisma can neither express nor introspect a partial index, so this is
-- deliberately absent from schema.prisma (same convention as the other partial
-- indexes in this template) and lives here and in the plugin manifest only.
CREATE UNIQUE INDEX IF NOT EXISTS "students__enrollment_student_year_active_key"
  ON "students__enrollment" ("student_id", "academic_year_id") WHERE "deleted_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_students__enrollment_student"       ON "students__enrollment" ("student_id");
CREATE INDEX IF NOT EXISTS "idx_students__enrollment_academic_year" ON "students__enrollment" ("academic_year_id");
CREATE INDEX IF NOT EXISTS "idx_students__enrollment_cohort"        ON "students__enrollment" ("cohort_id");
CREATE INDEX IF NOT EXISTS "idx_students__enrollment_program"       ON "students__enrollment" ("program_id");
CREATE INDEX IF NOT EXISTS "idx_students__enrollment_status"        ON "students__enrollment" ("status");
