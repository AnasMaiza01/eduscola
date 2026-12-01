-- Internships rebuilt from zero (2026-11-30, owner's decision: "start from zero, drop data").
--
-- 1. Drops the 24 tables of the old module (offers, companies, PFE phases, PV, the stages.*
--    permission matrix, ...). CASCADE also removes the per-year copies (INHERITS children) of a
--    tenant split into year schemas. At the time of writing no school had a single internship
--    file; iteam_university lost 11 companies, 5 offers and 5 applications, accepted by the owner.
-- 2. Creates the new module's six tables under NEW names, so a replay of this migration (the
--    fan-out replays post-baseline migrations on a ledger-less tenant) can never drop new data.
--
-- Mirrors plugin migrations v3_0001_drop_legacy and v3_0002_stages (plugins/internships), which
-- are what a tenant provisioned at runtime runs. Idempotent: IF EXISTS / IF NOT EXISTS throughout.

DROP TABLE IF EXISTS
  internships__pv_jury, internships__pv, internships__jury_member, internships__defense,
  internships__authorization, internships__milestone, internships__supervision_request,
  internships__journal_comment, internships__reminder_log, internships__logbook_entry,
  internships__external_token, internships__event, internships__document,
  internships__application, internships__offer, internships__company_fallback_access,
  internships__company_contact, internships__company, internships__internship,
  internships__type, internships__settings, internships__document_type,
  internships__teacher_quota, internships__role_grant
CASCADE;

CREATE TABLE IF NOT EXISTS internships__stage_type (
  id                BIGSERIAL PRIMARY KEY,
  code              TEXT NOT NULL,
  label             TEXT NOT NULL,
  cycle             TEXT,
  study_year        INTEGER,
  period            TEXT,
  min_months        INTEGER,
  max_months        INTEGER,
  requires_academic BOOLEAN NOT NULL DEFAULT false,
  has_defence       BOOLEAN NOT NULL DEFAULT false,
  active            BOOLEAN NOT NULL DEFAULT true,
  sort_order        INTEGER NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS internships__stage_type_code_key ON internships__stage_type (code);

CREATE TABLE IF NOT EXISTS internships__stage (
  id                       BIGSERIAL PRIMARY KEY,
  student_id               TEXT NOT NULL,
  type_id                  BIGINT NOT NULL,
  status                   TEXT NOT NULL DEFAULT 'draft',
  company                  TEXT NOT NULL,
  company_city             TEXT,
  subject                  TEXT NOT NULL,
  start_date               DATE NOT NULL,
  end_date                 DATE NOT NULL,
  supervisor_name          TEXT,
  supervisor_email         TEXT,
  supervisor_phone         TEXT,
  supervisor_job_title     TEXT,
  academic_teacher_id      TEXT,
  staff_note               TEXT,
  defence_at               TIMESTAMP(6),
  defence_room             TEXT,
  jury_teacher_ids         TEXT[] NOT NULL DEFAULT '{}',
  final_grade              NUMERIC(4,2),
  grade_comment            TEXT,
  company_token_hash       TEXT,
  company_token_expires_at TIMESTAMPTZ,
  company_link_sent_at     TIMESTAMPTZ,
  company_confirmed_at     TIMESTAMPTZ,
  company_grade            NUMERIC(4,2),
  company_comment          TEXT,
  company_evaluated_at     TIMESTAMPTZ,
  submitted_at             TIMESTAMPTZ,
  decided_at               TIMESTAMPTZ,
  created_by               TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT internships__stage_type_id_fkey FOREIGN KEY (type_id)
    REFERENCES internships__stage_type (id) ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE INDEX IF NOT EXISTS internships__stage_student_id_idx ON internships__stage (student_id);
CREATE INDEX IF NOT EXISTS internships__stage_type_id_idx ON internships__stage (type_id);
CREATE INDEX IF NOT EXISTS internships__stage_academic_teacher_id_idx ON internships__stage (academic_teacher_id);
CREATE UNIQUE INDEX IF NOT EXISTS internships__stage_company_token_hash_key ON internships__stage (company_token_hash);

CREATE TABLE IF NOT EXISTS internships__stage_file (
  id          BIGSERIAL PRIMARY KEY,
  stage_id    BIGINT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'agreement',
  filename    TEXT NOT NULL,
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL DEFAULT 0,
  data        BYTEA NOT NULL,
  uploaded_by TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS internships__stage_file_stage_id_idx ON internships__stage_file (stage_id);

CREATE TABLE IF NOT EXISTS internships__journal_entry (
  id         BIGSERIAL PRIMARY KEY,
  stage_id   BIGINT NOT NULL,
  week_start DATE NOT NULL,
  body       TEXT NOT NULL,
  author_id  TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS internships__journal_entry_stage_id_week_start_key ON internships__journal_entry (stage_id, week_start);

CREATE TABLE IF NOT EXISTS internships__journal_note (
  id          BIGSERIAL PRIMARY KEY,
  entry_id    BIGINT NOT NULL,
  author_id   TEXT,
  author_name TEXT,
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT internships__journal_note_entry_id_fkey FOREIGN KEY (entry_id)
    REFERENCES internships__journal_entry (id) ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE INDEX IF NOT EXISTS internships__journal_note_entry_id_idx ON internships__journal_note (entry_id);

CREATE TABLE IF NOT EXISTS internships__stage_log (
  id          BIGSERIAL PRIMARY KEY,
  stage_id    BIGINT NOT NULL,
  action      TEXT NOT NULL,
  from_status TEXT,
  to_status   TEXT,
  actor_id    TEXT,
  actor_name  TEXT,
  reason      TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS internships__stage_log_stage_id_idx ON internships__stage_log (stage_id);
