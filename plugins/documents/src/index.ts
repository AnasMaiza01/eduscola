import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  DocumentTypeResponse,
  DocumentRequestResponse,
  DocumentRequestStatus,
  DocumentPdfKind,
  DocumentTemplateContent,
  extractTemplatePlaceholders,
  DOCUMENT_TEMPLATE_KINDS,
  FINANCE_TEMPLATE_KINDS,
  CreateDocumentTypeSchema,
  UpdateDocumentTypeSchema,
  RequestDocumentSchema,
  UpdateDocumentRequestStatusSchema,
  ArchiveDocumentRequestSchema,
  UploadStudentDocumentSchema,
  UploadEditedDocumentRequestPdfSchema,
  UploadDocumentTypeTemplateSchema,
  UploadGeneratedDocumentTemplateSchema,
  SetRequestFieldSchema,
  DecideRequestFieldSchema,
  StoreAiFieldSuggestionsSchema,
  DOCUMENT_SETTING_KEYS,
  RequestFieldAiStatus,
  sanitizeRequestFieldValue,
  StartArchiveFileSchema,
  AppendArchiveChunkSchema,
  ArchiveFileResponse,
  ARCHIVE_CHUNK_BYTES,
  ARCHIVE_TRASH_DAYS,
} from '@eduscola/contracts';

/** The first zod issue as a real message (plugins depend on contracts only, so typed structurally). */
function firstIssue(error: { issues: Array<{ message: string; path: Array<string | number> }> }): string {
  const issue = error.issues[0];
  if (!issue) return 'invalid input';
  return issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message;
}

/**
 * Documents — administrative document workflow (iteam/Audexy parity).
 *
 * Two OWN tables: documents__document_type (catalogue: attestation kinds, a
 * requires_signature flag for parent e-signature, and an optional pdf_kind
 * telling the gateway which server-rendered PDF template fulfils the request)
 * and documents__document_request (per-student lifecycle requested → ready →
 * delivered, or rejected; in-plugin FK to the type). The e-signature is a
 * record (who + when), not a cryptographic signature — matching the source
 * system. studentId is validated over the bus BEFORE any tx. Isolation is by
 * SCHEMA: rows live in t_<tenant>.documents__*.
 *
 * Archive (migration 0003): an Admin archives delivered/rejected requests so
 * the active ledger stays clean. Archived rows keep their data (the request is
 * the school's record) but are hidden from active lists and the student's own
 * list; `listArchived` and `restore` bring them back.
 */

interface TypeRow {
  id: string;
  name: string;
  description: string | null;
  requires_signature: boolean;
  pdf_kind: DocumentPdfKind | null;
  category: string | null;
  is_active: boolean;
  placeholders: string[];
  created_at: string;
  template: string | null;
  template_mime_type: string | null;
  template_size_bytes: number;
  template_uploaded_at: string | null;
  editor_template: DocumentTemplateContent | null;
  is_default_for_finance: boolean;
}
interface RequestRow {
  id: string;
  student_id: string;
  type_id: string;
  type_name: string;
  pdf_kind: DocumentPdfKind | null;
  status: DocumentRequestStatus;
  notes: string | null;
  requires_signature: boolean;
  signed_by: string | null;
  signed_at: string | null;
  archived_at: string | null;
  edited_document_filename: string | null;
  sent_by_school: boolean | null;
  created_at: string;
  updated_at: string;
}

const REQUEST_COLUMNS = `r.id, r.student_id, r.type_id, t.name AS type_name, t.pdf_kind,
  r.status, r.notes, r.requires_signature, r.signed_by, r.signed_at, r.archived_at,
  r.edited_document_filename, r.sent_by_school, r.created_at, r.updated_at`;
const REQUEST_FROM = `FROM documents__document_request r JOIN documents__document_type t ON t.id = r.type_id`;

/** Excludes template_data (BYTEA) — list/CRUD responses stay light; the file's
 *  bytes are only fetched by the dedicated getTypeTemplateFile operation. */
const TYPE_COLUMNS = `id, name, description, requires_signature, pdf_kind, category, is_active, placeholders, created_at,
  template, template_mime_type, template_size_bytes, template_uploaded_at, editor_template, is_default_for_finance`;

/** '.docx'/'.pdf' → 'docx'/'pdf'; null when there's no filename (no file attached) or an unrecognised extension. */
function fileTypeOf(filename: string | null): 'docx' | 'pdf' | null {
  const ext = (filename ?? '').toLowerCase().split('.').pop();
  return ext === 'docx' || ext === 'pdf' ? ext : null;
}

const toType = (r: TypeRow): DocumentTypeResponse => ({
  id: r.id,
  name: r.name,
  description: r.description,
  requiresSignature: r.requires_signature,
  pdfKind: r.pdf_kind,
  category: (r.category as DocumentTypeResponse['category']) ?? null,
  isActive: r.is_active,
  createdAt: r.created_at,
  templateFilename: r.template,
  templateMimeType: r.template_mime_type,
  templateSizeBytes: r.template_size_bytes ?? 0,
  templateUploadedAt: r.template_uploaded_at,
  placeholders: r.editor_template ? editorTemplatePlaceholders(r.editor_template) : r.placeholders ?? [],
  fileType: fileTypeOf(r.template),
  editorTemplate: r.editor_template,
  isDefaultForFinance: r.is_default_for_finance,
});

/** `{token}` (or legacy `{{token}}`) names of an in-app editor template — same grammar as the gateway renderer. */
function editorTemplatePlaceholders(template: DocumentTemplateContent): string[] {
  const raw = (template as any).version === 2
    ? String((template as any).html ?? '')
    : ((template as any).blocks ?? []).map((b: any) => String(b.text ?? '')).join('\n');
  const text = raw.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return extractTemplatePlaceholders(text);
}

/** Allowed lifecycle transitions (same status is a no-op and allowed). */
const TRANSITIONS: Record<DocumentRequestStatus, DocumentRequestStatus[]> = {
  requested: ['ready', 'rejected'],
  ready: ['delivered', 'rejected'],
  delivered: [],
  rejected: [],
};

interface TemplateMetaRow {
  kind: string;
  original_name: string;
  mime_type: string | null;
  size_bytes: number;
  placeholders: string[];
  uploaded_at: string;
}

function templateMeta(row: TemplateMetaRow, scope: 'year' | 'school') {
  return {
    kind: row.kind,
    filename: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    placeholders: row.placeholders ?? [],
    uploadedAt: row.uploaded_at,
    fileType: row.original_name.toLowerCase().endsWith('.docx') ? 'docx' : 'pdf',
    scope,
  };
}

/** The academic year a template call is about (a numeric id), or null = school-wide. */
function templateYearOf(payload: unknown): string | null {
  const raw = String((payload as { yearId?: unknown } | null)?.yearId ?? '').trim();
  if (!raw) return null;
  if (!/^\d+$/.test(raw)) throw new Error('yearId must be an academic year id');
  return raw;
}

const documents: PluginModule = {
  manifest: {
    id: 'documents',
    name: 'Documents',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'documents' },
    publishes: [
      { type: 'documents.type.created', version: 1 },
      { type: 'documents.type.updated', version: 1 },
      { type: 'documents.type.deleted', version: 1 },
      { type: 'documents.request.created', version: 1 },
      { type: 'documents.request.status-changed', version: 1 },
      { type: 'documents.request.signed', version: 1 },
      { type: 'documents.student-document.uploaded', version: 1 },
      { type: 'documents.student-document.deleted', version: 1 },
    ],
    subscribes: [],
    rpc: [
      { operation: 'createType', version: 1 },
      { operation: 'listTypes', version: 1 },
      { operation: 'updateType', version: 1 },
      { operation: 'deleteType', version: 1 },
      { operation: 'uploadTypeTemplate', version: 1 },
      { operation: 'getTypeTemplateFile', version: 1 },
      { operation: 'listGeneratedTemplates', version: 1 },
      { operation: 'getGeneratedTemplate', version: 1 },
      { operation: 'uploadGeneratedTemplate', version: 1 },
      { operation: 'deleteGeneratedTemplate', version: 1 },
      { operation: 'copyGeneratedTemplates', version: 1 },
      { operation: 'deleteTypeTemplate', version: 1 },
      { operation: 'getTypeByPdfKind', version: 1 },
      { operation: 'setDefaultForFinance', version: 1 },
      { operation: 'request', version: 1 },
      { operation: 'listRequests', version: 1 },
      { operation: 'getRequestById', version: 1 },
      { operation: 'uploadEditedRequestPdf', version: 1 },
      { operation: 'getEditedRequestPdf', version: 1 },
      { operation: 'updateStatus', version: 1 },
      { operation: 'sign', version: 1 },
      { operation: 'getByStudent', version: 1 },
      { operation: 'uploadStudentDocument', version: 1 },
      { operation: 'listStudentDocuments', version: 1 },
      { operation: 'getStudentDocumentFile', version: 1 },
      { operation: 'deleteStudentDocument', version: 1 },
      { operation: 'archive', version: 1 },
      { operation: 'restore', version: 1 },
      { operation: 'listArchived', version: 1 },
      { operation: 'getTypeForRender', version: 1 },
      { operation: 'listRequestFields', version: 1 },
      { operation: 'setRequestField', version: 1 },
      { operation: 'storeAiSuggestions', version: 1 },
      { operation: 'decideAiSuggestion', version: 1 },
      { operation: 'getSetting', version: 1 },
      { operation: 'setSetting', version: 1 },
      { operation: 'startArchiveFile', version: 1 },
      { operation: 'appendArchiveChunk', version: 1 },
      { operation: 'listArchiveFiles', version: 1 },
      { operation: 'getArchiveFile', version: 1 },
      { operation: 'deleteArchiveFile', version: 1 },
      { operation: 'restoreArchiveFile', version: 1 },
    ],
    entitlement: 'documents',
    migrations: [
      {
        id: '0001_documents',
        up: `
          CREATE TABLE IF NOT EXISTS documents__document_type (
            id                 BIGSERIAL PRIMARY KEY,
            name               TEXT NOT NULL,
            description        TEXT,
            requires_signature BOOLEAN NOT NULL DEFAULT false,
            pdf_kind           TEXT,
            created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (name)
          );
          CREATE TABLE IF NOT EXISTS documents__document_request (
            id                 BIGSERIAL PRIMARY KEY,
            student_id         TEXT NOT NULL,
            type_id            BIGINT NOT NULL REFERENCES documents__document_type(id) ON DELETE CASCADE,
            status             TEXT NOT NULL DEFAULT 'requested',
            notes              TEXT,
            requires_signature BOOLEAN NOT NULL DEFAULT false,
            signed_by          TEXT,
            signed_at          TIMESTAMPTZ,
            created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
          );`,
        down: 'DROP TABLE IF EXISTS documents__document_request; DROP TABLE IF EXISTS documents__document_type;',
      },
      {
        id: '0002_student_documents',
        up: `
          CREATE TABLE IF NOT EXISTS documents__student_document (
            id            BIGSERIAL PRIMARY KEY,
            student_id    TEXT NOT NULL,
            category      TEXT NOT NULL DEFAULT 'other',
            original_name TEXT NOT NULL,
            mime_type     TEXT,
            size_bytes    INTEGER NOT NULL DEFAULT 0,
            data          BYTEA NOT NULL,
            created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_documents__student_document_student
            ON documents__student_document (student_id);`,
        down: 'DROP TABLE IF EXISTS documents__student_document;',
      },
      {
        id: '0003_archive',
        up: `ALTER TABLE documents__document_request ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;`,
        down: `ALTER TABLE documents__document_request DROP COLUMN IF EXISTS archived_at;`,
      },
      {
        // iteam parity (database-parity-report.md §D).
        id: '0004_document_type_extras',
        up: `
          ALTER TABLE documents__document_type
            ADD COLUMN IF NOT EXISTS template VARCHAR,
            ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;`,
        down: `
          ALTER TABLE documents__document_type
            DROP COLUMN IF EXISTS template,
            DROP COLUMN IF EXISTS deleted_at;`,
      },
      {
        // Completes 0004's `template` column (added but never wired up) into
        // an actual stored file — same shape as documents__student_document
        // (mime_type/size_bytes/data BYTEA). `template` itself is reused as
        // the ORIGINAL FILENAME (matches iTeam's naming; was an empty VARCHAR
        // with no reader/writer anywhere, so repurposing it is safe).
        id: '0005_document_type_template_file',
        up: `
          ALTER TABLE documents__document_type
            ADD COLUMN IF NOT EXISTS template_mime_type TEXT,
            ADD COLUMN IF NOT EXISTS template_size_bytes INTEGER NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS template_data BYTEA,
            ADD COLUMN IF NOT EXISTS template_uploaded_at TIMESTAMPTZ;`,
        down: `
          ALTER TABLE documents__document_type
            DROP COLUMN IF EXISTS template_mime_type,
            DROP COLUMN IF EXISTS template_size_bytes,
            DROP COLUMN IF EXISTS template_data,
            DROP COLUMN IF EXISTS template_uploaded_at;`,
      },
      {
        // Placeholder/merge-engine metadata: `category` groups a type for the
        // admin UI (payment/certificate/internship/attendance/enrollment,
        // informational only); `is_active` lets an Admin retire a template as
        // a render source without deleting it; `placeholders` is the list of
        // `{{token}}` names (docx) or AcroForm field names (pdf) found in the
        // uploaded file at upload time — computed gateway-side (TemplateRenderer),
        // this plugin only stores what it's given.
        id: '0006_document_type_template_metadata',
        up: `
          ALTER TABLE documents__document_type
            ADD COLUMN IF NOT EXISTS category TEXT,
            ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
            ADD COLUMN IF NOT EXISTS placeholders JSONB NOT NULL DEFAULT '[]'::jsonb;`,
        down: `
          ALTER TABLE documents__document_type
            DROP COLUMN IF EXISTS category,
            DROP COLUMN IF EXISTS is_active,
            DROP COLUMN IF EXISTS placeholders;`,
      },
      {
        // Which template WINS when several active, template-bearing types share
        // the same pdf_kind — getTypeByPdfKind used to break the tie with
        // `ORDER BY id`, i.e. whichever was created first, with no way for an
        // Admin to choose. Scoped to pdf_kind (not one flag per tenant): a
        // receipt template and an invoice template are necessarily different
        // files, so each finance kind needs its own default.
        id: '0007_document_type_finance_default',
        up: `
          ALTER TABLE documents__document_type
            ADD COLUMN IF NOT EXISTS is_default_for_finance BOOLEAN NOT NULL DEFAULT false;
          CREATE UNIQUE INDEX IF NOT EXISTS idx_documents__document_type_default_per_kind
            ON documents__document_type (pdf_kind) WHERE is_default_for_finance = true;`,
        down: `
          DROP INDEX IF EXISTS idx_documents__document_type_default_per_kind;
          ALTER TABLE documents__document_type
            DROP COLUMN IF EXISTS is_default_for_finance;`,
      },
      {
        id: '0008_generated_document_templates',
        up: `
          CREATE TABLE IF NOT EXISTS documents__generated_template (
            kind           TEXT PRIMARY KEY,
            original_name  TEXT NOT NULL,
            mime_type      TEXT,
            size_bytes     INTEGER NOT NULL,
            data           BYTEA NOT NULL,
            placeholders   JSONB NOT NULL DEFAULT '[]'::jsonb,
            uploaded_at    TIMESTAMPTZ NOT NULL DEFAULT now()
          );`,
        down: 'DROP TABLE IF EXISTS documents__generated_template;',
      },
      {
        // Earlier tenant installs used the same finance-default flag under
        // this name. Rename it in place so existing choices survive.
        id: '0009_finance_template_default_alignment',
        up: `
          DO $$
          BEGIN
            IF EXISTS (
              SELECT 1 FROM information_schema.columns
               WHERE table_schema = current_schema()
                 AND table_name = 'documents__document_type'
                 AND column_name = 'is_default_for_kind'
            ) AND NOT EXISTS (
              SELECT 1 FROM information_schema.columns
               WHERE table_schema = current_schema()
                 AND table_name = 'documents__document_type'
                 AND column_name = 'is_default_for_finance'
            ) THEN
              ALTER TABLE documents__document_type RENAME COLUMN is_default_for_kind TO is_default_for_finance;
            END IF;
          END $$;
          ALTER TABLE documents__document_type
            ADD COLUMN IF NOT EXISTS is_default_for_finance BOOLEAN NOT NULL DEFAULT false;
          CREATE UNIQUE INDEX IF NOT EXISTS idx_documents__document_type_default_per_kind
            ON documents__document_type (pdf_kind) WHERE is_default_for_finance = true;`,
        down: 'SELECT 1;',
      },
      {
        id: '0010_document_request_edited_pdf',
        up: `
          ALTER TABLE documents__document_request
            ADD COLUMN IF NOT EXISTS edited_document_filename TEXT,
            ADD COLUMN IF NOT EXISTS edited_document_mime_type TEXT,
            ADD COLUMN IF NOT EXISTS edited_document_size_bytes INTEGER,
            ADD COLUMN IF NOT EXISTS edited_document_data BYTEA;
        `,
      },
      {
        id: '0011_document_type_editor_template',
        up: `
          ALTER TABLE documents__document_type
            ADD COLUMN IF NOT EXISTS editor_template JSONB;
        `,
      },
      {
        // Per-request placeholder values: a staff (manual) value and the latest
        // AI suggestion with its review state, one row per placeholder. A table,
        // not a JSONB column on the request: every value carries its own
        // who/when, two staff saving different fields must not overwrite each
        // other, and the request list must stay light. Per-year like its
        // request (table-placement.ts, split rule in split-tenant-years.ts).
        // The allowed ai_status values and the confidence range are enforced
        // in code (no CHECK: the Prisma template does not declare them).
        // `documents__setting` holds school-level switches (only the keys in
        // DOCUMENT_SETTING_KEYS are ever read).
        id: '0012_request_fields_and_settings',
        up: `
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
          );`,
        down: 'DROP TABLE IF EXISTS documents__request_field; DROP TABLE IF EXISTS documents__setting;',
      },
      {
        // A row created by staff "Generate & send" (feedback #639): the student
        // never asked for it, so their list must not present it as a request.
        // Rows from before this column cannot be told apart and stay false.
        id: '0013_request_sent_by_school',
        up: `
          ALTER TABLE documents__document_request
            ADD COLUMN IF NOT EXISTS sent_by_school BOOLEAN NOT NULL DEFAULT false;
        `,
      },
      {
        // The school's file archive (Import → Library tab): any file an Admin keeps
        // to download again later. Bytes arrive in chunks (contracts ARCHIVE_CHUNK_BYTES),
        // so a row is `complete` only once octet_length(data) = size_bytes. Shared by
        // every academic year (table-placement.ts).
        id: '0014_archive_file',
        up: `
          CREATE TABLE IF NOT EXISTS documents__archive_file (
            id                  BIGSERIAL PRIMARY KEY,
            original_name       TEXT NOT NULL,
            mime_type           TEXT,
            size_bytes          BIGINT NOT NULL,
            note                TEXT,
            data                BYTEA NOT NULL,
            complete            BOOLEAN NOT NULL DEFAULT false,
            uploaded_by         TEXT,
            uploaded_by_user_id TEXT,
            created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
            completed_at        TIMESTAMPTZ
          );
          CREATE INDEX IF NOT EXISTS idx_documents__archive_file_complete
            ON documents__archive_file (complete, created_at DESC);
        `,
        down: 'DROP TABLE IF EXISTS documents__archive_file;',
      },
      {
        // Feedback #535: deleting a library file moves it to a trash for ARCHIVE_TRASH_DAYS,
        // restorable meanwhile, then it is erased. Twin: prisma 20261126160000_documents_archive_trash.
        id: '0015_archive_trash',
        up: `
          ALTER TABLE documents__archive_file
            ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS deleted_by TEXT;
        `,
        down: 'ALTER TABLE documents__archive_file DROP COLUMN IF EXISTS deleted_at, DROP COLUMN IF EXISTS deleted_by;',
      },
      {
        // Feedback #694: a generated-PDF template may belong to ONE academic year; a year
        // without its own falls back to the school-wide row in documents__generated_template.
        // Shared by every year (table-placement.ts), keyed by the year id (no FK: the year
        // table is per-tenant scheduling data). Twin: prisma 20261201120000_documents_template_year.
        id: '0016_generated_template_year',
        up: `
          CREATE TABLE IF NOT EXISTS documents__generated_template_year (
            kind              TEXT NOT NULL,
            academic_year_id  TEXT NOT NULL,
            original_name     TEXT NOT NULL,
            mime_type         TEXT,
            size_bytes        INTEGER NOT NULL,
            data              BYTEA NOT NULL,
            placeholders      JSONB NOT NULL DEFAULT '[]'::jsonb,
            uploaded_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (kind, academic_year_id)
          );`,
        down: 'DROP TABLE IF EXISTS documents__generated_template_year;',
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchRequest = async (ctx: PluginExecutionContext, id: string): Promise<RequestRow | null> =>
      (await ctx.db.query<RequestRow>(`SELECT ${REQUEST_COLUMNS} ${REQUEST_FROM} WHERE r.id = $1`, [id]))[0] ?? null;

    /** Resolve student names/emails over the bus once per read. */
    const resolve = async (ctx: PluginExecutionContext, rows: RequestRow[]): Promise<DocumentRequestResponse[]> => {
      const byId = new Map<string, { name?: string; email?: string }>();
      if (rows.length) {
        const res = await ctx.request('students', 'getBasics', 1, { ids: rows.map((r) => r.student_id) });
        if (res.ok) {
          for (const s of ((res.payload as { students?: Array<{ id: string; name: string; email?: string }> }).students ?? [])) byId.set(String(s.id), s);
        }
      }
      return rows.map((r) => {
        const student = byId.get(String(r.student_id));
        return {
          id: r.id,
          studentId: r.student_id,
          studentName: student?.name ?? null,
          studentEmail: student?.email ?? null,
          typeId: r.type_id,
          typeName: r.type_name,
          pdfKind: r.pdf_kind,
          status: r.status,
          notes: r.notes,
          requiresSignature: r.requires_signature,
          signedBy: r.signed_by,
          signedAt: r.signed_at,
          editedDocumentFilename: r.edited_document_filename,
          sentBySchool: r.sent_by_school === true,
          archivedAt: r.archived_at ?? null,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        };
      });
    };
    const resolveOne = async (ctx: PluginExecutionContext, row: RequestRow) => (await resolve(ctx, [row]))[0];

    const assertStudent = async (ctx: PluginExecutionContext, studentId: string): Promise<void> => {
      const res = await ctx.request('students', 'getBasics', 1, { ids: [studentId] });
      const found =
        res.ok && ((res.payload as { students?: Array<{ id: string }> }).students ?? []).some((s) => String(s.id) === String(studentId));
      if (!found) throw new Error('student not found');
    };

    // ----------------------------------------------------------- types -----
    reg.onRequest('createType', 1, async (payload, ctx) => {
      const parsed = CreateDocumentTypeSchema.safeParse(payload);
      if (!parsed.success) throw new Error('name is required');
      const p = parsed.data;
      const id = await ctx.tx(async (t) => {
        const dup = await t.query('SELECT 1 FROM documents__document_type WHERE name = $1', [p.name.trim()]);
        if (dup.length) throw new Error('a document type with that name already exists');
        const rows = await t.query<{ id: string }>(
          `INSERT INTO documents__document_type (name, description, requires_signature, pdf_kind, category, is_active, editor_template)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING id`,
          [
            p.name.trim(),
            p.description?.trim() ?? null,
            p.requiresSignature,
            p.pdfKind ?? null,
            p.category ?? null,
            p.isActive ?? true,
            p.editorTemplate ? JSON.stringify(p.editorTemplate) : null,
          ],
        );
        t.emit('documents.type.created', 1, { id: rows[0].id, name: p.name });
        return rows[0].id;
      });
      ctx.logger.info('document type created', { id });
      const row = (await ctx.db.query<TypeRow>(`SELECT ${TYPE_COLUMNS} FROM documents__document_type WHERE id = $1`, [id]))[0];
      return { type: toType(row) };
    });

    reg.onRequest('listTypes', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<TypeRow>(`SELECT ${TYPE_COLUMNS} FROM documents__document_type ORDER BY id`);
      return { types: rows.map(toType) };
    });

    reg.onRequest('updateType', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateDocumentTypeSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        if (p.name !== undefined) {
          const clash = await t.query('SELECT 1 FROM documents__document_type WHERE name = $1 AND id <> $2', [p.name.trim(), id]);
          if (clash.length) throw new Error('a document type with that name already exists');
        }
        const rows = await t.query<{ id: string }>(
          `UPDATE documents__document_type
              SET name = COALESCE($2, name),
                  description = CASE WHEN $3::boolean THEN $4 ELSE description END,
                  requires_signature = COALESCE($5, requires_signature),
                  pdf_kind = CASE WHEN $6::boolean THEN $7 ELSE pdf_kind END,
                  category = CASE WHEN $8::boolean THEN $9 ELSE category END,
                  is_active = COALESCE($10, is_active),
                  editor_template = CASE WHEN $11::boolean THEN $12::jsonb ELSE editor_template END
            WHERE id = $1
          RETURNING id`,
          [
            id, p.name?.trim() ?? null, p.description !== undefined, p.description?.trim() ?? null,
            p.requiresSignature ?? null, p.pdfKind !== undefined, p.pdfKind ?? null,
            p.category !== undefined, p.category ?? null, p.isActive ?? null,
            p.editorTemplate !== undefined, p.editorTemplate ? JSON.stringify(p.editorTemplate) : null,
          ],
        );
        if (!rows[0]) throw new Error('document type not found');
        t.emit('documents.type.updated', 1, { id });
      });
      const row = (await ctx.db.query<TypeRow>(`SELECT ${TYPE_COLUMNS} FROM documents__document_type WHERE id = $1`, [id]))[0];
      return { type: toType(row) };
    });

    reg.onRequest('deleteType', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM documents__document_type WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('document type not found');
        t.emit('documents.type.deleted', 1, { id });
      });
      return { id, deleted: true };
    });

    // A type's OWN uploaded template file (e.g. the school's own "attestation"
    // letterhead) — store-and-attach, plus (since the merge engine landed) an
    // optional list of placeholder/field names. Same 5MB cap and
    // base64-over-the-bus approach as student document uploads.
    const MAX_TEMPLATE_BYTES = 5 * 1024 * 1024;

    reg.onRequest('uploadTypeTemplate', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UploadDocumentTypeTemplateSchema.safeParse(payload);
      if (!parsed.success) throw new Error('originalName and data are required');
      const p = parsed.data;
      const base64 = p.data.replace(/\s+/g, '');
      const buf = Buffer.from(base64, 'base64');
      if (!buf.length) throw new Error('data does not contain any file bytes');
      if (buf.length > MAX_TEMPLATE_BYTES) throw new Error('file is larger than 5MB');
      // Not part of the public schema — the GATEWAY computes this by actually
      // parsing the file (mammoth/pdf-lib; a plugin may only depend on
      // @eduscola/contracts) and passes it through internally. Missing/wrong
      // shape just means "no placeholders known", never an error here.
      const rawPlaceholders = (payload as { placeholders?: unknown }).placeholders;
      const placeholders = Array.isArray(rawPlaceholders) ? rawPlaceholders.filter((x) => typeof x === 'string') : [];
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE documents__document_type
              SET template = $2, template_mime_type = $3, template_size_bytes = $4,
                  template_data = $5, template_uploaded_at = now(), placeholders = $6::jsonb,
                  editor_template = NULL
            WHERE id = $1
          RETURNING id`,
          [id, p.originalName.slice(0, 255), p.mimeType ?? null, buf.length, buf, JSON.stringify(placeholders)],
        );
        if (!rows[0]) throw new Error('document type not found');
        t.emit('documents.type.updated', 1, { id });
      });
      ctx.logger.info('document type template uploaded', { id, bytes: buf.length, placeholders: placeholders.length });
      const row = (await ctx.db.query<TypeRow>(`SELECT ${TYPE_COLUMNS} FROM documents__document_type WHERE id = $1`, [id]))[0];
      return { type: toType(row) };
    });

    reg.onRequest('getTypeTemplateFile', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = (await ctx.db.query<{ template: string | null; template_mime_type: string | null; template_data: Buffer | null }>(
        'SELECT template, template_mime_type, template_data FROM documents__document_type WHERE id = $1',
        [id],
      ))[0];
      if (!row || !row.template_data) throw new Error('template not found');
      return { template: { filename: row.template, mimeType: row.template_mime_type, dataBase64: row.template_data.toString('base64') } };
    });

    /**
     * Templates: the school-wide row per kind (documents__generated_template) and, since feedback
     * #694, a year's own row (documents__generated_template_year). With `yearId`, each kind's
     * template IN FORCE for that year: its own, else the school-wide one (`scope` says which).
     * Without, the school-wide rows only (the behaviour before #694).
     */
    reg.onRequest('listGeneratedTemplates', 1, async (payload, ctx) => {
      const yearId = templateYearOf(payload);
      const school = await ctx.db.query<TemplateMetaRow>(
        `SELECT kind, original_name, mime_type, size_bytes, placeholders, uploaded_at
           FROM documents__generated_template ORDER BY kind`,
      );
      const own = yearId
        ? await ctx.db.query<TemplateMetaRow>(
            `SELECT kind, original_name, mime_type, size_bytes, placeholders, uploaded_at
               FROM documents__generated_template_year WHERE academic_year_id = $1 ORDER BY kind`,
            [yearId],
          )
        : [];
      const ownKinds = new Set(own.map((r) => r.kind));
      const rows = [
        ...own.map((row) => templateMeta(row, 'year')),
        ...school.filter((row) => !ownKinds.has(row.kind)).map((row) => templateMeta(row, 'school')),
      ].sort((a, b) => a.kind.localeCompare(b.kind));
      return { templates: rows };
    });

    reg.onRequest('getGeneratedTemplate', 1, async (payload, ctx) => {
      const kind = String((payload as { kind?: unknown }).kind ?? '').trim();
      if (!(DOCUMENT_TEMPLATE_KINDS as readonly string[]).includes(kind)) throw new Error('unknown generated document kind');
      const yearId = templateYearOf(payload);
      const columns = 'kind, original_name, mime_type, size_bytes, data, placeholders, uploaded_at';
      const own = yearId
        ? (await ctx.db.query<TemplateMetaRow & { data: Buffer }>(
            `SELECT ${columns} FROM documents__generated_template_year WHERE kind = $1 AND academic_year_id = $2`,
            [kind, yearId],
          ))[0]
        : undefined;
      const row = own ?? (await ctx.db.query<TemplateMetaRow & { data: Buffer }>(
        `SELECT ${columns} FROM documents__generated_template WHERE kind = $1`,
        [kind],
      ))[0];
      if (!row) return { template: null };
      return { template: { ...templateMeta(row, own ? 'year' : 'school'), dataBase64: row.data.toString('base64') } };
    });

    reg.onRequest('uploadGeneratedTemplate', 1, async (payload, ctx) => {
      const parsed = UploadGeneratedDocumentTemplateSchema.safeParse(payload);
      if (!parsed.success) throw new Error('kind, originalName and data are required');
      const p = parsed.data;
      const base64 = p.data.replace(/\s+/g, '');
      const buf = Buffer.from(base64, 'base64');
      if (!buf.length) throw new Error('data does not contain any file bytes');
      if (buf.length > MAX_TEMPLATE_BYTES) throw new Error('file is larger than 5MB');
      const ext = p.originalName.toLowerCase().split('.').pop();
      if (ext !== 'docx' && ext !== 'pdf') throw new Error('template must be a .docx or .pdf file');
      if (!p.placeholders?.length) throw new Error('template must contain at least one fillable placeholder or form field');
      const yearId = templateYearOf(payload);
      const values = [p.kind, p.originalName.slice(0, 200), p.mimeType ?? null, buf.length, buf, JSON.stringify(p.placeholders)];
      const update = `original_name = EXCLUDED.original_name, mime_type = EXCLUDED.mime_type, size_bytes = EXCLUDED.size_bytes,
             data = EXCLUDED.data, placeholders = EXCLUDED.placeholders, uploaded_at = now()`;
      await ctx.tx(async (t) => {
        if (yearId) {
          await t.query(
            `INSERT INTO documents__generated_template_year
               (kind, original_name, mime_type, size_bytes, data, placeholders, academic_year_id, uploaded_at)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, now())
             ON CONFLICT (kind, academic_year_id) DO UPDATE SET ${update}`,
            [...values, yearId],
          );
        } else {
          await t.query(
            `INSERT INTO documents__generated_template
               (kind, original_name, mime_type, size_bytes, data, placeholders, uploaded_at)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, now())
             ON CONFLICT (kind) DO UPDATE SET ${update}`,
            values,
          );
        }
      });
      ctx.logger.info('generated document template uploaded', { kind: p.kind, yearId, bytes: buf.length, placeholders: p.placeholders.length });
      return { kind: p.kind, uploaded: true, scope: yearId ? 'year' : 'school' };
    });

    reg.onRequest('deleteGeneratedTemplate', 1, async (payload, ctx) => {
      const kind = String((payload as { kind?: unknown }).kind ?? '').trim();
      if (!(DOCUMENT_TEMPLATE_KINDS as readonly string[]).includes(kind)) throw new Error('unknown generated document kind');
      const yearId = templateYearOf(payload);
      const rows = await ctx.tx((t) =>
        yearId
          ? t.query<{ kind: string }>('DELETE FROM documents__generated_template_year WHERE kind = $1 AND academic_year_id = $2 RETURNING kind', [kind, yearId])
          : t.query<{ kind: string }>('DELETE FROM documents__generated_template WHERE kind = $1 RETURNING kind', [kind]),
      );
      if (!rows[0]) throw new Error('generated document template not found');
      return { kind, deleted: true };
    });

    /**
     * Feedback #694: copy one year's OWN templates into another year. A kind the target year
     * already has is kept unless `overwrite`. School-wide templates are not copied: every year
     * falls back to them anyway.
     */
    reg.onRequest('copyGeneratedTemplates', 1, async (payload, ctx) => {
      const p = payload as { fromYearId?: unknown; toYearId?: unknown; overwrite?: unknown };
      const from = templateYearOf({ yearId: p.fromYearId });
      const to = templateYearOf({ yearId: p.toYearId });
      if (!from || !to) throw new Error('fromYearId and toYearId are required');
      if (from === to) throw new Error('the source and target years must differ');
      const overwrite = p.overwrite === true;
      const copied = await ctx.tx((t) =>
        t.query<{ kind: string }>(
          `INSERT INTO documents__generated_template_year
             (kind, academic_year_id, original_name, mime_type, size_bytes, data, placeholders, uploaded_at)
           SELECT kind, $2, original_name, mime_type, size_bytes, data, placeholders, now()
             FROM documents__generated_template_year WHERE academic_year_id = $1
           ON CONFLICT (kind, academic_year_id) DO ${overwrite
             ? `UPDATE SET original_name = EXCLUDED.original_name, mime_type = EXCLUDED.mime_type, size_bytes = EXCLUDED.size_bytes,
                  data = EXCLUDED.data, placeholders = EXCLUDED.placeholders, uploaded_at = now()`
             : 'NOTHING'}
           RETURNING kind`,
          [from, to],
        ),
      );
      const source = await ctx.db.query<{ n: string }>(
        'SELECT count(*)::text AS n FROM documents__generated_template_year WHERE academic_year_id = $1',
        [from],
      );
      const total = Number(source[0]?.n ?? 0);
      ctx.logger.info('generated document templates copied', { from, to, copied: copied.length, total });
      return { copied: copied.length, skipped: total - copied.length, kinds: copied.map((r) => r.kind) };
    });

    /**
     * The single active, template-bearing type for a given pdf_kind — how the
     * gateway's renderPdf decides whether a real template overrides that
     * kind's hardcoded PdfService layout. `null` (not an error) when there's
     * no match: absent kind, inactive type, a type with no file attached, OR
     * a file with an EMPTY placeholders list are all just "use the hardcoded
     * renderer", the same as today.
     *
     * The `placeholders` check is load-bearing, not an optimisation: a
     * template with nothing to fill (every real file imported from
     * templates/ so far — hand-typed dotted blanks, not `{{token}}`s) would
     * otherwise get "rendered" as-is, i.e. reproduce the ORIGINAL BLANK
     * document instead of falling back to the hardcoded generator that
     * actually fills in the student's data. Caught in prod verification:
     * `payment-certificate` linked to Document_PAIEMENT.docx (0 placeholders)
     * silently served an entirely unfilled attestation.
     */
    reg.onRequest('getTypeByPdfKind', 1, async (payload, ctx) => {
      const pdfKind = String((payload as { pdfKind?: unknown }).pdfKind ?? '').trim();
      if (!pdfKind) throw new Error('pdfKind is required');
      // An EXPLICITLY selected default is honoured even with zero extracted
      // placeholders: the admin chose that file, so it must be used (feedback
      // #408 — re-uploading a token-less file over a selected template used to
      // make the selection silently vanish and the built-in layout return with
      // no signal). The placeholders>0 guard stays for the IMPLICIT lowest-id
      // pick only, so an untokenized blank form never overrides the built-in
      // renderer unless someone deliberately selected it.
      const rows = await ctx.db.query<TypeRow & { template_data: Buffer | null }>(
        `SELECT ${TYPE_COLUMNS}, template_data FROM documents__document_type
          WHERE pdf_kind = $1 AND is_active = true
                AND (editor_template IS NOT NULL OR (
                  template_data IS NOT NULL AND
                  (is_default_for_finance = true OR jsonb_array_length(placeholders) > 0)
                ))
          ORDER BY is_default_for_finance DESC, id LIMIT 1`,
        [pdfKind],
      );
      const row = rows[0];
      if (!row) return { type: null };
      return {
        type: {
          ...toType(row),
          ...(row.template_data ? { templateDataBase64: row.template_data.toString('base64') } : {}),
        },
      };
    });

    /**
     * Which template a school has explicitly chosen for a given finance
     * pdf_kind, when more than one active, usable type is linked to it —
     * without this, getTypeByPdfKind's tie-break was whichever type was
     * created first, with no way for an Admin to say "use this one instead."
     * Scoped per pdf_kind (the unique index enforces it): setting the default
     * for `invoice` never touches `payment-receipt`'s own default.
     */
    reg.onRequest('setDefaultForFinance', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const value = Boolean((payload as { value?: unknown }).value);
      await ctx.tx(async (t) => {
        const rows = await t.query<{
          pdf_kind: string | null;
          is_active: boolean;
          template_data: Buffer | null;
          editor_template: DocumentTemplateContent | null;
          placeholders: string[];
        }>(
          'SELECT pdf_kind, is_active, template_data, editor_template, placeholders FROM documents__document_type WHERE id = $1',
          [id],
        );
        const row = rows[0];
        if (!row) throw new Error('document type not found');
        if (value) {
          if (!row.pdf_kind || !(FINANCE_TEMPLATE_KINDS as readonly string[]).includes(row.pdf_kind)) {
            throw new Error('this document type is not linked to a finance document kind');
          }
          if (!row.is_active || (!row.editor_template && (!row.template_data || !(row.placeholders ?? []).length))) {
            throw new Error('this document type has no usable editor or file template');
          }
          await t.query('UPDATE documents__document_type SET is_default_for_finance = false WHERE pdf_kind = $1 AND id <> $2', [
            row.pdf_kind,
            id,
          ]);
        }
        await t.query('UPDATE documents__document_type SET is_default_for_finance = $2 WHERE id = $1', [id, value]);
        t.emit('documents.type.updated', 1, { id });
      });
      const row = (await ctx.db.query<TypeRow>(`SELECT ${TYPE_COLUMNS} FROM documents__document_type WHERE id = $1`, [id]))[0];
      return { type: toType(row) };
    });

    reg.onRequest('deleteTypeTemplate', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE documents__document_type
              SET template = NULL, template_mime_type = NULL, template_size_bytes = 0,
                  template_data = NULL, template_uploaded_at = NULL, placeholders = '[]'::jsonb
            WHERE id = $1
          RETURNING id`,
          [id],
        );
        if (!rows[0]) throw new Error('document type not found');
        t.emit('documents.type.updated', 1, { id });
      });
      const row = (await ctx.db.query<TypeRow>(`SELECT ${TYPE_COLUMNS} FROM documents__document_type WHERE id = $1`, [id]))[0];
      return { type: toType(row) };
    });

    // -------------------------------------------------------- requests -----
    reg.onRequest('request', 1, async (payload, ctx) => {
      const parsed = RequestDocumentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId and typeId are required');
      const p = parsed.data;
      await assertStudent(ctx, p.studentId);
      const id = await ctx.tx(async (t) => {
        const type = await t.query<{ requires_signature: boolean; is_active: boolean }>(
          'SELECT requires_signature, is_active FROM documents__document_type WHERE id = $1',
          [p.typeId],
        );
        if (!type[0]) throw new Error('document type not found');
        if (!type[0].is_active) throw new Error('document type is inactive');
        // Only the gateway's staff "Generate & send" sets this; POST /requests strips it.
        const sentBySchool = (payload as { sentBySchool?: unknown }).sentBySchool === true;
        const rows = await t.query<{ id: string }>(
          `INSERT INTO documents__document_request (student_id, type_id, notes, requires_signature, sent_by_school)
           VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [p.studentId, p.typeId, p.notes?.trim() ?? null, type[0].requires_signature, sentBySchool],
        );
        t.emit('documents.request.created', 1, { id: rows[0].id, studentId: p.studentId, typeId: p.typeId });
        return rows[0].id;
      });
      ctx.logger.info('document requested', { id });
      return { request: await resolveOne(ctx, (await fetchRequest(ctx, id))!) };
    });

    reg.onRequest('listRequests', 1, async (payload, ctx) => {
      const status = (payload as { status?: unknown }).status;
      const studentId = (payload as { studentId?: unknown }).studentId;
      const includeArchived = (payload as { includeArchived?: unknown }).includeArchived === true;
      const params: unknown[] = [];
      const conds: string[] = [];
      if (!includeArchived) conds.push('r.archived_at IS NULL');
      if (typeof status === 'string' && status.trim()) {
        params.push(status.trim());
        conds.push(`r.status = $${params.length}`);
      }
      if (typeof studentId === 'string' && studentId.trim()) {
        params.push(studentId.trim());
        conds.push(`r.student_id = $${params.length}`);
      }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const rows = await ctx.db.query<RequestRow>(`SELECT ${REQUEST_COLUMNS} ${REQUEST_FROM} ${where} ORDER BY r.id DESC`, params);
      return { requests: await resolve(ctx, rows) };
    });

    /** The archive — exactly the rows active lists hide. */
    reg.onRequest('listArchived', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<RequestRow>(
        `SELECT ${REQUEST_COLUMNS} ${REQUEST_FROM} WHERE r.archived_at IS NOT NULL ORDER BY r.archived_at DESC`,
      );
      return { requests: await resolve(ctx, rows) };
    });

    /** Archive a request of any status (soft-hide; the row, its status and its data are kept — restore returns it as it was). */
    reg.onRequest('archive', 1, async (payload, ctx) => {
      const parsed = ArchiveDocumentRequestSchema.safeParse(payload);
      if (!parsed.success) throw new Error('id is required');
      const id = parsed.data.id;
      await ctx.tx(async (t) => {
        const cur = await t.query<{ archived_at: string | null }>(
          'SELECT archived_at FROM documents__document_request WHERE id = $1',
          [id],
        );
        if (!cur[0]) throw new Error('document request not found');
        if (cur[0].archived_at) throw new Error('document request is already archived');
        await t.query(`UPDATE documents__document_request SET archived_at = now(), updated_at = now() WHERE id = $1`, [id]);
      });
      ctx.logger.info('document request archived', { id });
      return { request: await resolveOne(ctx, (await fetchRequest(ctx, id))!) };
    });

    /** Bring an archived request back to the active ledger. */
    reg.onRequest('restore', 1, async (payload, ctx) => {
      const parsed = ArchiveDocumentRequestSchema.safeParse(payload);
      if (!parsed.success) throw new Error('id is required');
      const id = parsed.data.id;
      await ctx.tx(async (t) => {
        const cur = await t.query<{ archived_at: string | null }>(
          'SELECT archived_at FROM documents__document_request WHERE id = $1',
          [id],
        );
        if (!cur[0]) throw new Error('document request not found');
        if (!cur[0].archived_at) throw new Error('document request is not archived');
        await t.query(`UPDATE documents__document_request SET archived_at = NULL, updated_at = now() WHERE id = $1`, [id]);
      });
      ctx.logger.info('document request restored', { id });
      return { request: await resolveOne(ctx, (await fetchRequest(ctx, id))!) };
    });

    reg.onRequest('getRequestById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchRequest(ctx, id);
      if (!row) throw new Error('document request not found');
      return { request: await resolveOne(ctx, row) };
    });

    reg.onRequest('uploadEditedRequestPdf', 1, async (payload, ctx) => {
      const parsed = UploadEditedDocumentRequestPdfSchema.safeParse(payload);
      if (!parsed.success) throw new Error('a valid PDF filename and document are required');
      const buffer = Buffer.from(parsed.data.data, 'base64');
      if (
        !buffer.length ||
        buffer.toString('base64') !== parsed.data.data ||
        buffer.length > 3 * 1024 * 1024 ||
        buffer.subarray(0, 5).toString('ascii') !== '%PDF-'
      ) {
        throw new Error('edited document must be a valid PDF no larger than 3MB');
      }
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE documents__document_request
            SET edited_document_filename = $2, edited_document_mime_type = 'application/pdf',
                edited_document_size_bytes = $3, edited_document_data = $4, updated_at = now()
          WHERE id = $1 AND status IN ('requested', 'ready') AND archived_at IS NULL
          RETURNING id`,
        [parsed.data.id, parsed.data.filename, buffer.length, buffer],
      );
      if (!rows[0]) throw new Error('document request not found or no longer editable');
      const row = await fetchRequest(ctx, parsed.data.id);
      if (!row) throw new Error('document request not found');
      return { request: await resolveOne(ctx, row) };
    });

    reg.onRequest('getEditedRequestPdf', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{
        edited_document_filename: string | null;
        edited_document_data: Buffer | null;
      }>(
        `SELECT edited_document_filename, edited_document_data
           FROM documents__document_request WHERE id = $1 AND archived_at IS NULL`,
        [id],
      );
      const row = rows[0];
      if (!row?.edited_document_filename || !row.edited_document_data) {
        throw new Error('edited document not found');
      }
      return {
        filename: row.edited_document_filename,
        dataBase64: row.edited_document_data.toString('base64'),
      };
    });

    reg.onRequest('updateStatus', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateDocumentRequestStatusSchema.safeParse(payload);
      if (!parsed.success) throw new Error('a valid status is required');
      const next = parsed.data.status;
      await ctx.tx(async (t) => {
        const cur = await t.query<{ status: DocumentRequestStatus; archived_at: string | null; student_id: string; type_name: string | null }>(
          `SELECT r.status, r.archived_at, r.student_id, t.name AS type_name
             FROM documents__document_request r LEFT JOIN documents__document_type t ON t.id = r.type_id
            WHERE r.id = $1 FOR UPDATE OF r`,
          [id],
        );
        if (!cur[0]) throw new Error('document request not found');
        // An archived request is the school's closed record: restore it first.
        if (cur[0].archived_at) throw new Error('document request is archived — restore it before changing its status');
        const from = cur[0].status;
        if (from !== next && !TRANSITIONS[from].includes(next)) throw new Error(`invalid status transition (${from} → ${next})`);
        await t.query(`UPDATE documents__document_request SET status = $2, updated_at = now() WHERE id = $1`, [id, next]);
        // studentId/typeName let the notifications plugin tell the student (feedback #502).
        t.emit('documents.request.status-changed', 1, { id, from, to: next, studentId: String(cur[0].student_id), typeName: cur[0].type_name ?? '' });
      });
      ctx.logger.info('document request status changed', { id, next });
      return { request: await resolveOne(ctx, (await fetchRequest(ctx, id))!) };
    });

    // E-signature: records who signed and when (parent identity comes from the
    // gateway, which has already verified the child link).
    reg.onRequest('sign', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      const signerEmail = String((payload as { signerEmail?: unknown }).signerEmail ?? '').trim().toLowerCase();
      const signerName = String((payload as { signerName?: unknown }).signerName ?? '').trim() || null;
      if (!id || !signerEmail) throw new Error('id and signerEmail are required');
      await ctx.tx(async (t) => {
        const cur = await t.query<{ requires_signature: boolean; signed_by: string | null; status: DocumentRequestStatus; archived_at: string | null }>(
          'SELECT requires_signature, signed_by, status, archived_at FROM documents__document_request WHERE id = $1 FOR UPDATE',
          [id],
        );
        if (!cur[0] || cur[0].archived_at) throw new Error('document request not found');
        if (!cur[0].requires_signature) throw new Error('this document does not require a signature');
        // Signing a refused request would record consent to a document the school will not issue.
        if (cur[0].status === 'rejected') throw new Error('this document request was rejected and does not accept a signature any more');
        if (cur[0].signed_by) throw new Error('this document is already signed');
        await t.query(
          `UPDATE documents__document_request SET signed_by = $2, signed_at = now(), updated_at = now() WHERE id = $1`,
          [id, signerName ? `${signerName} <${signerEmail}>` : signerEmail],
        );
        t.emit('documents.request.signed', 1, { id, signerEmail });
      });
      ctx.logger.info('document request signed', { id, signerEmail });
      return { request: await resolveOne(ctx, (await fetchRequest(ctx, id))!) };
    });

    reg.onRequest('getByStudent', 1, async (payload, ctx) => {
      const studentId = String((payload as { studentId?: unknown }).studentId ?? '').trim();
      if (!studentId) throw new Error('studentId is required');
      const rows = await ctx.db.query<RequestRow>(
        `SELECT ${REQUEST_COLUMNS} ${REQUEST_FROM} WHERE r.student_id = $1 AND r.archived_at IS NULL ORDER BY r.id DESC`,
        [studentId],
      );
      return { requests: await resolve(ctx, rows) };
    });

    // ------------------------------------------- student document storage ----
    // Per-student file uploads (photo, CIN/passport scan, BAC certificate, ...).
    // Bytes travel base64 over the bus (the outbox is JSONB) and land as BYTEA
    // in the tenant schema. The gateway enforces the size cap; we double-check
    // it here so the plugin is safe even when driven by another caller.
    const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

    interface StudentDocRow {
      id: string;
      student_id: string;
      category: string;
      original_name: string;
      mime_type: string | null;
      size_bytes: number;
      created_at: string;
    }
    const DOC_COLUMNS = `id, student_id, category, original_name, mime_type, size_bytes, created_at`;
    const toStudentDoc = (r: StudentDocRow, dataBase64?: string) => ({
      id: r.id,
      studentId: r.student_id,
      category: r.category,
      originalName: r.original_name,
      mimeType: r.mime_type,
      sizeBytes: r.size_bytes,
      createdAt: r.created_at,
      ...(dataBase64 !== undefined ? { dataBase64 } : {}),
    });

    reg.onRequest('uploadStudentDocument', 1, async (payload, ctx) => {
      const parsed = UploadStudentDocumentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId, category, originalName and data are required');
      const p = parsed.data;
      await assertStudent(ctx, p.studentId);
      const base64 = p.data.replace(/\s+/g, '');
      const buf = Buffer.from(base64, 'base64');
      if (!buf.length) throw new Error('data does not contain any file bytes');
      if (buf.length > MAX_UPLOAD_BYTES) throw new Error('file is larger than 5MB');
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO documents__student_document (student_id, category, original_name, mime_type, size_bytes, data)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [p.studentId, p.category, p.originalName.slice(0, 255), p.mimeType ?? null, buf.length, buf],
        );
        t.emit('documents.student-document.uploaded', 1, { id: rows[0].id, studentId: p.studentId, category: p.category });
        return rows[0].id;
      });
      ctx.logger.info('student document uploaded', { id, studentId: p.studentId, bytes: buf.length });
      const row = (await ctx.db.query<StudentDocRow>(`SELECT ${DOC_COLUMNS} FROM documents__student_document WHERE id = $1`, [id]))[0];
      return { document: toStudentDoc(row) };
    });

    reg.onRequest('listStudentDocuments', 1, async (payload, ctx) => {
      const studentId = String((payload as { studentId?: unknown }).studentId ?? '').trim();
      if (!studentId) throw new Error('studentId is required');
      const rows = await ctx.db.query<StudentDocRow>(
        `SELECT ${DOC_COLUMNS} FROM documents__student_document WHERE student_id = $1 ORDER BY id DESC`,
        [studentId],
      );
      return { documents: rows.map((r) => toStudentDoc(r)) };
    });

    reg.onRequest('getStudentDocumentFile', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = (await ctx.db.query<StudentDocRow & { data: Buffer }>(
        `SELECT ${DOC_COLUMNS}, data FROM documents__student_document WHERE id = $1`,
        [id],
      ))[0];
      if (!row) throw new Error('student document not found');
      return { document: toStudentDoc(row, row.data.toString('base64')) };
    });

    reg.onRequest('deleteStudentDocument', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM documents__student_document WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('student document not found');
        t.emit('documents.student-document.deleted', 1, { id });
      });
      return { id, deleted: true };
    });

    // ------------------------------------------------------ school file archive ---
    interface ArchiveRow {
      id: string;
      original_name: string;
      mime_type: string | null;
      size_bytes: string;
      received_bytes: number;
      complete: boolean;
      note: string | null;
      uploaded_by: string | null;
      created_at: string;
      deleted_at: string | null;
      deleted_by: string | null;
    }
    // Never selects `data` itself: a list of 100 MB rows must stay metadata only.
    const ARCHIVE_COLUMNS = `id, original_name, mime_type, size_bytes, octet_length(data) AS received_bytes,
      complete, note, uploaded_by, created_at, deleted_at, deleted_by`;
    const toArchiveFile = (r: ArchiveRow, dataBase64?: string): ArchiveFileResponse => ({
      id: String(r.id),
      originalName: r.original_name,
      mimeType: r.mime_type,
      sizeBytes: Number(r.size_bytes),
      receivedBytes: Number(r.received_bytes),
      complete: r.complete,
      note: r.note,
      uploadedBy: r.uploaded_by,
      createdAt: r.created_at,
      deletedAt: r.deleted_at,
      deletedBy: r.deleted_by,
      ...(dataBase64 !== undefined ? { dataBase64 } : {}),
    });
    const fetchArchiveRow = async (ctx: PluginExecutionContext, id: string): Promise<ArchiveRow | null> =>
      (await ctx.db.query<ArchiveRow>(`SELECT ${ARCHIVE_COLUMNS} FROM documents__archive_file WHERE id = $1`, [id]))[0] ?? null;

    reg.onRequest('startArchiveFile', 1, async (payload, ctx) => {
      const parsed = StartArchiveFileSchema.safeParse(payload);
      if (!parsed.success) throw new Error(firstIssue(parsed.error));
      const p = parsed.data;
      const uploadedBy = String((payload as { uploadedBy?: unknown }).uploadedBy ?? '').trim() || null;
      const uploadedByUserId = String((payload as { uploadedByUserId?: unknown }).uploadedByUserId ?? '').trim() || null;
      // An upload abandoned half-way (tab closed) never becomes visible; clear those after a day.
      await ctx.db.query(`DELETE FROM documents__archive_file WHERE complete = false AND created_at < now() - interval '1 day'`, []);
      const rows = await ctx.db.query<{ id: string }>(
        `INSERT INTO documents__archive_file (original_name, mime_type, size_bytes, note, data, uploaded_by, uploaded_by_user_id)
         VALUES ($1, $2, $3, $4, ''::bytea, $5, $6) RETURNING id`,
        [p.originalName, p.mimeType || null, p.sizeBytes, p.note || null, uploadedBy, uploadedByUserId],
      );
      return { file: toArchiveFile((await fetchArchiveRow(ctx, rows[0].id))!) };
    });

    reg.onRequest('appendArchiveChunk', 1, async (payload, ctx) => {
      const parsed = AppendArchiveChunkSchema.safeParse(payload);
      if (!parsed.success) throw new Error(firstIssue(parsed.error));
      const p = parsed.data;
      const chunk = Buffer.from(p.data, 'base64');
      if (!chunk.length) throw new Error('chunk data does not contain any bytes');
      if (chunk.length > ARCHIVE_CHUNK_BYTES) throw new Error('chunk is larger than allowed');
      // One statement: the offset must match what is stored (a resent chunk is refused,
      // not appended twice) and the file may not grow past its announced size.
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE documents__archive_file
            SET data = data || $3::bytea,
                complete = (octet_length(data) + octet_length($3::bytea) = size_bytes),
                completed_at = CASE WHEN octet_length(data) + octet_length($3::bytea) = size_bytes THEN now() ELSE NULL END
          WHERE id = $1 AND complete = false AND octet_length(data) = $2
            AND octet_length(data) + octet_length($3::bytea) <= size_bytes
          RETURNING id`,
        [p.id, p.offset, chunk],
      );
      if (!rows[0]) {
        const row = await fetchArchiveRow(ctx, p.id);
        if (!row) throw new Error('archive file not found');
        if (row.complete) throw new Error('archive file is already complete');
        throw new Error(`invalid chunk: expected offset ${row.received_bytes} of ${row.size_bytes} bytes`);
      }
      const row = (await fetchArchiveRow(ctx, p.id))!;
      if (row.complete) ctx.logger.info('archive file stored', { id: p.id, bytes: Number(row.size_bytes) });
      return { file: toArchiveFile(row) };
    });

    /** Erase what has sat in the trash past ARCHIVE_TRASH_DAYS (run on every listing: there is no scheduler). */
    const purgeArchiveTrash = (ctx: PluginExecutionContext) =>
      ctx.db.query(
        `DELETE FROM documents__archive_file WHERE deleted_at IS NOT NULL AND deleted_at < now() - make_interval(days => $1)`,
        [ARCHIVE_TRASH_DAYS],
      );

    /** The library (default), or with `trash: true` the files deleted in the last ARCHIVE_TRASH_DAYS. */
    reg.onRequest('listArchiveFiles', 1, async (payload, ctx) => {
      await purgeArchiveTrash(ctx);
      const trash = (payload as { trash?: unknown } | null)?.trash === true;
      const rows = await ctx.db.query<ArchiveRow>(
        trash
          ? `SELECT ${ARCHIVE_COLUMNS} FROM documents__archive_file WHERE complete = true AND deleted_at IS NOT NULL ORDER BY deleted_at DESC, id DESC`
          : `SELECT ${ARCHIVE_COLUMNS} FROM documents__archive_file WHERE complete = true AND deleted_at IS NULL ORDER BY created_at DESC, id DESC`,
        [],
      );
      return { files: rows.map((r) => toArchiveFile(r)) };
    });

    reg.onRequest('getArchiveFile', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = (await ctx.db.query<ArchiveRow & { data: Buffer }>(
        `SELECT ${ARCHIVE_COLUMNS}, data FROM documents__archive_file WHERE id = $1 AND complete = true AND deleted_at IS NULL`,
        [id],
      ))[0];
      if (!row) throw new Error('archive file not found');
      return { file: toArchiveFile(row, row.data.toString('base64')) };
    });

    reg.onRequest('deleteArchiveFile', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedBy = String((payload as { deletedBy?: unknown }).deletedBy ?? '').trim() || null;
      // An upload never completed was never listed: it simply goes. A stored file goes to the trash,
      // restorable for ARCHIVE_TRASH_DAYS (feedback #535) — nothing erases it before then.
      const dropped = await ctx.db.query<{ id: string }>('DELETE FROM documents__archive_file WHERE id = $1 AND complete = false RETURNING id', [id]);
      if (dropped[0]) return { id, deleted: true };
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE documents__archive_file SET deleted_at = now(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
        [id, deletedBy],
      );
      if (!rows[0]) throw new Error('archive file not found');
      ctx.logger.info('archive file moved to the trash', { id });
      return { file: toArchiveFile((await fetchArchiveRow(ctx, id))!) };
    });

    reg.onRequest('restoreArchiveFile', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      await purgeArchiveTrash(ctx);
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE documents__archive_file SET deleted_at = NULL, deleted_by = NULL WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id`,
        [id],
      );
      if (!rows[0]) throw new Error('archive file not found in the trash');
      ctx.logger.info('archive file restored', { id });
      return { file: toArchiveFile((await fetchArchiveRow(ctx, id))!) };
    });

    // ------------------------------------------ per-request placeholder values ---
    /** A type WITH its template bytes — the render path for the type a student actually requested. */
    reg.onRequest('getTypeForRender', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = (await ctx.db.query<TypeRow & { template_data: Buffer | null }>(
        `SELECT ${TYPE_COLUMNS}, template_data FROM documents__document_type WHERE id = $1`,
        [id],
      ))[0];
      if (!row) throw new Error('document type not found');
      return {
        type: { ...toType(row), ...(row.template_data ? { templateDataBase64: row.template_data.toString('base64') } : {}) },
      };
    });

    interface FieldRow {
      placeholder: string;
      manual_value: string | null;
      manual_by: string | null;
      manual_by_user_id: string | null;
      manual_at: string | null;
      ai_value: string | null;
      ai_confidence: string | null;
      ai_reason: string | null;
      ai_model: string | null;
      ai_status: RequestFieldAiStatus | null;
      ai_suggested_by: string | null;
      ai_suggested_at: string | null;
      ai_decided_by: string | null;
      ai_decided_at: string | null;
    }
    const FIELD_COLUMNS = `placeholder, manual_value, manual_by, manual_by_user_id, manual_at, ai_value, ai_confidence,
      ai_reason, ai_model, ai_status, ai_suggested_by, ai_suggested_at, ai_decided_by, ai_decided_at`;
    // A blank manual value is an explicit choice ("leave it empty"), distinct
    // from no manual value: `manual_at` is what says a value was set.
    const toField = (r: FieldRow) => ({
      placeholder: r.placeholder,
      manual: r.manual_at ? { value: r.manual_value ?? '', by: r.manual_by, byUserId: r.manual_by_user_id, at: r.manual_at } : null,
      ai: r.ai_status && r.ai_value !== null
        ? {
            value: r.ai_value,
            confidence: r.ai_confidence === null ? null : Number(r.ai_confidence),
            reason: r.ai_reason,
            model: r.ai_model,
            status: r.ai_status,
            suggestedBy: r.ai_suggested_by,
            suggestedAt: r.ai_suggested_at,
            decidedBy: r.ai_decided_by,
            decidedAt: r.ai_decided_at,
          }
        : null,
    });
    const listFields = async (q: Pick<PluginExecutionContext['db'], 'query'>, requestId: string) =>
      (await q.query<FieldRow>(
        `SELECT ${FIELD_COLUMNS} FROM documents__request_field WHERE request_id = $1 ORDER BY id`,
        [requestId],
      )).map(toField);

    /** Locks the request row; values may only change while it is open (requested/ready, not archived). */
    const lockOpenRequest = async (t: Pick<PluginExecutionContext['db'], 'query'>, requestId: string): Promise<void> => {
      const rows = await t.query<{ status: DocumentRequestStatus; archived_at: string | null }>(
        'SELECT status, archived_at FROM documents__document_request WHERE id = $1 FOR UPDATE',
        [requestId],
      );
      if (!rows[0]) throw new Error('document request not found');
      if (rows[0].archived_at || (rows[0].status !== 'requested' && rows[0].status !== 'ready')) {
        throw new Error('this document request is closed: its placeholder values can no longer change');
      }
    };
    const actorOf = (payload: unknown) => ({
      email: String((payload as { actorEmail?: unknown }).actorEmail ?? '').trim().toLowerCase() || null,
      userId: String((payload as { actorUserId?: unknown }).actorUserId ?? '').trim() || null,
    });

    reg.onRequest('listRequestFields', 1, async (payload, ctx) => {
      const requestId = String((payload as { requestId?: unknown }).requestId ?? '').trim();
      if (!requestId) throw new Error('requestId is required');
      return { fields: await listFields(ctx.db, requestId) };
    });

    /**
     * Set (string, '' = explicit blank) or clear (null) the staff value of one
     * placeholder. Clearing keeps the row's AI history; the precedence then
     * falls back to an ACCEPTED suggestion, else the platform value.
     */
    reg.onRequest('setRequestField', 1, async (payload, ctx) => {
      const requestId = String((payload as { requestId?: unknown }).requestId ?? '').trim();
      if (!requestId) throw new Error('requestId is required');
      const parsed = SetRequestFieldSchema.safeParse(payload);
      if (!parsed.success) throw new Error(firstIssue(parsed.error));
      const { placeholder } = parsed.data;
      const value = parsed.data.value === null ? null : sanitizeRequestFieldValue(parsed.data.value);
      const actor = actorOf(payload);
      await ctx.tx(async (t) => {
        await lockOpenRequest(t, requestId);
        if (value === null) {
          await t.query(
            `UPDATE documents__request_field
                SET manual_value = NULL, manual_by = NULL, manual_by_user_id = NULL, manual_at = NULL, updated_at = now()
              WHERE request_id = $1 AND placeholder = $2`,
            [requestId, placeholder],
          );
          // A row with neither a manual value nor an AI suggestion carries nothing.
          await t.query(
            `DELETE FROM documents__request_field WHERE request_id = $1 AND placeholder = $2 AND manual_at IS NULL AND ai_status IS NULL`,
            [requestId, placeholder],
          );
        } else {
          await t.query(
            `INSERT INTO documents__request_field (request_id, placeholder, manual_value, manual_by, manual_by_user_id, manual_at)
             VALUES ($1, $2, $3, $4, $5, now())
             ON CONFLICT (request_id, placeholder) DO UPDATE SET
               manual_value = EXCLUDED.manual_value, manual_by = EXCLUDED.manual_by,
               manual_by_user_id = EXCLUDED.manual_by_user_id, manual_at = now(), updated_at = now()`,
            [requestId, placeholder, value, actor.email, actor.userId],
          );
        }
      });
      ctx.logger.info('document request field set', { requestId, placeholder, cleared: value === null });
      return { fields: await listFields(ctx.db, requestId) };
    });

    /**
     * Store one AI run. A suggestion only lands on a placeholder that has no
     * manual value and no decided suggestion (accepted/edited/rejected stay as
     * the reviewer left them); a still-pending one is replaced. Returns the
     * placeholders actually stored.
     */
    reg.onRequest('storeAiSuggestions', 1, async (payload, ctx) => {
      const parsed = StoreAiFieldSuggestionsSchema.safeParse(payload);
      if (!parsed.success) throw new Error(firstIssue(parsed.error));
      const { requestId, model, suggestions } = parsed.data;
      const actor = actorOf(payload);
      const stored: string[] = [];
      await ctx.tx(async (t) => {
        await lockOpenRequest(t, requestId);
        for (const s of suggestions) {
          const rows = await t.query<{ placeholder: string }>(
            `INSERT INTO documents__request_field
               (request_id, placeholder, ai_value, ai_confidence, ai_reason, ai_model, ai_status,
                ai_suggested_by, ai_suggested_by_user_id, ai_suggested_at)
             VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8, now())
             ON CONFLICT (request_id, placeholder) DO UPDATE SET
               ai_value = EXCLUDED.ai_value, ai_confidence = EXCLUDED.ai_confidence, ai_reason = EXCLUDED.ai_reason,
               ai_model = EXCLUDED.ai_model, ai_status = 'pending', ai_suggested_by = EXCLUDED.ai_suggested_by,
               ai_suggested_by_user_id = EXCLUDED.ai_suggested_by_user_id, ai_suggested_at = now(),
               ai_decided_by = NULL, ai_decided_by_user_id = NULL, ai_decided_at = NULL, updated_at = now()
             WHERE documents__request_field.manual_at IS NULL
               AND (documents__request_field.ai_status IS NULL OR documents__request_field.ai_status = 'pending')
             RETURNING placeholder`,
            [
              requestId,
              s.placeholder.trim(),
              sanitizeRequestFieldValue(s.value),
              Math.round(s.confidence * 1000) / 1000,
              sanitizeRequestFieldValue(s.reason) || null,
              model ?? null,
              actor.email,
              actor.userId,
            ],
          );
          if (rows[0]) stored.push(rows[0].placeholder);
        }
      });
      ctx.logger.info('document request AI suggestions stored', { requestId, count: stored.length });
      return { stored, fields: await listFields(ctx.db, requestId) };
    });

    /** accept → the suggestion renders; reject → it never does; edit → the typed value becomes the manual value. */
    reg.onRequest('decideAiSuggestion', 1, async (payload, ctx) => {
      const requestId = String((payload as { requestId?: unknown }).requestId ?? '').trim();
      if (!requestId) throw new Error('requestId is required');
      const parsed = DecideRequestFieldSchema.safeParse(payload);
      if (!parsed.success) throw new Error(firstIssue(parsed.error));
      const { placeholder, decision } = parsed.data;
      const actor = actorOf(payload);
      await ctx.tx(async (t) => {
        await lockOpenRequest(t, requestId);
        const cur = await t.query<{ ai_status: RequestFieldAiStatus | null }>(
          'SELECT ai_status FROM documents__request_field WHERE request_id = $1 AND placeholder = $2 FOR UPDATE',
          [requestId, placeholder],
        );
        if (!cur[0]?.ai_status) throw new Error('AI suggestion not found for this placeholder');
        const status: RequestFieldAiStatus = decision === 'accept' ? 'accepted' : decision === 'reject' ? 'rejected' : 'edited';
        await t.query(
          `UPDATE documents__request_field
              SET ai_status = $3, ai_decided_by = $4, ai_decided_by_user_id = $5, ai_decided_at = now(), updated_at = now()
            WHERE request_id = $1 AND placeholder = $2`,
          [requestId, placeholder, status, actor.email, actor.userId],
        );
        if (decision === 'edit') {
          await t.query(
            `UPDATE documents__request_field
                SET manual_value = $3, manual_by = $4, manual_by_user_id = $5, manual_at = now()
              WHERE request_id = $1 AND placeholder = $2`,
            [requestId, placeholder, sanitizeRequestFieldValue(parsed.data.value ?? ''), actor.email, actor.userId],
          );
        }
      });
      ctx.logger.info('document request AI suggestion decided', { requestId, placeholder, decision });
      return { fields: await listFields(ctx.db, requestId) };
    });

    // School-level switches. Only DOCUMENT_SETTING_KEYS exist: an unknown key is
    // refused on write and answered as unset on read, so a stray row is inert.
    const settingKey = (payload: unknown): string => {
      const key = String((payload as { key?: unknown }).key ?? '').trim();
      if (!(DOCUMENT_SETTING_KEYS as readonly string[]).includes(key)) throw new Error('unknown documents setting');
      return key;
    };
    reg.onRequest('getSetting', 1, async (payload, ctx) => {
      const key = settingKey(payload);
      const row = (await ctx.db.query<{ value: unknown; updated_by: string | null; updated_at: string }>(
        'SELECT value, updated_by, updated_at FROM documents__setting WHERE key = $1',
        [key],
      ))[0];
      return { key, value: row ? row.value : null, updatedBy: row?.updated_by ?? null, updatedAt: row?.updated_at ?? null };
    });
    reg.onRequest('setSetting', 1, async (payload, ctx) => {
      const key = settingKey(payload);
      const value = (payload as { value?: unknown }).value;
      if (value === undefined) throw new Error('value is required');
      const actor = actorOf(payload);
      await ctx.tx((t) =>
        t.query(
          `INSERT INTO documents__setting (key, value, updated_by, updated_at) VALUES ($1, $2::jsonb, $3, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [key, JSON.stringify(value), actor.email],
        ),
      );
      ctx.logger.info('documents setting changed', { key });
      return { key, value };
    });
  },
};

export default documents;
