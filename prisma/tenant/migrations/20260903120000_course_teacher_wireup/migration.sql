-- Twin of plugins/courses 0008_course_teacher_backfill. Written idempotently so
-- it coexists with the runtime tenant provisioner (which creates the same
-- objects from the plugin manifest) and replays safely on an aligned schema.

-- courses__course_teacher itself was created months ago by the iteam parity
-- migration (20260815174229) and then read by nothing: every course read and
-- write still used the single scalar courses__course.teacher_id. It is now the
-- source of truth for "who teaches this course" (0..N teachers), so the legacy
-- scalar is backfilled into it.
--
-- courses__course.teacher_id is deliberately NOT dropped: it is kept in sync as
-- the FIRST member of the set, both so the remaining single-teacher consumers
-- (the fiche-matière PDF, importers) keep resolving a name, and because a DROP
-- in the template align diff makes scripts/prisma-migrate-tenants.sh refuse,
-- which stalls every deploy (see prisma/README.md).

-- "Which courses does this teacher teach" is asked on EVERY scoped request
-- (ScopeService builds a teacher's course authority from courses.list
-- {teacherId}); the composite PK only indexes the course_id prefix.
CREATE INDEX IF NOT EXISTS "idx_courses__course_teacher_teacher"
  ON "courses__course_teacher" ("teacher_id");

-- course_id is TEXT here, id is BIGSERIAL on courses__course, hence ::text.
INSERT INTO "courses__course_teacher" ("course_id", "teacher_id")
SELECT "id"::text, "teacher_id" FROM "courses__course" WHERE "teacher_id" IS NOT NULL
ON CONFLICT DO NOTHING;
