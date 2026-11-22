-- Per-request placeholder values (manual + AI suggestions under review) and
-- school-level documents settings. Mirrors plugin migration
-- 0012_request_fields_and_settings (every statement idempotent) so it coexists
-- with the runtime provisioner. Constraint names are Postgres's defaults, which
-- are the names Prisma expects (…_request_id_fkey, …_request_id_placeholder_key).
CREATE TABLE IF NOT EXISTS documents__request_field (
  id                      BIGSERIAL PRIMARY KEY,
  request_id              BIGINT NOT NULL REFERENCES documents__document_request(id) ON DELETE CASCADE,
  placeholder             TEXT NOT NULL,
  manual_value            TEXT,
  manual_by               TEXT,
  manual_by_user_id       TEXT,
  manual_at               TIMESTAMPTZ,
  ai_value                TEXT,
  ai_confidence           NUMERIC(4,3),
  ai_reason               TEXT,
  ai_model                TEXT,
  ai_status               TEXT,
  ai_suggested_by         TEXT,
  ai_suggested_by_user_id TEXT,
  ai_suggested_at         TIMESTAMPTZ,
  ai_decided_by           TEXT,
  ai_decided_by_user_id   TEXT,
  ai_decided_at           TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (request_id, placeholder)
);
CREATE INDEX IF NOT EXISTS idx_documents__request_field_request
  ON documents__request_field (request_id);

CREATE TABLE IF NOT EXISTS documents__setting (
  key         TEXT PRIMARY KEY,
  value       JSONB NOT NULL,
  updated_by  TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
