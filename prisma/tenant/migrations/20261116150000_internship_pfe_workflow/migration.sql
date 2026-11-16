-- PFE workflow: settings, document types, teacher quota, supervision requests, milestones,
-- defenses, jury PV, and the new columns. Mirrors plugin migration 0012_pfe_workflow verbatim
-- (every statement idempotent) so it coexists with the runtime provisioner.
CREATE TABLE IF NOT EXISTS internships__settings (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS internships__document_type (
  code       TEXT PRIMARY KEY,
  label      TEXT NOT NULL,
  label_en   TEXT,
  formats    JSONB NOT NULL DEFAULT '["pdf","png","jpg","docx"]'::jsonb,
  max_mb     INTEGER,
  phase      INTEGER,
  built_in   BOOLEAN NOT NULL DEFAULT false,
  generated  BOOLEAN NOT NULL DEFAULT false,
  is_active  BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO internships__document_type (code, label, label_en, formats, phase, built_in, generated, sort_order) VALUES
  ('convention', 'Convention de stage', 'Internship agreement', '["pdf","png","jpg","docx"]', 1, true, false, 10),
  ('demande', 'Demande de stage', 'Internship request', '["pdf","png","jpg","docx"]', 1, true, false, 20),
  ('attestation-assurance', 'Attestation d’assurance', 'Insurance certificate', '["pdf","png","jpg","docx"]', 1, true, false, 30),
  ('livret', 'Livret de stage', 'Internship booklet', '["pdf","png","jpg","docx"]', NULL, true, false, 40),
  ('journal', 'Journal de stage', 'Internship journal', '["pdf","png","jpg","docx","xlsx"]', 4, true, false, 50),
  ('fiche-evaluation', 'Fiche d’évaluation', 'Evaluation form', '["pdf","png","jpg","docx","xlsx"]', 5, true, false, 60),
  ('autorisation-pfe', 'Autorisation PFE', 'Final-project authorization', '["pdf","png","jpg","docx"]', NULL, true, false, 70),
  ('charte', 'Charte de stage', 'Internship charter', '["pdf","png","jpg","docx"]', NULL, true, false, 80),
  ('cahier-charges', 'Cahier des charges', 'Specifications', '["pdf","png","jpg","docx"]', 1, true, false, 90),
  ('feuille-presence', 'Feuille de présence', 'Attendance sheet', '["pdf","png","jpg","docx"]', NULL, true, false, 100),
  ('avenant', 'Avenant', 'Amendment', '["pdf","png","jpg","docx"]', NULL, true, false, 110),
  ('pv-soutenance', 'PV de soutenance (scan)', 'Defense report (scan)', '["pdf","png","jpg","docx"]', 5, true, false, 120),
  ('attestation-stage', 'Attestation de stage', 'Internship certificate', '["pdf","png","jpg","docx"]', 5, true, false, 130),
  ('accord-confidentialite', 'Accord de confidentialité', 'Non-disclosure agreement', '["pdf","png","jpg","docx"]', NULL, true, false, 140),
  ('declaration-accident', 'Déclaration d’accident', 'Accident report', '["pdf","png","jpg","docx"]', NULL, true, false, 150),
  ('autre', 'Autre document', 'Other document', '["pdf","png","jpg","docx"]', NULL, true, false, 160),
  ('fiche-eval-scan', 'Fiche d’évaluation signée (scan)', 'Signed evaluation sheet (scan)', '["pdf","png","jpg","docx"]', 5, true, false, 170),
  ('autorisation-entreprise', 'Autorisation de l’entreprise', 'Company authorization', '["pdf","png","jpg","docx"]', 4, true, false, 180),
  ('lettre-affectation', 'Lettre d’affectation', 'Assignment letter', '["pdf"]', 1, true, true, 190),
  ('pv-jury', 'PV de soutenance', 'Defense report', '["pdf"]', 5, true, true, 200)
ON CONFLICT (code) DO NOTHING;
CREATE TABLE IF NOT EXISTS internships__teacher_quota (
  teacher_id   TEXT PRIMARY KEY,
  max_students INTEGER NOT NULL,
  updated_by   TEXT,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE internships__type
  ADD COLUMN IF NOT EXISTS pfe_workflow BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS min_months   INTEGER,
  ADD COLUMN IF NOT EXISTS max_months   INTEGER;
ALTER TABLE internships__internship
  ADD COLUMN IF NOT EXISTS speciality                    TEXT,
  ADD COLUMN IF NOT EXISTS company_supervisor_first_name TEXT,
  ADD COLUMN IF NOT EXISTS company_supervisor_last_name  TEXT,
  ADD COLUMN IF NOT EXISTS company_supervisor_user_id    TEXT,
  ADD COLUMN IF NOT EXISTS company_authorized            BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS company_authorized_at         TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS company_authorized_by         TEXT;
-- Every pre-existing document counts as validated: review only applies to new student uploads.
-- internships__document is created by the plugin runtime (0002), never by a Prisma migration, so a
-- tenant that never ran it simply has nothing to alter.
DO $$
BEGIN
  IF to_regclass('internships__document') IS NOT NULL THEN
    ALTER TABLE internships__document
      ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'validated',
      ADD COLUMN IF NOT EXISTS review_reason TEXT,
      ADD COLUMN IF NOT EXISTS reviewed_by   TEXT,
      ADD COLUMN IF NOT EXISTS reviewed_at   TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS locked        BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS sha256        TEXT,
      ADD COLUMN IF NOT EXISTS supersedes_id BIGINT,
      ADD COLUMN IF NOT EXISTS uploaded_by   TEXT;
  END IF;
END $$;
ALTER TABLE internships__logbook_entry
  ADD COLUMN IF NOT EXISTS entry_date    DATE,
  ADD COLUMN IF NOT EXISTS difficulties  TEXT,
  ADD COLUMN IF NOT EXISTS work_mode     TEXT,
  ADD COLUMN IF NOT EXISTS milestone_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS reviewed_by   TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_internships__logbook_entry_day
  ON internships__logbook_entry (internship_id, entry_date) WHERE entry_date IS NOT NULL;
CREATE TABLE IF NOT EXISTS internships__supervision_request (
  id            BIGSERIAL PRIMARY KEY,
  internship_id BIGINT NOT NULL REFERENCES internships__internship(id) ON DELETE CASCADE,
  teacher_id    TEXT NOT NULL,
  initiator     TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending',
  reason        TEXT,
  requested_by  TEXT,
  decided_by    TEXT,
  decided_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_internships__supervision_request_internship ON internships__supervision_request (internship_id);
CREATE INDEX IF NOT EXISTS idx_internships__supervision_request_teacher ON internships__supervision_request (teacher_id, status);
CREATE TABLE IF NOT EXISTS internships__milestone (
  id            BIGSERIAL PRIMARY KEY,
  internship_id BIGINT NOT NULL REFERENCES internships__internship(id) ON DELETE CASCADE,
  title         TEXT NOT NULL,
  weight        INTEGER NOT NULL DEFAULT 1,
  due_date      DATE,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_by    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_internships__milestone_internship ON internships__milestone (internship_id);
CREATE TABLE IF NOT EXISTS internships__defense (
  id            BIGSERIAL PRIMARY KEY,
  internship_id BIGINT NOT NULL REFERENCES internships__internship(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'requested',
  scheduled_at  TIMESTAMPTZ,
  location      TEXT,
  reason        TEXT,
  requested_by  TEXT,
  decided_by    TEXT,
  decided_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_internships__defense_internship ON internships__defense (internship_id);
CREATE TABLE IF NOT EXISTS internships__pv (
  id            BIGSERIAL PRIMARY KEY,
  internship_id BIGINT NOT NULL UNIQUE REFERENCES internships__internship(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'open',
  final_grade   NUMERIC(5,2),
  locked_by     TEXT,
  locked_at     TIMESTAMPTZ,
  document_id   BIGINT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS internships__pv_jury (
  id           BIGSERIAL PRIMARY KEY,
  pv_id        BIGINT NOT NULL REFERENCES internships__pv(id) ON DELETE CASCADE,
  teacher_id   TEXT NOT NULL,
  jury_role    TEXT NOT NULL,
  grade        NUMERIC(5,2),
  comment      TEXT,
  submitted_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (pv_id, teacher_id)
);
-- A brand-new tenant (no internship yet) gets the PFE type wired to the workflow with the
-- usual paperwork; an existing school's PFE type is left exactly as configured.
UPDATE internships__type
   SET pfe_workflow = true,
       required_documents = '["demande","convention","attestation-assurance","cahier-charges"]'::jsonb,
       completion_documents = '["fiche-eval-scan"]'::jsonb
 WHERE code = 'pfe' AND NOT pfe_workflow
   AND required_documents = '[]'::jsonb AND completion_documents = '[]'::jsonb
   AND NOT EXISTS (SELECT 1 FROM internships__internship);
