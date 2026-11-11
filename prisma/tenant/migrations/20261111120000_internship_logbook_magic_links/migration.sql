-- Weekly digital logbook entries for internships.
CREATE TABLE IF NOT EXISTS "internships__logbook_entry" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "internship_id" BIGINT NOT NULL,
  "week_number" INTEGER NOT NULL,
  "start_date" DATE NOT NULL,
  "end_date" DATE NOT NULL,
  "tasks_summary" TEXT NOT NULL,
  "skills_used" TEXT NOT NULL,
  "hours_logged" NUMERIC(10, 2) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'submitted',
  "supervisor_feedback" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "internships__logbook_entry_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'internships__logbook_entry_internship_id_fkey'
  ) THEN
    ALTER TABLE "internships__logbook_entry"
      ADD CONSTRAINT "internships__logbook_entry_internship_id_fkey"
      FOREIGN KEY ("internship_id") REFERENCES "internships__internship"("id")
      ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "idx_internships__logbook_entry_internship"
  ON "internships__logbook_entry" ("internship_id", "week_number");

-- External supervisor magic-link tokens (token stored hashed).
CREATE TABLE IF NOT EXISTS "internships__external_token" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "internship_id" BIGINT NOT NULL,
  "token" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "used_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "internships__external_token_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'internships__external_token_internship_id_fkey'
  ) THEN
    ALTER TABLE "internships__external_token"
      ADD CONSTRAINT "internships__external_token_internship_id_fkey"
      FOREIGN KEY ("internship_id") REFERENCES "internships__internship"("id")
      ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "internships__external_token_token_key"
  ON "internships__external_token" ("token");

CREATE INDEX IF NOT EXISTS "idx_internships__external_token_internship"
  ON "internships__external_token" ("internship_id");
