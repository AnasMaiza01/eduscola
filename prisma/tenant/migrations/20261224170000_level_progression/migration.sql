-- Configured level progression (Scolarité › Réinscriptions): a level of a programme, where it
-- leads, and the class labels that name it. Shared tables (packages/contracts/src/table-placement.ts).
-- Mirrors students plugin 0018_level_progression. Idempotent: the runtime may have created them.

CREATE TABLE IF NOT EXISTS students__level (
  id                BIGSERIAL PRIMARY KEY,
  program_id        TEXT NOT NULL,
  next_level_id     BIGINT,
  end_of_curriculum BOOLEAN NOT NULL DEFAULT false,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS students__level_program_id_idx ON students__level (program_id);

CREATE TABLE IF NOT EXISTS students__level_alias (
  id         BIGSERIAL PRIMARY KEY,
  level_id   BIGINT NOT NULL,
  program_id TEXT NOT NULL,
  label      TEXT NOT NULL,
  label_key  TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS students__level_alias_program_label_key ON students__level_alias (program_id, label_key);
CREATE INDEX IF NOT EXISTS students__level_alias_level_id_idx ON students__level_alias (level_id);
