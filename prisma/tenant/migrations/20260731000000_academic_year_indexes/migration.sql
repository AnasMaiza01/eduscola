-- Academic-year query-path indexes (the Prisma twin of the academic-year
-- manifest migrations: students 0005, classes 0005, grades 0003, exams 0003,
-- scheduling 0004/0005, programs 0003).
--
-- Written with IF NOT EXISTS on purpose: the runtime provisioner applies the
-- plugin manifest migrations to tenants it creates, so these indexes often
-- already exist by the time this runs. A plain CREATE INDEX would abort the
-- migration for every such tenant.
CREATE INDEX IF NOT EXISTS "idx_students__student_academic_year" ON "students__student" ("academic_year_id");
CREATE INDEX IF NOT EXISTS "idx_classes__cohort_academic_year" ON "classes__cohort" ("academic_year_id");
CREATE INDEX IF NOT EXISTS "idx_grades__grade_academic_year" ON "grades__grade" ("academic_year_id");
CREATE INDEX IF NOT EXISTS "idx_exams__exam_academic_year" ON "exams__exam" ("academic_year_id");
CREATE INDEX IF NOT EXISTS "idx_programs__program_academic_year" ON "programs__program" ("academic_year_id");
CREATE INDEX IF NOT EXISTS "idx_scheduling__calendar_event_academic_year" ON "scheduling__calendar_event" ("academic_year_id");
CREATE INDEX IF NOT EXISTS "idx_scheduling__timetable_slot_academic_year" ON "scheduling__timetable_slot" ("academic_year_id");
