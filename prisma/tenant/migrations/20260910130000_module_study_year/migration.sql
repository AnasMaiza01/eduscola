-- Feedback #381: a module's position is (année d'études, semestre 1|2), not a
-- semester counted across the whole programme (S1…S6). The old number folds
-- into the pair losslessly (S5 → study_year 3, semester 1) — except for rows
-- the iteam parity import already stored per-year, which carry level '1A'/'2A'
-- and semester 1|2: there the year comes from `level`. Only rows still without
-- a study_year are touched, so re-running is a no-op — it re-runs on tenants
-- the runtime provisioner has already updated (modules 0006, prisma/README.md).
ALTER TABLE "modules__module" ADD COLUMN IF NOT EXISTS "study_year" INTEGER;

UPDATE "modules__module"
   SET "study_year" = CASE WHEN "level" ~ '^[0-9]' THEN substring("level" from '^([0-9]+)')::int
                           ELSE (("semester" - 1) / 2) + 1 END,
       "semester"   = (("semester" - 1) % 2) + 1
 WHERE "study_year" IS NULL AND "semester" >= 1;
