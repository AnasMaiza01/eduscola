-- iteam full-fidelity data migration: additive columns + new tables.
-- Every statement is idempotent so it coexists with the runtime provisioner
-- and can be replayed safely (CLAUDE.md / prisma/README.md convention).

-- ---------------------------------------------------------------------------
-- students__student : full applicant/enrolment detail from iteam.students
-- ---------------------------------------------------------------------------
ALTER TABLE "students__student"
  ADD COLUMN IF NOT EXISTS "first_name"               text,
  ADD COLUMN IF NOT EXISTS "last_name"                text,
  ADD COLUMN IF NOT EXISTS "gender"                   text,
  ADD COLUMN IF NOT EXISTS "nationality"              text,
  ADD COLUMN IF NOT EXISTS "date_of_birth"            date,
  ADD COLUMN IF NOT EXISTS "place_of_birth"           text,
  ADD COLUMN IF NOT EXISTS "cin"                      text,
  ADD COLUMN IF NOT EXISTS "passport"                 text,
  ADD COLUMN IF NOT EXISTS "photo"                    text,
  ADD COLUMN IF NOT EXISTS "class_id"                 text,
  ADD COLUMN IF NOT EXISTS "year"                     text,
  ADD COLUMN IF NOT EXISTS "is_definitive"            boolean,
  ADD COLUMN IF NOT EXISTS "is_scholarship"           boolean,
  ADD COLUMN IF NOT EXISTS "is_redoublant"            boolean,
  ADD COLUMN IF NOT EXISTS "has_professional_activity" boolean,
  ADD COLUMN IF NOT EXISTS "is_complete"              boolean,
  ADD COLUMN IF NOT EXISTS "phone1"                   text,
  ADD COLUMN IF NOT EXISTS "phone2"                   text,
  ADD COLUMN IF NOT EXISTS "address"                  text,
  ADD COLUMN IF NOT EXISTS "parent_phone"             text,
  ADD COLUMN IF NOT EXISTS "parent_email"             text,
  ADD COLUMN IF NOT EXISTS "mother_name"              text,
  ADD COLUMN IF NOT EXISTS "father_name"              text,
  ADD COLUMN IF NOT EXISTS "arrival_date"             date,
  ADD COLUMN IF NOT EXISTS "pre_registration_date"    date,
  ADD COLUMN IF NOT EXISTS "bac_type"                 text,
  ADD COLUMN IF NOT EXISTS "bac_year"                 integer,
  ADD COLUMN IF NOT EXISTS "bac_mention"              text,
  ADD COLUMN IF NOT EXISTS "total_due"                numeric,
  ADD COLUMN IF NOT EXISTS "total_paid"               numeric,
  ADD COLUMN IF NOT EXISTS "academic_year_id"         text,
  ADD COLUMN IF NOT EXISTS "email_pro"                text,
  ADD COLUMN IF NOT EXISTS "previous_school"          text,
  ADD COLUMN IF NOT EXISTS "previous_program"         text,
  ADD COLUMN IF NOT EXISTS "previous_level"           text,
  ADD COLUMN IF NOT EXISTS "is_cancelled"             boolean,
  ADD COLUMN IF NOT EXISTS "updated_at"               timestamptz(6) DEFAULT now(),
  ADD COLUMN IF NOT EXISTS "deleted_at"               timestamptz(6);

-- ---------------------------------------------------------------------------
-- teachers__teacher
-- ---------------------------------------------------------------------------
ALTER TABLE "teachers__teacher"
  ADD COLUMN IF NOT EXISTS "first_name"     text,
  ADD COLUMN IF NOT EXISTS "last_name"      text,
  ADD COLUMN IF NOT EXISTS "phone"          text,
  ADD COLUMN IF NOT EXISTS "specialization" text,
  ADD COLUMN IF NOT EXISTS "photo"          text,
  ADD COLUMN IF NOT EXISTS "is_active"      boolean,
  ADD COLUMN IF NOT EXISTS "type"           text,
  ADD COLUMN IF NOT EXISTS "title"          text,
  ADD COLUMN IF NOT EXISTS "email_pro"      text,
  ADD COLUMN IF NOT EXISTS "qualification"  text,
  ADD COLUMN IF NOT EXISTS "program_id"     text,
  ADD COLUMN IF NOT EXISTS "deleted_at"     timestamptz(6);

-- ---------------------------------------------------------------------------
-- courses__course
-- ---------------------------------------------------------------------------
ALTER TABLE "courses__course"
  ADD COLUMN IF NOT EXISTS "semester"                  text,
  ADD COLUMN IF NOT EXISTS "level"                     text,
  ADD COLUMN IF NOT EXISTS "hours_per_week"            numeric,
  ADD COLUMN IF NOT EXISTS "type"                      text,
  ADD COLUMN IF NOT EXISTS "heures_cours"              numeric,
  ADD COLUMN IF NOT EXISTS "heures_tp"                 numeric,
  ADD COLUMN IF NOT EXISTS "heures_projet"             numeric,
  ADD COLUMN IF NOT EXISTS "heures_travail_personnel"  numeric,
  ADD COLUMN IF NOT EXISTS "regime"                    text,
  ADD COLUMN IF NOT EXISTS "coefficient"               numeric,
  ADD COLUMN IF NOT EXISTS "deleted_at"                timestamptz(6);

-- ---------------------------------------------------------------------------
-- programs__program
-- ---------------------------------------------------------------------------
ALTER TABLE "programs__program"
  ADD COLUMN IF NOT EXISTS "level"            text,
  ADD COLUMN IF NOT EXISTS "capacity"         integer,
  ADD COLUMN IF NOT EXISTS "tuition"          numeric,
  ADD COLUMN IF NOT EXISTS "short_code"       text,
  ADD COLUMN IF NOT EXISTS "academic_year_id" text,
  ADD COLUMN IF NOT EXISTS "deleted_at"       timestamptz(6);

-- ---------------------------------------------------------------------------
-- modules__module   (code_raw preserves the original iteam code; some iteam
-- module codes repeat across programs, so "code" gets a uniqueness suffix)
-- ---------------------------------------------------------------------------
ALTER TABLE "modules__module"
  ADD COLUMN IF NOT EXISTS "level"                     text,
  ADD COLUMN IF NOT EXISTS "display_order"             integer,
  ADD COLUMN IF NOT EXISTS "coefficient"               numeric,
  ADD COLUMN IF NOT EXISTS "heures_cours"              numeric,
  ADD COLUMN IF NOT EXISTS "heures_tp"                 numeric,
  ADD COLUMN IF NOT EXISTS "heures_projet"             numeric,
  ADD COLUMN IF NOT EXISTS "heures_travail_personnel"  numeric,
  ADD COLUMN IF NOT EXISTS "regime"                    text,
  ADD COLUMN IF NOT EXISTS "module_group_id"           text,
  ADD COLUMN IF NOT EXISTS "code_raw"                  text,
  ADD COLUMN IF NOT EXISTS "semester_label"            text,
  ADD COLUMN IF NOT EXISTS "deleted_at"                timestamptz(6);

-- ---------------------------------------------------------------------------
-- grades__grade  (cc/exam/average breakdown; class_id filled from the
-- student's cohort so the existing NOT NULL constraint holds)
-- ---------------------------------------------------------------------------
ALTER TABLE "grades__grade"
  ADD COLUMN IF NOT EXISTS "course_id"           text,
  ADD COLUMN IF NOT EXISTS "cc"                  numeric,
  ADD COLUMN IF NOT EXISTS "exam"                numeric,
  ADD COLUMN IF NOT EXISTS "average"             numeric,
  ADD COLUMN IF NOT EXISTS "validated"           boolean,
  ADD COLUMN IF NOT EXISTS "cc_details"          jsonb,
  ADD COLUMN IF NOT EXISTS "session"             text,
  ADD COLUMN IF NOT EXISTS "semester"            text,
  ADD COLUMN IF NOT EXISTS "academic_year_id"    text,
  ADD COLUMN IF NOT EXISTS "ds_absent"           boolean,
  ADD COLUMN IF NOT EXISTS "ds_absence_reason"   text,
  ADD COLUMN IF NOT EXISTS "ds_absence_date"     date,
  ADD COLUMN IF NOT EXISTS "exam_absent"         boolean,
  ADD COLUMN IF NOT EXISTS "exam_absence_reason" text,
  ADD COLUMN IF NOT EXISTS "deleted_at"          timestamptz(6);

-- ---------------------------------------------------------------------------
-- exams__exam
-- ---------------------------------------------------------------------------
ALTER TABLE "exams__exam"
  ADD COLUMN IF NOT EXISTS "course_id"        text,
  ADD COLUMN IF NOT EXISTS "session"          text,
  ADD COLUMN IF NOT EXISTS "semester"         text,
  ADD COLUMN IF NOT EXISTS "duration"         integer,
  ADD COLUMN IF NOT EXISTS "status"           text,
  ADD COLUMN IF NOT EXISTS "academic_year_id" text,
  ADD COLUMN IF NOT EXISTS "group_label"      text,
  ADD COLUMN IF NOT EXISTS "deleted_at"       timestamptz(6);

-- ---------------------------------------------------------------------------
-- scheduling__room
-- ---------------------------------------------------------------------------
ALTER TABLE "scheduling__room"
  ADD COLUMN IF NOT EXISTS "type"       text,
  ADD COLUMN IF NOT EXISTS "building"   text,
  ADD COLUMN IF NOT EXISTS "floor"      integer,
  ADD COLUMN IF NOT EXISTS "deleted_at" timestamptz(6);

-- ---------------------------------------------------------------------------
-- scheduling__timetable_slot
-- ---------------------------------------------------------------------------
ALTER TABLE "scheduling__timetable_slot"
  ADD COLUMN IF NOT EXISTS "course_id"        text,
  ADD COLUMN IF NOT EXISTS "teacher_id"       text,
  ADD COLUMN IF NOT EXISTS "type"             text,
  ADD COLUMN IF NOT EXISTS "schedule_type"    text,
  ADD COLUMN IF NOT EXISTS "specific_date"    date,
  ADD COLUMN IF NOT EXISTS "end_date"         date,
  ADD COLUMN IF NOT EXISTS "description"      text,
  ADD COLUMN IF NOT EXISTS "week_number"      integer,
  ADD COLUMN IF NOT EXISTS "period_label"     text,
  ADD COLUMN IF NOT EXISTS "academic_year_id" text,
  ADD COLUMN IF NOT EXISTS "day_label"        text,
  ADD COLUMN IF NOT EXISTS "valid_from"       date,
  ADD COLUMN IF NOT EXISTS "valid_to"         date,
  ADD COLUMN IF NOT EXISTS "student_ids"      text;

-- ---------------------------------------------------------------------------
-- scheduling__calendar_event
-- ---------------------------------------------------------------------------
ALTER TABLE "scheduling__calendar_event"
  ADD COLUMN IF NOT EXISTS "end_date"         date,
  ADD COLUMN IF NOT EXISTS "is_active"        boolean,
  ADD COLUMN IF NOT EXISTS "semester"         text,
  ADD COLUMN IF NOT EXISTS "program_ids"      jsonb,
  ADD COLUMN IF NOT EXISTS "levels"           jsonb,
  ADD COLUMN IF NOT EXISTS "academic_year_id" text;

-- ---------------------------------------------------------------------------
-- documents__document_request
-- ---------------------------------------------------------------------------
ALTER TABLE "documents__document_request"
  ADD COLUMN IF NOT EXISTS "document_type"   text,
  ADD COLUMN IF NOT EXISTS "copies"          integer,
  ADD COLUMN IF NOT EXISTS "reference"       text,
  ADD COLUMN IF NOT EXISTS "rejection_reason" text,
  ADD COLUMN IF NOT EXISTS "processed_by"    text,
  ADD COLUMN IF NOT EXISTS "processed_date"  date,
  ADD COLUMN IF NOT EXISTS "delivered_date"  date,
  ADD COLUMN IF NOT EXISTS "deleted_at"      timestamptz(6);

-- ---------------------------------------------------------------------------
-- feedback__feedback : historical iteam reports kept as inert records
-- ---------------------------------------------------------------------------
ALTER TABLE "feedback__feedback"
  ADD COLUMN IF NOT EXISTS "annotations"  jsonb,
  ADD COLUMN IF NOT EXISTS "browser_info" text,
  ADD COLUMN IF NOT EXISTS "response"     text,
  ADD COLUMN IF NOT EXISTS "responded_by" text,
  ADD COLUMN IF NOT EXISTS "responded_at" timestamptz(6);

-- ---------------------------------------------------------------------------
-- audit__log
-- ---------------------------------------------------------------------------
ALTER TABLE "audit__log"
  ADD COLUMN IF NOT EXISTS "user_id"    text,
  ADD COLUMN IF NOT EXISTS "user_agent" text,
  ADD COLUMN IF NOT EXISTS "old_value"  text,
  ADD COLUMN IF NOT EXISTS "new_value"  text;

-- ---------------------------------------------------------------------------
-- New tables (iteam concepts with no eduscola2 equivalent)
-- ---------------------------------------------------------------------------

-- Cohort classes ("L1 Info A"): iteam.classes. eduscola2's classes__class is a
-- course section, a different concept, so cohorts get their own table.
CREATE TABLE IF NOT EXISTS "classes__cohort" (
  "id"               bigint       PRIMARY KEY,
  "name"             text         NOT NULL,
  "program_id"       text,
  "level"            text,
  "year"             text,
  "capacity"         integer,
  "academic_year_id" text,
  "pv_validated"     boolean      NOT NULL DEFAULT false,
  "created_at"       timestamptz(6) NOT NULL DEFAULT now(),
  "updated_at"       timestamptz(6) NOT NULL DEFAULT now(),
  "deleted_at"       timestamptz(6)
);

-- Module groups (iteam.module_groups)
CREATE TABLE IF NOT EXISTS "modules__module_group" (
  "id"            bigint       PRIMARY KEY,
  "name"          text         NOT NULL,
  "code"          text,
  "level"         text,
  "semester"      text,
  "program_id"    text,
  "display_order" integer,
  "description"   text,
  "created_at"    timestamptz(6) NOT NULL DEFAULT now(),
  "updated_at"    timestamptz(6) NOT NULL DEFAULT now(),
  "deleted_at"    timestamptz(6)
);

-- class <-> course <-> teacher assignment (iteam.class_course_teachers)
CREATE TABLE IF NOT EXISTS "classes__class_course_teacher" (
  "id"         bigint       PRIMARY KEY,
  "class_id"   text,
  "course_id"  text,
  "teacher_id" text,
  "cc_formula" text,
  "semester"   text,
  "created_at" timestamptz(6) NOT NULL DEFAULT now()
);

-- module <-> course link (iteam.module_courses, many-to-many)
CREATE TABLE IF NOT EXISTS "courses__module_course" (
  "module_id" text NOT NULL,
  "course_id" text NOT NULL,
  PRIMARY KEY ("module_id", "course_id")
);
