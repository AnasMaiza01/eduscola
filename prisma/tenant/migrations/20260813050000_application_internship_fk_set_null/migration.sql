-- Deleting an internship ("cancel internship") must never hard-fail on an
-- accepted application that links back to it. Mirrors the internships
-- plugin's own runtime migration 0008_application_internship_fk_set_null.
ALTER TABLE "internships__application" DROP CONSTRAINT IF EXISTS "internships__application_internship_id_fkey";
ALTER TABLE "internships__application" ADD CONSTRAINT "internships__application_internship_id_fkey"
  FOREIGN KEY ("internship_id") REFERENCES "internships__internship"("id") ON DELETE SET NULL;
