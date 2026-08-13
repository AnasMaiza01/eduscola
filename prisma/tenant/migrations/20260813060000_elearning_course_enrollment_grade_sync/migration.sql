-- E-Learning module: course/enrollment mapping, sync log, grade-sync
-- idempotency table. Idempotent per CLAUDE.md / prisma/README.md — mirrors
-- the lms plugin's own runtime migrations 0002-0005.

CREATE TABLE IF NOT EXISTS "lms__course_mapping" (
  "id"               BIGSERIAL PRIMARY KEY,
  "class_id"         TEXT NOT NULL,
  "moodle_course_id" TEXT,
  "shortname"        TEXT,
  "fullname"         TEXT,
  "sync_status"      TEXT NOT NULL DEFAULT 'pending',
  "synced_at"        TIMESTAMPTZ,
  "error"            TEXT,
  "created_at"       TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE ("class_id")
);

CREATE TABLE IF NOT EXISTS "lms__enrollment_mapping" (
  "id"               BIGSERIAL PRIMARY KEY,
  "class_id"         TEXT NOT NULL,
  "local_email"      TEXT NOT NULL,
  "moodle_course_id" TEXT,
  "moodle_user_id"   TEXT,
  "role"             TEXT NOT NULL DEFAULT 'student',
  "sync_status"      TEXT NOT NULL DEFAULT 'pending',
  "synced_at"        TIMESTAMPTZ,
  "error"            TEXT,
  "created_at"       TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE ("class_id", "local_email")
);

CREATE TABLE IF NOT EXISTS "lms__sync_log" (
  "id"         BIGSERIAL PRIMARY KEY,
  "type"       TEXT NOT NULL,
  "action"     TEXT NOT NULL,
  "status"     TEXT NOT NULL,
  "details"    JSONB,
  "error"      TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_lms__sync_log_created" ON "lms__sync_log" ("created_at" DESC);

CREATE TABLE IF NOT EXISTS "lms__grade_sync" (
  "id"                   BIGSERIAL PRIMARY KEY,
  "class_id"             TEXT NOT NULL,
  "local_email"          TEXT NOT NULL,
  "moodle_grade_item_id" TEXT NOT NULL,
  "item_name"            TEXT,
  "value"                NUMERIC NOT NULL,
  "grade_id"             TEXT,
  "synced_at"            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE ("class_id", "local_email", "moodle_grade_item_id")
);
