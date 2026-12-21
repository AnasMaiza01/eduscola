import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  PluginTransaction,
  TenantQuery,
  CreateStageTypeSchema,
  UpdateStageTypeSchema,
  CreateStageSchema,
  UpdateStageSchema,
  SetStageSupervisorsSchema,
  StageActionSchema,
  SetStageDefenceSchema,
  CreateJournalEntrySchema,
  UpdateJournalEntrySchema,
  CreateJournalNoteSchema,
  CompanyEvaluationSchema,
  UpdateStageCompanySchema,
  STAGE_ACTION_ACTOR,
  STAGE_LIVE,
  STAGE_REASON_REQUIRED,
  STAGE_FILE_KINDS,
  STAGE_STATUSES,
  STAGE_STUDENT_EDITABLE,
  STAGE_TYPE_PRESETS,
  stageNextStatus,
  stagePeriodIssue,
  type JournalEntryResponse,
  type StageCompanyContact,
  type StageCompanyDetail,
  type StageCompanyMatch,
  type StageCompanyResponse,
  type StageAction,
  type StageFileKind,
  type StageLogResponse,
  type StagePeriod,
  type StageResponse,
  type StageStanding,
  type StageStatus,
  type StageTypePreset,
  type StageTypeResponse,
} from '@eduscola/contracts';
import { createHash, randomBytes } from 'crypto';
import { pathLock, PATH_PRESETS, studyYearOf } from './services/path';
import { companyKey, enrichCompany, syncStageCompany } from './services/companies';

/**
 * Internships (stages) — rebuilt from zero on 2026-11-30 (the old module, its 24 tables and its
 * PFE / offers / companies / permission-matrix machinery were dropped at the owner's request).
 *
 * Trust model: the gateway decides WHO may call each operation (student owns the internship,
 * teacher supervises it, staff) and passes the acting user as `actor`; this plugin decides WHAT
 * is allowed (status graph, study-path lock, required pieces before a move).
 *
 * Academic years: an internship row is per-year (`internships__stage`), so it is INSERTED in the
 * request's year. Everything else is keyed by the internship id and lives in shared tables, and
 * every read or update by id goes through `allYears()` — an UPDATE on the parent table reaches
 * the row in whichever year schema holds it. Only the office's list is year-scoped.
 */

interface Actor {
  id: string | null;
  name: string | null;
}

interface TypeRow {
  id: string;
  code: string;
  label: string;
  cycle: string | null;
  study_year: number | null;
  period: StagePeriod | null;
  min_months: number | null;
  max_months: number | null;
  requires_academic: boolean;
  has_defence: boolean;
  active: boolean;
  sort_order: number;
  usage?: string | number;
}

interface StageRow {
  id: string;
  student_id: string;
  type_id: string;
  status: StageStatus;
  company: string;
  company_city: string | null;
  subject: string;
  start_date: string;
  end_date: string;
  supervisor_name: string | null;
  supervisor_email: string | null;
  supervisor_phone: string | null;
  supervisor_job_title: string | null;
  academic_teacher_id: string | null;
  staff_note: string | null;
  defence_at: string | null;
  defence_room: string | null;
  jury_teacher_ids: string[] | null;
  final_grade: string | number | null;
  grade_comment: string | null;
  company_token_expires_at: string | null;
  company_link_sent_at: string | null;
  company_confirmed_at: string | null;
  company_grade: string | number | null;
  company_comment: string | null;
  company_evaluated_at: string | null;
  submitted_at: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
  type_code?: string | null;
  type_label?: string | null;
  requires_academic?: boolean | null;
  has_defence?: boolean | null;
  min_months?: number | null;
  max_months?: number | null;
  agreement_filename?: string | null;
  agreement_size?: number | null;
  agreement_at?: string | null;
  report_filename?: string | null;
  report_size?: number | null;
  report_at?: string | null;
  slides_filename?: string | null;
  slides_size?: number | null;
  slides_at?: string | null;
}

interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

// --- helpers -------------------------------------------------------------------------

const text = (v: unknown): string | null => (v == null || String(v).trim() === '' ? null : String(v).trim());

function parseId(v: unknown): string | null {
  const s = String(v ?? '').trim();
  return /^\d+$/.test(s) ? s : null;
}

function requireId(v: unknown, what = 'id'): string {
  const id = parseId(v);
  if (!id) throw new Error(`${what} is required`);
  return id;
}

function actorOf(payload: Record<string, unknown>): Actor {
  const a = (payload.actor ?? {}) as { id?: unknown; name?: unknown };
  return { id: text(a.id), name: text(a.name) };
}

function parse<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: Array<{ message: string }> } } }, v: unknown): T {
  const r = schema.safeParse(v ?? {});
  if (!r.success) throw new Error(r.error.issues[0]?.message ?? 'invalid input');
  return r.data;
}

const iso = (v: unknown): string | null => {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString();
  return String(v);
};
const day = (v: unknown): string => {
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  return String(v ?? '').slice(0, 10);
};
const num = (v: unknown): number | null => (v == null || v === '' ? null : Number(v));

function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

const TYPE_COLUMNS = `t.id::text AS id, t.code, t.label, t.cycle, t.study_year, t.period, t.min_months, t.max_months,
  t.requires_academic, t.has_defence, t.active, t.sort_order`;

/** One internship row with its type and its agreement's metadata (never the bytes). */
const STAGE_SELECT = `
  SELECT s.id::text AS id, s.student_id, s.type_id::text AS type_id, s.status, s.company, s.company_city, s.subject,
         s.start_date, s.end_date, s.supervisor_name, s.supervisor_email, s.supervisor_phone, s.supervisor_job_title,
         s.academic_teacher_id, s.staff_note, s.defence_at, s.defence_room, s.jury_teacher_ids, s.final_grade,
         s.grade_comment, s.company_token_expires_at, s.company_link_sent_at, s.company_confirmed_at, s.company_grade,
         s.company_comment, s.company_evaluated_at, s.submitted_at, s.decided_at, s.created_at, s.updated_at,
         t.code AS type_code, t.label AS type_label, t.requires_academic, t.has_defence, t.min_months, t.max_months,
         f.filename AS agreement_filename, f.size AS agreement_size, f.created_at AS agreement_at,
         rf.filename AS report_filename, rf.size AS report_size, rf.created_at AS report_at,
         sf.filename AS slides_filename, sf.size AS slides_size, sf.created_at AS slides_at
    FROM internships__stage s
    LEFT JOIN internships__stage_type t ON t.id = s.type_id
    LEFT JOIN LATERAL (
      SELECT filename, size, created_at FROM internships__stage_file
       WHERE stage_id = s.id AND kind = 'agreement' ORDER BY id DESC LIMIT 1
    ) f ON true
    LEFT JOIN LATERAL (
      SELECT filename, size, created_at FROM internships__stage_file
       WHERE stage_id = s.id AND kind = 'report' ORDER BY id DESC LIMIT 1
    ) rf ON true
    LEFT JOIN LATERAL (
      SELECT filename, size, created_at FROM internships__stage_file
       WHERE stage_id = s.id AND kind = 'slides' ORDER BY id DESC LIMIT 1
    ) sf ON true`;

function toType(r: TypeRow): StageTypeResponse {
  return {
    id: String(r.id),
    code: r.code,
    label: r.label,
    cycle: r.cycle,
    studyYear: r.study_year == null ? null : Number(r.study_year),
    period: r.period,
    minMonths: r.min_months == null ? null : Number(r.min_months),
    maxMonths: r.max_months == null ? null : Number(r.max_months),
    requiresAcademic: !!r.requires_academic,
    hasDefence: !!r.has_defence,
    active: !!r.active,
    sortOrder: Number(r.sort_order ?? 0),
    usage: Number(r.usage ?? 0),
  };
}

interface Names {
  students: Map<string, string>;
  teachers: Map<string, string>;
}

function toStage(r: StageRow, names: Names): StageResponse {
  const jury = (r.jury_teacher_ids ?? []).map(String);
  return {
    id: String(r.id),
    studentId: String(r.student_id),
    studentName: names.students.get(String(r.student_id)) ?? null,
    typeId: String(r.type_id),
    typeCode: r.type_code ?? null,
    typeLabel: r.type_label ?? null,
    requiresAcademic: !!r.requires_academic,
    hasDefence: !!r.has_defence,
    status: r.status,
    company: r.company,
    companyCity: r.company_city,
    subject: r.subject,
    startDate: day(r.start_date),
    endDate: day(r.end_date),
    companySupervisor: r.supervisor_name && r.supervisor_email
      ? { name: r.supervisor_name, email: r.supervisor_email, phone: r.supervisor_phone, jobTitle: r.supervisor_job_title }
      : null,
    academicTeacherId: r.academic_teacher_id,
    academicTeacherName: r.academic_teacher_id ? names.teachers.get(String(r.academic_teacher_id)) ?? null : null,
    staffNote: r.staff_note,
    agreement: r.agreement_filename ? { filename: r.agreement_filename, size: Number(r.agreement_size ?? 0), uploadedAt: iso(r.agreement_at)! } : null,
    report: r.report_filename ? { filename: r.report_filename, size: Number(r.report_size ?? 0), uploadedAt: iso(r.report_at)! } : null,
    slides: r.slides_filename ? { filename: r.slides_filename, size: Number(r.slides_size ?? 0), uploadedAt: iso(r.slides_at)! } : null,
    defenceDate: r.defence_at ? iso(r.defence_at)!.slice(0, 16) : null,
    defenceRoom: r.defence_room,
    juryTeacherIds: jury,
    juryNames: jury.map((id) => names.teachers.get(id) ?? id),
    finalGrade: num(r.final_grade),
    gradeComment: r.grade_comment,
    companyLinkSentAt: iso(r.company_link_sent_at),
    companyConfirmedAt: iso(r.company_confirmed_at),
    companyGrade: num(r.company_grade),
    companyComment: r.company_comment,
    companyEvaluatedAt: iso(r.company_evaluated_at),
    submittedAt: iso(r.submitted_at),
    decidedAt: iso(r.decided_at),
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
  };
}

/** Student and teacher names over the bus, in two calls whatever the number of rows (best effort). */
async function resolveNames(ctx: PluginExecutionContext, rows: StageRow[]): Promise<Names> {
  const names: Names = { students: new Map(), teachers: new Map() };
  const studentIds = [...new Set(rows.map((r) => String(r.student_id)))];
  const needTeachers = rows.some((r) => r.academic_teacher_id || (r.jury_teacher_ids ?? []).length);
  await Promise.all([
    studentIds.length
      ? ctx.request('students', 'getBasics', 1, { ids: studentIds }).then((res) => {
        if (!res.ok) return;
        for (const s of ((res.payload as { students?: Array<Record<string, unknown>> }).students ?? [])) {
          const full = text(s.name) ?? [text(s.first_name), text(s.last_name)].filter(Boolean).join(' ');
          if (full) names.students.set(String(s.id), full);
        }
      }).catch(() => undefined)
      : undefined,
    needTeachers
      ? ctx.request('teachers', 'list', 1, {}).then((res) => {
        if (!res.ok) return;
        for (const t of ((res.payload as { teachers?: Array<{ id: unknown; name?: unknown }> }).teachers ?? [])) {
          if (text(t.name)) names.teachers.set(String(t.id), String(t.name));
        }
      }).catch(() => undefined)
      : undefined,
  ]);
  return names;
}

async function present(ctx: PluginExecutionContext, rows: StageRow[]): Promise<StageResponse[]> {
  const names = await resolveNames(ctx, rows);
  return rows.map((r) => toStage(r, names));
}

async function loadStage(q: Queryable, id: string, lock = false): Promise<StageRow | null> {
  const rows = await q.query<StageRow>(`${STAGE_SELECT} WHERE s.id = $1${lock ? ' FOR UPDATE OF s' : ''}`, [id]);
  return rows[0] ?? null;
}

async function mustStage(q: Queryable, id: string, lock = false): Promise<StageRow> {
  const row = await loadStage(q, id, lock);
  if (!row) throw new Error('internship not found');
  return row;
}

async function loadType(q: Queryable, id: string): Promise<TypeRow | null> {
  const rows = await q.query<TypeRow>(`SELECT ${TYPE_COLUMNS} FROM internships__stage_type t WHERE t.id = $1`, [id]);
  return rows[0] ?? null;
}

async function log(t: Queryable, stageId: string, action: string, from: StageStatus | null, to: StageStatus | null, actor: Actor, reason: string | null): Promise<void> {
  await t.query(
    `INSERT INTO internships__stage_log (stage_id, action, from_status, to_status, actor_id, actor_name, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [stageId, action, from, to, actor.id, actor.name, reason],
  );
}

/**
 * Keep the companies directory in step with an internship the school has received (feedback
 * #718). Best effort: the directory is a by-product, it never fails the student's request.
 */
async function recordCompany(ctx: PluginExecutionContext, stageId: string, actor: Actor): Promise<void> {
  try {
    const how = await syncStageCompany(ctx.db.allYears(), ctx.ai, stageId, actor.id);
    if (how === 'ai' || how === 'new') ctx.logger.info('internship company recorded', { stageId, how });
  } catch (err) {
    ctx.logger.warn('internship company not recorded', { stageId, error: (err as Error).message });
  }
}

interface CompanyRow {
  id: string;
  name: string;
  name_key: string;
  alias_keys: string[] | null;
  city: string | null;
  sector: string | null;
  address: string | null;
  website: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
  reviewed: boolean;
  created_at: string;
  updated_at: string;
  stage_count?: string | number;
  contact_count?: string | number;
  other_names?: string[] | null;
}

const COMPANY_SELECT = `
  SELECT c.id::text AS id, c.name, c.name_key, c.alias_keys, c.city, c.sector, c.address, c.website, c.phone, c.email, c.notes,
         c.reviewed, c.created_at, c.updated_at,
         (SELECT count(*) FROM internships__company_dir_stage l WHERE l.company_id = c.id) AS stage_count,
         (SELECT count(*) FROM internships__company_dir_contact k WHERE k.company_id = c.id) AS contact_count,
         (SELECT array_agg(DISTINCT s.company ORDER BY s.company)
            FROM internships__company_dir_stage l JOIN internships__stage s ON s.id = l.stage_id
           WHERE l.company_id = c.id AND lower(btrim(s.company)) <> lower(btrim(c.name))) AS other_names
    FROM internships__company_dir c`;

function toCompany(r: CompanyRow): StageCompanyResponse {
  return {
    id: String(r.id),
    name: r.name,
    city: r.city,
    sector: r.sector,
    address: r.address,
    website: r.website,
    phone: r.phone,
    email: r.email,
    notes: r.notes,
    reviewed: !!r.reviewed,
    stageCount: Number(r.stage_count ?? 0),
    contactCount: Number(r.contact_count ?? 0),
    otherNames: r.other_names ?? [],
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
  };
}

async function mustCompany(q: Queryable, id: string, lock = false): Promise<CompanyRow> {
  // FOR UPDATE cannot follow the aggregates of COMPANY_SELECT: lock the bare row first.
  if (lock) await q.query(`SELECT id FROM internships__company_dir WHERE id = $1 FOR UPDATE`, [id]);
  const rows = await q.query<CompanyRow>(`${COMPANY_SELECT} WHERE c.id = $1`, [id]);
  if (!rows[0]) throw new Error('company not found');
  return rows[0];
}

/** Where the student stands: year from their class/cohort level, cycle from their programme. */
async function readStanding(ctx: PluginExecutionContext, studentId: string): Promise<StageStanding> {
  const res = await ctx.request('students', 'get', 1, { id: studentId });
  const st = res.ok ? ((res.payload as { student?: Record<string, unknown> }).student ?? {}) : {};
  let programId = text(st.program_id ?? st.programId);
  const classId = text(st.class_id ?? st.classId);
  let classLevel: string | null = null;
  if (classId) {
    const c = await ctx.request('classes', 'getById', 1, { id: classId });
    const cls = c.ok ? (c.payload as { class?: { level?: unknown; program_id?: unknown } | null }).class : null;
    classLevel = text(cls?.level);
    programId ??= text(cls?.program_id);
  }
  let cycle: string | null = null;
  let programName: string | null = null;
  if (programId) {
    const pr = await ctx.request('programs', 'getById', 1, { id: programId });
    const prog = pr.ok ? (pr.payload as { program?: { level?: unknown; name?: unknown } | null }).program : null;
    cycle = text(prog?.level);
    programName = text(prog?.name);
  }
  const { level, year } = studyYearOf(classLevel, text(st.year));
  return { cycle, studyYear: year, level, programId, programName };
}

/** The checks a student's own request must pass for a type: active, on their path, not already taken. */
async function assertStudentMayUseType(ctx: PluginExecutionContext, studentId: string, type: TypeRow, exceptStageId: string | null): Promise<void> {
  if (!type.active) throw new Error('this internship type is not open');
  const lock = pathLock({ cycle: type.cycle, studyYear: type.study_year }, await readStanding(ctx, studentId));
  if (lock && 'opensInYear' in lock) throw new Error(`this internship opens in year ${lock.opensInYear} of your studies`);
  if (lock) throw new Error(`this internship belongs to the ${lock.otherCycle} cycle`);
  const taken = await ctx.db.allYears().query<{ id: string }>(
    `SELECT id::text AS id FROM internships__stage WHERE student_id = $1 AND type_id = $2 AND status = ANY($3::text[]) AND ($4::bigint IS NULL OR id <> $4::bigint) LIMIT 1`,
    [studentId, type.id, STAGE_LIVE, exceptStageId],
  );
  if (taken[0]) throw new Error('you already have an internship of this type');
}

function periodError(startDate: string, endDate: string, minMonths: number | null | undefined, maxMonths: number | null | undefined): string | null {
  const issue = stagePeriodIssue(startDate, endDate, minMonths ?? null, maxMonths ?? null);
  if (!issue) return null;
  return 'tooShort' in issue
    ? `the internship must last at least ${issue.tooShort} month(s)`
    : `the internship must last at most ${issue.tooLong} month(s)`;
}

/** What is still missing before a move; empty = good to go. */
function missingFor(action: StageAction, r: StageRow): string[] {
  const missing: string[] = [];
  if (action === 'submit' || action === 'validate') {
    if (!r.agreement_filename) missing.push('the internship agreement');
    if (!r.supervisor_name || !r.supervisor_email) missing.push('the company supervisor');
    const p = periodError(day(r.start_date), day(r.end_date), r.min_months, r.max_months);
    if (p) missing.push(p);
  }
  if (action === 'validate' && r.requires_academic && !r.academic_teacher_id) missing.push('the academic supervisor');
  if (action === 'complete' && r.has_defence && r.final_grade == null) missing.push('the final grade');
  return missing;
}

// --- the plugin ------------------------------------------------------------------------

const internships: PluginModule = {
  manifest: {
    id: 'internships',
    name: 'Internships',
    // NEVER bump: a new version flips every school's installation to "update available" and
    // switches the module off until an Admin clicks Update (plugin-runtime.service.ts).
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'internships' },
    publishes: [
      { type: 'internships.stage.status-changed', version: 1 },
      { type: 'internships.journal.commented', version: 1 },
      { type: 'internships.stage.supervisor-assigned', version: 1 },
      { type: 'internships.stage.defence-set', version: 1 },
    ],
    subscribes: [],
    rpc: [
      'types.list', 'types.create', 'types.update', 'types.delete', 'types.applyPreset',
      'standing',
      'list', 'listForStudent', 'listForTeacher', 'getByStudent', 'getByTeacher', 'get', 'stats', 'log',
      'create', 'update', 'setSupervisors', 'uploadAgreement', 'getAgreement', 'act', 'setDefence',
      'journal.list', 'journal.create', 'journal.update', 'journal.delete', 'journal.note',
      'company.link', 'company.view', 'company.confirm', 'company.evaluate',
      'companies.list', 'companies.get', 'companies.update', 'companies.merge', 'companies.detach', 'companies.delete',
      'starter.list', 'starter.upload', 'starter.get', 'starter.delete',
    ].map((operation) => ({ operation, version: 1 })),
    entitlement: 'internships',
    marketplace: {
      displayName: 'Internships',
      description:
        'Internships by year of study: school-configured internship types (cycle, year, period, duration), '
        + 'a three-step student request, validation by the office, academic and company supervisors, '
        + 'the internship journal, and the defence and grade of final-year projects.',
      category: 'academic',
      icon: 'briefcase',
    },
    migrations: [
      {
        // The old module (24 tables: offers, companies, PFE phases, PV, permission matrix, …) is
        // dropped at the owner's request (2026-11-30). CASCADE also drops the per-year copies a
        // split tenant holds (INHERITS children). The new tables use NEW names, so this can never
        // touch them, whenever it replays.
        id: 'v3_0001_drop_legacy',
        up: `
          DROP TABLE IF EXISTS
            internships__pv_jury, internships__pv, internships__jury_member, internships__defense,
            internships__authorization, internships__milestone, internships__supervision_request,
            internships__journal_comment, internships__reminder_log, internships__logbook_entry,
            internships__external_token, internships__event, internships__document,
            internships__application, internships__offer, internships__company_fallback_access,
            internships__company_contact, internships__company, internships__internship,
            internships__type, internships__settings, internships__document_type,
            internships__teacher_quota, internships__role_grant
          CASCADE;`,
      },
      {
        id: 'v3_0002_stages',
        up: `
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
          CREATE INDEX IF NOT EXISTS internships__stage_log_stage_id_idx ON internships__stage_log (stage_id);`,
        down: `
          DROP TABLE IF EXISTS internships__stage_log, internships__journal_note, internships__journal_entry,
            internships__stage_file, internships__stage, internships__stage_type;`,
      },
      {
        // The companies directory (feedback #718), shared by every year. New names again (the old
        // module's `internships__company` is dropped above and must stay unused). An internship is
        // tied to its company through `internships__company_dir_stage`, keyed by the (per-year)
        // internship's id with no FK, like the other tables that follow an internship.
        id: 'v3_0003_company_directory',
        up: `
          CREATE TABLE IF NOT EXISTS internships__company_dir (
            id         BIGSERIAL PRIMARY KEY,
            name       TEXT NOT NULL,
            name_key   TEXT NOT NULL,
            alias_keys TEXT[] NOT NULL DEFAULT '{}',
            city       TEXT,
            sector     TEXT,
            address    TEXT,
            website    TEXT,
            phone      TEXT,
            email      TEXT,
            notes      TEXT,
            reviewed   BOOLEAN NOT NULL DEFAULT false,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE UNIQUE INDEX IF NOT EXISTS internships__company_dir_name_key_key ON internships__company_dir (name_key);

          CREATE TABLE IF NOT EXISTS internships__company_dir_contact (
            id         BIGSERIAL PRIMARY KEY,
            company_id BIGINT NOT NULL,
            name       TEXT NOT NULL,
            email      TEXT NOT NULL,
            phone      TEXT,
            job_title  TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT internships__company_dir_contact_company_id_fkey FOREIGN KEY (company_id)
              REFERENCES internships__company_dir (id) ON DELETE CASCADE ON UPDATE NO ACTION
          );
          CREATE UNIQUE INDEX IF NOT EXISTS internships__company_dir_contact_company_id_email_key ON internships__company_dir_contact (company_id, email);

          CREATE TABLE IF NOT EXISTS internships__company_dir_stage (
            stage_id   BIGINT PRIMARY KEY,
            company_id BIGINT NOT NULL,
            matched_by TEXT NOT NULL DEFAULT 'new',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT internships__company_dir_stage_company_id_fkey FOREIGN KEY (company_id)
              REFERENCES internships__company_dir (id) ON DELETE CASCADE ON UPDATE NO ACTION
          );
          CREATE INDEX IF NOT EXISTS internships__company_dir_stage_company_id_idx ON internships__company_dir_stage (company_id);`,
        down: `DROP TABLE IF EXISTS internships__company_dir_stage, internships__company_dir_contact, internships__company_dir;`,
      },
      {
        // Documents the office offers every student at the start of an internship (feedback #736).
        // New name: internships__document belonged to the dropped module. Shared, no FK.
        // Twin: prisma/tenant 20261211131000_internship_starter_files. Version stays 0.1.0.
        id: 'v3_0004_starter_files',
        up: `
          CREATE TABLE IF NOT EXISTS internships__starter_file (
            id          BIGSERIAL PRIMARY KEY,
            title       TEXT NOT NULL,
            filename    TEXT NOT NULL,
            mime        TEXT NOT NULL,
            size        INTEGER NOT NULL DEFAULT 0,
            data        BYTEA NOT NULL,
            uploaded_by TEXT,
            created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
          );`,
        down: `DROP TABLE IF EXISTS internships__starter_file;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    // --- types ---------------------------------------------------------------------

    reg.onRequest('types.list', 1, async (payload, ctx) => {
      const all = (payload as { includeInactive?: unknown }).includeInactive === true;
      const rows = await ctx.db.query<TypeRow>(
        `SELECT ${TYPE_COLUMNS},
                (SELECT count(*) FROM internships__stage s WHERE s.type_id = t.id) AS usage
           FROM internships__stage_type t
          ${all ? '' : 'WHERE t.active'}
          ORDER BY t.sort_order, t.label`,
      );
      return { types: rows.map(toType) };
    });

    const typeValues = (d: Record<string, unknown>) => ({
      cycle: d.cycle === undefined ? undefined : text(d.cycle),
      study_year: d.studyYear,
      period: d.period,
      min_months: d.minMonths,
      max_months: d.maxMonths,
      requires_academic: d.requiresAcademic,
      has_defence: d.hasDefence,
      active: d.active,
      sort_order: d.sortOrder,
      code: d.code,
      label: d.label,
    });

    reg.onRequest('types.create', 1, async (payload, ctx) => {
      const d = parse(CreateStageTypeSchema, payload);
      const exists = await ctx.db.query(`SELECT 1 FROM internships__stage_type WHERE code = $1`, [d.code]);
      if (exists[0]) throw new Error('a type with this code already exists');
      const rows = await ctx.db.query<{ id: string }>(
        `INSERT INTO internships__stage_type (code, label, cycle, study_year, period, min_months, max_months, requires_academic, has_defence, active, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id::text AS id`,
        [d.code, d.label, text(d.cycle), d.studyYear ?? null, d.period ?? null, d.minMonths ?? null, d.maxMonths ?? null,
          d.requiresAcademic ?? false, d.hasDefence ?? false, d.active ?? true, d.sortOrder ?? 0],
      );
      return { type: toType((await loadType(ctx.db, rows[0].id))!) };
    });

    reg.onRequest('types.update', 1, async (payload, ctx) => {
      const id = requireId((payload as { id?: unknown }).id);
      const d = parse(UpdateStageTypeSchema, { ...(payload as Record<string, unknown>), id: undefined });
      const cur = await loadType(ctx.db, id);
      if (!cur) throw new Error('internship type not found');
      const minM = d.minMonths === undefined ? cur.min_months : d.minMonths;
      const maxM = d.maxMonths === undefined ? cur.max_months : d.maxMonths;
      if (minM != null && maxM != null && minM > maxM) throw new Error('the minimum duration is longer than the maximum');
      if (d.code && d.code !== cur.code) {
        const clash = await ctx.db.query(`SELECT 1 FROM internships__stage_type WHERE code = $1 AND id <> $2`, [d.code, id]);
        if (clash[0]) throw new Error('a type with this code already exists');
      }
      const sets: string[] = [];
      const params: unknown[] = [];
      for (const [col, v] of Object.entries(typeValues(d as Record<string, unknown>))) {
        if (v === undefined) continue;
        params.push(v);
        sets.push(`${col} = $${params.length}`);
      }
      if (sets.length) {
        params.push(id);
        await ctx.db.query(`UPDATE internships__stage_type SET ${sets.join(', ')}, updated_at = now() WHERE id = $${params.length}`, params);
      }
      return { type: toType((await loadType(ctx.db, id))!) };
    });

    reg.onRequest('types.delete', 1, async (payload, ctx) => {
      const id = requireId((payload as { id?: unknown }).id);
      const used = await ctx.db.allYears().query(`SELECT 1 FROM internships__stage WHERE type_id = $1 LIMIT 1`, [id]);
      if (used[0]) throw new Error('this type is already used by internships: deactivate it instead');
      await ctx.db.query(`DELETE FROM internships__stage_type WHERE id = $1`, [id]);
      return { ok: true };
    });

    /** Create the preset's types whose code is missing; never overwrite a school's type. */
    reg.onRequest('types.applyPreset', 1, async (payload, ctx) => {
      const preset = String((payload as { preset?: unknown }).preset ?? '') as StageTypePreset;
      if (!(STAGE_TYPE_PRESETS as readonly string[]).includes(preset)) throw new Error('unknown preset');
      const created: string[] = [];
      const skipped: string[] = [];
      for (const p of PATH_PRESETS[preset]) {
        const rows = await ctx.db.query<{ id: string }>(
          `INSERT INTO internships__stage_type (code, label, cycle, study_year, period, min_months, max_months, requires_academic, has_defence, active, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, $10)
           ON CONFLICT (code) DO NOTHING RETURNING id::text AS id`,
          [p.code, p.label, p.cycle, p.studyYear, p.period, p.minMonths, p.maxMonths, p.requiresAcademic, p.hasDefence, p.sortOrder],
        );
        (rows[0] ? created : skipped).push(p.code);
      }
      return { created, skipped };
    });

    reg.onRequest('standing', 1, async (payload, ctx) => {
      const studentId = requireId((payload as { studentId?: unknown }).studentId, 'studentId');
      return { standing: await readStanding(ctx, studentId) };
    });

    // --- reads --------------------------------------------------------------------

    /** The office's list: the browsed academic year (ambient), filtered. */
    reg.onRequest('list', 1, async (payload, ctx) => {
      const p = payload as { status?: unknown; typeId?: unknown; studentId?: unknown; teacherId?: unknown };
      const where: string[] = [];
      const params: unknown[] = [];
      const status = text(p.status);
      if (status) {
        if (!(STAGE_STATUSES as readonly string[]).includes(status)) throw new Error('unknown status');
        params.push(status);
        where.push(`s.status = $${params.length}`);
      }
      const typeId = parseId(p.typeId);
      if (typeId) { params.push(typeId); where.push(`s.type_id = $${params.length}`); }
      const studentId = parseId(p.studentId);
      if (studentId) { params.push(studentId); where.push(`s.student_id = $${params.length}`); }
      const teacherId = text(p.teacherId);
      if (teacherId) { params.push(teacherId); where.push(`(s.academic_teacher_id = $${params.length} OR $${params.length} = ANY(s.jury_teacher_ids))`); }
      const rows = await ctx.db.query<StageRow>(
        `${STAGE_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.updated_at DESC LIMIT 2000`,
        params,
      );
      return { stages: await present(ctx, rows) };
    });

    const forStudent = async (ctx: PluginExecutionContext, studentId: string) => present(ctx, await ctx.db.allYears().query<StageRow>(
      `${STAGE_SELECT} WHERE s.student_id = $1 ORDER BY s.start_date DESC, s.id DESC`, [studentId],
    ));
    const forTeacher = async (ctx: PluginExecutionContext, teacherId: string) => present(ctx, await ctx.db.allYears().query<StageRow>(
      `${STAGE_SELECT} WHERE (s.academic_teacher_id = $1 OR $1 = ANY(s.jury_teacher_ids))
         AND s.status IN ('submitted', 'validated', 'completed')
       ORDER BY s.start_date DESC, s.id DESC`, [teacherId],
    ));

    /** Every internship of one student, every year (their path grid and history). */
    reg.onRequest('listForStudent', 1, async (payload, ctx) => {
      const studentId = requireId((payload as { studentId?: unknown }).studentId, 'studentId');
      return { stages: await forStudent(ctx, studentId) };
    });
    /** What a teacher supervises or sits on the jury of, every year. */
    reg.onRequest('listForTeacher', 1, async (payload, ctx) => {
      const teacherId = text((payload as { teacherId?: unknown }).teacherId);
      if (!teacherId) throw new Error('teacherId is required');
      return { stages: await forTeacher(ctx, teacherId) };
    });
    // The teacher / student portal tabs (portal.controllers.ts) read `{ internships }`.
    reg.onRequest('getByStudent', 1, async (payload, ctx) => {
      const studentId = requireId((payload as { studentId?: unknown }).studentId, 'studentId');
      return { internships: await forStudent(ctx, studentId) };
    });
    reg.onRequest('getByTeacher', 1, async (payload, ctx) => {
      const teacherId = text((payload as { teacherId?: unknown }).teacherId);
      if (!teacherId) throw new Error('teacherId is required');
      return { internships: await forTeacher(ctx, teacherId) };
    });

    reg.onRequest('get', 1, async (payload, ctx) => {
      const row = await mustStage(ctx.db.allYears(), requireId((payload as { id?: unknown }).id));
      return { stage: (await present(ctx, [row]))[0] };
    });

    reg.onRequest('stats', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<{ status: StageStatus; n: string }>(`SELECT status, count(*) AS n FROM internships__stage GROUP BY status`);
      const byStatus = Object.fromEntries(STAGE_STATUSES.map((s) => [s, 0])) as Record<StageStatus, number>;
      let total = 0;
      for (const r of rows) {
        if (r.status in byStatus) byStatus[r.status] = Number(r.n);
        total += Number(r.n);
      }
      return { total, byStatus };
    });

    reg.onRequest('log', 1, async (payload, ctx) => {
      const id = requireId((payload as { id?: unknown }).id);
      const rows = await ctx.db.allYears().query<Record<string, unknown>>(
        `SELECT id::text AS id, action, from_status, to_status, actor_name, reason, created_at
           FROM internships__stage_log WHERE stage_id = $1 ORDER BY id`, [id],
      );
      const log: StageLogResponse[] = rows.map((r) => ({
        id: String(r.id),
        action: String(r.action),
        fromStatus: (r.from_status as StageStatus | null) ?? null,
        toStatus: (r.to_status as StageStatus | null) ?? null,
        actorName: (r.actor_name as string | null) ?? null,
        reason: (r.reason as string | null) ?? null,
        createdAt: iso(r.created_at)!,
      }));
      return { log };
    });

    // --- writes -------------------------------------------------------------------

    /**
     * A new internship, `draft`. `byStudent` (set by the gateway for a student's own request)
     * applies the study-path lock; staff may file any active type for any student.
     */
    reg.onRequest('create', 1, async (payload, ctx) => {
      const d = parse(CreateStageSchema, payload);
      const p = payload as { byStudent?: unknown };
      const studentId = requireId(d.studentId, 'studentId');
      const actor = actorOf(payload as Record<string, unknown>);
      const type = await loadType(ctx.db, requireId(d.typeId, 'typeId'));
      if (!type) throw new Error('internship type not found');
      if (p.byStudent === true) await assertStudentMayUseType(ctx, studentId, type, null);
      else if (!type.active) throw new Error('this internship type is not open');
      const rows = await ctx.db.query<{ id: string }>(
        `INSERT INTO internships__stage (student_id, type_id, company, company_city, subject, start_date, end_date, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id::text AS id`,
        [studentId, type.id, d.company, d.companyCity ?? null, d.subject, d.startDate, d.endDate, actor.id],
      );
      const id = rows[0].id;
      await log(ctx.db.allYears(), id, 'create', null, 'draft', actor, null);
      return { stage: (await present(ctx, [await mustStage(ctx.db.allYears(), id)]))[0] };
    });

    /** Edit the request's facts. A student only while it is in their hands; staff until it is closed. */
    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = requireId((payload as { id?: unknown }).id);
      const byStudent = (payload as { byStudent?: unknown }).byStudent === true;
      const d = parse(UpdateStageSchema, { ...(payload as Record<string, unknown>), id: undefined });
      const cur = await mustStage(ctx.db.allYears(), id);
      assertEditable(cur, byStudent);
      let type: TypeRow | null = null;
      if (d.typeId && d.typeId !== cur.type_id) {
        type = await loadType(ctx.db, requireId(d.typeId, 'typeId'));
        if (!type) throw new Error('internship type not found');
        if (byStudent) await assertStudentMayUseType(ctx, cur.student_id, type, id);
        else if (!type.active) throw new Error('this internship type is not open');
      }
      const start = d.startDate ?? day(cur.start_date);
      const end = d.endDate ?? day(cur.end_date);
      if (end < start) throw new Error('the end date is before the start date');
      await ctx.db.allYears().query(
        `UPDATE internships__stage SET
           type_id = COALESCE($2, type_id),
           company = COALESCE($3, company),
           company_city = CASE WHEN $4::boolean THEN $5 ELSE company_city END,
           subject = COALESCE($6, subject),
           start_date = $7, end_date = $8, updated_at = now()
         WHERE id = $1`,
        [id, type?.id ?? null, d.company ?? null, d.companyCity !== undefined, d.companyCity ? d.companyCity : null, d.subject ?? null, start, end],
      );
      await recordCompany(ctx, id, actorOf(payload as Record<string, unknown>));
      return { stage: (await present(ctx, [await mustStage(ctx.db.allYears(), id)]))[0] };
    });

    reg.onRequest('setSupervisors', 1, async (payload, ctx) => {
      const id = requireId((payload as { id?: unknown }).id);
      const byStudent = (payload as { byStudent?: unknown }).byStudent === true;
      const d = parse(SetStageSupervisorsSchema, payload);
      const cur = await mustStage(ctx.db.allYears(), id);
      assertEditable(cur, byStudent);
      const s = d.companySupervisor;
      const teacherId = d.academicTeacherId;
      await ctx.tx(async (t) => {
        await t.query(
        `UPDATE internships__stage SET supervisor_name = $2, supervisor_email = $3, supervisor_phone = $4, supervisor_job_title = $5,
           academic_teacher_id = CASE WHEN $6::boolean THEN $7 ELSE academic_teacher_id END, updated_at = now()
         WHERE id = $1`,
        [id, s.name, s.email, s.phone ?? null, s.jobTitle ?? null, d.academicTeacherId !== undefined, d.academicTeacherId ?? null],
        );
        // The office named the academic supervisor (a student's own choice is no news to them).
        if (!byStudent && teacherId && String(teacherId) !== String(cur.academic_teacher_id ?? '')) {
          t.emit('internships.stage.supervisor-assigned', 1, { stageId: id, studentId: cur.student_id, teacherId: String(teacherId) });
        }
      }, { allYears: true });
      await recordCompany(ctx, id, actorOf(payload as Record<string, unknown>));
      return { stage: (await present(ctx, [await mustStage(ctx.db.allYears(), id)]))[0] };
    });

    /**
     * A file of the internship: the agreement (`kind` absent), or the final deliverables — the
     * report and the defence slides. The gateway has already checked the content type (magic bytes).
     * The agreement belongs to the request (editable while it is in the student's hands); the
     * deliverables are handed in during the internship (`validated`).
     */
    reg.onRequest('uploadAgreement', 1, async (payload, ctx) => {
      const p = payload as { id?: unknown; kind?: unknown; filename?: unknown; mime?: unknown; base64?: unknown; byStudent?: unknown };
      const id = requireId(p.id);
      const kind = fileKind(p.kind);
      const filename = text(p.filename);
      const mime = text(p.mime);
      const base64 = String(p.base64 ?? '');
      if (!filename || !mime || !base64) throw new Error('filename, mime and base64 are required');
      const cur = await mustStage(ctx.db.allYears(), id);
      if (kind === 'agreement') assertEditable(cur, p.byStudent === true);
      else assertDeliverableOpen(cur, p.byStudent === true);
      const bytes = Buffer.from(base64, 'base64');
      const actor = actorOf(payload as Record<string, unknown>);
      await ctx.tx(async (t) => {
        // One file of each kind per internship: a new upload replaces the previous file.
        await t.query(`DELETE FROM internships__stage_file WHERE stage_id = $1 AND kind = $2`, [id, kind]);
        await t.query(
          `INSERT INTO internships__stage_file (stage_id, kind, filename, mime, size, data, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [id, kind, filename, mime, bytes.length, bytes, actor.id],
        );
        await t.query(`UPDATE internships__stage SET updated_at = now() WHERE id = $1`, [id]);
      }, { allYears: true });
      return { stage: (await present(ctx, [await mustStage(ctx.db.allYears(), id)]))[0] };
    });

    reg.onRequest('getAgreement', 1, async (payload, ctx) => {
      const p = payload as { id?: unknown; kind?: unknown };
      const id = requireId(p.id);
      const kind = fileKind(p.kind);
      const rows = await ctx.db.allYears().query<{ filename: string; mime: string; data: Buffer }>(
        `SELECT filename, mime, data FROM internships__stage_file WHERE stage_id = $1 AND kind = $2 ORDER BY id DESC LIMIT 1`, [id, kind],
      );
      if (!rows[0]) throw new Error(kind === 'agreement' ? 'no agreement has been uploaded' : `no ${kind} has been uploaded`);
      return { filename: rows[0].filename, mime: rows[0].mime, base64: Buffer.from(rows[0].data).toString('base64') };
    });

    /** Move along the status graph. `actorKind` is stamped by the gateway from the session. */
    reg.onRequest('act', 1, async (payload, ctx) => {
      const id = requireId((payload as { id?: unknown }).id);
      const { action, reason } = parse(StageActionSchema, payload);
      const actorKind = (payload as { actorKind?: unknown }).actorKind;
      if (actorKind !== 'student' && actorKind !== 'staff') throw new Error('actorKind is required');
      if (STAGE_ACTION_ACTOR[action] !== actorKind) throw new Error(`only ${STAGE_ACTION_ACTOR[action] === 'staff' ? 'the internship office' : 'the student'} may ${action} this internship`);
      if (STAGE_REASON_REQUIRED.includes(action) && !reason) throw new Error(`a reason is required to ${action} this internship`);
      const actor = actorOf(payload as Record<string, unknown>);
      const result = await ctx.tx(async (t) => {
        const cur = await mustStage(t, id, true);
        const to = stageNextStatus(cur.status, action);
        if (!to) throw new Error(`the action "${action}" is not possible on a ${cur.status} internship`);
        const missing = missingFor(action, cur);
        if (missing.length) throw new Error(`missing: ${missing.join(', ')}`);
        const note = STAGE_REASON_REQUIRED.includes(action) ? reason ?? null : action === 'submit' || action === 'validate' ? null : undefined;
        await t.query(
          `UPDATE internships__stage SET status = $2, updated_at = now(),
             submitted_at = CASE WHEN $3 = 'submit' THEN now() ELSE submitted_at END,
             decided_at = CASE WHEN $3 IN ('validate', 'reject', 'return') THEN now() ELSE decided_at END,
             staff_note = CASE WHEN $4::boolean THEN $5 ELSE staff_note END
           WHERE id = $1`,
          [id, to, action, note !== undefined, note ?? null],
        );
        await log(t, id, action, cur.status, to, actor, reason ?? null);
        t.emit('internships.stage.status-changed', 1, {
          stageId: id, studentId: cur.student_id, from: cur.status, to, action, reason: reason ?? null, typeLabel: cur.type_label ?? null,
        });
        return to;
      }, { allYears: true });
      ctx.logger.info('internship status changed', { stageId: id, action, to: result });
      if (action === 'submit' || action === 'validate') await recordCompany(ctx, id, actor);
      return { stage: (await present(ctx, [await mustStage(ctx.db.allYears(), id)]))[0] };
    });

    /** Defence, jury and grade (staff, a type with a defence). */
    reg.onRequest('setDefence', 1, async (payload, ctx) => {
      const id = requireId((payload as { id?: unknown }).id);
      const d = parse(SetStageDefenceSchema, payload);
      const cur = await mustStage(ctx.db.allYears(), id);
      if (!cur.has_defence) throw new Error('this internship type has no defence');
      if (!['submitted', 'validated', 'completed'].includes(cur.status)) throw new Error(`a ${cur.status} internship has no defence`);
      if (d.finalGrade != null && cur.status !== 'validated' && cur.status !== 'completed') throw new Error('the internship must be validated before it is graded');
      const jury = d.juryTeacherIds ? [...new Set(d.juryTeacherIds.map(String))] : undefined;
      await ctx.tx(async (t) => {
        const defence = `to_char(defence_at, 'YYYY-MM-DD') AS date, to_char(defence_at, 'HH24:MI') AS time, defence_room AS room`;
        const before = (await t.query<{ date: string | null; time: string | null; room: string | null }>(
          `SELECT ${defence} FROM internships__stage WHERE id = $1 FOR UPDATE`, [id]))[0];
        const now = (await t.query<{ date: string | null; time: string | null; room: string | null }>(
        `UPDATE internships__stage SET
           defence_at = CASE WHEN $2::boolean THEN $3::timestamp ELSE defence_at END,
           defence_room = CASE WHEN $4::boolean THEN $5 ELSE defence_room END,
           jury_teacher_ids = COALESCE($6::text[], jury_teacher_ids),
           final_grade = CASE WHEN $7::boolean THEN $8::numeric ELSE final_grade END,
           grade_comment = CASE WHEN $9::boolean THEN $10 ELSE grade_comment END,
           updated_at = now()
         WHERE id = $1 RETURNING ${defence}`,
        [id, d.defenceDate !== undefined, d.defenceDate ?? null, d.defenceRoom !== undefined, text(d.defenceRoom),
          jury ?? null, d.finalGrade !== undefined, d.finalGrade ?? null, d.gradeComment !== undefined, text(d.gradeComment)],
        ))[0];
        if (now?.date && (now.date !== before?.date || now.time !== before?.time || now.room !== before?.room)) {
          t.emit('internships.stage.defence-set', 1, { stageId: id, studentId: cur.student_id, ...now });
        }
      }, { allYears: true });
      await log(ctx.db.allYears(), id, 'defence', cur.status, cur.status, actorOf(payload as Record<string, unknown>), null);
      return { stage: (await present(ctx, [await mustStage(ctx.db.allYears(), id)]))[0] };
    });

    // --- journal --------------------------------------------------------------------

    const listJournal = async (q: TenantQuery, stageId: string): Promise<JournalEntryResponse[]> => {
      const entries = await q.query<Record<string, unknown>>(
        `SELECT id::text AS id, stage_id::text AS stage_id, week_start, body, created_at, updated_at
           FROM internships__journal_entry WHERE stage_id = $1 ORDER BY week_start DESC`, [stageId],
      );
      const notes = entries.length ? await q.query<Record<string, unknown>>(
        `SELECT id::text AS id, entry_id::text AS entry_id, author_name, body, created_at
           FROM internships__journal_note WHERE entry_id = ANY($1::bigint[]) ORDER BY id`, [entries.map((e) => e.id)],
      ) : [];
      return entries.map((e) => ({
        id: String(e.id),
        stageId: String(e.stage_id),
        weekStart: day(e.week_start),
        body: String(e.body),
        notes: notes.filter((n) => n.entry_id === e.id).map((n) => ({
          id: String(n.id), authorName: (n.author_name as string | null) ?? null, body: String(n.body), createdAt: iso(n.created_at)!,
        })),
        createdAt: iso(e.created_at)!,
        updatedAt: iso(e.updated_at)!,
      }));
    };

    reg.onRequest('journal.list', 1, async (payload, ctx) => {
      const stageId = requireId((payload as { stageId?: unknown }).stageId, 'stageId');
      return { entries: await listJournal(ctx.db.allYears(), stageId) };
    });

    /** The student writes their journal while the internship is validated (running). */
    const assertJournalOpen = async (ctx: PluginExecutionContext, stageId: string) => {
      const cur = await mustStage(ctx.db.allYears(), stageId);
      if (cur.status !== 'validated') throw new Error('the journal opens once the internship is validated');
      return cur;
    };

    reg.onRequest('journal.create', 1, async (payload, ctx) => {
      const stageId = requireId((payload as { stageId?: unknown }).stageId, 'stageId');
      const d = parse(CreateJournalEntrySchema, payload);
      await assertJournalOpen(ctx, stageId);
      const actor = actorOf(payload as Record<string, unknown>);
      const rows = await ctx.db.allYears().query<{ id: string }>(
        `INSERT INTO internships__journal_entry (stage_id, week_start, body, author_id) VALUES ($1, $2, $3, $4)
         ON CONFLICT (stage_id, week_start) DO NOTHING RETURNING id::text AS id`,
        [stageId, d.weekStart, d.body, actor.id],
      );
      if (!rows[0]) throw new Error('this week already has an entry: edit it');
      return { entries: await listJournal(ctx.db.allYears(), stageId) };
    });

    const entryOf = async (ctx: PluginExecutionContext, payload: Record<string, unknown>) => {
      const stageId = requireId(payload.stageId, 'stageId');
      const entryId = requireId(payload.entryId, 'entryId');
      const rows = await ctx.db.allYears().query<{ id: string }>(
        `SELECT id::text AS id FROM internships__journal_entry WHERE id = $1 AND stage_id = $2`, [entryId, stageId],
      );
      if (!rows[0]) throw new Error('journal entry not found');
      return { stageId, entryId };
    };

    reg.onRequest('journal.update', 1, async (payload, ctx) => {
      const { stageId, entryId } = await entryOf(ctx, payload as Record<string, unknown>);
      const d = parse(UpdateJournalEntrySchema, payload);
      await assertJournalOpen(ctx, stageId);
      try {
        await ctx.db.allYears().query(
          `UPDATE internships__journal_entry SET week_start = COALESCE($2, week_start), body = COALESCE($3, body), updated_at = now() WHERE id = $1`,
          [entryId, d.weekStart ?? null, d.body ?? null],
        );
      } catch (e) {
        if (/unique|duplicate/i.test((e as Error).message)) throw new Error('this week already has an entry');
        throw e;
      }
      return { entries: await listJournal(ctx.db.allYears(), stageId) };
    });

    reg.onRequest('journal.delete', 1, async (payload, ctx) => {
      const { stageId, entryId } = await entryOf(ctx, payload as Record<string, unknown>);
      await assertJournalOpen(ctx, stageId);
      await ctx.db.allYears().query(`DELETE FROM internships__journal_entry WHERE id = $1`, [entryId]);
      return { entries: await listJournal(ctx.db.allYears(), stageId) };
    });

    /** The academic supervisor's (or the office's) comment on an entry. */
    reg.onRequest('journal.note', 1, async (payload, ctx) => {
      const { stageId, entryId } = await entryOf(ctx, payload as Record<string, unknown>);
      const d = parse(CreateJournalNoteSchema, payload);
      const actor = actorOf(payload as Record<string, unknown>);
      const cur = await mustStage(ctx.db.allYears(), stageId);
      await ctx.tx(async (t) => {
        await t.query(
          `INSERT INTO internships__journal_note (entry_id, author_id, author_name, body) VALUES ($1, $2, $3, $4)`,
          [entryId, actor.id, actor.name, d.body],
        );
        t.emit('internships.journal.commented', 1, { stageId, entryId, studentId: cur.student_id, authorName: actor.name });
      }, { allYears: true });
      return { entries: await listJournal(ctx.db.allYears(), stageId) };
    });

    // --- company supervisor link ------------------------------------------------------

    // --- starter documents (office writes; anyone who can open internships may read) --

    const STARTER_MAX = 10 * 1024 * 1024;
    const STARTER_CAP = 40;

    reg.onRequest('starter.list', 1, async (_payload, ctx) => {
      const files = await ctx.db.allYears().query(
        `SELECT id::text AS id, title, filename, mime, size, created_at AS "createdAt"
           FROM internships__starter_file ORDER BY id DESC`,
      );
      return { files };
    });

    reg.onRequest('starter.upload', 1, async (payload, ctx) => {
      const p = payload as { title?: unknown; filename?: unknown; mime?: unknown; base64?: unknown };
      const title = String(p.title ?? '').trim().slice(0, 200);
      const filename = String(p.filename ?? '').trim();
      const mime = String(p.mime ?? '').trim();
      const bytes = Buffer.from(String(p.base64 ?? ''), 'base64');
      if (!title || !filename || !mime || !bytes.length) throw new Error('title, filename, mime and base64 are required');
      if (bytes.length > STARTER_MAX) throw new Error('the file is larger than 10 MB');
      const db = ctx.db.allYears();
      const count = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM internships__starter_file`);
      if ((count[0]?.n ?? 0) >= STARTER_CAP) throw new Error('the school already has the maximum number of documents');
      const actor = actorOf(payload as Record<string, unknown>);
      const rows = await db.query(
        `INSERT INTO internships__starter_file (title, filename, mime, size, data, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id::text AS id, title, filename, mime, size, created_at AS "createdAt"`,
        [title, filename, mime, bytes.length, bytes, actor.id],
      );
      return { file: rows[0] };
    });

    reg.onRequest('starter.get', 1, async (payload, ctx) => {
      const id = requireId((payload as { id?: unknown }).id);
      const rows = await ctx.db.allYears().query<{ filename: string; mime: string; data: Buffer }>(
        `SELECT filename, mime, data FROM internships__starter_file WHERE id = $1`,
        [id],
      );
      if (!rows[0]) throw new Error('document not found');
      return { filename: rows[0].filename, mime: rows[0].mime, base64: Buffer.from(rows[0].data).toString('base64') };
    });

    reg.onRequest('starter.delete', 1, async (payload, ctx) => {
      const id = requireId((payload as { id?: unknown }).id);
      const rows = await ctx.db.allYears().query<{ id: string }>(
        `DELETE FROM internships__starter_file WHERE id = $1 RETURNING id::text AS id`,
        [id],
      );
      if (!rows[0]) throw new Error('document not found');
      return { id: rows[0].id, deleted: true };
    });

    // --- companies directory (office only; the gateway checks) ------------------------

    reg.onRequest('companies.list', 1, async (payload, ctx) => {
      const all = ctx.db.allYears();
      // Internships received before the directory existed (or whose company could not be
      // recorded at the time) are caught up here, a few at a time.
      const pending = await all.query<{ id: string }>(
        `SELECT s.id::text AS id FROM internships__stage s
          WHERE s.status <> 'draft' AND NOT EXISTS (SELECT 1 FROM internships__company_dir_stage l WHERE l.stage_id = s.id)
          ORDER BY s.id LIMIT 25`,
      );
      const actor = actorOf(payload as Record<string, unknown>);
      for (const p of pending) await recordCompany(ctx, p.id, actor);
      const q = text((payload as { q?: unknown }).q);
      const rows = await all.query<CompanyRow>(
        `${COMPANY_SELECT}
          WHERE ($1::text IS NULL OR c.name ILIKE '%' || $1 || '%' OR c.city ILIKE '%' || $1 || '%' OR c.sector ILIKE '%' || $1 || '%'
                 OR c.name_key LIKE '%' || $2 || '%' OR EXISTS (SELECT 1 FROM unnest(c.alias_keys) a WHERE a LIKE '%' || $2 || '%'))
          ORDER BY lower(c.name), c.id LIMIT 2000`,
        [q, q ? companyKey(q) || q.toLowerCase() : ''],
      );
      return { companies: rows.map(toCompany) };
    });

    reg.onRequest('companies.get', 1, async (payload, ctx) => {
      const id = requireId((payload as { id?: unknown }).id);
      const all = ctx.db.allYears();
      const company = toCompany(await mustCompany(all, id));
      const contacts = await all.query<{ id: string; name: string; email: string; phone: string | null; job_title: string | null }>(
        `SELECT id::text AS id, name, email, phone, job_title FROM internships__company_dir_contact WHERE company_id = $1 ORDER BY lower(name), id`,
        [id],
      );
      const links = await all.query<{ stage_id: string; matched_by: StageCompanyMatch }>(
        `SELECT stage_id::text AS stage_id, matched_by FROM internships__company_dir_stage WHERE company_id = $1`,
        [id],
      );
      const how = new Map(links.map((l) => [l.stage_id, l.matched_by]));
      const rows = links.length
        ? await all.query<StageRow>(`${STAGE_SELECT} WHERE s.id = ANY($1::bigint[]) ORDER BY s.start_date DESC, s.id DESC`, [links.map((l) => l.stage_id)])
        : [];
      const detail: StageCompanyDetail = {
        ...company,
        contacts: contacts.map((c): StageCompanyContact => ({ id: c.id, name: c.name, email: c.email, phone: c.phone, jobTitle: c.job_title })),
        stages: (await present(ctx, rows)).map((s) => ({ ...s, companyMatch: how.get(s.id) ?? 'new' })),
      };
      return { company: detail };
    });

    /** The office completes or corrects a company; saving marks it as checked. */
    reg.onRequest('companies.update', 1, async (payload, ctx) => {
      const id = requireId((payload as { id?: unknown }).id);
      const d = parse(UpdateStageCompanySchema, { ...(payload as Record<string, unknown>), id: undefined, actor: undefined });
      await ctx.tx(async (t) => {
        const cur = await mustCompany(t, id, true);
        const key = d.name ? companyKey(d.name) : cur.name_key;
        if (!key) throw new Error('the company name is invalid');
        if (key !== cur.name_key) {
          const clash = await t.query(`SELECT 1 FROM internships__company_dir WHERE name_key = $1 AND id <> $2`, [key, id]);
          if (clash.length) throw new Error('a company with this name already exists: merge the two instead');
        }
        // The previous spelling stays known, so students who use it still land here.
        const aliases = [...new Set([...(cur.alias_keys ?? []), cur.name_key])].filter((k) => k !== key);
        const set = (k: keyof typeof d) => d[k] !== undefined;
        await t.query(
          `UPDATE internships__company_dir SET
             name = COALESCE($2, name), name_key = $3, alias_keys = $4::text[],
             city = CASE WHEN $5::boolean THEN $6 ELSE city END,
             sector = CASE WHEN $7::boolean THEN $8 ELSE sector END,
             address = CASE WHEN $9::boolean THEN $10 ELSE address END,
             website = CASE WHEN $11::boolean THEN $12 ELSE website END,
             phone = CASE WHEN $13::boolean THEN $14 ELSE phone END,
             email = CASE WHEN $15::boolean THEN $16 ELSE email END,
             notes = CASE WHEN $17::boolean THEN $18 ELSE notes END,
             reviewed = true, updated_at = now()
           WHERE id = $1`,
          [id, d.name ?? null, key, aliases,
            set('city'), d.city ?? null, set('sector'), d.sector ?? null, set('address'), d.address ?? null, set('website'), d.website ?? null,
            set('phone'), d.phone ?? null, set('email'), d.email ?? null, set('notes'), d.notes ?? null],
        );
      }, { allYears: true });
      return { company: toCompany(await mustCompany(ctx.db.allYears(), id)) };
    });

    /** Two records of one company: `id` disappears into `intoId`, with its internships, contacts and spellings. */
    reg.onRequest('companies.merge', 1, async (payload, ctx) => {
      const id = requireId((payload as { id?: unknown }).id);
      const intoId = requireId((payload as { intoId?: unknown }).intoId, 'intoId');
      if (id === intoId) throw new Error('choose another company to merge into');
      await ctx.tx(async (t) => {
        // Locked in id order, so two opposite merges cannot wait on each other.
        const [first, second] = BigInt(id) < BigInt(intoId) ? [id, intoId] : [intoId, id];
        await mustCompany(t, first, true);
        await mustCompany(t, second, true);
        const from = await mustCompany(t, id);
        const into = await mustCompany(t, intoId);
        await t.query(`UPDATE internships__company_dir_stage SET company_id = $2, matched_by = 'office' WHERE company_id = $1`, [id, intoId]);
        await t.query(
          `INSERT INTO internships__company_dir_contact (company_id, name, email, phone, job_title)
           SELECT $2, name, email, phone, job_title FROM internships__company_dir_contact WHERE company_id = $1
           ON CONFLICT (company_id, email) DO NOTHING`,
          [id, intoId],
        );
        await t.query(`DELETE FROM internships__company_dir WHERE id = $1`, [id]);
        const aliases = [...new Set([...(into.alias_keys ?? []), from.name_key, ...(from.alias_keys ?? [])])].filter((k) => k !== into.name_key);
        await t.query(
          `UPDATE internships__company_dir SET alias_keys = $2::text[],
             city = COALESCE(city, $3), sector = COALESCE(sector, $4), address = COALESCE(address, $5), website = COALESCE(website, $6),
             phone = COALESCE(phone, $7), email = COALESCE(email, $8), notes = COALESCE(notes, $9), reviewed = true, updated_at = now()
           WHERE id = $1`,
          [intoId, aliases, from.city, from.sector, from.address, from.website, from.phone, from.email, from.notes],
        );
      }, { allYears: true });
      ctx.logger.info('internship companies merged', { from: id, into: intoId });
      return { company: toCompany(await mustCompany(ctx.db.allYears(), intoId)) };
    });

    /**
     * An internship filed under the wrong company (a spelling the AI or a merge took for it) is
     * set apart: it gets a company of its own name, and that spelling stops pointing here.
     */
    reg.onRequest('companies.detach', 1, async (payload, ctx) => {
      const id = requireId((payload as { id?: unknown }).id);
      const stageId = requireId((payload as { stageId?: unknown }).stageId, 'stageId');
      const newId = await ctx.tx(async (t) => {
        const cur = await mustCompany(t, id, true);
        const [s] = await t.query<{ id: string; status: string; company: string; company_city: string | null; supervisor_name: string | null; supervisor_email: string | null; supervisor_phone: string | null; supervisor_job_title: string | null }>(
          `SELECT s.id::text AS id, s.status, s.company, s.company_city, s.supervisor_name, s.supervisor_email, s.supervisor_phone, s.supervisor_job_title
             FROM internships__company_dir_stage l JOIN internships__stage s ON s.id = l.stage_id
            WHERE l.company_id = $1 AND l.stage_id = $2`,
          [id, stageId],
        );
        if (!s) throw new Error('internship not found');
        const key = companyKey(s.company);
        if (!key || key === cur.name_key) throw new Error('this internship names the company exactly: rename the company or edit the internship instead');
        await t.query(`UPDATE internships__company_dir SET alias_keys = array_remove(alias_keys, $2), updated_at = now() WHERE id = $1`, [id, key]);
        const [made] = await t.query<{ id: string }>(
          `INSERT INTO internships__company_dir (name, name_key, city, reviewed) VALUES ($1, $2, $3, true)
           ON CONFLICT (name_key) DO UPDATE SET updated_at = now() RETURNING id::text AS id`,
          [s.company.trim(), key, s.company_city],
        );
        // Every internship written that way follows, not only the one the office clicked.
        const linked = await t.query<{ id: string; company: string }>(
          `SELECT s.id::text AS id, s.company FROM internships__company_dir_stage l JOIN internships__stage s ON s.id = l.stage_id WHERE l.company_id = $1`,
          [id],
        );
        const moving = linked.filter((x) => companyKey(x.company) === key).map((x) => x.id);
        await t.query(
          `UPDATE internships__company_dir_stage SET company_id = $2, matched_by = 'office' WHERE stage_id = ANY($1::bigint[])`,
          [moving, made.id],
        );
        await enrichCompany(t, made.id, s);
        return made.id;
      }, { allYears: true });
      return { company: toCompany(await mustCompany(ctx.db.allYears(), newId)) };
    });

    reg.onRequest('companies.delete', 1, async (payload, ctx) => {
      const id = requireId((payload as { id?: unknown }).id);
      const all = ctx.db.allYears();
      const cur = toCompany(await mustCompany(all, id));
      if (cur.stageCount > 0) throw new Error('this company is named by internships: merge it into another one instead');
      await all.query(`DELETE FROM internships__company_dir WHERE id = $1`, [id]);
      return { ok: true };
    });

    /**
     * A fresh link for the company supervisor (replaces any earlier one). Returns the RAW token
     * once — only its hash is stored — for the gateway to e-mail. Valid until 60 days after the
     * internship ends.
     */
    reg.onRequest('company.link', 1, async (payload, ctx) => {
      const id = requireId((payload as { id?: unknown }).id);
      const cur = await mustStage(ctx.db.allYears(), id);
      if (cur.status !== 'validated' && cur.status !== 'completed') throw new Error('the company link is sent once the internship is validated');
      if (!cur.supervisor_email) throw new Error('missing: the company supervisor');
      const token = randomBytes(32).toString('base64url');
      await ctx.db.allYears().query(
        `UPDATE internships__stage SET company_token_hash = $2,
           company_token_expires_at = (end_date + interval '60 days')::timestamptz,
           company_link_sent_at = now(), updated_at = now()
         WHERE id = $1`,
        [id, hashToken(token)],
      );
      await log(ctx.db.allYears(), id, 'company_link', cur.status, cur.status, actorOf(payload as Record<string, unknown>), null);
      return { token, email: cur.supervisor_email, supervisorName: cur.supervisor_name, studentId: cur.student_id };
    });

    const byToken = async (ctx: PluginExecutionContext, raw: unknown, lockQ?: PluginTransaction): Promise<StageRow> => {
      const token = String(raw ?? '');
      if (token.length < 20) throw new Error('invalid or expired link');
      const q: Queryable = lockQ ?? ctx.db.allYears();
      const rows = await q.query<StageRow>(
        `${STAGE_SELECT} WHERE s.company_token_hash = $1 AND s.company_token_expires_at > now()${lockQ ? ' FOR UPDATE OF s' : ''}`,
        [hashToken(token)],
      );
      if (!rows[0] || !['validated', 'completed'].includes(rows[0].status)) throw new Error('invalid or expired link');
      return rows[0];
    };

    reg.onRequest('company.view', 1, async (payload, ctx) => {
      const r = await byToken(ctx, (payload as { token?: unknown }).token);
      const names = await resolveNames(ctx, [{ ...r, academic_teacher_id: null, jury_teacher_ids: [] }]);
      return {
        view: {
          studentName: names.students.get(String(r.student_id)) ?? null,
          schoolName: null,
          typeLabel: r.type_label ?? null,
          company: r.company,
          subject: r.subject,
          startDate: day(r.start_date),
          endDate: day(r.end_date),
          supervisorName: r.supervisor_name ?? '',
          confirmedAt: iso(r.company_confirmed_at),
          evaluatedAt: iso(r.company_evaluated_at),
          canEvaluate: !r.company_evaluated_at,
        },
      };
    });

    reg.onRequest('company.confirm', 1, async (payload, ctx) => {
      await ctx.tx(async (t) => {
        const r = await byToken(ctx, (payload as { token?: unknown }).token, t);
        if (r.company_confirmed_at) return;
        await t.query(`UPDATE internships__stage SET company_confirmed_at = now(), updated_at = now() WHERE id = $1`, [r.id]);
        await log(t, r.id, 'company_confirmed', r.status, r.status, { id: null, name: r.supervisor_name }, null);
      }, { allYears: true });
      return { ok: true };
    });

    /** The supervisor's evaluation: once only. */
    reg.onRequest('company.evaluate', 1, async (payload, ctx) => {
      const d = parse(CompanyEvaluationSchema, payload);
      await ctx.tx(async (t) => {
        const r = await byToken(ctx, (payload as { token?: unknown }).token, t);
        if (r.company_evaluated_at) throw new Error('the evaluation has already been sent');
        await t.query(
          `UPDATE internships__stage SET company_grade = $2, company_comment = $3, company_evaluated_at = now(),
             company_confirmed_at = COALESCE(company_confirmed_at, now()), updated_at = now() WHERE id = $1`,
          [r.id, d.grade, d.comment],
        );
        await log(t, r.id, 'company_evaluated', r.status, r.status, { id: null, name: r.supervisor_name }, null);
      }, { allYears: true });
      return { ok: true };
    });
  },
};

/** A student edits only a request in their hands; staff edit anything not closed. */
function assertEditable(cur: StageRow, byStudent: boolean): void {
  if (byStudent && !STAGE_STUDENT_EDITABLE.includes(cur.status)) throw new Error(`a ${cur.status} internship can no longer be edited`);
  if (!byStudent && ['completed', 'rejected', 'cancelled'].includes(cur.status)) throw new Error(`a ${cur.status} internship can no longer be edited`);
}

/** The file kinds an internship holds (`internships__stage_file.kind`). */
function fileKind(v: unknown): StageFileKind {
  if (v == null || v === '') return 'agreement';
  if ((STAGE_FILE_KINDS as readonly string[]).includes(String(v))) return v as StageFileKind;
  throw new Error('the file kind is invalid');
}

/** The report and the slides are handed in while the internship runs (the office may still fix them after). */
function assertDeliverableOpen(cur: StageRow, byStudent: boolean): void {
  if (byStudent && cur.status !== 'validated') throw new Error('the final documents are handed in once the internship is validated, until it is completed');
  if (!byStudent && !['validated', 'completed'].includes(cur.status)) throw new Error('the final documents belong to a validated internship');
}

export default internships;
