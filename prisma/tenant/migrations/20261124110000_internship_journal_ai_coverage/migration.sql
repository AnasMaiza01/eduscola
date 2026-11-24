-- `journal_ai` progress formula (feedback #519): on each validated journal entry, the tasks of
-- the specifications the AI found it covers. NULL = not compared yet. Mirrors plugin migration
-- 0018_journal_ai_coverage (idempotent) so it coexists with the runtime provisioner.
ALTER TABLE internships__logbook_entry
  ADD COLUMN IF NOT EXISTS ai_milestone_ids JSONB;
