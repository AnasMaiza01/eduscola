-- Internship types (configuration), status history and defense logistics.
-- Mirrors plugin migration 0011_internship_types_workflow; idempotent so it
-- coexists with the runtime provisioner that stands up brand-new tenants.
CREATE TABLE IF NOT EXISTS "internships__type" (
  "id" BIGSERIAL NOT NULL,
  "code" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "description" TEXT,
  "is_diploma" BOOLEAN NOT NULL DEFAULT false,
  "requires_convention" BOOLEAN NOT NULL DEFAULT true,
  "requires_academic_supervisor" BOOLEAN NOT NULL DEFAULT true,
  "requires_company_supervisor" BOOLEAN NOT NULL DEFAULT true,
  "requires_logbook" BOOLEAN NOT NULL DEFAULT false,
  "requires_report" BOOLEAN NOT NULL DEFAULT false,
  "requires_defense" BOOLEAN NOT NULL DEFAULT false,
  "min_weeks" INTEGER,
  "min_hours" DECIMAL(8, 2),
  "required_documents" JSONB NOT NULL DEFAULT '[]',
  "completion_documents" JSONB NOT NULL DEFAULT '[]',
  "legal_reference" TEXT,
  "program_id" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "sort_order" INTEGER NOT NULL DEFAULT 100,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "internships__type_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "internships__type_code_key" ON "internships__type" ("code");

ALTER TABLE "internships__internship"
  ADD COLUMN IF NOT EXISTS "type_id" BIGINT,
  ADD COLUMN IF NOT EXISTS "defense_date" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "defense_location" TEXT,
  ADD COLUMN IF NOT EXISTS "defense_jury" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'internships__internship_type_id_fkey'
  ) THEN
    ALTER TABLE "internships__internship"
      ADD CONSTRAINT "internships__internship_type_id_fkey"
      FOREIGN KEY ("type_id") REFERENCES "internships__type"("id")
      ON DELETE SET NULL ON UPDATE NO ACTION;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "internships__event" (
  "id" BIGSERIAL NOT NULL,
  "internship_id" BIGINT NOT NULL,
  "kind" TEXT NOT NULL,
  "from_status" TEXT,
  "to_status" TEXT,
  "actor_id" TEXT,
  "actor_name" TEXT,
  "actor_role" TEXT,
  "reason" TEXT,
  "details" JSONB,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "internships__event_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'internships__event_internship_id_fkey'
  ) THEN
    ALTER TABLE "internships__event"
      ADD CONSTRAINT "internships__event_internship_id_fkey"
      FOREIGN KEY ("internship_id") REFERENCES "internships__internship"("id")
      ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "idx_internships__event_internship"
  ON "internships__event" ("internship_id", "created_at");
