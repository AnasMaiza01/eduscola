import { PluginModule, PluginRegistration } from '@eduscola/contracts';

/**
 * import — database structure ONLY for the AI-assisted CSV/XLSX
 * import-staging pipeline (iteam parity, database-parity-report.md §C.4-8).
 *
 * EduScola's actual import feature (`apps/gateway/src/import/import.controller.ts`)
 * is a simpler, stateless analyze-then-execute flow with no persistence layer.
 * The old ERP's own 5-table staged-review pipeline was flagged, in the parity
 * report, as likely-unused scaffolding rather than core business data — so
 * this plugin exists purely so those tables have somewhere to land if a
 * staged-review import UX is ever built, WITHOUT wiring up any RPC handlers,
 * events, or UI yet.
 *
 * Deliberately NOT added to `apps/server/src/main.ts` / `dev.ts`'s
 * LOADED_PLUGINS — it mirrors `@eduscola/plugin-test-ping`, which is likewise
 * a real, valid, boundary-compliant plugin package that is not part of the
 * running app's plugin list. Its tables are created for real tenants via
 * `npm run prisma:migrate` (the Prisma schema is the source of truth); this
 * manifest's migration exists so the runtime provisioner would create the
 * same tables the moment this plugin is registered and enabled.
 */
const importPlugin: PluginModule = {
  manifest: {
    id: 'import',
    name: 'Import Staging',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'import' },
    publishes: [],
    subscribes: [],
    rpc: [],
    entitlement: 'import',
    migrations: [
      {
        id: '0001_staging_pipeline',
        up: `
          CREATE TABLE IF NOT EXISTS import__file (
            id                BIGSERIAL PRIMARY KEY,
            original_name     TEXT NOT NULL,
            stored_name       TEXT NOT NULL UNIQUE,
            file_path         TEXT NOT NULL,
            mime_type         TEXT NOT NULL,
            file_size         BIGINT NOT NULL,
            file_format       TEXT NOT NULL,
            academic_year_id  TEXT NOT NULL,
            entity_type       TEXT,
            tags              JSONB NOT NULL DEFAULT '[]'::jsonb,
            description       TEXT,
            status            TEXT NOT NULL DEFAULT 'pending',
            import_result     JSONB,
            uploaded_by_id    TEXT,
            deleted_at        TIMESTAMPTZ,
            created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
          );

          CREATE TABLE IF NOT EXISTS import__script (
            id              BIGSERIAL PRIMARY KEY,
            name            TEXT NOT NULL,
            description     TEXT,
            file_format     TEXT NOT NULL,
            target_entity   TEXT NOT NULL,
            config          JSONB NOT NULL,
            sample_data     JSONB,
            source_columns  JSONB,
            usage_count     INTEGER NOT NULL DEFAULT 0,
            last_used_at    TIMESTAMPTZ,
            is_active       BOOLEAN NOT NULL DEFAULT true,
            created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
          );

          CREATE TABLE IF NOT EXISTS import__staging_workspace (
            id                BIGSERIAL PRIMARY KEY,
            name              TEXT NOT NULL,
            description       TEXT,
            academic_year_id  TEXT NOT NULL,
            status            TEXT NOT NULL DEFAULT 'building',
            statistics        JSONB NOT NULL DEFAULT '{}'::jsonb,
            import_result     JSONB,
            created_by_id     TEXT,
            created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
          );

          CREATE TABLE IF NOT EXISTS import__staged_entity (
            id                    BIGSERIAL PRIMARY KEY,
            workspace_id          BIGINT NOT NULL REFERENCES import__staging_workspace(id) ON DELETE CASCADE,
            entity_type           TEXT NOT NULL,
            fingerprint           TEXT NOT NULL,
            display_name          TEXT,
            data                  JSONB NOT NULL,
            source_data           JSONB,
            source_file_id        BIGINT REFERENCES import__file(id) ON DELETE SET NULL,
            source_row_number     INTEGER,
            status                TEXT NOT NULL DEFAULT 'pending',
            errors                JSONB NOT NULL DEFAULT '[]'::jsonb,
            warnings              JSONB NOT NULL DEFAULT '[]'::jsonb,
            ai_suggestions        JSONB NOT NULL DEFAULT '[]'::jsonb,
            merge_history         JSONB NOT NULL DEFAULT '[]'::jsonb,
            staged_relations      JSONB NOT NULL DEFAULT '{}'::jsonb,
            imported_entity_id    BIGINT,
            is_manually_modified  BOOLEAN NOT NULL DEFAULT false,
            is_reviewed           BOOLEAN NOT NULL DEFAULT false,
            conflict_with_id      BIGINT,
            created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS import__staged_entity_workspace_type_idx
            ON import__staged_entity (workspace_id, entity_type);
          CREATE INDEX IF NOT EXISTS import__staged_entity_workspace_type_status_idx
            ON import__staged_entity (workspace_id, entity_type, status);
          CREATE INDEX IF NOT EXISTS import__staged_entity_workspace_fingerprint_idx
            ON import__staged_entity (workspace_id, fingerprint);

          CREATE TABLE IF NOT EXISTS import__staged_file_import (
            id                  BIGSERIAL PRIMARY KEY,
            workspace_id        BIGINT NOT NULL REFERENCES import__staging_workspace(id) ON DELETE CASCADE,
            import_file_id      BIGINT NOT NULL REFERENCES import__file(id) ON DELETE CASCADE,
            primary_entity_type TEXT,
            config              JSONB NOT NULL,
            ai_confidence       NUMERIC(3, 2),
            ai_warnings         JSONB NOT NULL DEFAULT '[]'::jsonb,
            result              JSONB,
            merge_decisions     JSONB NOT NULL DEFAULT '[]'::jsonb,
            status              TEXT NOT NULL DEFAULT 'pending',
            error_message       TEXT,
            created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
          );`,
        down: `
          DROP TABLE IF EXISTS import__staged_file_import;
          DROP TABLE IF EXISTS import__staged_entity;
          DROP TABLE IF EXISTS import__staging_workspace;
          DROP TABLE IF EXISTS import__script;
          DROP TABLE IF EXISTS import__file;`,
      },
    ],
  },

  // No RPC handlers, events, or UI in this pass — database structure only.
  register(_reg: PluginRegistration): void {},
};

export default importPlugin;
