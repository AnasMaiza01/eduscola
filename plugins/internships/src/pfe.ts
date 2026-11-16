import { createHash } from 'crypto';
import {
  CompanyAuthorizationSchema,
  CreateInternshipDocumentTypeSchema,
  DecideSchema,
  DefenseResponse,
  INTERNSHIP_ALL_DOCUMENT_KINDS,
  INTERNSHIP_GENERATED_DOCUMENT_KINDS,
  InternshipActor,
  InternshipDefenseKind,
  InternshipDefenseStatus,
  InternshipDocumentTypeResponse,
  InternshipEventKind,
  InternshipSettings,
  InternshipStatus,
  InternshipPvStatus,
  JournalEntrySchema,
  MilestoneResponse,
  MilestoneSchema,
  PfeBlockerCode,
  PfeFormSchema,
  PfeOverviewResponse,
  PluginExecutionContext,
  PluginRegistration,
  PluginTransaction,
  ProgressResponse,
  PvJuryRole,
  PvResponse,
  PvRowSchema,
  RequestDefenseSchema,
  ScheduleDefenseSchema,
  SetPvJurySchema,
  SupervisionInitiator,
  SupervisionRequestResponse,
  SupervisionRequestStatus,
  TeacherCapacityResponse,
  TeacherQuotaSchema,
  UnassignedInternshipResponse,
  UpdateInternshipDocumentTypeSchema,
  UpdateMilestoneSchema,
  InternshipSettingsSchema,
  mergeInternshipSettings,
  resolveInternshipSettings,
} from '@eduscola/contracts';
import {
  PERIOD_MESSAGES,
  canMoveDefense,
  canMoveSupervisionRequest,
  canReviewDocument,
  checkPeriod,
  computePfePhase,
  computeProgress,
  documentReviewState,
  effectiveDuration,
  effectiveQuota,
  finalReportAllowed,
  midTermGate,
  pvAllGraded,
  pvFinalGrade,
  pvLockBlocker,
  pvMissingRoles,
  pvRowEditable,
  quotaAllows,
} from './services/pfe-rules';
import type { InternshipRow, TypeRow } from './rows';

/**
 * The five-phase PFE workflow (contracts/internship-pfe.ts), registered beside
 * the v2 lifecycle in index.ts. It only applies to internships whose TYPE has
 * `pfe_workflow`; every value a school may want different is a setting.
 *
 * The plugin trusts the gateway for WHO may call what (InternshipsController
 * names its callers); what is enforced here are the business rules themselves —
 * the period, the quota (transactionally), the mid-term gate, the report gate,
 * the PV's own-row / lock rules and the sub-workflow graphs — so no route, old or
 * new, can skip them.
 */

interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface PfeDeps {
  parseId(v: unknown): string | null;
  fetchRowDb(db: Queryable, id: string): Promise<InternshipRow | null>;
  loadTypeRow(db: Queryable, typeId: string | null): Promise<TypeRow | null>;
  recordEvent(
    db: Queryable,
    internshipId: string,
    kind: InternshipEventKind,
    e: { from?: InternshipStatus | null; to?: InternshipStatus | null; actor: InternshipActor; reason?: string | null; details?: Record<string, unknown> | null },
  ): Promise<void>;
  actorOf(payload: unknown): InternshipActor;
  autoAdvanceIn(ctx: PluginExecutionContext, t: PluginTransaction, id: string): Promise<void>;
  evaluateIn(
    t: PluginTransaction,
    id: string,
    grade: number,
    validated: boolean,
    opts: { actor: InternshipActor; override?: boolean; reason?: string | null },
  ): Promise<void>;
}

// --- migration ------------------------------------------------------------------

/** Built-in document kinds: seeded as editable rows so formats / size limits are configurable per kind. */
const BUILT_IN_LABELS: Record<string, [string, string, number | null]> = {
  convention: ['Convention de stage', 'Internship agreement', 1],
  demande: ['Demande de stage', 'Internship request', 1],
  'attestation-assurance': ['Attestation d’assurance', 'Insurance certificate', 1],
  livret: ['Livret de stage', 'Internship booklet', null],
  journal: ['Journal de stage', 'Internship journal', 4],
  'fiche-evaluation': ['Fiche d’évaluation', 'Evaluation form', 5],
  'autorisation-pfe': ['Autorisation PFE', 'Final-project authorization', null],
  charte: ['Charte de stage', 'Internship charter', null],
  'cahier-charges': ['Cahier des charges', 'Specifications', 1],
  'feuille-presence': ['Feuille de présence', 'Attendance sheet', null],
  avenant: ['Avenant', 'Amendment', null],
  'pv-soutenance': ['PV de soutenance (scan)', 'Defense report (scan)', 5],
  'attestation-stage': ['Attestation de stage', 'Internship certificate', 5],
  'accord-confidentialite': ['Accord de confidentialité', 'Non-disclosure agreement', null],
  'declaration-accident': ['Déclaration d’accident', 'Accident report', null],
  autre: ['Autre document', 'Other document', null],
  'fiche-eval-scan': ['Fiche d’évaluation signée (scan)', 'Signed evaluation sheet (scan)', 5],
  'autorisation-entreprise': ['Autorisation de l’entreprise', 'Company authorization', 4],
  'lettre-affectation': ['Lettre d’affectation', 'Assignment letter', 1],
  'pv-jury': ['PV de soutenance', 'Defense report', 5],
};
const sqlText = (s: string) => `'${s.replace(/'/g, "''")}'`;
const seedRows = Object.entries(BUILT_IN_LABELS)
  .map(([code, [fr, en, phase]], i) => {
    const generated = (INTERNSHIP_GENERATED_DOCUMENT_KINDS as readonly string[]).includes(code);
    const formats = ['journal', 'fiche-evaluation'].includes(code) ? '["pdf","png","jpg","docx","xlsx"]' : '["pdf","png","jpg","docx"]';
    return `(${sqlText(code)}, ${sqlText(fr)}, ${sqlText(en)}, '${generated ? '["pdf"]' : formats}', ${phase ?? 'NULL'}, true, ${generated}, ${(i + 1) * 10})`;
  })
  .join(',\n            ');

export const PFE_MIGRATION = {
  id: '0012_pfe_workflow',
  up: `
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
            ${seedRows}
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
          ALTER TABLE internships__document
            ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'validated',
            ADD COLUMN IF NOT EXISTS review_reason TEXT,
            ADD COLUMN IF NOT EXISTS reviewed_by   TEXT,
            ADD COLUMN IF NOT EXISTS reviewed_at   TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS locked        BOOLEAN NOT NULL DEFAULT false,
            ADD COLUMN IF NOT EXISTS sha256        TEXT,
            ADD COLUMN IF NOT EXISTS supersedes_id BIGINT,
            ADD COLUMN IF NOT EXISTS uploaded_by   TEXT;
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
             AND NOT EXISTS (SELECT 1 FROM internships__internship);`,
  down: `
          DROP TABLE IF EXISTS internships__pv_jury;
          DROP TABLE IF EXISTS internships__pv;
          DROP TABLE IF EXISTS internships__defense;
          DROP TABLE IF EXISTS internships__milestone;
          DROP TABLE IF EXISTS internships__supervision_request;
          DROP INDEX IF EXISTS uq_internships__logbook_entry_day;
          ALTER TABLE internships__logbook_entry
            DROP COLUMN IF EXISTS entry_date, DROP COLUMN IF EXISTS difficulties, DROP COLUMN IF EXISTS work_mode,
            DROP COLUMN IF EXISTS milestone_ids, DROP COLUMN IF EXISTS reviewed_by;
          ALTER TABLE internships__document
            DROP COLUMN IF EXISTS review_status, DROP COLUMN IF EXISTS review_reason, DROP COLUMN IF EXISTS reviewed_by,
            DROP COLUMN IF EXISTS reviewed_at, DROP COLUMN IF EXISTS locked, DROP COLUMN IF EXISTS sha256,
            DROP COLUMN IF EXISTS supersedes_id, DROP COLUMN IF EXISTS uploaded_by;
          ALTER TABLE internships__internship
            DROP COLUMN IF EXISTS speciality, DROP COLUMN IF EXISTS company_supervisor_first_name,
            DROP COLUMN IF EXISTS company_supervisor_last_name, DROP COLUMN IF EXISTS company_supervisor_user_id,
            DROP COLUMN IF EXISTS company_authorized, DROP COLUMN IF EXISTS company_authorized_at,
            DROP COLUMN IF EXISTS company_authorized_by;
          ALTER TABLE internships__type
            DROP COLUMN IF EXISTS pfe_workflow, DROP COLUMN IF EXISTS min_months, DROP COLUMN IF EXISTS max_months;
          DROP TABLE IF EXISTS internships__teacher_quota;
          DROP TABLE IF EXISTS internships__document_type;
          DROP TABLE IF EXISTS internships__settings;`,
};

export const PFE_RPC = [
  'pfe.settings.get', 'pfe.settings.update',
  'pfe.docTypes.list', 'pfe.docTypes.get', 'pfe.docTypes.create', 'pfe.docTypes.update', 'pfe.docTypes.delete',
  'pfe.documents.review', 'pfe.letter.state', 'pfe.letter.store',
  'pfe.form.save', 'pfe.companyAccount.pending', 'pfe.companyAccount.link', 'pfe.company.scope',
  'pfe.supervision.capacity', 'pfe.supervision.unassigned', 'pfe.supervision.request', 'pfe.supervision.list',
  'pfe.supervision.get', 'pfe.supervision.decide', 'pfe.supervision.withdraw', 'pfe.quota.set',
  'pfe.milestones.list', 'pfe.milestones.create', 'pfe.milestones.update', 'pfe.milestones.delete',
  'pfe.journal.create', 'pfe.journal.update', 'pfe.progress.get', 'pfe.companyAuth.set',
  'pfe.defenses.list', 'pfe.defenses.get', 'pfe.defenses.request', 'pfe.defenses.create', 'pfe.defenses.decide',
  'pfe.defenses.schedule', 'pfe.defenses.withdraw', 'pfe.defenses.held',
  'pfe.pv.get', 'pfe.pv.setJury', 'pfe.pv.saveRow', 'pfe.pv.lock', 'pfe.pv.storePdf', 'pfe.jury.internships',
  'pfe.overview',
] as const;

export const PFE_EVENTS = [
  'internships.document.reviewed',
  'internships.letter.issued',
  'internships.company-account.linked',
  'internships.supervision.requested',
  'internships.supervision.decided',
  'internships.company.authorization-changed',
  'internships.defense.requested',
  'internships.defense.decided',
  'internships.pv.locked',
] as const;

// --- shared helpers (also used by index.ts) -----------------------------------------

export async function loadSettings(db: Queryable): Promise<InternshipSettings> {
  const rows = await db.query<{ value: unknown }>(`SELECT value FROM internships__settings WHERE key = 'default'`);
  return resolveInternshipSettings(rows[0]?.value ?? {});
}

interface DocTypeRow {
  code: string; label: string; label_en: string | null; formats: string[]; max_mb: number | null; phase: number | null;
  built_in: boolean; generated: boolean; is_active: boolean; sort_order: number;
}
const DOC_TYPE_COLUMNS = 'code, label, label_en, formats, max_mb, phase, built_in, generated, is_active, sort_order';
const mapDocType = (r: DocTypeRow): InternshipDocumentTypeResponse => ({
  code: r.code, label: r.label, labelEn: r.label_en, formats: (r.formats ?? []) as InternshipDocumentTypeResponse['formats'],
  maxMb: r.max_mb, phase: r.phase, builtIn: r.built_in, generated: r.generated, isActive: r.is_active, sortOrder: r.sort_order,
});

export async function docTypeByCode(db: Queryable, code: string): Promise<InternshipDocumentTypeResponse | null> {
  const r = (await db.query<DocTypeRow>(`SELECT ${DOC_TYPE_COLUMNS} FROM internships__document_type WHERE code = $1`, [code]))[0];
  if (r) return mapDocType(r);
  // A tenant whose 0012 seed has not run yet still knows the built-in kinds.
  return (INTERNSHIP_ALL_DOCUMENT_KINDS as readonly string[]).includes(code)
    ? { code, label: code, labelEn: null, formats: ['pdf', 'png', 'jpg', 'docx', 'xlsx'], maxMb: null, phase: null, builtIn: true, generated: false, isActive: true, sortOrder: 0 }
    : null;
}

/** Every code referenced by a type must exist and be active. */
export async function assertDocumentCodes(db: Queryable, codes: string[]): Promise<void> {
  for (const c of codes) {
    const dt = await docTypeByCode(db, c);
    if (!dt || !dt.isActive) throw new Error(`unknown document type: ${c}`);
  }
}

export const isPfeType = (t: TypeRow | null | undefined): boolean => !!t?.pfe_workflow;

/** The hard period rule for PFE-workflow types. */
export function assertPfePeriod(type: TypeRow | null, settings: InternshipSettings, start: string, end: string): void {
  if (!isPfeType(type)) return;
  const bounds = effectiveDuration({ minMonths: type!.min_months, maxMonths: type!.max_months }, settings.durationMonths);
  const err = checkPeriod(start, end, bounds);
  if (err) throw new Error(PERIOD_MESSAGES[err](bounds));
}

/** The speciality ALWAYS comes from the academic record; null when the student has none on file. */
export async function readSpeciality(ctx: PluginExecutionContext, studentId: string): Promise<string | null> {
  const res = await ctx.request('students', 'get', 1, { id: studentId });
  if (!res.ok) return null;
  const s = (res.payload as { student?: { specialization?: unknown } }).student?.specialization;
  return typeof s === 'string' && s.trim() ? s.trim() : null;
}

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const READ_ONLY: InternshipStatus[] = ['closed', 'cancelled'];
/** Statuses in which a dossier is still alive for quota purposes. */
const QUOTA_EXCLUDED = `('closed','cancelled','rejected')`;

// --- registration ------------------------------------------------------------------

export function registerPfe(reg: PluginRegistration, d: PfeDeps): void {
  const str = (p: unknown, k: string): string => String((p as Record<string, unknown> | null)?.[k] ?? '').trim();
  const firstIssue = (e: { issues: Array<{ message: string; path: (string | number)[] }> }) => {
    const i = e.issues[0];
    return i ? `${i.path.length ? `${i.path.join('.')}: ` : ''}${i.message}` : 'invalid request';
  };

  /** The internship, its type, and the guarantee that it follows the PFE workflow. */
  const pfeRow = async (db: Queryable, id: unknown) => {
    const row = await d.fetchRowDb(db, String(id ?? ''));
    if (!row) throw new Error('internship not found');
    const type = await d.loadTypeRow(db, row.type_id);
    if (!isPfeType(type)) throw new Error('this internship type does not follow the PFE workflow');
    return { row, type: type! };
  };
  const lockRow = async (t: Queryable, id: string) => {
    await t.query(`SELECT id FROM internships__internship WHERE id = $1 FOR UPDATE`, [id]);
  };

  const teacherNames = async (ctx: PluginExecutionContext, ids: string[]): Promise<Map<string, string | null>> => {
    const out = new Map<string, string | null>();
    for (const id of [...new Set(ids)]) {
      const r = await ctx.request('teachers', 'getById', 1, { id });
      out.set(id, r.ok ? ((r.payload as { teacher?: { name?: string } }).teacher?.name ?? null) : null);
    }
    return out;
  };
  const studentNames = async (ctx: PluginExecutionContext, ids: string[]): Promise<Map<string, string | null>> => {
    const out = new Map<string, string | null>();
    if (!ids.length) return out;
    const r = await ctx.request('students', 'getBasics', 1, { ids: [...new Set(ids)] });
    for (const s of r.ok ? ((r.payload as { students?: Array<{ id: unknown; name?: string }> }).students ?? []) : []) {
      out.set(String(s.id), s.name ?? null);
    }
    return out;
  };

  // --- settings ---------------------------------------------------------------
  reg.onRequest('pfe.settings.get', 1, async (_p, ctx) => ({ settings: await loadSettings(ctx.db) }));

  reg.onRequest('pfe.settings.update', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const patch = (payload as { patch?: unknown }).patch;
    const stored = (await ctx.db.query<{ value: unknown }>(`SELECT value FROM internships__settings WHERE key = 'default'`))[0]?.value ?? {};
    const next = mergeInternshipSettings(stored, patch);
    const parsed = InternshipSettingsSchema.safeParse(mergeInternshipSettings(await loadSettings(ctx.db), next));
    if (!parsed.success) throw new Error(`invalid settings: ${firstIssue(parsed.error)}`);
    await ctx.db.query(
      `INSERT INTO internships__settings (key, value, updated_by, updated_at) VALUES ('default', $1::jsonb, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(parsed.data), actor.id],
    );
    ctx.logger.info('internship settings updated', { by: actor.id });
    return { settings: parsed.data };
  });

  // --- document types ------------------------------------------------------------
  reg.onRequest('pfe.docTypes.list', 1, async (payload, ctx) => {
    const activeOnly = (payload as { activeOnly?: unknown } | null)?.activeOnly === true;
    const rows = await ctx.db.query<DocTypeRow>(
      `SELECT ${DOC_TYPE_COLUMNS} FROM internships__document_type WHERE ($1::boolean = false OR is_active) ORDER BY sort_order, label`,
      [activeOnly],
    );
    return { documentTypes: rows.map(mapDocType) };
  });
  reg.onRequest('pfe.docTypes.get', 1, async (payload, ctx) => ({ documentType: await docTypeByCode(ctx.db, str(payload, 'code')) }));

  reg.onRequest('pfe.docTypes.create', 1, async (payload, ctx) => {
    const parsed = CreateInternshipDocumentTypeSchema.safeParse(payload);
    if (!parsed.success) throw new Error(`invalid document type: ${firstIssue(parsed.error)}`);
    const p = parsed.data;
    const rows = await ctx.db.query<DocTypeRow>(
      `INSERT INTO internships__document_type (code, label, label_en, formats, max_mb, phase, is_active, sort_order)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8) ON CONFLICT (code) DO NOTHING RETURNING ${DOC_TYPE_COLUMNS}`,
      [p.code, p.label, p.labelEn ?? null, JSON.stringify(p.formats), p.maxMb ?? null, p.phase ?? null, p.isActive, p.sortOrder],
    );
    if (!rows[0]) throw new Error(`a document type with code "${p.code}" already exists`);
    return { documentType: mapDocType(rows[0]) };
  });

  reg.onRequest('pfe.docTypes.update', 1, async (payload, ctx) => {
    const code = str(payload, 'code');
    const parsed = UpdateInternshipDocumentTypeSchema.safeParse(payload);
    if (!parsed.success) throw new Error(`invalid document type: ${firstIssue(parsed.error)}`);
    const cur = (await ctx.db.query<DocTypeRow>(`SELECT ${DOC_TYPE_COLUMNS} FROM internships__document_type WHERE code = $1`, [code]))[0];
    if (!cur) throw new Error('document type not found');
    const p = parsed.data;
    if (cur.generated && p.formats) throw new Error('a generated document is always a PDF');
    const rows = await ctx.db.query<DocTypeRow>(
      `UPDATE internships__document_type
          SET label = $2, label_en = $3, formats = $4::jsonb, max_mb = $5, phase = $6, is_active = $7, sort_order = $8, updated_at = now()
        WHERE code = $1 RETURNING ${DOC_TYPE_COLUMNS}`,
      [
        code, p.label ?? cur.label, p.labelEn !== undefined ? p.labelEn : cur.label_en, JSON.stringify(p.formats ?? cur.formats),
        p.maxMb !== undefined ? p.maxMb : cur.max_mb, p.phase !== undefined ? p.phase : cur.phase,
        p.isActive ?? cur.is_active, p.sortOrder ?? cur.sort_order,
      ],
    );
    return { documentType: mapDocType(rows[0]) };
  });

  reg.onRequest('pfe.docTypes.delete', 1, async (payload, ctx) => {
    const code = str(payload, 'code');
    const cur = (await ctx.db.query<DocTypeRow>(`SELECT ${DOC_TYPE_COLUMNS} FROM internships__document_type WHERE code = $1`, [code]))[0];
    if (!cur) throw new Error('document type not found');
    if (cur.built_in) throw new Error('a built-in document type cannot be deleted — deactivate it instead');
    const used = await ctx.db.allYears().query<{ n: number }>(`SELECT count(*)::int AS n FROM internships__document WHERE kind = $1`, [code]);
    const referenced = await ctx.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM internships__type WHERE required_documents ? $1 OR completion_documents ? $1`,
      [code],
    );
    if (used[0].n > 0 || referenced[0].n > 0) throw new Error('this document type is in use — deactivate it instead');
    await ctx.db.query(`DELETE FROM internships__document_type WHERE code = $1`, [code]);
    return { ok: true };
  });

  // --- phase 1: document review + assignment letter ---------------------------------------
  const reviewDocs = (db: Queryable, internshipId: string) =>
    db.query<{ id: string; kind: string; review_status: 'pending' | 'validated' | 'rejected' }>(
      `SELECT id::text AS id, kind, review_status FROM internships__document
        WHERE internship_id = $1 AND NOT (filename LIKE 'convention-hydrated-%' AND signed_by IS NULL)`,
      [internshipId],
    );
  const letterId = async (db: Queryable, internshipId: string): Promise<string | null> =>
    (await db.query<{ id: string }>(
      `SELECT id::text AS id FROM internships__document WHERE internship_id = $1 AND kind = 'lettre-affectation' ORDER BY id LIMIT 1`,
      [internshipId],
    ))[0]?.id ?? null;

  /** Is the assignment letter owed now (every required document validated, none issued yet)? */
  const letterDue = async (db: Queryable, row: InternshipRow, type: TypeRow, settings: InternshipSettings): Promise<boolean> => {
    if (!settings.phases.assignmentLetter) return false;
    if (['draft', 'rejected', 'cancelled'].includes(row.status)) return false;
    if (await letterId(db, row.id)) return false;
    const docs = (await reviewDocs(db, row.id)).map((x) => ({ kind: x.kind, reviewStatus: x.review_status }));
    return documentReviewState(type.required_documents ?? [], docs).allValidated;
  };

  reg.onRequest('pfe.documents.review', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const docId = d.parseId((payload as { documentId?: unknown }).documentId);
    if (!docId) throw new Error('document not found');
    const parsed = DecideSchema.safeParse(payload);
    if (!parsed.success) throw new Error('decision must be validated or rejected');
    const { decision, reason } = parsed.data;
    if (decision === 'rejected' && !reason) throw new Error('a reason is required to reject a document');
    const result = await ctx.tx(async (t) => {
      const doc = (await t.query<{ internship_id: string; kind: string; review_status: 'pending' | 'validated' | 'rejected'; locked: boolean }>(
        `SELECT internship_id::text AS internship_id, kind, review_status, locked FROM internships__document WHERE id = $1 FOR UPDATE`,
        [docId],
      ))[0];
      if (!doc) throw new Error('document not found');
      if (doc.locked) throw new Error('a generated document is not reviewed');
      if (!canReviewDocument(doc.review_status, decision)) throw new Error(`this document is already ${doc.review_status}`);
      const row = (await d.fetchRowDb(t, doc.internship_id))!;
      if (READ_ONLY.includes(row.status)) throw new Error(`cannot review documents of an internship that is ${row.status}`);
      await t.query(
        `UPDATE internships__document SET review_status = $2, review_reason = $3, reviewed_by = $4, reviewed_at = now(), updated_at = now() WHERE id = $1`,
        [docId, decision, reason ?? null, actor.id ?? actor.name],
      );
      await d.recordEvent(t, doc.internship_id, 'document_reviewed', {
        actor, reason: reason ?? null, details: { documentId: docId, kind: doc.kind, from: doc.review_status, to: decision },
      });
      t.emit('internships.document.reviewed', 1, { id: docId, internshipId: doc.internship_id, kind: doc.kind, decision, studentId: row.student_id });
      if (decision === 'validated' && doc.kind === 'autorisation-entreprise') {
        await setCompanyAuthorizationIn(t, row, true, 'document', actor, null);
      }
      await d.autoAdvanceIn(ctx, t, doc.internship_id);
      const type = await d.loadTypeRow(t, row.type_id);
      const due = isPfeType(type) ? await letterDue(t, row, type!, await loadSettings(t)) : false;
      return { internshipId: doc.internship_id, letterDue: due };
    });
    return result;
  });

  reg.onRequest('pfe.letter.state', 1, async (payload, ctx) => {
    const { row, type } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    return { documentId: await letterId(ctx.db, row.id), due: await letterDue(ctx.db, row, type, await loadSettings(ctx.db)) };
  });

  /**
   * Store the rendered letter — once. Idempotent under concurrency: the row lock
   * serialises two reviewers finishing at the same moment, and an existing letter
   * is returned untouched (it is never regenerated, so what the student holds is
   * what the school issued).
   */
  reg.onRequest('pfe.letter.store', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const id = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (!id) throw new Error('internship not found');
    const bytes = Buffer.from(str(payload, 'base64'), 'base64');
    if (!bytes.length || bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('the assignment letter must be a PDF');
    return ctx.tx(async (t) => {
      await lockRow(t, id);
      const { row, type } = await pfeRow(t, id);
      const existing = await letterId(t, id);
      if (existing) return { documentId: existing, created: false };
      if (!(await letterDue(t, row, type, await loadSettings(t)))) throw new Error('the assignment letter is not due: every required document must be validated first');
      const ins = await t.query<{ id: string }>(
        `INSERT INTO internships__document (internship_id, kind, filename, file_size, payload, review_status, locked, sha256, uploaded_by)
         VALUES ($1,'lettre-affectation',$2,$3,$4,'validated',true,$5,$6) RETURNING id::text AS id`,
        [id, `lettre-affectation-${id}.pdf`, bytes.length, bytes, sha256(bytes), 'system'],
      );
      await d.recordEvent(t, id, 'letter_issued', { actor, details: { documentId: ins[0].id, sha256: sha256(bytes) } });
      t.emit('internships.letter.issued', 1, { id, documentId: ins[0].id, studentId: row.student_id });
      return { documentId: ins[0].id, created: true };
    });
  });

  // --- phase 2: PFE form + company supervisor account --------------------------------------
  reg.onRequest('pfe.form.save', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = PfeFormSchema.safeParse(payload);
    if (!parsed.success) throw new Error(`invalid PFE form: ${firstIssue(parsed.error)}`);
    const p = parsed.data;
    const settings = await loadSettings(ctx.db);
    const id = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (!id) throw new Error('internship not found');
    await ctx.tx(async (t) => {
      await lockRow(t, id);
      const { row, type } = await pfeRow(t, id);
      if (!['draft', 'rejected'].includes(row.status)) throw new Error(`the PFE form can no longer be changed: the internship is ${row.status}`);
      assertPfePeriod(type, settings, p.startDate, p.endDate);
      const speciality = await readSpeciality(ctx, row.student_id);
      const s = p.companySupervisor;
      await t.query(
        `UPDATE internships__internship
            SET company = $2, subject = $3, start_date = $4::date, end_date = $5::date,
                company_supervisor_first_name = $6, company_supervisor_last_name = $7,
                professional_supervisor_name = $8, professional_supervisor_email = $9, professional_supervisor_phone = $10,
                company_contact_position = $11, speciality = $12,
                -- a different supervisor e-mail means a different person: the old account link no longer applies
                company_supervisor_user_id = CASE WHEN lower(COALESCE(professional_supervisor_email,'')) = lower($9) THEN company_supervisor_user_id ELSE NULL END,
                supervisors_validated = false, updated_at = now()
          WHERE id = $1`,
        [id, p.company, p.subject, p.startDate, p.endDate, s.firstName, s.lastName, `${s.firstName} ${s.lastName}`, s.email, s.phone, s.position, speciality],
      );
      await d.recordEvent(t, id, 'pfe_form_saved', { actor, details: { startDate: p.startDate, endDate: p.endDate, company: p.company } });
    });
    return { internshipId: id };
  });

  /** After approval: the supervisor contact whose account the gateway should create (null = nothing to do). */
  reg.onRequest('pfe.companyAccount.pending', 1, async (payload, ctx) => {
    const row = await d.fetchRowDb(ctx.db, str(payload, 'internshipId'));
    if (!row) throw new Error('internship not found');
    const type = await d.loadTypeRow(ctx.db, row.type_id);
    const settings = await loadSettings(ctx.db);
    const eligible = ['approved', 'agreement_pending', 'ready', 'planned', 'in-progress'].includes(row.status);
    if (!isPfeType(type) || !settings.phases.companyAccounts || !eligible || row.company_supervisor_user_id || !row.professional_supervisor_email) {
      return { pending: null };
    }
    return {
      pending: {
        internshipId: row.id,
        email: row.professional_supervisor_email.trim().toLowerCase(),
        firstName: row.company_supervisor_first_name,
        lastName: row.company_supervisor_last_name,
        studentId: row.student_id,
        company: row.company,
        subject: row.subject,
      },
      linkHours: settings.accountSetupLinkHours,
    };
  });

  reg.onRequest('pfe.companyAccount.link', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const id = d.parseId((payload as { internshipId?: unknown }).internshipId);
    const userId = str(payload, 'userId');
    if (!id || !userId) throw new Error('internshipId and userId are required');
    await ctx.tx(async (t) => {
      const upd = await t.query<{ id: string }>(
        `UPDATE internships__internship SET company_supervisor_user_id = $2, updated_at = now() WHERE id = $1 RETURNING id`,
        [id, userId],
      );
      if (!upd[0]) throw new Error('internship not found');
      await d.recordEvent(t, id, 'company_account', { actor, details: { userId, created: (payload as { created?: unknown }).created === true } });
      t.emit('internships.company-account.linked', 1, { id, userId });
    });
    return { ok: true };
  });

  /** Row-level scope of a company supervisor: the internships naming their e-mail, and nothing else. */
  reg.onRequest('pfe.company.scope', 1, async (payload, ctx) => {
    const email = str(payload, 'email').toLowerCase();
    if (!email) return { internships: [] };
    const rows = await ctx.db.query<{ id: string; student_id: string }>(
      `SELECT id::text AS id, student_id FROM internships__internship WHERE lower(professional_supervisor_email) = $1`,
      [email],
    );
    return { internships: rows.map((r) => ({ id: r.id, studentId: r.student_id })) };
  });

  // --- phase 3: matching + quota --------------------------------------------------------------
  const quotaOf = async (db: Queryable, teacherId: string, settings: InternshipSettings) => {
    const o = (await db.query<{ max_students: number }>(`SELECT max_students FROM internships__teacher_quota WHERE teacher_id = $1`, [teacherId]))[0];
    return { quota: effectiveQuota(o?.max_students ?? null, settings.defaultTeacherQuota), overridden: !!o };
  };
  /** Live PFE dossiers a teacher supervises (this academic year: the table is per-year). */
  const activeCount = async (db: Queryable, teacherId: string): Promise<number> =>
    (await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM internships__internship i JOIN internships__type ty ON ty.id = i.type_id
        WHERE i.supervisor_teacher_id = $1 AND ty.pfe_workflow AND i.status NOT IN ${QUOTA_EXCLUDED}`,
      [teacherId],
    ))[0].n;

  reg.onRequest('pfe.supervision.capacity', 1, async (payload, ctx) => {
    const settings = await loadSettings(ctx.db);
    const only = (payload as { teacherIds?: unknown }).teacherIds;
    const res = await ctx.request('teachers', 'list', 1, {});
    let teachers = res.ok ? ((res.payload as { teachers?: Array<{ id: unknown; name?: string }> }).teachers ?? []) : [];
    if (Array.isArray(only)) teachers = teachers.filter((x) => only.map(String).includes(String(x.id)));
    const out: TeacherCapacityResponse[] = [];
    for (const tch of teachers) {
      const id = String(tch.id);
      const { quota, overridden } = await quotaOf(ctx.db, id, settings);
      const active = await activeCount(ctx.db, id);
      out.push({ teacherId: id, teacherName: tch.name ?? null, quota, overridden, active, remaining: Math.max(0, quota - active) });
    }
    return { teachers: out };
  });

  reg.onRequest('pfe.quota.set', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const teacherId = str(payload, 'teacherId');
    if (!teacherId) throw new Error('teacherId is required');
    const parsed = TeacherQuotaSchema.safeParse(payload);
    if (!parsed.success) throw new Error('maxStudents must be a whole number between 0 and 500, or null for the default');
    const tres = await ctx.request('teachers', 'getById', 1, { id: teacherId });
    if (!tres.ok || !(tres.payload as { teacher?: unknown }).teacher) throw new Error('teacher not found');
    if (parsed.data.maxStudents === null) {
      await ctx.db.query(`DELETE FROM internships__teacher_quota WHERE teacher_id = $1`, [teacherId]);
    } else {
      await ctx.db.query(
        `INSERT INTO internships__teacher_quota (teacher_id, max_students, updated_by, updated_at) VALUES ($1,$2,$3,now())
         ON CONFLICT (teacher_id) DO UPDATE SET max_students = EXCLUDED.max_students, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [teacherId, parsed.data.maxStudents, actor.id],
      );
    }
    const settings = await loadSettings(ctx.db);
    const { quota, overridden } = await quotaOf(ctx.db, teacherId, settings);
    const active = await activeCount(ctx.db, teacherId);
    return { teacher: { teacherId, teacherName: null, quota, overridden, active, remaining: Math.max(0, quota - active) } };
  });

  interface ReqRow {
    id: string; internship_id: string; teacher_id: string; initiator: SupervisionInitiator; status: SupervisionRequestStatus;
    reason: string | null; decided_by: string | null; decided_at: string | null; created_at: string; student_id: string;
  }
  const REQ_COLUMNS = `r.id::text AS id, r.internship_id::text AS internship_id, r.teacher_id, r.initiator, r.status, r.reason,
    r.decided_by, r.decided_at, r.created_at, i.student_id`;
  const REQ_FROM = `internships__supervision_request r JOIN internships__internship i ON i.id = r.internship_id`;
  const mapRequests = async (ctx: PluginExecutionContext, rows: ReqRow[]): Promise<SupervisionRequestResponse[]> => {
    const tn = await teacherNames(ctx, rows.map((r) => r.teacher_id));
    const sn = await studentNames(ctx, rows.map((r) => r.student_id));
    return rows.map((r) => ({
      id: r.id, internshipId: r.internship_id, teacherId: r.teacher_id, teacherName: tn.get(r.teacher_id) ?? null,
      studentId: r.student_id, studentName: sn.get(String(r.student_id)) ?? null, initiator: r.initiator, status: r.status,
      reason: r.reason, decidedBy: r.decided_by, decidedAt: r.decided_at, createdAt: r.created_at,
    }));
  };

  reg.onRequest('pfe.supervision.unassigned', 1, async (payload, ctx) => {
    const teacherId = str(payload, 'teacherId');
    const rows = await ctx.db.query<{ id: string; student_id: string; speciality: string | null; company: string; subject: string; start_date: string; end_date: string; label: string; mine: boolean }>(
      `SELECT i.id::text AS id, i.student_id, i.speciality, i.company, i.subject, i.start_date::text AS start_date,
              i.end_date::text AS end_date, ty.label,
              EXISTS (SELECT 1 FROM internships__supervision_request r WHERE r.internship_id = i.id AND r.teacher_id = $1 AND r.status = 'pending') AS mine
         FROM internships__internship i JOIN internships__type ty ON ty.id = i.type_id
        WHERE ty.pfe_workflow AND i.supervisor_teacher_id IS NULL AND i.status NOT IN ('draft','closed','cancelled','rejected')
        ORDER BY i.start_date, i.id`,
      [teacherId],
    );
    const sn = await studentNames(ctx, rows.map((r) => r.student_id));
    const out: UnassignedInternshipResponse[] = rows.map((r) => ({
      internshipId: r.id, studentName: sn.get(String(r.student_id)) ?? null, speciality: r.speciality, company: r.company,
      subject: r.subject, startDate: r.start_date, endDate: r.end_date, typeLabel: r.label, requestedByMe: r.mine,
    }));
    return { internships: out };
  });

  reg.onRequest('pfe.supervision.list', 1, async (payload, ctx) => {
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
    const iid = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (iid) add('r.internship_id = ?', iid);
    if (str(payload, 'teacherId')) add('r.teacher_id = ?', str(payload, 'teacherId'));
    if (str(payload, 'status')) add('r.status = ?', str(payload, 'status'));
    const rows = await ctx.db.query<ReqRow>(
      `SELECT ${REQ_COLUMNS} FROM ${REQ_FROM} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY r.created_at DESC LIMIT 500`,
      params,
    );
    return { requests: await mapRequests(ctx, rows) };
  });

  const fetchReq = async (db: Queryable, id: unknown, forUpdate = false) => {
    const safe = d.parseId(id);
    if (!safe) return null;
    return (await db.query<ReqRow>(`SELECT ${REQ_COLUMNS} FROM ${REQ_FROM} WHERE r.id = $1 ${forUpdate ? 'FOR UPDATE OF r' : ''}`, [safe]))[0] ?? null;
  };
  reg.onRequest('pfe.supervision.get', 1, async (payload, ctx) => {
    const r = await fetchReq(ctx.db, (payload as { id?: unknown }).id);
    if (!r) throw new Error('supervision request not found');
    return { request: (await mapRequests(ctx, [r]))[0] };
  });

  /**
   * Serialise everything that counts against ONE teacher's quota. The key carries
   * the schema, so two tenants (or two academic years) never wait on each other.
   */
  const lockTeacher = (t: Queryable, teacherId: string) =>
    t.query(`SELECT pg_advisory_xact_lock(hashtext(current_schema() || ':internships-quota:' || $1))`, [teacherId]);

  reg.onRequest('pfe.supervision.request', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const initiator = str(payload, 'initiator') as SupervisionInitiator;
    if (initiator !== 'student' && initiator !== 'teacher') throw new Error('initiator must be student or teacher');
    const teacherId = str(payload, 'teacherId');
    if (!teacherId) throw new Error('teacherId is required');
    const settings = await loadSettings(ctx.db);
    if (!settings.phases.matching) throw new Error('supervision matching is turned off: the administration assigns supervisors');
    if (initiator === 'student' && !settings.matching.studentToTeacher) throw new Error('students cannot propose a supervisor in this school');
    if (initiator === 'teacher' && !settings.matching.teacherToStudent) throw new Error('teachers cannot select students in this school');
    const tres = await ctx.request('teachers', 'getById', 1, { id: teacherId });
    if (!tres.ok || !(tres.payload as { teacher?: unknown }).teacher) throw new Error('teacher not found');
    const iid = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (!iid) throw new Error('internship not found');
    const id = await ctx.tx(async (t) => {
      await lockTeacher(t, teacherId);
      await lockRow(t, iid);
      const { row } = await pfeRow(t, iid);
      if (row.supervisor_teacher_id) throw new Error('this internship already has an academic supervisor');
      if (['draft', 'closed', 'cancelled', 'rejected'].includes(row.status)) throw new Error(`cannot request a supervisor for an internship that is ${row.status}`);
      const pending = await t.query<{ teacher_id: string; initiator: string }>(
        `SELECT teacher_id, initiator FROM internships__supervision_request WHERE internship_id = $1 AND status = 'pending'`,
        [iid],
      );
      if (pending.some((p) => p.teacher_id === teacherId)) throw new Error('a request for this teacher is already pending');
      if (initiator === 'student' && pending.some((p) => p.initiator === 'student')) throw new Error('you already have a pending supervisor proposal');
      const { quota } = await quotaOf(t, teacherId, settings);
      if (!quotaAllows(await activeCount(t, teacherId), quota)) throw new Error('quota reached: this teacher cannot supervise more students');
      const ins = await t.query<{ id: string }>(
        `INSERT INTO internships__supervision_request (internship_id, teacher_id, initiator, requested_by) VALUES ($1,$2,$3,$4) RETURNING id::text AS id`,
        [iid, teacherId, initiator, actor.id],
      );
      await d.recordEvent(t, iid, 'supervision_requested', { actor, details: { requestId: ins[0].id, teacherId, initiator } });
      t.emit('internships.supervision.requested', 1, { id: ins[0].id, internshipId: iid, teacherId, initiator });
      return ins[0].id;
    });
    const r = (await fetchReq(ctx.db, id))!;
    return { request: (await mapRequests(ctx, [r]))[0] };
  });

  /**
   * Validate or reject. Validation is where the quota is ENFORCED: under the
   * teacher's advisory lock the live count is re-read, so two admins validating
   * the last seat at once cannot both succeed.
   */
  reg.onRequest('pfe.supervision.decide', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = DecideSchema.safeParse(payload);
    if (!parsed.success) throw new Error('decision must be validated or rejected');
    const { decision, reason } = parsed.data;
    if (decision === 'rejected' && !reason) throw new Error('a reason is required to reject a supervision request');
    const pre = await fetchReq(ctx.db, (payload as { id?: unknown }).id);
    if (!pre) throw new Error('supervision request not found');
    const settings = await loadSettings(ctx.db);
    await ctx.tx(async (t) => {
      await lockTeacher(t, pre.teacher_id);
      await lockRow(t, pre.internship_id);
      const r = (await fetchReq(t, pre.id, true))!;
      if (!canMoveSupervisionRequest(r.status, decision)) throw new Error(`this request is already ${r.status}`);
      const row = (await d.fetchRowDb(t, r.internship_id))!;
      if (decision === 'validated') {
        if (row.supervisor_teacher_id) throw new Error('this internship already has an academic supervisor');
        if (['closed', 'cancelled', 'rejected'].includes(row.status)) throw new Error(`cannot assign a supervisor to an internship that is ${row.status}`);
        const { quota } = await quotaOf(t, r.teacher_id, settings);
        const active = await activeCount(t, r.teacher_id);
        if (!quotaAllows(active, quota)) throw new Error(`quota reached: this teacher already supervises ${active} of ${quota} students`);
        await t.query(
          `UPDATE internships__internship SET supervisor_teacher_id = $2, supervisors_validated = false, updated_at = now() WHERE id = $1`,
          [r.internship_id, r.teacher_id],
        );
        await d.recordEvent(t, r.internship_id, 'supervisor_changed', { actor, details: { from: null, to: r.teacher_id, via: 'supervision_request' } });
        // The other open proposals for this dossier are moot.
        await t.query(
          `UPDATE internships__supervision_request SET status = 'withdrawn', reason = 'another supervisor was validated', decided_by = $2, decided_at = now(), updated_at = now()
            WHERE internship_id = $1 AND status = 'pending' AND id <> $3`,
          [r.internship_id, actor.id, r.id],
        );
      }
      await t.query(
        `UPDATE internships__supervision_request SET status = $2, reason = $3, decided_by = $4, decided_at = now(), updated_at = now() WHERE id = $1`,
        [r.id, decision, reason ?? null, actor.id],
      );
      await d.recordEvent(t, r.internship_id, 'supervision_decided', {
        actor, reason: reason ?? null, details: { requestId: r.id, teacherId: r.teacher_id, initiator: r.initiator, from: r.status, to: decision },
      });
      t.emit('internships.supervision.decided', 1, { id: r.id, internshipId: r.internship_id, teacherId: r.teacher_id, decision, studentId: row.student_id });
      if (decision === 'validated') await d.autoAdvanceIn(ctx, t, r.internship_id);
    });
    const r = (await fetchReq(ctx.db, pre.id))!;
    return { request: (await mapRequests(ctx, [r]))[0] };
  });

  reg.onRequest('pfe.supervision.withdraw', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const pre = await fetchReq(ctx.db, (payload as { id?: unknown }).id);
    if (!pre) throw new Error('supervision request not found');
    await ctx.tx(async (t) => {
      const r = (await fetchReq(t, pre.id, true))!;
      if (!canMoveSupervisionRequest(r.status, 'withdrawn')) throw new Error(`this request is already ${r.status}`);
      await t.query(`UPDATE internships__supervision_request SET status = 'withdrawn', decided_by = $2, decided_at = now(), updated_at = now() WHERE id = $1`, [r.id, actor.id]);
      await d.recordEvent(t, r.internship_id, 'supervision_decided', { actor, details: { requestId: r.id, teacherId: r.teacher_id, from: r.status, to: 'withdrawn' } });
    });
    return { ok: true };
  });

  // --- phase 4: milestones, journal, progress, company authorization, mid-term ---------------
  interface MsRow { id: string; internship_id: string; title: string; weight: number; due_date: string | null; sort_order: number }
  const MS_COLUMNS = `id::text AS id, internship_id::text AS internship_id, title, weight, due_date::text AS due_date, sort_order`;
  interface EntryRow { id: string; date: string; status: string; milestone_ids: string[] | null }

  const progressOf = async (db: Queryable, internshipId: string): Promise<ProgressResponse> => {
    const ms = await db.query<MsRow>(`SELECT ${MS_COLUMNS} FROM internships__milestone WHERE internship_id = $1 ORDER BY sort_order, id`, [internshipId]);
    const entries = await db.query<EntryRow>(
      `SELECT id::text AS id, COALESCE(entry_date, end_date)::text AS date, status, milestone_ids FROM internships__logbook_entry WHERE internship_id = $1`,
      [internshipId],
    );
    const p = computeProgress(
      ms.map((m) => ({ id: m.id, weight: m.weight })),
      entries.map((e) => ({ date: e.date, status: e.status, milestoneIds: (e.milestone_ids ?? []).map(String) })),
    );
    const milestones: MilestoneResponse[] = ms.map((m) => ({
      id: m.id, internshipId: m.internship_id, title: m.title, weight: m.weight, dueDate: m.due_date, sortOrder: m.sort_order,
      reached: p.reachedOn.has(m.id), reachedOn: p.reachedOn.get(m.id) ?? null,
    }));
    return { pct: p.pct, totalWeight: p.totalWeight, reachedWeight: p.reachedWeight, series: p.series, milestones };
  };

  reg.onRequest('pfe.progress.get', 1, async (payload, ctx) => {
    const { row } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    return { progress: await progressOf(ctx.db, row.id) };
  });
  reg.onRequest('pfe.milestones.list', 1, async (payload, ctx) => {
    const { row } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    return { milestones: (await progressOf(ctx.db, row.id)).milestones };
  });

  reg.onRequest('pfe.milestones.create', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = MilestoneSchema.safeParse(payload);
    if (!parsed.success) throw new Error(`invalid milestone: ${firstIssue(parsed.error)}`);
    const p = parsed.data;
    const { row } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    if (READ_ONLY.includes(row.status)) throw new Error(`cannot change milestones of an internship that is ${row.status}`);
    const id = await ctx.tx(async (t) => {
      const ins = await t.query<{ id: string }>(
        `INSERT INTO internships__milestone (internship_id, title, weight, due_date, sort_order, created_by) VALUES ($1,$2,$3,$4::date,$5,$6) RETURNING id::text AS id`,
        [row.id, p.title, p.weight, p.dueDate ?? null, p.sortOrder, actor.id],
      );
      await d.recordEvent(t, row.id, 'milestone_changed', { actor, details: { milestoneId: ins[0].id, action: 'created', title: p.title, weight: p.weight } });
      return ins[0].id;
    });
    return { milestone: (await progressOf(ctx.db, row.id)).milestones.find((m) => m.id === id) };
  });

  const loadMilestone = async (db: Queryable, internshipId: string, id: unknown) => {
    const safe = d.parseId(id);
    const m = safe ? (await db.query<MsRow>(`SELECT ${MS_COLUMNS} FROM internships__milestone WHERE id = $1 AND internship_id = $2`, [safe, internshipId]))[0] : null;
    if (!m) throw new Error('milestone not found');
    return m;
  };

  reg.onRequest('pfe.milestones.update', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = UpdateMilestoneSchema.safeParse(payload);
    if (!parsed.success) throw new Error(`invalid milestone: ${firstIssue(parsed.error)}`);
    const p = parsed.data;
    const { row } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    if (READ_ONLY.includes(row.status)) throw new Error(`cannot change milestones of an internship that is ${row.status}`);
    const m = await loadMilestone(ctx.db, row.id, (payload as { milestoneId?: unknown }).milestoneId);
    await ctx.tx(async (t) => {
      await t.query(
        `UPDATE internships__milestone SET title = $2, weight = $3, due_date = $4::date, sort_order = $5, updated_at = now() WHERE id = $1`,
        [m.id, p.title ?? m.title, p.weight ?? m.weight, p.dueDate !== undefined ? p.dueDate : m.due_date, p.sortOrder ?? m.sort_order],
      );
      await d.recordEvent(t, row.id, 'milestone_changed', { actor, details: { milestoneId: m.id, action: 'updated', before: { title: m.title, weight: m.weight } } });
    });
    return { milestone: (await progressOf(ctx.db, row.id)).milestones.find((x) => x.id === m.id) };
  });

  reg.onRequest('pfe.milestones.delete', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const { row } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    if (READ_ONLY.includes(row.status)) throw new Error(`cannot change milestones of an internship that is ${row.status}`);
    const m = await loadMilestone(ctx.db, row.id, (payload as { milestoneId?: unknown }).milestoneId);
    if ((await progressOf(ctx.db, row.id)).milestones.find((x) => x.id === m.id)?.reached) {
      throw new Error('a milestone already reached in a validated journal entry cannot be deleted');
    }
    await ctx.tx(async (t) => {
      await t.query(`DELETE FROM internships__milestone WHERE id = $1`, [m.id]);
      await d.recordEvent(t, row.id, 'milestone_changed', { actor, details: { milestoneId: m.id, action: 'deleted', title: m.title } });
    });
    return { ok: true };
  });

  const JOURNAL_STATUSES: InternshipStatus[] = ['planned', 'ready', 'in-progress'];
  const assertMilestonesOf = async (db: Queryable, internshipId: string, ids: string[]) => {
    if (!ids.length) return;
    const n = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM internships__milestone WHERE internship_id = $1 AND id = ANY($2::bigint[])`, [internshipId, ids]))[0].n;
    if (n !== new Set(ids).size) throw new Error('a milestone does not belong to this internship');
  };

  reg.onRequest('pfe.journal.create', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = JournalEntrySchema.safeParse(payload);
    if (!parsed.success) throw new Error(`invalid journal entry: ${firstIssue(parsed.error)}`);
    const p = parsed.data;
    const settings = await loadSettings(ctx.db);
    if (!settings.phases.journal) throw new Error('the daily journal is turned off in this school');
    const { row } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    if (String(row.student_id) !== str(payload, 'studentId')) throw new Error('student does not own this internship');
    if (!JOURNAL_STATUSES.includes(row.status)) throw new Error(`cannot add journal entries to an internship that is ${row.status}`);
    if (p.entryDate < row.start_date || p.entryDate > row.end_date) throw new Error('the entry date must fall within the internship period');
    if (p.entryDate > new Date().toISOString().slice(0, 10)) throw new Error('a journal entry cannot be dated in the future');
    await assertMilestonesOf(ctx.db, row.id, p.milestoneIds);
    const week = Math.floor((Date.parse(p.entryDate) - Date.parse(row.start_date)) / (7 * 86_400_000)) + 1;
    const id = await ctx.tx(async (t) => {
      // One entry per dossier per day (also a partial unique index — this gives the readable error).
      if ((await t.query(`SELECT 1 FROM internships__logbook_entry WHERE internship_id = $1 AND entry_date = $2::date`, [row.id, p.entryDate])).length) {
        throw new Error('there is already a journal entry for this day');
      }
      const ins = await t.query<{ id: string }>(
        `INSERT INTO internships__logbook_entry
           (internship_id, week_number, start_date, end_date, entry_date, tasks_summary, skills_used, difficulties, work_mode,
            hours_logged, milestone_ids, status)
         VALUES ($1,$2,$3::date,$3::date,$3::date,$4,$5,$6,$7,$8,$9::jsonb,'submitted') RETURNING id::text AS id`,
        [row.id, week, p.entryDate, p.tasks, p.skills, p.difficulties ?? null, p.workMode, p.hours ?? settings.journal.defaultDailyHours, JSON.stringify(p.milestoneIds)],
      );
      await d.recordEvent(t, row.id, 'journal_entry', { actor, details: { entryId: ins[0].id, date: p.entryDate, action: 'created' } });
      return ins[0].id;
    });
    return { entryId: id };
  });

  reg.onRequest('pfe.journal.update', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = JournalEntrySchema.partial().safeParse(payload);
    if (!parsed.success) throw new Error(`invalid journal entry: ${firstIssue(parsed.error)}`);
    const p = parsed.data;
    const { row } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    if (String(row.student_id) !== str(payload, 'studentId')) throw new Error('student does not own this internship');
    const entryId = str(payload, 'entryId');
    const cur = (await ctx.db.query<{ id: string; status: string; entry_date: string | null }>(
      `SELECT id::text AS id, status, entry_date::text AS entry_date FROM internships__logbook_entry WHERE id::text = $1 AND internship_id = $2`,
      [entryId, row.id],
    ))[0];
    if (!cur || !cur.entry_date) throw new Error('journal entry not found');
    if (cur.status !== 'needs_revision') throw new Error('only an entry sent back for revision can be edited');
    if (p.milestoneIds) await assertMilestonesOf(ctx.db, row.id, p.milestoneIds);
    await ctx.tx(async (t) => {
      await t.query(
        `UPDATE internships__logbook_entry SET
            tasks_summary = COALESCE($2, tasks_summary), skills_used = COALESCE($3, skills_used), difficulties = COALESCE($4, difficulties),
            work_mode = COALESCE($5, work_mode), hours_logged = COALESCE($6, hours_logged), milestone_ids = COALESCE($7::jsonb, milestone_ids),
            status = 'submitted', updated_at = now()
          WHERE id::text = $1`,
        [entryId, p.tasks ?? null, p.skills ?? null, p.difficulties ?? null, p.workMode ?? null, p.hours ?? null, p.milestoneIds ? JSON.stringify(p.milestoneIds) : null],
      );
      await d.recordEvent(t, row.id, 'journal_entry', { actor, details: { entryId, action: 'resubmitted' } });
    });
    return { entryId };
  });

  const setCompanyAuthorizationIn = async (
    t: Queryable, row: InternshipRow, authorized: boolean, source: 'supervisor' | 'document' | 'staff', actor: InternshipActor, reason: string | null,
  ) => {
    if (row.company_authorized === authorized) return;
    if (!authorized && row.report_submitted) throw new Error('the company authorization cannot be withdrawn after the final report was filed');
    await t.query(
      `UPDATE internships__internship SET company_authorized = $2, company_authorized_at = CASE WHEN $2 THEN now() ELSE NULL END,
              company_authorized_by = $3, updated_at = now() WHERE id = $1`,
      [row.id, authorized, actor.id ?? actor.name],
    );
    await d.recordEvent(t, row.id, 'company_authorization', { actor, reason, details: { from: row.company_authorized, to: authorized, source } });
    (t as PluginTransaction).emit?.('internships.company.authorization-changed', 1, { id: row.id, authorized, source });
  };

  reg.onRequest('pfe.companyAuth.set', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = CompanyAuthorizationSchema.safeParse(payload);
    if (!parsed.success) throw new Error('authorized (true/false) is required');
    const source = str(payload, 'source') === 'supervisor' ? 'supervisor' : 'staff';
    const id = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (!id) throw new Error('internship not found');
    await ctx.tx(async (t) => {
      await lockRow(t, id);
      const { row } = await pfeRow(t, id);
      if (READ_ONLY.includes(row.status)) throw new Error(`cannot change an internship that is ${row.status}`);
      if (!parsed.data.authorized && !parsed.data.reason) throw new Error('a reason is required to withdraw the company authorization');
      await setCompanyAuthorizationIn(t, row, parsed.data.authorized, source, actor, parsed.data.reason ?? null);
    });
    return { internshipId: id };
  });

  // --- defenses -----------------------------------------------------------------------------
  interface DefRow {
    id: string; internship_id: string; kind: InternshipDefenseKind; status: InternshipDefenseStatus; scheduled_at: string | null;
    location: string | null; reason: string | null; requested_by: string | null; decided_by: string | null; decided_at: string | null; created_at: string;
  }
  const DEF_COLUMNS = `id::text AS id, internship_id::text AS internship_id, kind, status,
    to_char(scheduled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS scheduled_at, location, reason, requested_by, decided_by, decided_at, created_at`;
  const mapDef = (r: DefRow): DefenseResponse => ({
    id: r.id, internshipId: r.internship_id, kind: r.kind, status: r.status, scheduledAt: r.scheduled_at, location: r.location,
    reason: r.reason, requestedBy: r.requested_by, decidedBy: r.decided_by, decidedAt: r.decided_at, createdAt: r.created_at,
  });
  const listDefs = (db: Queryable, internshipId: string) =>
    db.query<DefRow>(`SELECT ${DEF_COLUMNS} FROM internships__defense WHERE internship_id = $1 ORDER BY created_at`, [internshipId]);
  const fetchDef = async (db: Queryable, id: unknown, forUpdate = false) => {
    const safe = d.parseId(id);
    return safe ? ((await db.query<DefRow>(`SELECT ${DEF_COLUMNS} FROM internships__defense WHERE id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`, [safe]))[0] ?? null) : null;
  };
  const ACTIVE_DEFENSE: InternshipDefenseStatus[] = ['requested', 'accepted'];

  /** The mid-term gate, read from the database. */
  const midTermState = async (db: Queryable, row: InternshipRow, settings: InternshipSettings) => {
    const progress = await progressOf(db, row.id);
    return { progress, missing: midTermGate(progress.pct, settings.midTermThresholdPct, row.company_authorized) };
  };

  reg.onRequest('pfe.defenses.list', 1, async (payload, ctx) => {
    const { row } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    return { defenses: (await listDefs(ctx.db, row.id)).map(mapDef) };
  });
  reg.onRequest('pfe.defenses.get', 1, async (payload, ctx) => {
    const r = await fetchDef(ctx.db, (payload as { id?: unknown }).id);
    if (!r) throw new Error('defense not found');
    return { defense: mapDef(r) };
  });

  reg.onRequest('pfe.defenses.request', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = RequestDefenseSchema.safeParse(payload);
    if (!parsed.success || parsed.data.kind !== 'mid_term') throw new Error('only a mid-term defense can be requested — the final defense is scheduled by the administration');
    const settings = await loadSettings(ctx.db);
    if (!settings.phases.midTermDefense) throw new Error('the mid-term defense is turned off in this school');
    const id = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (!id) throw new Error('internship not found');
    const defId = await ctx.tx(async (t) => {
      await lockRow(t, id);
      const { row } = await pfeRow(t, id);
      if (row.status !== 'in-progress') throw new Error('a mid-term defense can only be requested while the internship is in progress');
      if ((await listDefs(t, id)).some((x) => x.kind === 'mid_term' && (ACTIVE_DEFENSE.includes(x.status) || x.status === 'held'))) {
        throw new Error('a mid-term defense was already requested');
      }
      const { missing } = await midTermState(t, row, settings);
      if (missing.length) throw new Error(`mid-term defense not available: ${missing.join(', ')}`);
      const ins = await t.query<{ id: string }>(
        `INSERT INTO internships__defense (internship_id, kind, status, requested_by) VALUES ($1,'mid_term','requested',$2) RETURNING id::text AS id`,
        [id, actor.id],
      );
      await d.recordEvent(t, id, 'defense_requested', { actor, details: { defenseId: ins[0].id, kind: 'mid_term' } });
      t.emit('internships.defense.requested', 1, { id: ins[0].id, internshipId: id, kind: 'mid_term' });
      return ins[0].id;
    });
    return { defense: mapDef((await fetchDef(ctx.db, defId))!) };
  });

  /** Staff schedule the FINAL (technical) defense; it starts accepted. */
  reg.onRequest('pfe.defenses.create', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const sched = ScheduleDefenseSchema.safeParse(payload);
    if (!sched.success || Number.isNaN(Date.parse(sched.data.scheduledAt))) throw new Error('scheduledAt must be a valid date');
    const id = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (!id) throw new Error('internship not found');
    const defId = await ctx.tx(async (t) => {
      await lockRow(t, id);
      const { row } = await pfeRow(t, id);
      if (READ_ONLY.includes(row.status) || ['draft', 'rejected', 'submitted', 'under_review'].includes(row.status)) {
        throw new Error(`cannot schedule a defense for an internship that is ${row.status}`);
      }
      if ((await listDefs(t, id)).some((x) => x.kind === 'final' && (ACTIVE_DEFENSE.includes(x.status) || x.status === 'held'))) {
        throw new Error('the final defense is already scheduled');
      }
      const ins = await t.query<{ id: string }>(
        `INSERT INTO internships__defense (internship_id, kind, status, scheduled_at, location, requested_by, decided_by, decided_at)
         VALUES ($1,'final','accepted',$2::timestamptz,$3,$4,$4,now()) RETURNING id::text AS id`,
        [id, sched.data.scheduledAt, sched.data.location ?? null, actor.id],
      );
      // Mirror onto the internship so the v2 `defense_held` requirement sees it.
      await t.query(`UPDATE internships__internship SET defense_date = $2::timestamptz, defense_location = $3, updated_at = now() WHERE id = $1`, [id, sched.data.scheduledAt, sched.data.location ?? null]);
      await d.recordEvent(t, id, 'defense_scheduled', { actor, details: { defenseId: ins[0].id, kind: 'final', scheduledAt: sched.data.scheduledAt, location: sched.data.location ?? null } });
      return ins[0].id;
    });
    return { defense: mapDef((await fetchDef(ctx.db, defId))!) };
  });

  const moveDefense = async (
    ctx: PluginExecutionContext, payload: unknown, to: InternshipDefenseStatus,
    opts: { reasonRequired?: boolean; kind: InternshipEventKind; emit?: boolean },
  ) => {
    const actor = d.actorOf(payload);
    const reason = str(payload, 'reason') || null;
    if (opts.reasonRequired && !reason) throw new Error(`a reason is required to mark a defense ${to}`);
    const pre = await fetchDef(ctx.db, (payload as { id?: unknown }).id);
    if (!pre) throw new Error('defense not found');
    await ctx.tx(async (t) => {
      const r = (await fetchDef(t, pre.id, true))!;
      if (!canMoveDefense(r.status, to)) throw new Error(`cannot move a defense from ${r.status} to ${to}`);
      const row = (await d.fetchRowDb(t, r.internship_id))!;
      if (to === 'accepted' && r.kind === 'mid_term') {
        // Re-check at decision time: the gate must still hold (authorization may have been withdrawn).
        const { missing } = await midTermState(t, row, await loadSettings(t));
        if (missing.length) throw new Error(`mid-term defense not available: ${missing.join(', ')}`);
      }
      await t.query(
        `UPDATE internships__defense SET status = $2, reason = COALESCE($3, reason), decided_by = $4, decided_at = now(), updated_at = now() WHERE id = $1`,
        [r.id, to, reason, actor.id],
      );
      await d.recordEvent(t, r.internship_id, opts.kind, { actor, reason, details: { defenseId: r.id, kind: r.kind, from: r.status, to } });
      if (opts.emit) t.emit('internships.defense.decided', 1, { id: r.id, internshipId: r.internship_id, kind: r.kind, decision: to, studentId: row.student_id });
    });
    return { defense: mapDef((await fetchDef(ctx.db, pre.id))!) };
  };

  reg.onRequest('pfe.defenses.decide', 1, async (payload, ctx) => {
    const parsed = DecideSchema.safeParse(payload);
    if (!parsed.success) throw new Error('decision must be validated or rejected');
    return moveDefense(ctx, payload, parsed.data.decision === 'validated' ? 'accepted' : 'rejected', {
      reasonRequired: parsed.data.decision === 'rejected', kind: 'defense_decided', emit: true,
    });
  });
  reg.onRequest('pfe.defenses.withdraw', 1, (payload, ctx) => moveDefense(ctx, payload, 'withdrawn', { kind: 'defense_decided' }));
  reg.onRequest('pfe.defenses.held', 1, (payload, ctx) => moveDefense(ctx, payload, 'held', { kind: 'defense_decided' }));

  reg.onRequest('pfe.defenses.schedule', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const sched = ScheduleDefenseSchema.safeParse(payload);
    if (!sched.success || Number.isNaN(Date.parse(sched.data.scheduledAt))) throw new Error('scheduledAt must be a valid date');
    const pre = await fetchDef(ctx.db, (payload as { id?: unknown }).id);
    if (!pre) throw new Error('defense not found');
    if (pre.status !== 'accepted') throw new Error('only an accepted defense can be scheduled');
    await ctx.tx(async (t) => {
      await t.query(`UPDATE internships__defense SET scheduled_at = $2::timestamptz, location = $3, updated_at = now() WHERE id = $1`, [pre.id, sched.data.scheduledAt, sched.data.location ?? null]);
      if (pre.kind === 'final') {
        await t.query(`UPDATE internships__internship SET defense_date = $2::timestamptz, defense_location = $3, updated_at = now() WHERE id = $1`, [pre.internship_id, sched.data.scheduledAt, sched.data.location ?? null]);
      }
      await d.recordEvent(t, pre.internship_id, 'defense_scheduled', { actor, details: { defenseId: pre.id, kind: pre.kind, scheduledAt: sched.data.scheduledAt, location: sched.data.location ?? null } });
    });
    return { defense: mapDef((await fetchDef(ctx.db, pre.id))!) };
  });

  // --- phase 5: jury PV ---------------------------------------------------------------------
  interface PvRowDb { id: string; internship_id: string; status: InternshipPvStatus; final_grade: number | null; locked_by: string | null; locked_at: string | null; document_id: string | null }
  interface JuryRowDb { teacher_id: string; jury_role: PvJuryRole; grade: number | null; comment: string | null; submitted_at: string | null }
  const PV_COLUMNS = `id::text AS id, internship_id::text AS internship_id, status, final_grade::float8 AS final_grade, locked_by, locked_at, document_id::text AS document_id`;
  const fetchPv = async (db: Queryable, internshipId: string, forUpdate = false) =>
    (await db.query<PvRowDb>(`SELECT ${PV_COLUMNS} FROM internships__pv WHERE internship_id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`, [internshipId]))[0] ?? null;
  const juryRows = (db: Queryable, pvId: string) =>
    db.query<JuryRowDb>(
      `SELECT teacher_id, jury_role, grade::float8 AS grade, comment, submitted_at FROM internships__pv_jury WHERE pv_id = $1
        ORDER BY CASE jury_role WHEN 'president' THEN 0 WHEN 'rapporteur' THEN 1 ELSE 2 END, id`,
      [pvId],
    );
  const pvResponse = async (ctx: PluginExecutionContext, db: Queryable, pv: PvRowDb, settings: InternshipSettings): Promise<PvResponse> => {
    const rows = await juryRows(db, pv.id);
    const names = await teacherNames(ctx, rows.map((r) => r.teacher_id));
    const rules = rows.map((r) => ({ teacherId: r.teacher_id, role: r.jury_role, grade: r.grade }));
    return {
      id: pv.id, internshipId: pv.internship_id, status: pv.status,
      rows: rows.map((r) => ({ teacherId: r.teacher_id, teacherName: names.get(r.teacher_id) ?? null, role: r.jury_role, grade: r.grade, comment: r.comment, submittedAt: r.submitted_at })),
      allGraded: pvAllGraded(rules),
      missingRoles: pvMissingRoles(rules, settings.pv.requiredRoles),
      finalGrade: pv.status === 'locked' ? pv.final_grade : pvFinalGrade(rules, settings.pv.gradeMode),
      lockedBy: pv.locked_by, lockedAt: pv.locked_at, documentId: pv.document_id,
    };
  };

  reg.onRequest('pfe.pv.get', 1, async (payload, ctx) => {
    const { row } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    const pv = await fetchPv(ctx.db, row.id);
    return { pv: pv ? await pvResponse(ctx, ctx.db, pv, await loadSettings(ctx.db)) : null };
  });

  reg.onRequest('pfe.jury.internships', 1, async (payload, ctx) => {
    const rows = await ctx.db.query<{ internship_id: string }>(
      `SELECT p.internship_id::text AS internship_id FROM internships__pv_jury j JOIN internships__pv p ON p.id = j.pv_id WHERE j.teacher_id = $1`,
      [str(payload, 'teacherId')],
    );
    return { internshipIds: rows.map((r) => r.internship_id) };
  });

  reg.onRequest('pfe.pv.setJury', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = SetPvJurySchema.safeParse(payload);
    if (!parsed.success) throw new Error(`invalid jury: ${firstIssue(parsed.error)}`);
    const members = parsed.data.members;
    if (new Set(members.map((m) => m.teacherId)).size !== members.length) throw new Error('a teacher can only sit once on a jury');
    if (members.filter((m) => m.role === 'president').length > 1) throw new Error('a jury has one president');
    for (const m of members) {
      const r = await ctx.request('teachers', 'getById', 1, { id: m.teacherId });
      if (!r.ok || !(r.payload as { teacher?: unknown }).teacher) throw new Error(`teacher not found: ${m.teacherId}`);
    }
    const settings = await loadSettings(ctx.db);
    if (!settings.phases.pv) throw new Error('the jury PV is turned off in this school');
    const id = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (!id) throw new Error('internship not found');
    await ctx.tx(async (t) => {
      await lockRow(t, id);
      const { row } = await pfeRow(t, id);
      if (READ_ONLY.includes(row.status)) throw new Error(`cannot set the jury of an internship that is ${row.status}`);
      let pv = await fetchPv(t, id, true);
      if (!pv) {
        await t.query(`INSERT INTO internships__pv (internship_id) VALUES ($1)`, [id]);
        pv = (await fetchPv(t, id, true))!;
      }
      if (pv.status === 'locked') throw new Error('the PV is locked');
      // Members who stay keep what they already entered; removed members' rows go.
      await t.query(`DELETE FROM internships__pv_jury WHERE pv_id = $1 AND NOT (teacher_id = ANY($2::text[]))`, [pv.id, members.map((m) => m.teacherId)]);
      for (const m of members) {
        await t.query(
          `INSERT INTO internships__pv_jury (pv_id, teacher_id, jury_role) VALUES ($1,$2,$3)
           ON CONFLICT (pv_id, teacher_id) DO UPDATE SET jury_role = EXCLUDED.jury_role, updated_at = now()`,
          [pv.id, m.teacherId, m.role],
        );
      }
      await d.recordEvent(t, id, 'pv_jury_set', { actor, details: { members } });
      // Keep the v2 free-text field readable for the existing screens / PDFs.
      await t.query(`UPDATE internships__internship SET defense_jury = $2, updated_at = now() WHERE id = $1`, [id, members.map((m) => `${m.role}:${m.teacherId}`).join(', ')]);
    });
    return { pv: await pvResponse(ctx, ctx.db, (await fetchPv(ctx.db, id))!, settings) };
  });

  /** A jury member enters THEIR OWN grade + comment. The teacher id comes from the gateway's verified scope. */
  reg.onRequest('pfe.pv.saveRow', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = PvRowSchema.safeParse(payload);
    if (!parsed.success) throw new Error('grade must be between 0 and 20');
    const teacherId = str(payload, 'teacherId');
    const id = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (!id) throw new Error('internship not found');
    await ctx.tx(async (t) => {
      const pv = await fetchPv(t, id, true);
      if (!pv) throw new Error('PV not found');
      const rows = await juryRows(t, pv.id);
      if (!pvRowEditable(pv.status, rows.map((r) => ({ teacherId: r.teacher_id, role: r.jury_role, grade: r.grade })), teacherId)) {
        throw new Error(pv.status === 'locked' ? 'the PV is locked' : 'you can only edit your own line of the PV');
      }
      await t.query(
        `UPDATE internships__pv_jury SET grade = $3, comment = $4, submitted_at = now(), updated_at = now() WHERE pv_id = $1 AND teacher_id = $2`,
        [pv.id, teacherId, parsed.data.grade, parsed.data.comment ?? null],
      );
      await d.recordEvent(t, id, 'pv_row_saved', { actor, details: { teacherId, grade: parsed.data.grade } });
    });
    return { pv: await pvResponse(ctx, ctx.db, (await fetchPv(ctx.db, id))!, await loadSettings(ctx.db)) };
  });

  /**
   * Admin verification: freeze the PV (no jury edit afterwards) and record the
   * final grade through the v2 evaluation engine, so the type's completion
   * conditions still apply. The PDF is stored separately (pfe.pv.storePdf).
   */
  reg.onRequest('pfe.pv.lock', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const id = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (!id) throw new Error('internship not found');
    const settings = await loadSettings(ctx.db);
    const grade = await ctx.tx(async (t) => {
      await lockRow(t, id);
      const { row } = await pfeRow(t, id);
      const pv = await fetchPv(t, id, true);
      if (!pv) throw new Error('PV not found');
      const rows = (await juryRows(t, pv.id)).map((r) => ({ teacherId: r.teacher_id, role: r.jury_role, grade: r.grade }));
      const blocker = pvLockBlocker(pv.status, rows, settings.pv.requiredRoles);
      if (blocker) throw new Error(blocker);
      if (row.status !== 'completed' && row.status !== 'evaluated') throw new Error('mark the internship as completed before locking the PV');
      const final = pvFinalGrade(rows, settings.pv.gradeMode)!;
      await t.query(`UPDATE internships__pv SET status = 'locked', final_grade = $2, locked_by = $3, locked_at = now(), updated_at = now() WHERE id = $1`, [pv.id, final, actor.id]);
      await d.evaluateIn(t, id, final, true, { actor, override: (payload as { override?: unknown }).override === true, reason: str(payload, 'reason') || null });
      await d.recordEvent(t, id, 'pv_locked', { actor, details: { pvId: pv.id, finalGrade: final, jury: rows } });
      t.emit('internships.pv.locked', 1, { id, pvId: pv.id, finalGrade: final, studentId: row.student_id });
      return final;
    });
    return { pv: await pvResponse(ctx, ctx.db, (await fetchPv(ctx.db, id))!, settings), finalGrade: grade };
  });

  reg.onRequest('pfe.pv.storePdf', 1, async (payload, ctx) => {
    const id = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (!id) throw new Error('internship not found');
    const bytes = Buffer.from(str(payload, 'base64'), 'base64');
    if (!bytes.length || bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('the PV must be a PDF');
    return ctx.tx(async (t) => {
      const pv = await fetchPv(t, id, true);
      if (!pv || pv.status !== 'locked') throw new Error('the PV PDF is generated only once the PV is locked');
      if (pv.document_id) return { documentId: pv.document_id, created: false };
      const ins = await t.query<{ id: string }>(
        `INSERT INTO internships__document (internship_id, kind, filename, file_size, payload, review_status, locked, sha256, uploaded_by)
         VALUES ($1,'pv-jury',$2,$3,$4,'validated',true,$5,'system') RETURNING id::text AS id`,
        [id, `pv-soutenance-${id}.pdf`, bytes.length, bytes, sha256(bytes)],
      );
      await t.query(`UPDATE internships__pv SET document_id = $2, updated_at = now() WHERE id = $1`, [pv.id, ins[0].id]);
      return { documentId: ins[0].id, created: true };
    });
  });

  // --- overview ----------------------------------------------------------------------------
  reg.onRequest('pfe.overview', 1, async (payload, ctx) => {
    const row = await d.fetchRowDb(ctx.db, str(payload, 'internshipId'));
    if (!row) throw new Error('internship not found');
    const type = await d.loadTypeRow(ctx.db, row.type_id);
    const settings = await loadSettings(ctx.db);
    const empty: ProgressResponse = { pct: null, totalWeight: 0, reachedWeight: 0, series: [], milestones: [] };
    const bounds = type ? effectiveDuration({ minMonths: type.min_months, maxMonths: type.max_months }, settings.durationMonths) : settings.durationMonths;
    const base: PfeOverviewResponse = {
      internshipId: row.id, enabled: false, phase: 1, speciality: row.speciality,
      companySupervisor: {
        firstName: row.company_supervisor_first_name, lastName: row.company_supervisor_last_name, email: row.professional_supervisor_email,
        phone: row.professional_supervisor_phone, position: row.company_contact_position, hasAccount: !!row.company_supervisor_user_id,
      },
      durationMonths: bounds, companyAuthorized: row.company_authorized, companyAuthorizedAt: row.company_authorized_at,
      progress: empty, midTerm: { enabled: settings.phases.midTermDefense, eligible: false, missing: [], thresholdPct: settings.midTermThresholdPct },
      finalReportAllowed: finalReportAllowed(row.company_authorized), letterDocumentId: null,
      documents: { required: [], validated: [], pending: [], rejected: [], missing: [] }, supervisionRequests: [], defenses: [], pv: null,
      phases: settings.phases, matching: settings.matching,
    };
    if (!isPfeType(type)) return { pfe: base };
    const docs = (await reviewDocs(ctx.db, row.id)).map((x) => ({ kind: x.kind, reviewStatus: x.review_status }));
    const state = documentReviewState(type!.required_documents ?? [], docs);
    const letter = await letterId(ctx.db, row.id);
    const { progress, missing } = await midTermState(ctx.db, row, settings);
    const defenses = (await listDefs(ctx.db, row.id)).map(mapDef);
    const alreadyMidTerm = defenses.some((x) => x.kind === 'mid_term' && ['requested', 'accepted', 'held'].includes(x.status));
    const reqs = await ctx.db.query<ReqRow>(`SELECT ${REQ_COLUMNS} FROM ${REQ_FROM} WHERE r.internship_id = $1 ORDER BY r.created_at DESC`, [row.id]);
    const pv = await fetchPv(ctx.db, row.id);
    const blockers: PfeBlockerCode[] = [...missing];
    const pfe: PfeOverviewResponse = {
      ...base,
      enabled: true,
      phase: computePfePhase({
        status: row.status, documentsAllValidated: state.allValidated || (type!.required_documents ?? []).length === 0,
        letterIssued: !!letter, letterEnabled: settings.phases.assignmentLetter && (type!.required_documents ?? []).length > 0,
        supervisorAssigned: !!row.supervisor_teacher_id,
      }),
      progress,
      midTerm: {
        enabled: settings.phases.midTermDefense,
        eligible: settings.phases.midTermDefense && row.status === 'in-progress' && blockers.length === 0 && !alreadyMidTerm,
        missing: blockers,
        thresholdPct: settings.midTermThresholdPct,
      },
      letterDocumentId: letter,
      documents: { required: type!.required_documents ?? [], validated: state.validated, pending: state.pending, rejected: state.rejected, missing: state.missing },
      supervisionRequests: await mapRequests(ctx, reqs),
      defenses,
      pv: pv ? await pvResponse(ctx, ctx.db, pv, settings) : null,
    };
    return { pfe };
  });
}
