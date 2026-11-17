-- Specification rules for the PFE workflow: task validation by the company, journal edit
-- window / unlock / comments, document versions + letter regeneration, PV grid and reopening,
-- defense juries, and the daily-reminder ledger. Mirrors plugin migration 0013_pfe_cdc_rules
-- verbatim (every statement idempotent) so it coexists with the runtime provisioner.
ALTER TABLE internships__milestone
  ADD COLUMN IF NOT EXISTS validated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS validated_by TEXT;
ALTER TABLE internships__logbook_entry
  ADD COLUMN IF NOT EXISTS unlocked_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS unlocked_by    TEXT;
-- internships__document is created by the plugin runtime (0002), never by a Prisma migration.
DO $$
BEGIN
  IF to_regclass('internships__document') IS NOT NULL THEN
    ALTER TABLE internships__document
      ADD COLUMN IF NOT EXISTS superseded_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS superseded_by BIGINT;
    CREATE INDEX IF NOT EXISTS idx_internships__document_internship_kind ON internships__document (internship_id, kind);
  END IF;
END $$;
ALTER TABLE internships__internship
  ADD COLUMN IF NOT EXISTS letter_needs_regeneration BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE internships__pv
  ADD COLUMN IF NOT EXISTS technical_grade NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS reopen_count    INTEGER NOT NULL DEFAULT 0;
ALTER TABLE internships__pv_jury
  ADD COLUMN IF NOT EXISTS scores          JSONB,
  ADD COLUMN IF NOT EXISTS technical_grade NUMERIC(5,2);
ALTER TABLE internships__defense
  ADD COLUMN IF NOT EXISTS jury JSONB NOT NULL DEFAULT '[]'::jsonb;
CREATE TABLE IF NOT EXISTS internships__journal_comment (
  id            BIGSERIAL PRIMARY KEY,
  internship_id BIGINT NOT NULL REFERENCES internships__internship(id) ON DELETE CASCADE,
  entry_id      UUID NOT NULL REFERENCES internships__logbook_entry(id) ON DELETE CASCADE,
  author_id     TEXT,
  author_name   TEXT,
  author_role   TEXT NOT NULL,
  body          TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_internships__journal_comment_entry ON internships__journal_comment (entry_id, created_at);
CREATE TABLE IF NOT EXISTS internships__reminder_log (
  internship_id BIGINT NOT NULL REFERENCES internships__internship(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,
  day           DATE NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (internship_id, kind, day)
);
-- One VALIDATED academic supervision per stage: a change goes through a new
-- proposal, and validating it moves the previous one to 'replaced'.
CREATE UNIQUE INDEX IF NOT EXISTS uq_internships__supervision_request_validated
  ON internships__supervision_request (internship_id) WHERE status = 'validated';
