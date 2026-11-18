-- "Stages & PFE" spec alignment: internship nature, academic authorizations, jury members per
-- defense, company evaluation score, and the rapport-final / convocation document types.
-- Mirrors plugin migration 0015_stages_spec_alignment (every statement idempotent) so it
-- coexists with the runtime provisioner.
ALTER TABLE internships__type ADD COLUMN IF NOT EXISTS nature TEXT;
UPDATE internships__type
   SET nature = CASE WHEN pfe_workflow THEN 'pfe' WHEN code = 'facultatif' THEN 'optional' ELSE 'mandatory' END
 WHERE nature IS NULL;
ALTER TABLE internships__internship
  ADD COLUMN IF NOT EXISTS company_evaluation_score        NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS company_evaluation_submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS company_evaluation_submitted_by TEXT;
CREATE TABLE IF NOT EXISTS internships__authorization (
  id              BIGSERIAL PRIMARY KEY,
  internship_id   BIGINT NOT NULL REFERENCES internships__internship(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL,
  granted_by      TEXT NOT NULL,
  granted_by_name TEXT,
  granted_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at      TIMESTAMPTZ,
  revoked_by      TEXT,
  revoke_reason   TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_internships__authorization_internship ON internships__authorization (internship_id, kind);
-- Partial: one active authorization per kind. Not declared in schema.prisma (Prisma cannot express it).
CREATE UNIQUE INDEX IF NOT EXISTS uq_internships__authorization_active
  ON internships__authorization (internship_id, kind) WHERE revoked_at IS NULL;
CREATE TABLE IF NOT EXISTS internships__jury_member (
  id         BIGSERIAL PRIMARY KEY,
  defense_id BIGINT NOT NULL REFERENCES internships__defense(id) ON DELETE CASCADE,
  teacher_id TEXT NOT NULL,
  jury_role  TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (defense_id, teacher_id)
);
CREATE INDEX IF NOT EXISTS idx_internships__jury_member_teacher ON internships__jury_member (teacher_id);
INSERT INTO internships__jury_member (defense_id, teacher_id, jury_role)
  SELECT d.id, j->>'teacherId', COALESCE(NULLIF(j->>'role', ''), 'member')
    FROM ONLY internships__defense d, jsonb_array_elements(d.jury) j
   WHERE jsonb_typeof(d.jury) = 'array' AND COALESCE(j->>'teacherId', '') <> ''
ON CONFLICT (defense_id, teacher_id) DO NOTHING;
INSERT INTO internships__document_type (code, label, label_en, formats, phase, built_in, generated, sort_order) VALUES
  ('rapport-final', 'Rapport final', 'Final report', '["pdf"]', 5, true, false, 215),
  ('convocation', 'Convocation à la soutenance', 'Defense notice', '["pdf"]', 5, true, true, 225)
ON CONFLICT (code) DO NOTHING;
