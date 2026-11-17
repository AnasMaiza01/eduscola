-- Stages module permissions: role → stages.* grants per school. Mirrors plugin
-- migration 0014_stages_permissions verbatim (idempotent, coexists with the runtime provisioner).
CREATE TABLE IF NOT EXISTS internships__role_grant (
  role_id     TEXT PRIMARY KEY,
  permissions TEXT[] NOT NULL DEFAULT '{}',
  is_default  BOOLEAN NOT NULL DEFAULT true,
  updated_by  TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
