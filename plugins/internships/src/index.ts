import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  InternshipResponse,
  InternshipStatus,
  CreateInternshipSchema,
  UpdateInternshipSchema,
  EvaluateInternshipSchema,
  AttachInternshipDocumentSchema,
  SignInternshipDocumentSchema,
  InternshipDocumentResponse,
  InternshipDocumentKind,
  CreateLogbookEntrySchema,
  ReviewLogbookEntrySchema,
  LogbookEntryResponse,
  GenerateMagicLinkSchema,
  VerifyExternalTokenSchema,
  CompanyResponse,
  CreateCompanySchema,
  UpdateCompanySchema,
  OfferResponse,
  OfferStatus,
  CreateOfferSchema,
  UpdateOfferSchema,
  ApplicationResponse,
  ApplicationStatus,
  CreateApplicationSchema,
  UpdateApplicationStatusSchema,
  InternshipDashboardResponse,
} from '@eduscola/contracts';
import { createHash, randomBytes } from 'crypto';
import { buildConventionHtml, resolveConventionData } from './services/document-hydrator';

/**
 * Internships — student internships/stages (iteam/Audexy parity).
 */

interface InternshipRow {
  id: string;
  student_id: string;
  supervisor_teacher_id: string | null;
  professional_supervisor_name: string | null;
  professional_supervisor_email: string | null;
  professional_supervisor_phone: string | null;
  supervisors_validated: boolean;
  company: string;
  company_id: string | null;
  offer_id: string | null;
  subject: string;
  description: string | null;
  skills: string | null;
  start_date: string;
  end_date: string;
  compensation: number | null;
  status: InternshipStatus;
  report_submitted: boolean;
  report_filename: string | null;
  report_file_size: number | null;
  report_uploaded_at: string | null;
  evaluation_grade: number | null;
  validated: boolean;
  created_at: string;
  updated_at: string;
}

interface CompanyRow {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  contact_person: string | null;
  sector: string | null;
  created_at: string;
  updated_at: string;
}

interface OfferRow {
  id: string;
  company_id: string;
  company_name: string | null;
  title: string;
  description: string | null;
  duration: string | null;
  location: string | null;
  skills: string | null;
  positions: number;
  deadline: string | null;
  status: OfferStatus;
  created_at: string;
  updated_at: string;
}

interface ApplicationRow {
  id: string;
  student_id: string;
  offer_id: string;
  offer_title: string | null;
  company_name: string | null;
  cv_filename: string | null;
  cv_file_size: number | null;
  motivation: string | null;
  status: ApplicationStatus;
  internship_id: string | null;
  applied_at: string;
  created_at: string;
  updated_at: string;
}

interface InternshipDocRow {
  id: string;
  internship_id: string;
  kind: string;
  filename: string;
  file_size: number;
  signed_by: string | null;
  signed_at: string | null;
  created_at: string;
}

interface LogbookRow {
  id: string;
  internship_id: string;
  week_number: number;
  start_date: string;
  end_date: string;
  tasks_summary: string;
  skills_used: string;
  hours_logged: number;
  status: 'submitted' | 'approved' | 'needs_revision';
  supervisor_feedback: string | null;
  created_at: string;
  updated_at: string;
}

interface ExternalTokenRow {
  id: string;
  internship_id: string;
  token: string;
  email: string;
  purpose: 'convention_sign' | 'logbook_review' | 'final_evaluation';
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

const COLUMNS = `id, student_id, supervisor_teacher_id,
  professional_supervisor_name, professional_supervisor_email, professional_supervisor_phone,
  supervisors_validated, company, company_id::text AS company_id, offer_id::text AS offer_id,
  subject, description, skills,
  start_date::text AS start_date, end_date::text AS end_date,
  compensation::float8 AS compensation, status, report_submitted,
  report_filename, report_file_size::int4 AS report_file_size,
  report_uploaded_at::text AS report_uploaded_at,
  evaluation_grade::float8 AS evaluation_grade, validated, created_at, updated_at`;

function parseSkills(text: string | null): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of (text ?? '').split(/[,;\n]+/)) {
    const skill = part.trim();
    if (skill && !seen.has(skill.toLowerCase())) { seen.add(skill.toLowerCase()); out.push(skill); }
  }
  return out;
}
function formatSkills(skills: string[] | null | undefined): string | null {
  const list = parseSkills((skills ?? []).join(','));
  return list.length ? list.join(', ') : null;
}

const COMPANY_COLUMNS = `id, name, address, phone, email, website, contact_person, sector, created_at, updated_at`;
const OFFER_COLUMNS = `o.id, o.company_id::text AS company_id, c.name AS company_name, o.title, o.description,
  o.duration, o.location, o.skills, o.positions, o.deadline::text AS deadline, o.status,
  o.created_at, o.updated_at`;
const OFFER_FROM = `internships__offer o JOIN internships__company c ON c.id = o.company_id`;
const APPLICATION_COLUMNS = `a.id, a.student_id, a.offer_id::text AS offer_id, o.title AS offer_title,
  c.name AS company_name, a.cv_filename, a.cv_file_size::int4 AS cv_file_size, a.motivation, a.status,
  a.internship_id::text AS internship_id, a.applied_at::text AS applied_at, a.created_at, a.updated_at`;
const APPLICATION_FROM = `internships__application a
  JOIN internships__offer o ON o.id = a.offer_id
  JOIN internships__company c ON c.id = o.company_id`;
const LOGBOOK_COLUMNS = `id, internship_id::text AS internship_id, week_number::int4 AS week_number,
  start_date::text AS start_date, end_date::text AS end_date, tasks_summary, skills_used,
  hours_logged::float8 AS hours_logged, status, supervisor_feedback, created_at, updated_at`;

function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

const internships: PluginModule = {
  manifest: {
    id: 'internships',
    name: 'Internships',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'internships' },
    publishes: [
      { type: 'internships.internship.created', version: 1 },
      { type: 'internships.internship.updated', version: 1 },
      { type: 'internships.internship.deleted', version: 1 },
      { type: 'internships.internship.evaluated', version: 1 },
      { type: 'internships.report.submitted', version: 1 },
      { type: 'internships.document.attached', version: 1 },
      { type: 'internships.company.created', version: 1 },
      { type: 'internships.offer.created', version: 1 },
      { type: 'internships.application.created', version: 1 },
      { type: 'internships.application.status-changed', version: 1 },
      { type: 'internships.application.accepted', version: 1 },
      { type: 'internships.supervisors.validated', version: 1 },
      { type: 'internships.magic-link.created', version: 1 },
    ],
    subscribes: [],
    rpc: [
      { operation: 'create', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'getByStudent', version: 1 },
      { operation: 'getByTeacher', version: 1 },
      { operation: 'submitReport', version: 1 },
      { operation: 'evaluate', version: 1 },
      { operation: 'getStats', version: 1 },
      { operation: 'attachDocument', version: 1 },
      { operation: 'listDocuments', version: 1 },
      { operation: 'getDocumentFile', version: 1 },
      { operation: 'getDocumentInternship', version: 1 },
      { operation: 'deleteDocument', version: 1 },
      { operation: 'signDocument', version: 1 },
      { operation: 'uploadReport', version: 1 },
      { operation: 'getReportFile', version: 1 },
      { operation: 'validateSupervisors', version: 1 },
      { operation: 'listCompanies', version: 1 },
      { operation: 'createCompany', version: 1 },
      { operation: 'updateCompany', version: 1 },
      { operation: 'deleteCompany', version: 1 },
      { operation: 'getCompanyById', version: 1 },
      { operation: 'listOffers', version: 1 },
      { operation: 'createOffer', version: 1 },
      { operation: 'updateOffer', version: 1 },
      { operation: 'deleteOffer', version: 1 },
      { operation: 'getOfferById', version: 1 },
      { operation: 'listApplications', version: 1 },
      { operation: 'createApplication', version: 1 },
      { operation: 'updateApplicationStatus', version: 1 },
      { operation: 'getApplicationById', version: 1 },
      { operation: 'getApplicationsByStudent', version: 1 },
      { operation: 'getDashboardStats', version: 1 },
      { operation: 'logbook.createEntry', version: 1 },
      { operation: 'logbook.listEntries', version: 1 },
      { operation: 'logbook.reviewEntry', version: 1 },
      { operation: 'tokens.generateMagicLink', version: 1 },
      { operation: 'tokens.verifyAndExecute', version: 1 },
      { operation: 'documents.hydrateConvention', version: 1 },
    ],
    entitlement: 'internships',
    migrations: [
      {
        id: '0001_internship',
        up: `
          CREATE TABLE IF NOT EXISTS internships__internship (
            id                    BIGSERIAL PRIMARY KEY,
            student_id            TEXT NOT NULL,
            supervisor_teacher_id TEXT,
            company               TEXT NOT NULL,
            subject               TEXT NOT NULL,
            description           TEXT,
            start_date            DATE NOT NULL,
            end_date              DATE NOT NULL,
            compensation          NUMERIC,
            status                TEXT NOT NULL DEFAULT 'planned',
            report_submitted      BOOLEAN NOT NULL DEFAULT false,
            evaluation_grade      NUMERIC,
            validated             BOOLEAN NOT NULL DEFAULT false,
            created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
          );`,
        down: 'DROP TABLE IF EXISTS internships__internship;',
      },
      {
        id: '0002_documents',
        up: `
          CREATE TABLE IF NOT EXISTS internships__document (
            id            BIGSERIAL PRIMARY KEY,
            internship_id BIGINT NOT NULL,
            kind          TEXT NOT NULL,
            filename      TEXT NOT NULL,
            file_size     INTEGER NOT NULL,
            payload       BYTEA NOT NULL,
            signed_by     TEXT,
            signed_at     TIMESTAMPTZ,
            created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
          );`,
        down: 'DROP TABLE IF EXISTS internships__document;',
      },
      {
        id: '0003_report_file',
        up: `
          ALTER TABLE internships__internship
            ADD COLUMN IF NOT EXISTS report_filename    TEXT,
            ADD COLUMN IF NOT EXISTS report_file_size   INTEGER,
            ADD COLUMN IF NOT EXISTS report_payload     BYTEA,
            ADD COLUMN IF NOT EXISTS report_uploaded_at TIMESTAMPTZ;`,
        down: `
          ALTER TABLE internships__internship
            DROP COLUMN IF EXISTS report_filename,
            DROP COLUMN IF EXISTS report_file_size,
            DROP COLUMN IF EXISTS report_payload,
            DROP COLUMN IF EXISTS report_uploaded_at;`,
      },
      {
        id: '0004_companies',
        up: `
          CREATE TABLE IF NOT EXISTS internships__company (
            id             BIGSERIAL PRIMARY KEY,
            name           TEXT NOT NULL,
            address        TEXT,
            phone          TEXT,
            email          TEXT,
            website        TEXT,
            contact_person TEXT,
            sector         TEXT,
            deleted_at     TIMESTAMPTZ,
            created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
          );`,
        down: 'DROP TABLE IF EXISTS internships__company;',
      },
      {
        id: '0005_offers',
        up: `
          CREATE TABLE IF NOT EXISTS internships__offer (
            id           BIGSERIAL PRIMARY KEY,
            company_id   BIGINT NOT NULL REFERENCES internships__company(id) ON DELETE CASCADE,
            title        TEXT NOT NULL,
            description  TEXT,
            duration     TEXT,
            location     TEXT,
            skills       TEXT,
            positions    INTEGER NOT NULL DEFAULT 1,
            deadline     DATE,
            status       TEXT NOT NULL DEFAULT 'draft',
            deleted_at   TIMESTAMPTZ,
            created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_internships__offer_company ON internships__offer (company_id);`,
        down: 'DROP TABLE IF EXISTS internships__offer;',
      },
      {
        id: '0006_internship_links',
        up: `
          ALTER TABLE internships__internship
            ADD COLUMN IF NOT EXISTS professional_supervisor_name  TEXT,
            ADD COLUMN IF NOT EXISTS professional_supervisor_email TEXT,
            ADD COLUMN IF NOT EXISTS professional_supervisor_phone TEXT,
            ADD COLUMN IF NOT EXISTS supervisors_validated BOOLEAN NOT NULL DEFAULT false,
            ADD COLUMN IF NOT EXISTS company_id BIGINT REFERENCES internships__company(id),
            ADD COLUMN IF NOT EXISTS offer_id BIGINT REFERENCES internships__offer(id);`,
        down: `
          ALTER TABLE internships__internship
            DROP COLUMN IF EXISTS professional_supervisor_name,
            DROP COLUMN IF EXISTS professional_supervisor_email,
            DROP COLUMN IF EXISTS professional_supervisor_phone,
            DROP COLUMN IF EXISTS supervisors_validated,
            DROP COLUMN IF EXISTS company_id,
            DROP COLUMN IF EXISTS offer_id;`,
      },
      {
        id: '0007_applications',
        up: `
          CREATE TABLE IF NOT EXISTS internships__application (
            id            BIGSERIAL PRIMARY KEY,
            student_id    TEXT NOT NULL,
            offer_id      BIGINT NOT NULL REFERENCES internships__offer(id) ON DELETE CASCADE,
            cv_filename   TEXT,
            cv_file_size  INTEGER,
            cv_payload    BYTEA,
            motivation    TEXT,
            status        TEXT NOT NULL DEFAULT 'submitted',
            internship_id BIGINT REFERENCES internships__internship(id),
            applied_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
            created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (student_id, offer_id)
          );`,
        down: 'DROP TABLE IF EXISTS internships__application;',
      },
      {
        id: '0008_application_internship_fk_set_null',
        up: `
          ALTER TABLE internships__application DROP CONSTRAINT IF EXISTS internships__application_internship_id_fkey;
          ALTER TABLE internships__application ADD CONSTRAINT internships__application_internship_id_fkey
            FOREIGN KEY (internship_id) REFERENCES internships__internship(id) ON DELETE SET NULL;`,
        down: `
          ALTER TABLE internships__application DROP CONSTRAINT IF EXISTS internships__application_internship_id_fkey;
          ALTER TABLE internships__application ADD CONSTRAINT internships__application_internship_id_fkey
            FOREIGN KEY (internship_id) REFERENCES internships__internship(id);`,
      },
      {
        id: '0009_internship_details',
        up: `
          ALTER TABLE internships__internship
            ADD COLUMN IF NOT EXISTS company_contact_position VARCHAR,
            ADD COLUMN IF NOT EXISTS duration_weeks INTEGER,
            ADD COLUMN IF NOT EXISTS objectives VARCHAR,
            ADD COLUMN IF NOT EXISTS tasks VARCHAR,
            ADD COLUMN IF NOT EXISTS supervisor_comments VARCHAR,
            ADD COLUMN IF NOT EXISTS company_evaluation VARCHAR,
            ADD COLUMN IF NOT EXISTS skills VARCHAR,
            ADD COLUMN IF NOT EXISTS convention_document VARCHAR,
            ADD COLUMN IF NOT EXISTS report_document VARCHAR,
            ADD COLUMN IF NOT EXISTS evaluation_document VARCHAR,
            ADD COLUMN IF NOT EXISTS attendance_sheet VARCHAR,
            ADD COLUMN IF NOT EXISTS notes VARCHAR,
            ADD COLUMN IF NOT EXISTS is_remote BOOLEAN NOT NULL DEFAULT false,
            ADD COLUMN IF NOT EXISTS is_paid BOOLEAN NOT NULL DEFAULT false,
            ADD COLUMN IF NOT EXISTS salary NUMERIC(12, 2);`,
        down: `
          ALTER TABLE internships__internship
            DROP COLUMN IF EXISTS company_contact_position,
            DROP COLUMN IF EXISTS duration_weeks,
            DROP COLUMN IF EXISTS objectives,
            DROP COLUMN IF EXISTS tasks,
            DROP COLUMN IF EXISTS supervisor_comments,
            DROP COLUMN IF EXISTS company_evaluation,
            DROP COLUMN IF EXISTS skills,
            DROP COLUMN IF EXISTS convention_document,
            DROP COLUMN IF EXISTS report_document,
            DROP COLUMN IF EXISTS evaluation_document,
            DROP COLUMN IF EXISTS attendance_sheet,
            DROP COLUMN IF EXISTS notes,
            DROP COLUMN IF EXISTS is_remote,
            DROP COLUMN IF EXISTS is_paid,
            DROP COLUMN IF EXISTS salary;`,
      },
      {
        id: '0010_logbook_and_external_tokens',
        up: `
          CREATE TABLE IF NOT EXISTS internships__logbook_entry (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            internship_id BIGINT NOT NULL REFERENCES internships__internship(id) ON DELETE CASCADE,
            week_number INTEGER NOT NULL,
            start_date DATE NOT NULL,
            end_date DATE NOT NULL,
            tasks_summary TEXT NOT NULL,
            skills_used TEXT NOT NULL,
            hours_logged NUMERIC(10,2) NOT NULL,
            status TEXT NOT NULL DEFAULT 'submitted',
            supervisor_feedback TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_internships__logbook_entry_internship
            ON internships__logbook_entry (internship_id, week_number);
          CREATE TABLE IF NOT EXISTS internships__external_token (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            internship_id BIGINT NOT NULL REFERENCES internships__internship(id) ON DELETE CASCADE,
            token TEXT NOT NULL UNIQUE,
            email TEXT NOT NULL,
            purpose TEXT NOT NULL,
            expires_at TIMESTAMPTZ NOT NULL,
            used_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_internships__external_token_internship
            ON internships__external_token (internship_id);`,
        down: `
          DROP TABLE IF EXISTS internships__external_token;
          DROP TABLE IF EXISTS internships__logbook_entry;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const parseId = (v: unknown): string | null => {
      const s = String(v ?? '').trim();
      return /^\d+$/.test(s) ? s : null;
    };
    const parseUuid = (v: unknown): string | null => {
      const s = String(v ?? '').trim();
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s) ? s : null;
    };

    const fetchRow = async (ctx: PluginExecutionContext, id: string): Promise<InternshipRow | null> => {
      const safe = parseId(id);
      if (!safe) return null;
      return (await ctx.db.query<InternshipRow>(`SELECT ${COLUMNS} FROM internships__internship WHERE id = $1`, [safe]))[0] ?? null;
    };

    const resolve = async (ctx: PluginExecutionContext, rows: InternshipRow[]): Promise<InternshipResponse[]> => {
      const studentsById = new Map<string, { name?: string }>();
      if (rows.length) {
        const sres = await ctx.request('students', 'getBasics', 1, { ids: rows.map((r) => r.student_id) });
        if (sres.ok) {
          for (const s of ((sres.payload as { students?: Array<{ id: string; name: string }> }).students ?? [])) {
            studentsById.set(String(s.id), s);
          }
        }
      }
      const teacherIds = [...new Set(rows.map((r) => r.supervisor_teacher_id).filter(Boolean))] as string[];
      const teachersById = new Map<string, { name?: string }>();
      for (const tid of teacherIds) {
        const tres = await ctx.request('teachers', 'getById', 1, { id: tid });
        if (tres.ok && (tres.payload as { teacher?: { name?: string } }).teacher) {
          teachersById.set(tid, (tres.payload as { teacher: { name?: string } }).teacher);
        }
      }
      return rows.map((r) => ({
        id: r.id,
        studentId: r.student_id,
        studentName: studentsById.get(String(r.student_id))?.name ?? null,
        supervisorTeacherId: r.supervisor_teacher_id,
        supervisorTeacherName: r.supervisor_teacher_id ? (teachersById.get(r.supervisor_teacher_id)?.name ?? null) : null,
        professionalSupervisorName: r.professional_supervisor_name,
        professionalSupervisorEmail: r.professional_supervisor_email,
        professionalSupervisorPhone: r.professional_supervisor_phone,
        supervisorsValidated: r.supervisors_validated,
        company: r.company,
        companyId: r.company_id,
        offerId: r.offer_id,
        subject: r.subject,
        description: r.description,
        skills: parseSkills(r.skills),
        startDate: r.start_date,
        endDate: r.end_date,
        compensation: r.compensation,
        status: r.status,
        reportSubmitted: r.report_submitted,
        reportFilename: r.report_filename,
        reportFileSize: r.report_file_size,
        reportUploadedAt: r.report_uploaded_at,
        evaluationGrade: r.evaluation_grade,
        validated: r.validated,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    };
    const resolveOne = async (ctx: PluginExecutionContext, row: InternshipRow) => (await resolve(ctx, [row]))[0];

    const assertStudent = async (ctx: PluginExecutionContext, studentId: string): Promise<void> => {
      const res = await ctx.request('students', 'getBasics', 1, { ids: [studentId] });
      const found =
        res.ok && ((res.payload as { students?: Array<{ id: string }> }).students ?? []).some((s) => String(s.id) === String(studentId));
      if (!found) throw new Error('student not found');
    };
    const assertTeacher = async (ctx: PluginExecutionContext, teacherId: string): Promise<void> => {
      const res = await ctx.request('teachers', 'getById', 1, { id: teacherId });
      if (!res.ok || !(res.payload as { teacher?: unknown }).teacher) throw new Error('teacher not found');
    };

    const mapLogbook = (r: LogbookRow): LogbookEntryResponse => ({
      id: r.id,
      internshipId: r.internship_id,
      weekNumber: r.week_number,
      startDate: r.start_date,
      endDate: r.end_date,
      tasksSummary: r.tasks_summary,
      skillsUsed: r.skills_used,
      hoursLogged: r.hours_logged,
      status: r.status,
      supervisorFeedback: r.supervisor_feedback,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    });

    // --- existing internship CRUD / docs / report / stats / companies / offers / applications / dashboard ---
    // (handlers below are preserved and extended)

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateInternshipSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId, company, subject, startDate and endDate are required');
      const p = parsed.data;
      if (p.endDate < p.startDate) throw new Error('endDate must be on or after startDate');
      await assertStudent(ctx, p.studentId);
      if (p.supervisorTeacherId) await assertTeacher(ctx, p.supervisorTeacherId);
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO internships__internship
             (student_id, supervisor_teacher_id, professional_supervisor_name, professional_supervisor_email,
              professional_supervisor_phone, company, company_id, subject, description, start_date, end_date, compensation, status, skills)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::date,$11::date,$12,$13,$14)
           RETURNING id`,
          [
            p.studentId, p.supervisorTeacherId ?? null, p.professionalSupervisorName?.trim() ?? null,
            p.professionalSupervisorEmail?.trim() ?? null, p.professionalSupervisorPhone?.trim() ?? null,
            p.company.trim(), p.companyId ?? null, p.subject.trim(), p.description?.trim() ?? null,
            p.startDate, p.endDate, p.compensation ?? null, p.status, formatSkills(p.skills),
          ],
        );
        t.emit('internships.internship.created', 1, { id: rows[0].id, studentId: p.studentId });
        return rows[0].id;
      });
      ctx.logger.info('internship created', { id });
      return { internship: await resolveOne(ctx, (await fetchRow(ctx, id))!) };
    });

    reg.onRequest('list', 1, async (payload, ctx) => {
      const status = (payload as { status?: unknown }).status;
      const params: unknown[] = [];
      let where = '';
      if (typeof status === 'string' && status.trim()) { params.push(status.trim()); where = 'WHERE status = $1'; }
      const rows = await ctx.db.query<InternshipRow>(`SELECT ${COLUMNS} FROM internships__internship ${where} ORDER BY id DESC`, params);
      return { internships: await resolve(ctx, rows) };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchRow(ctx, id);
      if (!row) throw new Error('internship not found');
      return { internship: await resolveOne(ctx, row) };
    });

    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateInternshipSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      if (p.supervisorTeacherId) await assertTeacher(ctx, p.supervisorTeacherId);
      await ctx.tx(async (t) => {
        const current = await t.query<{ start_date: string; end_date: string }>(
          'SELECT start_date::text AS start_date, end_date::text AS end_date FROM internships__internship WHERE id = $1',
          [id],
        );
        if (!current[0]) throw new Error('internship not found');
        const effStart = p.startDate ?? current[0].start_date;
        const effEnd = p.endDate ?? current[0].end_date;
        if (effEnd < effStart) throw new Error('endDate must be on or after startDate');
        const rows = await t.query<{ id: string }>(
          `UPDATE internships__internship
              SET supervisor_teacher_id = CASE WHEN $2::boolean THEN $3 ELSE supervisor_teacher_id END,
                  professional_supervisor_name  = CASE WHEN $13::boolean THEN $14 ELSE professional_supervisor_name END,
                  professional_supervisor_email = CASE WHEN $15::boolean THEN $16 ELSE professional_supervisor_email END,
                  professional_supervisor_phone = CASE WHEN $17::boolean THEN $18 ELSE professional_supervisor_phone END,
                  company      = COALESCE($4, company),
                  subject      = COALESCE($5, subject),
                  description  = CASE WHEN $6::boolean THEN $7 ELSE description END,
                  start_date   = COALESCE($8::date, start_date),
                  end_date     = COALESCE($9::date, end_date),
                  compensation = CASE WHEN $10::boolean THEN $11::numeric ELSE compensation END,
                  status       = COALESCE($12, status),
                  skills       = CASE WHEN $19::boolean THEN $20 ELSE skills END,
                  updated_at   = now()
            WHERE id = $1 RETURNING id`,
          [
            id,
            p.supervisorTeacherId !== undefined, p.supervisorTeacherId ?? null,
            p.company?.trim() ?? null, p.subject?.trim() ?? null,
            p.description !== undefined, p.description?.trim() ?? null,
            p.startDate ?? null, p.endDate ?? null,
            p.compensation !== undefined, p.compensation ?? null,
            p.status ?? null,
            p.professionalSupervisorName !== undefined, p.professionalSupervisorName?.trim() ?? null,
            p.professionalSupervisorEmail !== undefined, p.professionalSupervisorEmail?.trim() ?? null,
            p.professionalSupervisorPhone !== undefined, p.professionalSupervisorPhone?.trim() ?? null,
            p.skills !== undefined, formatSkills(p.skills),
          ],
        );
        if (!rows[0]) throw new Error('internship not found');
        t.emit('internships.internship.updated', 1, { id });
      });
      ctx.logger.info('internship updated', { id });
      return { internship: await resolveOne(ctx, (await fetchRow(ctx, id))!) };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM internships__internship WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('internship not found');
        t.emit('internships.internship.deleted', 1, { id });
      });
      ctx.logger.info('internship deleted', { id });
      return { id, deleted: true };
    });

    reg.onRequest('getByStudent', 1, async (payload, ctx) => {
      const studentId = String((payload as { studentId?: unknown }).studentId ?? '').trim();
      if (!studentId) throw new Error('studentId is required');
      const rows = await ctx.db.query<InternshipRow>(`SELECT ${COLUMNS} FROM internships__internship WHERE student_id = $1 ORDER BY id DESC`, [studentId]);
      return { internships: await resolve(ctx, rows) };
    });

    reg.onRequest('getByTeacher', 1, async (payload, ctx) => {
      const teacherId = String((payload as { teacherId?: unknown }).teacherId ?? '').trim();
      if (!teacherId) throw new Error('teacherId is required');
      const rows = await ctx.db.query<InternshipRow>(`SELECT ${COLUMNS} FROM internships__internship WHERE supervisor_teacher_id = $1 ORDER BY id DESC`, [teacherId]);
      return { internships: await resolve(ctx, rows) };
    });

    reg.onRequest('submitReport', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(`UPDATE internships__internship SET report_submitted = true, updated_at = now() WHERE id = $1 RETURNING id`, [id]);
        if (!rows[0]) throw new Error('internship not found');
        t.emit('internships.report.submitted', 1, { id });
      });
      ctx.logger.info('internship report submitted', { id });
      return { internship: await resolveOne(ctx, (await fetchRow(ctx, id))!) };
    });

    reg.onRequest('evaluate', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = EvaluateInternshipSchema.safeParse(payload);
      if (!parsed.success) throw new Error('evaluationGrade between 0 and 20 is required');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE internships__internship
              SET evaluation_grade = $2, validated = $3, status = 'completed', updated_at = now()
            WHERE id = $1 RETURNING id`,
          [id, p.evaluationGrade, p.validated],
        );
        if (!rows[0]) throw new Error('internship not found');
        t.emit('internships.internship.evaluated', 1, { id, evaluationGrade: p.evaluationGrade, validated: p.validated });
      });
      ctx.logger.info('internship evaluated', { id });
      return { internship: await resolveOne(ctx, (await fetchRow(ctx, id))!) };
    });

    reg.onRequest('getStats', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<{ total: number; planned: number; in_progress: number; completed: number; cancelled: number; validated: number }>(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE status = 'planned')::int     AS planned,
                count(*) FILTER (WHERE status = 'in-progress')::int AS in_progress,
                count(*) FILTER (WHERE status = 'completed')::int   AS completed,
                count(*) FILTER (WHERE status = 'cancelled')::int   AS cancelled,
                count(*) FILTER (WHERE validated)::int              AS validated
           FROM internships__internship`,
      );
      const r = rows[0];
      return { stats: { total: r?.total ?? 0, byStatus: { planned: r?.planned ?? 0, inProgress: r?.in_progress ?? 0, completed: r?.completed ?? 0, cancelled: r?.cancelled ?? 0 }, validated: r?.validated ?? 0 } };
    });

    // --- documents ---
    const DOC_COLUMNS = `id, internship_id, kind, filename, file_size, signed_by, signed_at::text AS signed_at, created_at`;
    const fetchDoc = async (ctx: PluginExecutionContext, id: string): Promise<InternshipDocRow | null> => {
      const safe = parseId(id);
      if (!safe) return null;
      return (await ctx.db.query<InternshipDocRow>(`SELECT ${DOC_COLUMNS} FROM internships__document WHERE id = $1`, [safe]))[0] ?? null;
    };
    const mapDoc = (r: InternshipDocRow): InternshipDocumentResponse => ({
      id: r.id, internshipId: r.internship_id, kind: r.kind as InternshipDocumentKind, filename: r.filename,
      fileSize: r.file_size, signedBy: r.signed_by, signedAt: r.signed_at, createdAt: r.created_at,
    });

    reg.onRequest('attachDocument', 1, async (payload, ctx) => {
      const parsed = AttachInternshipDocumentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('internshipId, kind, filename and a base64 payload are required');
      const p = parsed.data;
      if (!(await fetchRow(ctx, p.internshipId))) throw new Error('internship not found');
      const bytes = Buffer.from(p.base64, 'base64');
      if (bytes.length > 5 * 1024 * 1024) throw new Error('file is too large (max 5 MB)');
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO internships__document (internship_id, kind, filename, file_size, payload) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [p.internshipId, p.kind, p.filename, bytes.length, bytes],
        );
        t.emit('internships.document.attached', 1, { id: rows[0].id, internshipId: p.internshipId, kind: p.kind });
        return rows[0].id;
      });
      ctx.logger.info('internship document attached', { id, internshipId: p.internshipId, kind: p.kind, size: bytes.length });
      return { document: mapDoc((await fetchDoc(ctx, id))!) };
    });

    reg.onRequest('listDocuments', 1, async (payload, ctx) => {
      const internshipId = parseId((payload ?? {}).internshipId);
      if (!internshipId) return { documents: [] };
      const rows = await ctx.db.query<InternshipDocRow>(`SELECT ${DOC_COLUMNS} FROM internships__document WHERE internship_id = $1 ORDER BY created_at ASC`, [internshipId]);
      return { documents: rows.map(mapDoc) };
    });

    reg.onRequest('getDocumentFile', 1, async (payload, ctx) => {
      const id = parseId((payload ?? {}).id);
      if (!id) return { file: null, mime: 'application/octet-stream' };
      const row = await ctx.db.query<{ payload: Buffer }>(`SELECT payload FROM internships__document WHERE id = $1`, [id]);
      return { file: row[0]?.payload ? row[0].payload.toString('base64') : null, mime: 'application/octet-stream' };
    });

    reg.onRequest('getDocumentInternship', 1, async (payload, ctx) => {
      const id = parseId((payload ?? {}).id);
      if (!id) return { internshipId: null };
      const row = await ctx.db.query<{ internship_id: string }>(`SELECT internship_id FROM internships__document WHERE id = $1`, [id]);
      return { internshipId: row[0]?.internship_id ?? null };
    });

    reg.onRequest('deleteDocument', 1, async (payload, ctx) => {
      const id = parseId((payload ?? {}).id);
      if (!id) throw new Error('document not found');
      await ctx.db.query(`DELETE FROM internships__document WHERE id = $1`, [id]);
      return { ok: true };
    });

    reg.onRequest('signDocument', 1, async (payload, ctx) => {
      const parsed = SignInternshipDocumentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('id and signedBy are required');
      const p = parsed.data;
      const doc = await fetchDoc(ctx, p.id);
      if (!doc) throw new Error('internship document not found');
      if (doc.signed_by) throw new Error('document already signed');
      await ctx.db.query(`UPDATE internships__document SET signed_by = $2, signed_at = now(), updated_at = now() WHERE id = $1`, [p.id, p.signedBy]);
      ctx.logger.info('internship document signed', { id: p.id, signedBy: p.signedBy });
      return { document: mapDoc((await fetchDoc(ctx, p.id))!) };
    });

    reg.onRequest('uploadReport', 1, async (payload, ctx) => {
      const id = parseId((payload ?? {}).id);
      if (!id) throw new Error('id is required');
      const filename = String((payload as { filename?: unknown }).filename ?? '').trim();
      const base64 = String((payload as { base64?: unknown }).base64 ?? '').trim();
      if (!filename || !base64) throw new Error('filename and a base64 payload are required');
      if (filename.length > 200) throw new Error('filename is too long');
      const bytes = Buffer.from(base64, 'base64');
      if (bytes.length > 10 * 1024 * 1024) throw new Error('file is too large (max 10 MB)');
      const internship = await fetchRow(ctx, id);
      if (!internship) throw new Error('internship not found');
      if (internship.status === 'cancelled') throw new Error('cannot upload a report for a cancelled internship');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE internships__internship
              SET report_filename = $2, report_file_size = $3, report_payload = $4, report_uploaded_at = now(),
                  report_submitted = true, updated_at = now()
            WHERE id = $1 RETURNING id`,
          [id, filename, bytes.length, bytes],
        );
        if (!rows[0]) throw new Error('internship not found');
        t.emit('internships.report.submitted', 1, { id, filename, size: bytes.length });
      });
      ctx.logger.info('internship report uploaded', { id, filename, size: bytes.length });
      return { internship: await resolveOne(ctx, (await fetchRow(ctx, id))!) };
    });

    reg.onRequest('getReportFile', 1, async (payload, ctx) => {
      const id = parseId((payload ?? {}).id);
      if (!id) return { file: null, filename: null, mime: 'application/pdf' };
      const row = await ctx.db.query<{ payload: Buffer | null; filename: string | null }>(
        `SELECT report_payload AS payload, report_filename AS filename FROM internships__internship WHERE id = $1`,
        [id],
      );
      return { file: row[0]?.payload ? row[0].payload.toString('base64') : null, filename: row[0]?.filename ?? null, mime: 'application/octet-stream' };
    });

    reg.onRequest('validateSupervisors', 1, async (payload, ctx) => {
      const id = parseId((payload as { id?: unknown }).id);
      if (!id) throw new Error('id is required');
      const row = await fetchRow(ctx, id);
      if (!row) throw new Error('internship not found');
      if (!row.supervisor_teacher_id || !row.professional_supervisor_name) {
        throw new Error('both an academic and a professional supervisor must be assigned before validating');
      }
      await ctx.tx(async (t) => {
        await t.query(`UPDATE internships__internship SET supervisors_validated = true, updated_at = now() WHERE id = $1`, [id]);
        t.emit('internships.supervisors.validated', 1, { id });
      });
      ctx.logger.info('internship supervisors validated', { id });
      return { internship: await resolveOne(ctx, (await fetchRow(ctx, id))!) };
    });

    // --- logbook ---
    reg.onRequest('logbook.createEntry', 1, async (payload, ctx) => {
      const parsed = CreateLogbookEntrySchema.safeParse(payload);
      if (!parsed.success) throw new Error('invalid logbook entry');
      const p = parsed.data;
      const internship = await fetchRow(ctx, p.internshipId);
      if (!internship) throw new Error('internship not found');
      if (String(internship.student_id) !== String(p.studentId)) throw new Error('student does not own this internship');
      if (p.endDate < p.startDate) throw new Error('endDate must be on or after startDate');
      const rows = await ctx.db.query<LogbookRow>(
        `INSERT INTO internships__logbook_entry
           (internship_id, week_number, start_date, end_date, tasks_summary, skills_used, hours_logged, status)
         VALUES ($1,$2,$3::date,$4::date,$5,$6,$7,'submitted')
         RETURNING ${LOGBOOK_COLUMNS}`,
        [p.internshipId, p.weekNumber, p.startDate, p.endDate, p.tasksSummary, p.skillsUsed, p.hoursLogged],
      );
      ctx.logger.info('logbook entry created', { internshipId: p.internshipId, weekNumber: p.weekNumber });
      return { entry: mapLogbook(rows[0]) };
    });

    reg.onRequest('logbook.listEntries', 1, async (payload, ctx) => {
      const internshipId = parseId((payload as { internshipId?: unknown })?.internshipId);
      if (!internshipId) return { entries: [] };
      const rows = await ctx.db.query<LogbookRow>(
        `SELECT ${LOGBOOK_COLUMNS} FROM internships__logbook_entry WHERE internship_id = $1 ORDER BY week_number ASC, created_at ASC`,
        [internshipId],
      );
      return { entries: rows.map(mapLogbook) };
    });

    reg.onRequest('logbook.reviewEntry', 1, async (payload, ctx) => {
      const parsed = ReviewLogbookEntrySchema.safeParse(payload);
      if (!parsed.success) throw new Error('entryId and status are required');
      const p = parsed.data;
      const entryId = parseUuid(p.entryId);
      if (!entryId) throw new Error('logbook entry not found');
      const rows = await ctx.db.query<LogbookRow>(
        `UPDATE internships__logbook_entry
            SET status = $2, supervisor_feedback = $3, updated_at = now()
          WHERE id = $1::uuid
          RETURNING ${LOGBOOK_COLUMNS}`,
        [entryId, p.status, p.supervisorFeedback?.trim() || null],
      );
      if (!rows[0]) throw new Error('logbook entry not found');
      ctx.logger.info('logbook entry reviewed', { id: entryId, status: p.status });
      return { entry: mapLogbook(rows[0]) };
    });

    // --- magic links ---
    reg.onRequest('tokens.generateMagicLink', 1, async (payload, ctx) => {
      const parsed = GenerateMagicLinkSchema.safeParse(payload);
      if (!parsed.success) throw new Error('internshipId, email and purpose are required');
      const p = parsed.data;
      const internship = await fetchRow(ctx, p.internshipId);
      if (!internship) throw new Error('internship not found');
      const rawToken = randomBytes(32).toString('hex');
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
      await ctx.tx(async (t) => {
        await t.query(
          `INSERT INTO internships__external_token (internship_id, token, email, purpose, expires_at)
           VALUES ($1, $2, $3, $4, $5::timestamptz)`,
          [p.internshipId, tokenHash, p.email.trim().toLowerCase(), p.purpose, expiresAt],
        );
        t.emit('internships.magic-link.created', 1, {
          internshipId: p.internshipId,
          email: p.email.trim().toLowerCase(),
          purpose: p.purpose,
          token: rawToken,
          expiresAt,
        });
      });
      ctx.logger.info('magic link generated', { internshipId: p.internshipId, purpose: p.purpose });
      return { token: rawToken, expiresAt, purpose: p.purpose, internshipId: p.internshipId };
    });

    reg.onRequest('tokens.verifyAndExecute', 1, async (payload, ctx) => {
      const parsed = VerifyExternalTokenSchema.safeParse(payload);
      if (!parsed.success) throw new Error('invalid token payload');
      const p = parsed.data;
      const tokenHash = hashToken(String(p.token));
      const rows = await ctx.db.query<ExternalTokenRow>(
        `SELECT id, internship_id::text AS internship_id, token, email, purpose, expires_at::text AS expires_at, used_at::text AS used_at, created_at
           FROM internships__external_token WHERE token = $1`,
        [tokenHash],
      );
      const tok = rows[0];
      if (!tok) throw new Error('invalid or expired token');
      if (tok.used_at) throw new Error('token already used');
      if (new Date(tok.expires_at).getTime() < Date.now()) throw new Error('invalid or expired token');

      const internship = await fetchRow(ctx, tok.internship_id);
      if (!internship) throw new Error('internship not found');

      if (p.action === 'preview') {
        return {
          preview: {
            valid: true,
            purpose: tok.purpose,
            internshipId: tok.internship_id,
            internship: {
              id: internship.id,
              studentName: (await resolve(ctx, [internship]))[0].studentName,
              company: internship.company,
              subject: internship.subject,
              startDate: internship.start_date,
              endDate: internship.end_date,
              status: internship.status,
              evaluationGrade: internship.evaluation_grade,
              validated: internship.validated,
            },
          },
        };
      }

      if (p.action === 'sign_convention') {
        if (tok.purpose !== 'convention_sign') throw new Error('token purpose mismatch');
        const docId = parseId(p.documentId);
        if (!docId) throw new Error('documentId is required');
        const doc = await ctx.db.query<{ id: string; internship_id: string; kind: string; signed_by: string | null }>(
          `SELECT id, internship_id::text AS internship_id, kind, signed_by FROM internships__document WHERE id = $1`,
          [docId],
        );
        if (!doc[0] || String(doc[0].internship_id) !== String(tok.internship_id) || doc[0].kind !== 'convention') throw new Error('convention document not found');
        if (doc[0].signed_by) throw new Error('document already signed');
        const signedBy = (p.signedBy ?? tok.email).trim();
        await ctx.db.query(`UPDATE internships__external_token SET used_at = now() WHERE id = $1::uuid`, [tok.id]);
        await ctx.db.query(`UPDATE internships__document SET signed_by = $2, signed_at = now(), updated_at = now() WHERE id = $1`, [docId, signedBy]);
        return { ok: true, action: 'sign_convention' };
      }

      if (p.action === 'review_logbook') {
        if (tok.purpose !== 'logbook_review') throw new Error('token purpose mismatch');
        const entryId = parseUuid(p.entryId);
        if (!entryId || !p.status) throw new Error('entryId and status are required');
        const entry = await ctx.db.query<{ id: string; internship_id: string }>(
          `SELECT id, internship_id::text AS internship_id FROM internships__logbook_entry WHERE id = $1::uuid`,
          [entryId],
        );
        if (!entry[0] || String(entry[0].internship_id) !== String(tok.internship_id)) throw new Error('logbook entry not found');
        await ctx.db.query(
          `UPDATE internships__logbook_entry SET status = $2, supervisor_feedback = $3, updated_at = now() WHERE id = $1::uuid`,
          [entryId, p.status, p.supervisorFeedback?.trim() || null],
        );
        await ctx.db.query(`UPDATE internships__external_token SET used_at = now() WHERE id = $1::uuid`, [tok.id]);
        return { ok: true, action: 'review_logbook' };
      }

      if (p.action === 'final_evaluation') {
        if (tok.purpose !== 'final_evaluation') throw new Error('token purpose mismatch');
        const grade = p.evaluationGrade;
        if (grade === undefined || grade < 0 || grade > 20) throw new Error('evaluationGrade between 0 and 20 is required');
        await ctx.tx(async (t) => {
          await t.query(
            `UPDATE internships__internship SET evaluation_grade = $2, validated = $3, status = 'completed', updated_at = now() WHERE id = $1`,
            [tok.internship_id, grade, p.validated ?? true],
          );
          await t.query(`UPDATE internships__external_token SET used_at = now() WHERE id = $1::uuid`, [tok.id]);
          t.emit('internships.internship.evaluated', 1, { id: tok.internship_id, evaluationGrade: grade, validated: p.validated ?? true });
        });
        return { ok: true, action: 'final_evaluation' };
      }

      throw new Error('unsupported action');
    });

    // --- convention hydration ---
    reg.onRequest('documents.hydrateConvention', 1, async (payload, ctx) => {
      const internshipId = parseId((payload as { internshipId?: unknown })?.internshipId);
      if (!internshipId) throw new Error('internshipId is required');
      const internship = await fetchRow(ctx, internshipId);
      if (!internship) throw new Error('internship not found');
      const data = await resolveConventionData(ctx, internship);
      const html = buildConventionHtml(data);
      const bytes = Buffer.from(html, 'utf8');
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO internships__document (internship_id, kind, filename, file_size, payload)
           VALUES ($1, 'convention', $2, $3, $4) RETURNING id`,
          [internshipId, `convention-hydrated-${internshipId}.html`, bytes.length, bytes],
        );
        t.emit('internships.document.attached', 1, { id: rows[0].id, internshipId, kind: 'convention' });
        return rows[0].id;
      });
      ctx.logger.info('convention hydrated', { internshipId, documentId: id });
      return { document: mapDoc((await fetchDoc(ctx, id))!), hydrated: data };
    });

    // --- companies ---
    const mapCompany = (r: CompanyRow): CompanyResponse => ({
      id: r.id, name: r.name, address: r.address, phone: r.phone, email: r.email, website: r.website,
      contactPerson: r.contact_person, sector: r.sector, createdAt: r.created_at, updatedAt: r.updated_at,
    });

    reg.onRequest('listCompanies', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<CompanyRow>(`SELECT ${COMPANY_COLUMNS} FROM internships__company WHERE deleted_at IS NULL ORDER BY name ASC`);
      return { companies: rows.map(mapCompany) };
    });
    reg.onRequest('getCompanyById', 1, async (payload, ctx) => {
      const id = parseId((payload as { id?: unknown }).id);
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<CompanyRow>(`SELECT ${COMPANY_COLUMNS} FROM internships__company WHERE id = $1 AND deleted_at IS NULL`, [id]);
      return { company: rows[0] ? mapCompany(rows[0]) : null };
    });
    reg.onRequest('createCompany', 1, async (payload, ctx) => {
      const parsed = CreateCompanySchema.safeParse(payload);
      if (!parsed.success) throw new Error('name is required');
      const p = parsed.data;
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO internships__company (name, address, phone, email, website, contact_person, sector) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [p.name.trim(), p.address ?? null, p.phone ?? null, p.email ?? null, p.website ?? null, p.contactPerson ?? null, p.sector ?? null],
        );
        t.emit('internships.company.created', 1, { id: rows[0].id, name: p.name });
        return rows[0].id;
      });
      ctx.logger.info('company created', { id });
      const row = (await ctx.db.query<CompanyRow>(`SELECT ${COMPANY_COLUMNS} FROM internships__company WHERE id = $1`, [id]))[0];
      return { company: mapCompany(row) };
    });
    reg.onRequest('updateCompany', 1, async (payload, ctx) => {
      const id = parseId((payload as { id?: unknown }).id);
      if (!id) throw new Error('id is required');
      const parsed = UpdateCompanySchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE internships__company
              SET name = COALESCE($2, name),
                  address = CASE WHEN $3::boolean THEN $4 ELSE address END,
                  phone = CASE WHEN $5::boolean THEN $6 ELSE phone END,
                  email = CASE WHEN $7::boolean THEN $8 ELSE email END,
                  website = CASE WHEN $9::boolean THEN $10 ELSE website END,
                  contact_person = CASE WHEN $11::boolean THEN $12 ELSE contact_person END,
                  sector = CASE WHEN $13::boolean THEN $14 ELSE sector END,
                  updated_at = now()
            WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
          [id, p.name?.trim() ?? null, p.address !== undefined, p.address ?? null, p.phone !== undefined, p.phone ?? null, p.email !== undefined, p.email ?? null, p.website !== undefined, p.website ?? null, p.contactPerson !== undefined, p.contactPerson ?? null, p.sector !== undefined, p.sector ?? null],
        );
        if (!rows[0]) throw new Error('company not found');
      });
      ctx.logger.info('company updated', { id });
      const row = (await ctx.db.query<CompanyRow>(`SELECT ${COMPANY_COLUMNS} FROM internships__company WHERE id = $1`, [id]))[0];
      return { company: mapCompany(row) };
    });
    reg.onRequest('deleteCompany', 1, async (payload, ctx) => {
      const id = parseId((payload as { id?: unknown }).id);
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(`UPDATE internships__company SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id`, [id]);
        if (!rows[0]) throw new Error('company not found');
      });
      ctx.logger.info('company deleted', { id });
      return { id, deleted: true };
    });

    // --- offers ---
    const resolveOffers = async (ctx: PluginExecutionContext, rows: OfferRow[]): Promise<OfferResponse[]> => {
      const counts = new Map<string, number>();
      if (rows.length) {
        const countRows = await ctx.db.query<{ offer_id: string; count: number }>(
          `SELECT offer_id::text AS offer_id, count(*)::int AS count FROM internships__application WHERE offer_id = ANY($1::bigint[]) GROUP BY offer_id`,
          [rows.map((r) => r.id)],
        );
        for (const c of countRows) counts.set(c.offer_id, c.count);
      }
      return rows.map((r) => ({
        id: r.id, companyId: r.company_id, companyName: r.company_name, title: r.title, description: r.description,
        duration: r.duration, location: r.location, skills: r.skills, positions: r.positions, deadline: r.deadline,
        status: r.status, applicationCount: counts.get(r.id) ?? 0, createdAt: r.created_at, updatedAt: r.updated_at,
      }));
    };
    reg.onRequest('listOffers', 1, async (payload, ctx) => {
      const status = (payload as { status?: unknown })?.status;
      const where = ['o.deleted_at IS NULL'];
      const params: unknown[] = [];
      if (typeof status === 'string' && status.trim()) { params.push(status.trim()); where.push(`o.status = $${params.length}`); }
      const rows = await ctx.db.query<OfferRow>(`SELECT ${OFFER_COLUMNS} FROM ${OFFER_FROM} WHERE ${where.join(' AND ')} ORDER BY o.created_at DESC`, params);
      return { offers: await resolveOffers(ctx, rows) };
    });
    reg.onRequest('getOfferById', 1, async (payload, ctx) => {
      const id = parseId((payload as { id?: unknown }).id);
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<OfferRow>(`SELECT ${OFFER_COLUMNS} FROM ${OFFER_FROM} WHERE o.id = $1 AND o.deleted_at IS NULL`, [id]);
      return { offer: rows[0] ? (await resolveOffers(ctx, rows))[0] : null };
    });
    reg.onRequest('createOffer', 1, async (payload, ctx) => {
      const parsed = CreateOfferSchema.safeParse(payload);
      if (!parsed.success) throw new Error('companyId and title are required');
      const p = parsed.data;
      const companyRows = await ctx.db.query<{ id: string }>(`SELECT id FROM internships__company WHERE id = $1 AND deleted_at IS NULL`, [p.companyId]);
      if (!companyRows[0]) throw new Error('company not found');
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO internships__offer (company_id, title, description, duration, location, skills, positions, deadline, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8::date,$9) RETURNING id`,
          [p.companyId, p.title.trim(), p.description?.trim() ?? null, p.duration ?? null, p.location ?? null, p.skills ?? null, p.positions, p.deadline ?? null, p.status],
        );
        t.emit('internships.offer.created', 1, { id: rows[0].id, companyId: p.companyId, title: p.title });
        return rows[0].id;
      });
      ctx.logger.info('offer created', { id });
      const row = (await ctx.db.query<OfferRow>(`SELECT ${OFFER_COLUMNS} FROM ${OFFER_FROM} WHERE o.id = $1`, [id]))[0];
      return { offer: (await resolveOffers(ctx, [row]))[0] };
    });
    reg.onRequest('updateOffer', 1, async (payload, ctx) => {
      const id = parseId((payload as { id?: unknown }).id);
      if (!id) throw new Error('id is required');
      const parsed = UpdateOfferSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      if (p.companyId) {
        const companyRows = await ctx.db.query<{ id: string }>(`SELECT id FROM internships__company WHERE id = $1 AND deleted_at IS NULL`, [p.companyId]);
        if (!companyRows[0]) throw new Error('company not found');
      }
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE internships__offer
              SET company_id = COALESCE($2, company_id), title = COALESCE($3, title),
                  description = CASE WHEN $4::boolean THEN $5 ELSE description END,
                  duration = CASE WHEN $6::boolean THEN $7 ELSE duration END,
                  location = CASE WHEN $8::boolean THEN $9 ELSE location END,
                  skills = CASE WHEN $10::boolean THEN $11 ELSE skills END,
                  positions = COALESCE($12, positions),
                  deadline = CASE WHEN $13::boolean THEN $14::date ELSE deadline END,
                  status = COALESCE($15, status), updated_at = now()
            WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
          [id, p.companyId ?? null, p.title?.trim() ?? null, p.description !== undefined, p.description?.trim() ?? null, p.duration !== undefined, p.duration ?? null, p.location !== undefined, p.location ?? null, p.skills !== undefined, p.skills ?? null, p.positions ?? null, p.deadline !== undefined, p.deadline ?? null, p.status ?? null],
        );
        if (!rows[0]) throw new Error('offer not found');
      });
      ctx.logger.info('offer updated', { id });
      const row = (await ctx.db.query<OfferRow>(`SELECT ${OFFER_COLUMNS} FROM ${OFFER_FROM} WHERE o.id = $1`, [id]))[0];
      return { offer: (await resolveOffers(ctx, [row]))[0] };
    });
    reg.onRequest('deleteOffer', 1, async (payload, ctx) => {
      const id = parseId((payload as { id?: unknown }).id);
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(`UPDATE internships__offer SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id`, [id]);
        if (!rows[0]) throw new Error('offer not found');
      });
      ctx.logger.info('offer deleted', { id });
      return { id, deleted: true };
    });

    // --- applications ---
    const resolveApplications = async (ctx: PluginExecutionContext, rows: ApplicationRow[]): Promise<ApplicationResponse[]> => {
      const studentsById = new Map<string, { name?: string }>();
      if (rows.length) {
        const sres = await ctx.request('students', 'getBasics', 1, { ids: rows.map((r) => r.student_id) });
        if (sres.ok) {
          for (const s of (sres.payload as { students?: Array<{ id: string; name: string }> }).students ?? []) studentsById.set(String(s.id), s);
        }
      }
      return rows.map((r) => ({
        id: r.id, studentId: r.student_id, studentName: studentsById.get(String(r.student_id))?.name ?? null,
        offerId: r.offer_id, offerTitle: r.offer_title, companyName: r.company_name, cvFilename: r.cv_filename,
        cvFileSize: r.cv_file_size, motivation: r.motivation, status: r.status, internshipId: r.internship_id,
        appliedAt: r.applied_at, createdAt: r.created_at, updatedAt: r.updated_at,
      }));
    };
    reg.onRequest('listApplications', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as { studentId?: unknown; offerId?: unknown; status?: unknown };
      const where: string[] = []; const params: unknown[] = [];
      if (typeof p.studentId === 'string' && p.studentId.trim()) { params.push(p.studentId.trim()); where.push(`a.student_id = $${params.length}`); }
      if (p.offerId != null && String(p.offerId).trim()) { params.push(String(p.offerId).trim()); where.push(`a.offer_id = $${params.length}`); }
      if (typeof p.status === 'string' && p.status.trim()) { params.push(p.status.trim()); where.push(`a.status = $${params.length}`); }
      const sql = `SELECT ${APPLICATION_COLUMNS} FROM ${APPLICATION_FROM} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.applied_at DESC`;
      const rows = await ctx.db.query<ApplicationRow>(sql, params);
      return { applications: await resolveApplications(ctx, rows) };
    });
    reg.onRequest('getApplicationsByStudent', 1, async (payload, ctx) => {
      const studentId = String((payload as { studentId?: unknown })?.studentId ?? '').trim();
      if (!studentId) throw new Error('studentId is required');
      const rows = await ctx.db.query<ApplicationRow>(`SELECT ${APPLICATION_COLUMNS} FROM ${APPLICATION_FROM} WHERE a.student_id = $1 ORDER BY a.applied_at DESC`, [studentId]);
      return { applications: await resolveApplications(ctx, rows) };
    });
    reg.onRequest('getApplicationById', 1, async (payload, ctx) => {
      const id = parseId((payload as { id?: unknown }).id);
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<ApplicationRow>(`SELECT ${APPLICATION_COLUMNS} FROM ${APPLICATION_FROM} WHERE a.id = $1`, [id]);
      return { application: rows[0] ? (await resolveApplications(ctx, rows))[0] : null };
    });
    reg.onRequest('createApplication', 1, async (payload, ctx) => {
      const parsed = CreateApplicationSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId and offerId are required');
      const p = parsed.data;
      await assertStudent(ctx, p.studentId);
      const offerRows = await ctx.db.query<{ id: string; status: OfferStatus; deadline: string | null }>(`SELECT id, status, deadline::text AS deadline FROM internships__offer WHERE id = $1 AND deleted_at IS NULL`, [p.offerId]);
      const offer = offerRows[0];
      if (!offer) throw new Error('offer not found');
      if (offer.status !== 'published') throw new Error('this offer is not open for applications');
      if (offer.deadline && offer.deadline < new Date().toISOString().slice(0, 10)) throw new Error('the application deadline has passed');
      let cvBytes: Buffer | null = null;
      if (p.cvBase64) { cvBytes = Buffer.from(p.cvBase64, 'base64'); if (cvBytes.length > 5 * 1024 * 1024) throw new Error('CV file is too large (max 5 MB)'); }
      let id: string;
      try {
        id = await ctx.tx(async (t) => {
          const rows = await t.query<{ id: string }>(
            `INSERT INTO internships__application (student_id, offer_id, cv_filename, cv_file_size, cv_payload, motivation) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
            [p.studentId, p.offerId, cvBytes ? (p.cvFilename ?? 'cv.pdf') : null, cvBytes ? cvBytes.length : null, cvBytes, p.motivation?.trim() ?? null],
          );
          t.emit('internships.application.created', 1, { id: rows[0].id, studentId: p.studentId, offerId: p.offerId });
          return rows[0].id;
        });
      } catch (err) {
        const msg = String((err as Error)?.message ?? err);
        if (msg.includes('internships__application_student_id_offer_id_key') || msg.includes('student_id, offer_id')) throw new Error('you have already applied to this offer');
        throw err;
      }
      ctx.logger.info('application created', { id, studentId: p.studentId, offerId: p.offerId });
      const row = (await ctx.db.query<ApplicationRow>(`SELECT ${APPLICATION_COLUMNS} FROM ${APPLICATION_FROM} WHERE a.id = $1`, [id]))[0];
      return { application: (await resolveApplications(ctx, [row]))[0] };
    });
    reg.onRequest('updateApplicationStatus', 1, async (payload, ctx) => {
      const id = parseId((payload as { id?: unknown }).id);
      if (!id) throw new Error('id is required');
      const parsed = UpdateApplicationStatusSchema.safeParse(payload);
      if (!parsed.success) throw new Error('a valid status is required');
      const p = parsed.data;
      const appRows = await ctx.db.query<{ status: ApplicationStatus; student_id: string; offer_id: string }>(`SELECT status, student_id, offer_id FROM internships__application WHERE id = $1`, [id]);
      const app = appRows[0];
      if (!app) throw new Error('application not found');
      if (p.status === 'accepted') {
        if (app.status === 'accepted') throw new Error('this application has already been accepted');
        if (!p.startDate || !p.endDate) throw new Error('startDate and endDate are required to accept an application');
        if (p.endDate < p.startDate) throw new Error('endDate must be on or after startDate');
        const offerRows = await ctx.db.query<{ company_id: string; title: string; description: string | null; positions: number }>(`SELECT company_id, title, description, positions FROM internships__offer WHERE id = $1`, [app.offer_id]);
        const offer = offerRows[0];
        if (!offer) throw new Error('offer not found');
        const acceptedRows = await ctx.db.query<{ count: number }>(`SELECT count(*)::int AS count FROM internships__application WHERE offer_id = $1 AND status = 'accepted'`, [app.offer_id]);
        if ((acceptedRows[0]?.count ?? 0) >= offer.positions) throw new Error('no positions remaining for this offer');
        const companyRows = await ctx.db.query<{ name: string }>(`SELECT name FROM internships__company WHERE id = $1`, [offer.company_id]);
        const companyName = companyRows[0]?.name ?? 'Entreprise';
        const internshipId = await ctx.tx(async (t) => {
          const irows = await t.query<{ id: string }>(
            `INSERT INTO internships__internship (student_id, company, company_id, offer_id, subject, description, start_date, end_date, status)
             VALUES ($1,$2,$3,$4,$5,$6,$7::date,$8::date,'planned') RETURNING id`,
            [app.student_id, companyName, offer.company_id, app.offer_id, offer.title, offer.description, p.startDate, p.endDate],
          );
          const newInternshipId = irows[0].id;
          await t.query(`UPDATE internships__application SET status = 'accepted', internship_id = $2, updated_at = now() WHERE id = $1`, [id, newInternshipId]);
          t.emit('internships.application.accepted', 1, { id, internshipId: newInternshipId, studentId: app.student_id });
          return newInternshipId;
        });
        ctx.logger.info('application accepted, internship created', { applicationId: id, internshipId });
      } else {
        await ctx.tx(async (t) => {
          await t.query(`UPDATE internships__application SET status = $2, updated_at = now() WHERE id = $1`, [id, p.status]);
          t.emit('internships.application.status-changed', 1, { id, status: p.status });
        });
        ctx.logger.info('application status changed', { id, status: p.status });
      }
      const row = (await ctx.db.query<ApplicationRow>(`SELECT ${APPLICATION_COLUMNS} FROM ${APPLICATION_FROM} WHERE a.id = $1`, [id]))[0];
      return { application: (await resolveApplications(ctx, [row]))[0] };
    });

    reg.onRequest('getDashboardStats', 1, async (_payload, ctx) => {
      const internshipRows = await ctx.db.query<{ total: number; planned: number; in_progress: number; completed: number; cancelled: number; validated: number }>(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE status = 'planned')::int AS planned,
                count(*) FILTER (WHERE status = 'in-progress')::int AS in_progress,
                count(*) FILTER (WHERE status = 'completed')::int AS completed,
                count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
                count(*) FILTER (WHERE validated)::int AS validated
           FROM internships__internship`,
      );
      const ir = internshipRows[0];
      const companyRows = await ctx.db.query<{ count: number }>(`SELECT count(*)::int AS count FROM internships__company WHERE deleted_at IS NULL`);
      const offerRows = await ctx.db.query<{ total: number; published: number }>(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'published')::int AS published FROM internships__offer WHERE deleted_at IS NULL`);
      const appRows = await ctx.db.query<{ total: number; submitted: number; under_review: number; accepted: number; rejected: number }>(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE status = 'submitted')::int AS submitted,
                count(*) FILTER (WHERE status = 'under_review')::int AS under_review,
                count(*) FILTER (WHERE status = 'accepted')::int AS accepted,
                count(*) FILTER (WHERE status = 'rejected')::int AS rejected
           FROM internships__application`,
      );
      const topRows = await ctx.db.query<{ company_id: string | null; company_name: string; internship_count: number }>(
        `SELECT i.company_id::text AS company_id, COALESCE(c.name, i.company) AS company_name, count(*)::int AS internship_count
           FROM internships__internship i LEFT JOIN internships__company c ON c.id = i.company_id
          GROUP BY i.company_id, COALESCE(c.name, i.company) ORDER BY internship_count DESC LIMIT 5`,
      );
      const ar = appRows[0];
      const dashboard: InternshipDashboardResponse = {
        internships: { total: ir?.total ?? 0, byStatus: { planned: ir?.planned ?? 0, inProgress: ir?.in_progress ?? 0, completed: ir?.completed ?? 0, cancelled: ir?.cancelled ?? 0 }, validated: ir?.validated ?? 0 },
        companies: companyRows[0]?.count ?? 0,
        offers: { total: offerRows[0]?.total ?? 0, published: offerRows[0]?.published ?? 0 },
        applications: { total: ar?.total ?? 0, submitted: ar?.submitted ?? 0, underReview: ar?.under_review ?? 0, accepted: ar?.accepted ?? 0, rejected: ar?.rejected ?? 0 },
        topCompanies: topRows.map((r) => ({ companyId: r.company_id, companyName: r.company_name, internshipCount: r.internship_count })),
      };
      return { dashboard };
    });
  },
};

export default internships;
