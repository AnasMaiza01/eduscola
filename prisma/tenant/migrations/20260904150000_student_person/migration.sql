-- Twin of plugins/students 0012_student_person + 0013_backfill_student_person.
-- Written idempotently so it coexists with the runtime tenant provisioner and
-- replays safely on an already-aligned schema.

-- students__student is one row per student PER YEAR: a returning student is
-- entered again, so ~2,035 live rows in iteam_university are about ~1,460
-- people, and only 1 row carries previous_student_id. Without a stable identity
-- students__enrollment can only mirror the student table. This is that identity.
--
-- Named students__person, not `people`: every tenant table is <plugin>__<table>.
-- ADDITIVE: person_id is NULLABLE on both tables and read by nothing yet.
CREATE TABLE IF NOT EXISTS "students__person" (
    "id"               BIGSERIAL PRIMARY KEY,
    "cin"              TEXT,
    "name"             TEXT,
    "email"            TEXT,
    "first_student_id" BIGINT,
    "match_method"     TEXT NOT NULL DEFAULT 'singleton',
    "needs_review"     BOOLEAN NOT NULL DEFAULT false,
    "created_at"       TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at"       TIMESTAMPTZ NOT NULL DEFAULT now(),
    "deleted_at"       TIMESTAMPTZ
);

-- PARTIAL unique index: Postgres has no partial UNIQUE constraint, and a plain
-- one would reject the many NULL-CIN people and block reusing a CIN after a soft
-- delete. Prisma cannot express partial indexes, so this is deliberately absent
-- from schema.prisma, like the other partial indexes in this template.
CREATE UNIQUE INDEX IF NOT EXISTS "students__person_cin_active_key"
  ON "students__person" ("cin") WHERE "deleted_at" IS NULL AND "cin" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "idx_students__person_email"         ON "students__person" ("email");
CREATE INDEX IF NOT EXISTS "idx_students__person_first_student" ON "students__person" ("first_student_id");

ALTER TABLE "students__student"
  ADD COLUMN IF NOT EXISTS "person_id" BIGINT REFERENCES "students__person"("id") ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS "idx_students__student_person" ON "students__student" ("person_id");

ALTER TABLE "students__enrollment"
  ADD COLUMN IF NOT EXISTS "person_id" BIGINT REFERENCES "students__person"("id") ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS "idx_students__enrollment_person" ON "students__enrollment" ("person_id");

-- Backfill, CONSERVATIVELY. Rows sharing a national id are the same person, but
-- only where the evidence is unambiguous: a CIN carried by rows with DIFFERENT
-- names is either a typo or two people, and merging them would fuse two
-- students' grades, payments and documents under one identity. Those, and rows
-- with no CIN, each get their own person; the ambiguous ones are flagged.
INSERT INTO "students__person" ("cin", "name", "email", "first_student_id", "match_method")
SELECT s."cin", MIN(s."name"), MIN(s."email"), MIN(s."id"), 'cin'
  FROM "students__student" s
 WHERE s."deleted_at" IS NULL AND s."cin" IS NOT NULL AND s."cin" <> ''
 GROUP BY s."cin"
HAVING count(DISTINCT lower(btrim(coalesce(s."name", '')))) = 1
ON CONFLICT ("cin") WHERE "deleted_at" IS NULL AND "cin" IS NOT NULL DO NOTHING;

UPDATE "students__student" s SET "person_id" = p."id"
  FROM "students__person" p
 WHERE p."cin" = s."cin" AND p."match_method" = 'cin'
   AND s."deleted_at" IS NULL AND s."person_id" IS NULL;

INSERT INTO "students__person" ("cin", "name", "email", "first_student_id", "match_method", "needs_review")
SELECT NULL, s."name", s."email", s."id", 'singleton', (s."cin" IS NOT NULL AND s."cin" <> '')
  FROM "students__student" s
 WHERE s."deleted_at" IS NULL AND s."person_id" IS NULL;

UPDATE "students__student" s SET "person_id" = p."id"
  FROM "students__person" p
 WHERE p."first_student_id" = s."id" AND p."match_method" = 'singleton'
   AND s."deleted_at" IS NULL AND s."person_id" IS NULL;

-- Before carrying identity onto the enrolments, collapse any that would land on
-- the same (person, year). This is REQUIRED for replay-safety, not a nicety: the
-- runtime plugin track may already have created
-- students__enrollment_person_year_active_key (its 0015) on this schema, in which
-- case assigning person_id below would violate it and abort the migration. The
-- Prisma track's own merge runs in a LATER migration, so it cannot help here.
--
-- Same tiebreak as 0014_merge_duplicate_enrollments — keep the most recently
-- created, soft-delete the rest. Soft, so the row survives as its own audit trail.
UPDATE "students__enrollment" SET "deleted_at" = now(), "updated_at" = now()
 WHERE "id" IN (
   SELECT "id" FROM (
     SELECT e."id", row_number() OVER (
              PARTITION BY s."person_id", e."academic_year_id"
              ORDER BY e."created_at" DESC, e."id" DESC) AS rn
       FROM "students__enrollment" e
       JOIN "students__student" s ON s."id" = e."student_id"
      WHERE e."deleted_at" IS NULL AND s."person_id" IS NOT NULL
   ) ranked WHERE rn > 1);

UPDATE "students__enrollment" e SET "person_id" = s."person_id", "updated_at" = now()
  FROM "students__student" s
 WHERE s."id" = e."student_id" AND e."person_id" IS DISTINCT FROM s."person_id";

-- NOTE: no UNIQUE(person_id, academic_year_id) index is created. 59 enrolments
-- in iteam_university would collide, because 59 people appear TWICE in the same
-- academic year — genuine duplicate records (identical names) that the school
-- must resolve. See docs/db-audit/IDENTITY_RESOLUTION.md.
