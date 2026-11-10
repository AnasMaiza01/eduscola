-- A séance may teach a PERSONALISED subject that has no course record:
-- `matiere_label` holds its name and `matiere_id` stays NULL. An ordinary
-- séance keeps its course id.
ALTER TABLE "planning__seance" ALTER COLUMN "matiere_id" DROP NOT NULL;
ALTER TABLE "planning__seance" ADD COLUMN IF NOT EXISTS "matiere_label" TEXT;
