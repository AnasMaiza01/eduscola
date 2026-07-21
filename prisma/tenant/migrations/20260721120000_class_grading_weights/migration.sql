-- Per-class CC/Exam grading weights (the Prisma twin of the classes plugin's
-- `0004_class_grading_weights` manifest migration).
--
-- Written with IF NOT EXISTS on purpose: the runtime provisioner applies the
-- plugin manifest migration to tenants it creates, so these columns often
-- already exist by the time this runs. A plain ADD COLUMN would abort the
-- migration for every such tenant.
--
-- On BOTH tables because a grade's class_id may reference either — eduscola2
-- tenants grade against classes__class, imported iTeam data against
-- classes__cohort. NULL means "no override": fall back to the program formula.
ALTER TABLE "classes__class"  ADD COLUMN IF NOT EXISTS "cc_weight"   INTEGER,
                              ADD COLUMN IF NOT EXISTS "exam_weight" INTEGER;
ALTER TABLE "classes__cohort" ADD COLUMN IF NOT EXISTS "cc_weight"   INTEGER,
                              ADD COLUMN IF NOT EXISTS "exam_weight" INTEGER;
