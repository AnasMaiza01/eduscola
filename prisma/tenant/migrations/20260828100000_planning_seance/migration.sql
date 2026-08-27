-- Twin of plugins/planning 0001_planning_seance. Written idempotently so it
-- coexists with the runtime tenant provisioner (which creates the same objects
-- from the plugin manifest) and replays safely on an already-aligned schema.

-- Weekly class sessions ("séances"): a recurring day-of-week + time template
-- bound to an academic year. The weekly grid expands these onto real dates.
--
-- matiere_id / professeur_id / classe_id / academic_year_id / salle_id are TEXT
-- references into the courses, teachers, classes and scheduling plugins, with
-- NO foreign key: those tables belong to other plugins and may not exist in a
-- tenant that does not run them.
--
-- There is deliberately no unique index on (classe_id, start_time) or its
-- siblings. A séance has a DURATION, so two sessions clash when their intervals
-- OVERLAP, which an equality-based unique index cannot express — 09:00-10:30 and
-- 09:30-11:00 would both pass it. Overlap is enforced in the plugin's
-- findConflicts(), which is also what allows an Admin to knowingly force one.
CREATE TABLE IF NOT EXISTS "planning__seance" (
    "id"               BIGSERIAL PRIMARY KEY,
    "matiere_id"       TEXT NOT NULL,
    "professeur_id"    TEXT NOT NULL,
    "classe_id"        TEXT NOT NULL,
    "academic_year_id" TEXT NOT NULL,
    "salle_id"         TEXT,
    "day_of_week"      INTEGER NOT NULL,
    "start_time"       TIME NOT NULL,
    "end_time"         TIME NOT NULL,
    "week_parity"      TEXT NOT NULL DEFAULT 'all',
    "valid_from"       DATE,
    "valid_to"         DATE,
    "notes"            TEXT,
    "deleted_at"       TIMESTAMPTZ,
    "created_at"       TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at"       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_planning__seance_year" ON "planning__seance" ("academic_year_id");
CREATE INDEX IF NOT EXISTS "idx_planning__seance_classe" ON "planning__seance" ("classe_id");
CREATE INDEX IF NOT EXISTS "idx_planning__seance_professeur" ON "planning__seance" ("professeur_id");
CREATE INDEX IF NOT EXISTS "idx_planning__seance_salle" ON "planning__seance" ("salle_id");
CREATE INDEX IF NOT EXISTS "idx_planning__seance_day" ON "planning__seance" ("day_of_week", "start_time");

-- One cancelled DATE of one séance — the class that did not happen, without
-- touching the weekly template that says it normally does.
CREATE TABLE IF NOT EXISTS "planning__seance_exception" (
    "id"         BIGSERIAL PRIMARY KEY,
    "seance_id"  BIGINT NOT NULL REFERENCES "planning__seance"("id") ON DELETE CASCADE,
    "date"       DATE NOT NULL,
    "reason"     TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE ("seance_id", "date")
);

CREATE INDEX IF NOT EXISTS "idx_planning__seance_exception_date" ON "planning__seance_exception" ("date");
