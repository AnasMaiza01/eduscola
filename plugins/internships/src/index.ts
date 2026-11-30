import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  PluginTransaction,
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
  INTERNSHIP_STATUSES,
  INTERNSHIP_REASON_REQUIRED_STATUSES,
  isReturnForCorrection,
  CreateInternshipTypeSchema,
  CreateInternshipTypeDto,
  UpdateInternshipTypeSchema,
  TransitionInternshipSchema,
  UpdateLogbookEntrySchema,
  InternshipTypeResponse,
  InternshipNature,
  InternshipPeriod,
  InternshipStanding,
  INTERNSHIP_PATH_PRESETS,
  InternshipActor,
  InternshipEventKind,
  InternshipEventResponse,
  InternshipRequirementsResponse,
  InternshipOverviewResponse,
  InternshipAttentionResponse,
  InternshipAttentionItem,
  InternshipAttentionFlag,
  INTERNSHIP_ATTENTION_FLAGS,
  internshipNextStatuses,
  isInternshipTransitionAllowed,
  STUDENT_EDITABLE_STATUSES,
  STAGES_MANAGEMENT_PERMISSIONS,
  STAGES_PERMISSION_KEYS,
  STAGES_PERMISSION_NAMESPACE,
} from '@eduscola/contracts';
import { createHash, randomBytes } from 'crypto';
import { buildConventionHtml, resolveConventionData } from './services/document-hydrator';
import type { InternshipRow, TypeRow } from './rows';
import { pathLock, PATH_PRESETS, studyYearOf } from './services/path';
import { buildCompanyMatch, companyDisplayName, companyKey, exactCompany, readCompanyMatch, shortlistCompanies, type CompanyCandidate } from './services/company-match';
import { evaluationSheetOpen, evaluationSheetOpensOn } from './services/progress';
import { STAGES_PERMISSIONS_MIGRATION, STAGES_PERMISSION_RPC, registerStagesPermissions } from './permissions';
import {
  COMPLETION_CERTIFICATE_MIGRATION, DOCUMENT_LIST_MIGRATION, ASSIGNMENT_LETTER_LABEL_MIGRATION, EVAL_SCAN_LABEL_MIGRATION, SUMMER_CERTIFICATE_MIGRATION, COMPANY_VERIFICATION_MIGRATION, JOURNAL_LOCK_MIGRATION, STARTED_STATUSES, calendarIssues, periodBounds, JOURNAL_AI_MIGRATION, PFE_CDC_MIGRATION, PFE_EVENTS, PFE_MIGRATION, PFE_RPC, STAGES_SPEC_MIGRATION, assertDocumentCodes, assertInternshipPeriod, uploadableDocType, isPfeType, loadSettings,
  compareJournalWithTasks, readSpeciality, registerPfe,
} from './pfe';
import {
  WorkflowFacts,
  WorkflowType,
  LogbookSummary,
  attentionWeight,
  computeAttentionFlags,
  computeNextAction,
  computeRequirements,
  daysBetween,
  missingFor,
  missingForTransition,
  postApprovalStatus,
  transitionOptions,
} from './services/workflow';

/**
 * Internships — student internships/stages (iteam/Audexy parity).
 */

interface EventRow {
  id: string;
  internship_id: string;
  kind: InternshipEventKind;
  from_status: InternshipStatus | null;
  to_status: InternshipStatus | null;
  actor_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  reason: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

/** Anything with `query` — the tenant connection or an open transaction. */
interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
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
  review_status: 'pending' | 'validated' | 'rejected';
  review_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  locked: boolean;
  sha256: string | null;
  supersedes_id: string | null;
  superseded_at: string | null;
  uploaded_by: string | null;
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
  entry_date: string | null;
  difficulties: string | null;
  work_mode: 'on_site' | 'remote' | null;
  milestone_ids: string[] | null;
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
  type_id::text AS type_id,
  to_char(defense_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS defense_date,
  defense_location, defense_jury,
  subject, description, skills,
  start_date::text AS start_date, end_date::text AS end_date,
  compensation::float8 AS compensation, status, report_submitted,
  report_filename, report_file_size::int4 AS report_file_size,
  report_uploaded_at::text AS report_uploaded_at,
  evaluation_grade::float8 AS evaluation_grade, validated,
  speciality, company_supervisor_first_name, company_supervisor_last_name, company_contact_position,
  company_supervisor_user_id, company_authorized, company_authorized_at::text AS company_authorized_at, letter_needs_regeneration,
  to_char(archived_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS archived_at,
  created_at, updated_at`;

/**
 * 0017 (feedback #509): the office can archive ANY file, in any status, and restore it. A flag
 * beside the status, never a status: the lifecycle graph is untouched. Idempotent; ADD COLUMN on
 * the base table reaches the per-year children (INHERITS).
 */
const ARCHIVE_MIGRATION = {
  id: '0017_internship_archive',
  up: `
          ALTER TABLE internships__internship
            ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS archived_by TEXT;`,
  down: `
          ALTER TABLE internships__internship
            DROP COLUMN IF EXISTS archived_at,
            DROP COLUMN IF EXISTS archived_by;`,
};

/**
 * 0025 (2026-11-30): the study path on an internship type — which cycle and year of study it opens
 * to, and when it usually takes place. Nullable: a type without a year is off the path and stays
 * open to every student, exactly as before. Idempotent.
 */
const STUDY_PATH_MIGRATION = {
  id: '0025_type_study_path',
  up: `
          ALTER TABLE internships__type
            ADD COLUMN IF NOT EXISTS cycle      TEXT,
            ADD COLUMN IF NOT EXISTS study_year INTEGER,
            ADD COLUMN IF NOT EXISTS period     TEXT;`,
  down: `
          ALTER TABLE internships__type
            DROP COLUMN IF EXISTS cycle,
            DROP COLUMN IF EXISTS study_year,
            DROP COLUMN IF EXISTS period;`,
};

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

const TYPE_COLUMNS = `id::text AS id, code, label, description, is_diploma, requires_convention,
  requires_academic_supervisor, requires_company_supervisor, requires_logbook, requires_report, requires_defense,
  min_weeks, min_hours::float8 AS min_hours, required_documents, completion_documents,
  pfe_workflow, nature, min_months, max_months, legal_reference,
  program_id, cycle, study_year, period, is_active, sort_order, created_at, updated_at`;
const EVENT_COLUMNS = `id::text AS id, internship_id::text AS internship_id, kind, from_status, to_status,
  actor_id, actor_name, actor_role, reason, details, created_at`;

/** Hydrated convention drafts are generated HTML, not the signed paper: they never satisfy a requirement unless signed. */
const REAL_DOCUMENT_FILTER = `NOT (filename LIKE 'convention-hydrated-%' AND signed_by IS NULL)`;

const SYSTEM_ACTOR: InternshipActor = { id: null, name: 'system', role: 'System' };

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
  hours_logged::float8 AS hours_logged, status, supervisor_feedback,
  entry_date::text AS entry_date, difficulties, work_mode, milestone_ids, created_at, updated_at`;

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
      { type: 'internships.internship.status-changed', version: 1 },
      { type: 'internships.internship.reminder', version: 1 },
      { type: 'internships.type.changed', version: 1 },
      ...PFE_EVENTS.map((type) => ({ type, version: 1 })),
    ],
    subscribes: [],
    rpc: [
      { operation: 'create', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'setArchived', version: 1 },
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
      { operation: 'types.list', version: 1 },
      { operation: 'types.create', version: 1 },
      { operation: 'types.update', version: 1 },
      { operation: 'types.delete', version: 1 },
      { operation: 'types.applyPreset', version: 1 },
      { operation: 'path.standing', version: 1 },
      { operation: 'path.check', version: 1 },
      { operation: 'transition', version: 1 },
      { operation: 'getRequirements', version: 1 },
      { operation: 'getOverview', version: 1 },
      { operation: 'listEvents', version: 1 },
      { operation: 'getAttention', version: 1 },
      { operation: 'sweep', version: 1 },
      { operation: 'logbook.updateEntry', version: 1 },
      { operation: 'addNote', version: 1 },
      { operation: 'reportProblem', version: 1 },
      ...PFE_RPC.map((operation) => ({ operation, version: 1 })),
      ...STAGES_PERMISSION_RPC.map((operation) => ({ operation, version: 1 })),
    ],
    entitlement: 'internships',
    marketplace: {
      displayName: 'Internships',
      description:
        'Run internships end to end: school-configured internship types, companies, offers and applications, '
        + 'a validated lifecycle with academic and company supervisors, documents and the internship journal, '
        + 'and the PFE workflow through defense, jury and minutes, with one space per role.',
      category: 'academic',
      icon: 'briefcase',
      permissionNamespace: STAGES_PERMISSION_NAMESPACE,
      permissions: [...STAGES_PERMISSION_KEYS],
    },
    // Declared here, filtered by the host on `can` (see GET /internships/ui).
    // One SPACE per kind of user, each its own interface (home, menu, routes,
    // screens); a viewer with several switches between them, menus never merge.
    // Order = which space a viewer lands on first.
    ui: {
      routes: [],
      navEntries: [],
      home: [],
      spaces: [
        {
          id: 'validations', label: 'Validations', icon: 'clipboard-check',
          can: [...STAGES_MANAGEMENT_PERMISSIONS],
          menu: [
            // The space opens on its dashboard. The « To validate » tab was removed (feedback #663): the
            // desk screen and its `pfe.validations.queue` read stay, only the menu entry is gone.
            { id: 'dashboard', label: 'Dashboard', icon: 'chart' },
            { id: 'files', label: 'Files', icon: 'award' },
            { id: 'supervision', label: 'Supervision & quotas', icon: 'users' },
            { id: 'documents', label: 'Documents', icon: 'file-text' },
            { id: 'offers', label: 'Offers & applications', icon: 'briefcase' },
            // Companies have a tab of their own, no longer a sub-tab of the offers (feedback #531).
            { id: 'companies', label: 'Companies', icon: 'building' },
            { id: 'types', label: 'Internship types', icon: 'settings', can: ['stages.config.manage'] },
            { id: 'settings', label: 'Internship configuration', icon: 'sliders', can: ['stages.config.manage'] },
            { id: 'permissions', label: 'Permissions', icon: 'key', can: ['stages.config.manage'] },
          ],
        },
        {
          id: 'supervision', label: 'My supervisions', icon: 'users',
          can: ['stages.encadrement.manage'],
          menu: [
            { id: 'overview', label: 'Overview', icon: 'home' },
            { id: 'students', label: 'Students I supervise', icon: 'users' },
            { id: 'unassigned', label: 'Offer to supervise', icon: 'user-plus', can: ['stages.encadrement.propose'] },
            // Read-only: the proposals naming the teacher and the ones they filed; the administration decides.
            { id: 'requests', label: 'Track my requests', icon: 'clipboard-check' },
          ],
        },
        {
          id: 'jury', label: 'My juries', icon: 'gavel',
          can: ['stages.pv.note'], relation: 'jury',
          menu: [{ id: 'defenses', label: 'My defenses', icon: 'gavel' }],
        },
        {
          id: 'company', label: 'My intern', icon: 'building',
          can: ['stages.stagiaire.view'],
          menu: [{ id: 'interns', label: 'My interns', icon: 'users' }],
        },
        {
          id: 'student', label: 'My internship', icon: 'briefcase',
          // QA L1: only an account linked to a student record (a duplicate account gets no space).
          can: ['stages.dossier.own'], relation: 'studentRecord',
          menu: [
            // The space opens on the list of the student's internships; the file screens below
            // are reached by opening one (feedback #662).
            { id: 'all', label: 'All my internships', icon: 'calendar' },
            { id: 'offers', label: 'Opportunities', icon: 'briefcase' },
            { id: 'overview', label: 'Dashboard', icon: 'home' },
            { id: 'dossier', label: 'Documents', icon: 'folder' },
            { id: 'form', label: 'PFE form', icon: 'file-text' },
            { id: 'supervision', label: 'Supervision', icon: 'users' },
            { id: 'journal', label: 'Journal', icon: 'book', can: ['stages.journal.write'] },
            { id: 'progress', label: 'Progress', icon: 'chart' },
            { id: 'closing', label: 'Closing', icon: 'award' },
          ],
        },
      ],
      widgets: [],
      slots: [],
    },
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
      {
        id: '0011_internship_types_workflow',
        up: `
          CREATE TABLE IF NOT EXISTS internships__type (
            id                           BIGSERIAL PRIMARY KEY,
            code                         TEXT NOT NULL UNIQUE,
            label                        TEXT NOT NULL,
            description                  TEXT,
            is_diploma                   BOOLEAN NOT NULL DEFAULT false,
            requires_convention          BOOLEAN NOT NULL DEFAULT true,
            requires_academic_supervisor BOOLEAN NOT NULL DEFAULT true,
            requires_company_supervisor  BOOLEAN NOT NULL DEFAULT true,
            requires_logbook             BOOLEAN NOT NULL DEFAULT false,
            requires_report              BOOLEAN NOT NULL DEFAULT false,
            requires_defense             BOOLEAN NOT NULL DEFAULT false,
            min_weeks                    INTEGER,
            min_hours                    NUMERIC(8,2),
            required_documents           JSONB NOT NULL DEFAULT '[]'::jsonb,
            completion_documents         JSONB NOT NULL DEFAULT '[]'::jsonb,
            legal_reference              TEXT,
            program_id                   TEXT,
            is_active                    BOOLEAN NOT NULL DEFAULT true,
            sort_order                   INTEGER NOT NULL DEFAULT 100,
            created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          ALTER TABLE internships__internship
            ADD COLUMN IF NOT EXISTS type_id          BIGINT REFERENCES internships__type(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS defense_date     TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS defense_location TEXT,
            ADD COLUMN IF NOT EXISTS defense_jury     TEXT;
          CREATE TABLE IF NOT EXISTS internships__event (
            id            BIGSERIAL PRIMARY KEY,
            internship_id BIGINT NOT NULL REFERENCES internships__internship(id) ON DELETE CASCADE,
            kind          TEXT NOT NULL,
            from_status   TEXT,
            to_status     TEXT,
            actor_id      TEXT,
            actor_name    TEXT,
            actor_role    TEXT,
            reason        TEXT,
            details       JSONB,
            created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_internships__event_internship
            ON internships__event (internship_id, created_at);
          -- Starting set only: every flag below is an editable default the school
          -- confirms or changes. Durations are left empty on purpose — a minimum
          -- length is the institution's rule, never ours.
          INSERT INTO internships__type
            (code, label, is_diploma, requires_convention, requires_academic_supervisor, requires_company_supervisor,
             requires_logbook, requires_report, requires_defense, sort_order)
          VALUES
            ('initiation',       'Stage d’initiation / stage ouvrier',           false, true, true, true, false, false, false, 10),
            ('perfectionnement', 'Stage de perfectionnement / stage technicien', false, true, true, true, false, true,  false, 20),
            ('pfa',              'Stage PFA (projet de fin d’année)',            true,  true, true, true, false, true,  false, 30),
            ('pfe',              'PFE (projet de fin d’études)',                 true,  true, true, true, true,  true,  true,  40),
            ('obligatoire',      'Stage obligatoire',                            true,  true, true, true, false, true,  false, 50),
            ('alternance',       'Formation par alternance',                     true,  true, true, true, true,  false, false, 60),
            ('facultatif',       'Stage facultatif',                             false, true, true, true, false, false, false, 70)
          ON CONFLICT (code) DO NOTHING;`,
        down: `
          DROP TABLE IF EXISTS internships__event;
          ALTER TABLE internships__internship
            DROP COLUMN IF EXISTS type_id,
            DROP COLUMN IF EXISTS defense_date,
            DROP COLUMN IF EXISTS defense_location,
            DROP COLUMN IF EXISTS defense_jury;
          DROP TABLE IF EXISTS internships__type;`,
      },
      PFE_MIGRATION,
      PFE_CDC_MIGRATION,
      STAGES_PERMISSIONS_MIGRATION,
      STAGES_SPEC_MIGRATION,
      DOCUMENT_LIST_MIGRATION,
      ARCHIVE_MIGRATION,
      JOURNAL_AI_MIGRATION,
      COMPLETION_CERTIFICATE_MIGRATION,
      EVAL_SCAN_LABEL_MIGRATION,
      ASSIGNMENT_LETTER_LABEL_MIGRATION,
      SUMMER_CERTIFICATE_MIGRATION,
      COMPANY_VERIFICATION_MIGRATION,
      JOURNAL_LOCK_MIGRATION,
      STUDY_PATH_MIGRATION,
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

    const fetchRowDb = async (db: Queryable, id: string): Promise<InternshipRow | null> => {
      const safe = parseId(id);
      if (!safe) return null;
      return (await db.query<InternshipRow>(`SELECT ${COLUMNS} FROM internships__internship WHERE id = $1`, [safe]))[0] ?? null;
    };
    const fetchRow = (ctx: PluginExecutionContext, id: string): Promise<InternshipRow | null> => fetchRowDb(ctx.db, id);

    const resolve = async (ctx: PluginExecutionContext, rows: InternshipRow[]): Promise<InternshipResponse[]> => {
      const studentsById = new Map<string, { name?: string; program_id?: unknown; class_id?: unknown }>();
      if (rows.length) {
        const sres = await ctx.request('students', 'getBasics', 1, { ids: rows.map((r) => r.student_id) });
        if (sres.ok) {
          for (const s of ((sres.payload as { students?: Array<{ id: string; name: string; program_id?: unknown; class_id?: unknown }> }).students ?? [])) {
            studentsById.set(String(s.id), s);
          }
        }
      }
      // Filière and class names: ONE request each, only when some student has one (best-effort: a name stays null if the other plugin is down).
      const idOf = (v: unknown) => (v == null || String(v).trim() === '' ? null : String(v));
      const nameMap = async (plugin: string, op: string, key: string, wanted: Set<string>): Promise<Map<string, string>> => {
        const out = new Map<string, string>();
        if (wanted.size === 0) return out;
        const res = await ctx.request(plugin, op, 1, {});
        if (res.ok) {
          for (const x of (((res.payload as Record<string, Array<{ id: unknown; name?: unknown }>>)[key]) ?? [])) {
            if (x.name != null) out.set(String(x.id), String(x.name));
          }
        }
        return out;
      };
      const programIds = new Set([...studentsById.values()].map((s) => idOf(s.program_id)).filter((x): x is string => !!x));
      const classIds = new Set([...studentsById.values()].map((s) => idOf(s.class_id)).filter((x): x is string => !!x));
      const programNames = await nameMap('programs', 'list', 'programs', programIds);
      // A class id is a cohort on cohort-mode tenants (iteam_university), a class elsewhere: the class list wins, cohorts fill the gaps.
      const cohortNames = await nameMap('classes', 'listCohorts', 'cohorts', classIds);
      const classNames = await nameMap('classes', 'list', 'classes', classIds);
      const teacherIds = [...new Set(rows.map((r) => r.supervisor_teacher_id).filter(Boolean))] as string[];
      const teachersById = new Map<string, { name?: string }>();
      for (const tid of teacherIds) {
        const tres = await ctx.request('teachers', 'getById', 1, { id: tid });
        if (tres.ok && (tres.payload as { teacher?: { name?: string } }).teacher) {
          teachersById.set(tid, (tres.payload as { teacher: { name?: string } }).teacher);
        }
      }
      const typeIds = [...new Set(rows.map((r) => r.type_id).filter((x): x is string => !!x))];
      const typesById = new Map<string, { code: string; label: string }>();
      if (typeIds.length) {
        const trows = await ctx.db.query<{ id: string; code: string; label: string }>(
          `SELECT id::text AS id, code, label FROM internships__type WHERE id = ANY($1::bigint[])`,
          [typeIds],
        );
        for (const tr of trows) typesById.set(tr.id, tr);
      }
      // QA L12: the office verified the file's company AND the supervisor's e-mail as one of its contacts.
      const verifiedIds = new Set<string>();
      const linked = rows.filter((r) => r.company_id && r.professional_supervisor_email);
      if (linked.length) {
        const vrows = await ctx.db.query<{ id: string }>(
          `SELECT i.id::text AS id FROM unnest($1::bigint[], $2::bigint[], $3::text[]) AS i(id, company_id, email)
             JOIN internships__company co ON co.id = i.company_id AND co.verified_at IS NOT NULL
             JOIN internships__company_contact cc ON cc.company_id = co.id AND cc.email = lower(btrim(i.email))`,
          [linked.map((r) => r.id), linked.map((r) => r.company_id), linked.map((r) => r.professional_supervisor_email)],
        );
        for (const v of vrows) verifiedIds.add(v.id);
      }
      return rows.map((r) => ({
        id: r.id,
        studentId: r.student_id,
        studentName: studentsById.get(String(r.student_id))?.name ?? null,
        programId: idOf(studentsById.get(String(r.student_id))?.program_id),
        programName: programNames.get(idOf(studentsById.get(String(r.student_id))?.program_id) ?? '') ?? null,
        classId: idOf(studentsById.get(String(r.student_id))?.class_id),
        className: classNames.get(idOf(studentsById.get(String(r.student_id))?.class_id) ?? '') ?? cohortNames.get(idOf(studentsById.get(String(r.student_id))?.class_id) ?? '') ?? null,
        supervisorTeacherId: r.supervisor_teacher_id,
        supervisorTeacherName: r.supervisor_teacher_id ? (teachersById.get(r.supervisor_teacher_id)?.name ?? null) : null,
        professionalSupervisorName: r.professional_supervisor_name,
        professionalSupervisorEmail: r.professional_supervisor_email,
        professionalSupervisorPhone: r.professional_supervisor_phone,
        supervisorsValidated: r.supervisors_validated,
        company: r.company,
        companyId: r.company_id,
        offerId: r.offer_id,
        typeId: r.type_id,
        typeCode: r.type_id ? (typesById.get(r.type_id)?.code ?? null) : null,
        typeLabel: r.type_id ? (typesById.get(r.type_id)?.label ?? null) : null,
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
        defenseDate: r.defense_date,
        defenseLocation: r.defense_location,
        defenseJury: r.defense_jury,
        speciality: r.speciality,
        companySupervisorFirstName: r.company_supervisor_first_name,
        companySupervisorLastName: r.company_supervisor_last_name,
        companySupervisorPosition: r.company_contact_position,
        companyAuthorized: r.company_authorized,
        companySupervisorVerified: verifiedIds.has(String(r.id)),
        nextStatuses: internshipNextStatuses(r.status),
        archivedAt: r.archived_at ?? null,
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
    /**
     * QA L11: the company supervisor is never a student — neither the student's own address nor any
     * student record's (the gateway also refuses any account holding the Student role). Fails closed:
     * a students module that cannot answer refuses the address rather than letting it through.
     */
    const assertSupervisorNotStudent = async (ctx: PluginExecutionContext, email: string | null | undefined): Promise<void> => {
      const e = String(email ?? '').trim().toLowerCase();
      if (!e) return;
      const res = await ctx.request('students', 'findByEmail', 1, { email: e });
      if (!res.ok) throw new Error('the company supervisor e-mail could not be checked — try again');
      if ((res.payload as { student?: unknown }).student) throw new Error('the company supervisor e-mail belongs to a student account');
    };
    /** « First Last » from the two parts the form sends (QA T3), else the single name given. */
    const supervisorDisplayName = (first: string | null | undefined, last: string | null | undefined, single: string | null | undefined): string | null =>
      [first?.trim(), last?.trim()].filter(Boolean).join(' ') || single?.trim() || null;

    // --- workflow plumbing ---------------------------------------------------------
    // Everything below is the engine the handlers share: who acted, the type's
    // requirements, the status graph. The pure rules live in services/workflow.ts.

    /*
     * The company a file names joins the school's list (a student types it freely): the same
     * company once listed — case, accents, legal form and, through the AI, a typo do not make
     * a second one — else a new entry. The AI call happens before any transaction; it is
     * best-effort (off, over budget, unsure → a new entry, which the office can merge later).
     */
    const COMPANY_LIST_SQL = `SELECT id::text AS id, name FROM internships__company WHERE deleted_at IS NULL ORDER BY id`;
    const matchCompany = async (ctx: PluginExecutionContext, typed: string, userId: string | null): Promise<CompanyCandidate | null> => {
      if (!companyKey(typed)) return null;
      const list = await ctx.db.query<CompanyCandidate>(COMPANY_LIST_SQL);
      const exact = exactCompany(typed, list);
      if (exact) return exact;
      const shortlist = shortlistCompanies(typed, list);
      if (!shortlist.length) return null;
      try {
        const { system, prompt, tool } = buildCompanyMatch(typed, shortlist);
        const res = await ctx.ai.extract({ feature: 'internship-company', system, prompt, tool, userId, cacheSystem: true, maxTokens: 500 });
        return readCompanyMatch(res.input, shortlist);
      } catch (e) {
        ctx.logger.warn('company matching by AI skipped', { message: (e as Error).message });
        return null;
      }
    };
    /** Inside the file's transaction: the matched company, or a new one (one per key, even under concurrent requests). */
    const companyFor = async (t: PluginTransaction, tenantId: string, typed: string, matched: CompanyCandidate | null): Promise<CompanyCandidate | null> => {
      if (matched) return matched;
      const key = companyKey(typed);
      if (!key) return null;
      await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`internships-company:${tenantId}:${key}`]);
      const again = exactCompany(typed, await t.query<CompanyCandidate>(COMPANY_LIST_SQL));
      if (again) return again;
      const name = companyDisplayName(typed);
      const ins = await t.query<{ id: string }>(`INSERT INTO internships__company (name) VALUES ($1) RETURNING id::text AS id`, [name]);
      t.emit('internships.company.created', 1, { id: ins[0].id, name });
      return { id: ins[0].id, name };
    };

    const actorOf = (payload: unknown): InternshipActor => {
      const a = (payload as { actor?: Partial<InternshipActor> } | null | undefined)?.actor;
      const clip = (v: unknown, n: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
      const impersonator = clip((a as { impersonator?: unknown } | undefined)?.impersonator, 200);
      return { id: clip(a?.id, 100), name: clip(a?.name, 200), role: clip(a?.role, 40), ...(impersonator ? { impersonator } : {}) };
    };

    const recordEvent = async (
      db: Queryable,
      internshipId: string,
      kind: InternshipEventKind,
      e: { from?: InternshipStatus | null; to?: InternshipStatus | null; actor: InternshipActor; reason?: string | null; details?: Record<string, unknown> | null },
    ): Promise<void> => {
      await db.query(
        `INSERT INTO internships__event
           (internship_id, kind, from_status, to_status, actor_id, actor_name, actor_role, reason, details)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
        [
          internshipId, kind, e.from ?? null, e.to ?? null, e.actor.id, e.actor.name, e.actor.role, e.reason ?? null,
          // An admin acting AS this user is named in the record (QA M11: only the impersonated user was).
          e.actor.impersonator ? JSON.stringify({ ...(e.details ?? {}), actedByAdmin: e.actor.impersonator })
            : e.details ? JSON.stringify(e.details) : null,
        ],
      );
    };

    const toWorkflowType = (r: TypeRow): WorkflowType => ({
      id: r.id, code: r.code, label: r.label,
      requiresConvention: r.requires_convention,
      requiresAcademicSupervisor: r.requires_academic_supervisor,
      requiresCompanySupervisor: r.requires_company_supervisor,
      requiresLogbook: r.requires_logbook,
      requiresReport: r.requires_report,
      requiresDefense: r.requires_defense,
      minWeeks: r.min_weeks,
      minHours: r.min_hours,
      requiredDocuments: r.required_documents ?? [],
      completionDocuments: r.completion_documents ?? [],
    });

    const loadTypeRow = async (db: Queryable, typeId: string | null): Promise<TypeRow | null> => {
      const safe = parseId(typeId);
      if (!safe) return null;
      return (await db.query<TypeRow>(`SELECT ${TYPE_COLUMNS} FROM internships__type WHERE id = $1`, [safe]))[0] ?? null;
    };

    /** A supervisor contact that failed validation, said as such (not as « fields are required »). */
    const contactIssue = (err: { issues: Array<{ path: Array<string | number>; message: string }> }): string | null => {
      const hit = err.issues.find((i) => i.path[0] === 'professionalSupervisorEmail' || i.path[0] === 'professionalSupervisorPhone');
      return hit ? hit.message : null;
    };
    const emptyLogbook = (): LogbookSummary => ({ entries: 0, approved: 0, pending: 0, needsRevision: 0, hoursApproved: 0, hoursLogged: 0 });
    const toLogbookSummary = (r: { entries: number; approved: number; needs_revision: number; hours_approved: number; hours_logged: number } | undefined): LogbookSummary =>
      r
        ? {
            entries: r.entries, approved: r.approved, pending: r.entries - r.approved, needsRevision: r.needs_revision,
            hoursApproved: r.hours_approved, hoursLogged: r.hours_logged,
          }
        : emptyLogbook();
    const LOGBOOK_AGG = `count(*)::int AS entries,
           count(*) FILTER (WHERE status = 'approved')::int AS approved,
           count(*) FILTER (WHERE status = 'needs_revision')::int AS needs_revision,
           COALESCE(sum(hours_logged) FILTER (WHERE status = 'approved'), 0)::float8 AS hours_approved,
           COALESCE(sum(hours_logged), 0)::float8 AS hours_logged`;

    const buildFacts = (row: InternshipRow, docKinds: Iterable<string>, logbook: LogbookSummary): WorkflowFacts => ({
      status: row.status,
      startDate: row.start_date,
      endDate: row.end_date,
      supervisorTeacherId: row.supervisor_teacher_id,
      professionalSupervisorName: row.professional_supervisor_name,
      reportSubmitted: row.report_submitted,
      evaluationGrade: row.evaluation_grade,
      defenseDate: row.defense_date,
      documentKinds: new Set(docKinds),
      logbook,
    });

    /** Facts + type + checklist for ONE internship, read through `db` (a transaction sees its own writes). */
    const loadWorkflow = async (db: Queryable, row: InternshipRow) => {
      const typeRow = await loadTypeRow(db, row.type_id);
      // A rejected document never counts; on a PFE-workflow type one still awaiting review does not either.
      const reviewOnly = isPfeType(typeRow) && (await loadSettings(db)).phases.documentReview;
      const docs = await db.query<{ kind: string }>(
        `SELECT DISTINCT kind FROM internships__document
          WHERE internship_id = $1 AND ${REAL_DOCUMENT_FILTER} AND superseded_at IS NULL
            AND review_status <> 'rejected' AND ($2::boolean = false OR review_status = 'validated')`,
        [row.id, reviewOnly],
      );
      const lb = await db.query<{ entries: number; approved: number; needs_revision: number; hours_approved: number; hours_logged: number }>(
        `SELECT ${LOGBOOK_AGG} FROM internships__logbook_entry WHERE internship_id = $1`,
        [row.id],
      );
      const facts = buildFacts(row, docs.map((d) => d.kind), toLogbookSummary(lb[0]));
      const type = typeRow ? toWorkflowType(typeRow) : null;
      return { typeRow, type, facts, requirements: computeRequirements(type, facts) };
    };

    /**
     * Refuse a write that breaks a calendar rule, unless staff override it with a reason of at least
     * 5 characters: then the rules broken, the actor and the reason are recorded on the file.
     */
    const assertCalendar = async (t: PluginTransaction, id: string, issues: string[], actor: InternshipActor, overrideReason: string | null | undefined): Promise<void> => {
      if (!issues.length) return;
      if (overrideReason === null || overrideReason === undefined) throw new Error(issues.join('; '));
      if (overrideReason.trim().length < 5) throw new Error('a reason of at least 5 characters is required to override the date rules');
      await recordEvent(t, id, 'calendar_override', { actor, reason: overrideReason.trim(), details: { issues } });
    };

    /**
     * Move an internship to `to`, inside the caller's transaction: the graph is
     * enforced, the type's requirements are checked (an Admin/Manager may override
     * with a written reason, recorded), the change is stamped with who and why, and
     * an event announces it. Approval chains on to `ready` (or `agreement_pending`
     * while paperwork is missing) so staff never click through a no-op step.
     */
    const transitionIn = async (
      ctx: PluginExecutionContext,
      t: PluginTransaction,
      id: string,
      to: InternshipStatus,
      opts: { actor: InternshipActor; reason?: string | null; override?: boolean; auto?: boolean; shiftDates?: boolean },
    ): Promise<InternshipStatus> => {
      let row = await fetchRowDb(t, id);
      if (!row) throw new Error('internship not found');
      const from = row.status;
      if (from === to) throw new Error(`internship is already ${to}`);
      if (!isInternshipTransitionAllowed(from, to)) throw new Error(`cannot move an internship from ${from} to ${to}`);
      // `evaluated` is entered by RECORDING a grade (evaluateIn), never by a bare status change.
      if (to === 'evaluated' && row.evaluation_grade === null) throw new Error('record the evaluation grade to mark the internship as evaluated');
      const reason = opts.reason?.trim() || null;
      if (!opts.auto && (INTERNSHIP_REASON_REQUIRED_STATUSES as readonly string[]).includes(to) && !reason) {
        throw new Error(`a reason is required to move an internship to ${to}`);
      }
      if (!opts.auto && isReturnForCorrection(from, to) && !reason) {
        throw new Error('a reason is required to send a request back for changes');
      }
      // Starting before the start date: either a recorded override (below), or the dates move so the
      // stage begins today with the same length — never a silent start "before the internship exists" (QA C4).
      const todayIso = new Date().toISOString().slice(0, 10);
      if (opts.shiftDates && to === 'in-progress' && row.start_date > todayIso) {
        const shift = Math.round((Date.parse(`${row.start_date}T00:00:00Z`) - Date.parse(`${todayIso}T00:00:00Z`)) / 86_400_000);
        const newEnd = new Date(Date.parse(`${row.end_date}T00:00:00Z`) - shift * 86_400_000).toISOString().slice(0, 10);
        await t.query(`UPDATE internships__internship SET start_date = $2::date, end_date = $3::date, updated_at = now() WHERE id = $1`, [id, todayIso, newEnd]);
        await recordEvent(t, id, 'dates_changed', {
          actor: opts.actor, reason: reason ?? 'early start',
          details: { from: { startDate: row.start_date, endDate: row.end_date }, to: { startDate: todayIso, endDate: newEnd }, earlyStart: true },
        });
        row = (await fetchRowDb(t, id))!;
      }
      const { requirements, typeRow } = await loadWorkflow(t, row);
      if (to === 'submitted' || to === 'approved') assertInternshipPeriod(typeRow, await loadSettings(t), row.start_date, row.end_date);
      // QA L2/L3/L22: a request enters validation only inside the allowed window and without
      // overlapping another live stage of the student (a draft included). Staff may override, in writing.
      if (to === 'submitted') {
        const issues = await calendarIssues(ctx, await loadSettings(t), {
          studentId: row.student_id, start: row.start_date, end: row.end_date, excludeId: row.id, window: { start: true, end: true },
        });
        // An override sent without a reason asks for one (≥ 5 characters) rather than repeating the rule.
        await assertCalendar(t, id, issues, opts.actor, opts.override ? (reason ?? '') : null);
      }
      if (isPfeType(typeRow) && (to === 'submitted' || to === 'approved')) {
        // Frozen from the academic record at submission; never taken from a request body.
        if (to === 'submitted') {
          await t.query(`UPDATE internships__internship SET speciality = $2 WHERE id = $1`, [id, await readSpeciality(ctx, row.student_id)]);
        }
      }
      const missing = missingForTransition(requirements, to);
      let overridden = false;
      if (missing.length) {
        if (!opts.override) throw new Error(`requirements not met: ${missing.join(', ')}`);
        if (!reason || reason.length < 5) throw new Error('a reason of at least 5 characters is required to override missing requirements');
        overridden = true;
      }
      const upd = await t.query<{ id: string }>(
        `UPDATE internships__internship SET status = $2, updated_at = now() WHERE id = $1 AND status = $3 RETURNING id`,
        [id, to, from],
      );
      if (!upd[0]) throw new Error('the internship was changed by someone else — reload and try again');
      await recordEvent(t, id, overridden ? 'override' : 'status_changed', {
        from, to, actor: opts.actor, reason,
        details: overridden ? { missing } : opts.auto ? { auto: true } : null,
      });
      t.emit('internships.internship.status-changed', 1, {
        id, studentId: row.student_id, supervisorTeacherId: row.supervisor_teacher_id, from, to, auto: !!opts.auto, reason,
      });
      ctx.logger.info('internship status changed', { id, from, to, overridden, auto: !!opts.auto });
      if (to !== 'approved') return to;
      const approved = (await fetchRowDb(t, id))!;
      const next = postApprovalStatus((await loadWorkflow(t, approved)).requirements);
      return transitionIn(ctx, t, id, next, { actor: SYSTEM_ACTOR, auto: true });
    };

    /** Paperwork arrived or supervisors changed: if that was all a stage in `agreement_pending` was waiting for, it is ready. */
    const autoAdvanceIn = async (ctx: PluginExecutionContext, t: PluginTransaction, id: string): Promise<void> => {
      const row = await fetchRowDb(t, id);
      if (!row || row.status !== 'agreement_pending') return;
      const { requirements } = await loadWorkflow(t, row);
      if (missingFor(requirements, 'ready').length === 0) {
        await transitionIn(ctx, t, id, 'ready', { actor: SYSTEM_ACTOR, auto: true });
      }
    };

    /** Statuses in which nothing may be changed any more. */
    const READ_ONLY_STATUSES: InternshipStatus[] = ['closed', 'cancelled', 'withdrawn'];
    /** Where logging a week makes sense. */
    const WORK_STATUSES: InternshipStatus[] = ['planned', 'ready', 'in-progress', 'completed'];
    /** Where filing a report makes sense. */
    const REPORT_STATUSES: InternshipStatus[] = ['planned', 'ready', 'in-progress', 'completed', 'evaluated'];

    const mapType = (r: TypeRow, internshipCount: number): InternshipTypeResponse => ({
      id: r.id, code: r.code, label: r.label, description: r.description,
      isDiploma: r.is_diploma,
      requiresConvention: r.requires_convention,
      requiresAcademicSupervisor: r.requires_academic_supervisor,
      requiresCompanySupervisor: r.requires_company_supervisor,
      requiresLogbook: r.requires_logbook,
      requiresReport: r.requires_report,
      requiresDefense: r.requires_defense,
      minWeeks: r.min_weeks,
      minHours: r.min_hours,
      requiredDocuments: r.required_documents ?? [],
      completionDocuments: r.completion_documents ?? [],
      pfeWorkflow: r.pfe_workflow,
      nature: (r.nature as InternshipNature | null) ?? (r.pfe_workflow ? 'pfe' : 'mandatory'),
      minMonths: r.min_months,
      maxMonths: r.max_months,
      legalReference: r.legal_reference,
      programId: r.program_id,
      cycle: r.cycle,
      studyYear: r.study_year,
      period: (r.period as InternshipPeriod | null) ?? null,
      isActive: r.is_active,
      sortOrder: r.sort_order,
      internshipCount,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    });

    /**
     * Record a grade. A typed stage must already be `completed` (its completion
     * requirements were checked on the way there) and lands in `evaluated` when the
     * type's report / defense conditions hold; an untyped legacy stage keeps its
     * original behaviour (grade + completed, or evaluated if it already was).
     */
    const evaluateIn = async (
      t: PluginTransaction,
      id: string,
      grade: number,
      validated: boolean,
      opts: { actor: InternshipActor; override?: boolean; reason?: string | null },
    ): Promise<void> => {
      const row = await fetchRowDb(t, id);
      if (!row) throw new Error('internship not found');
      const blocked: InternshipStatus[] = ['draft', 'returned', 'submitted', 'under_review', 'approved', 'agreement_pending', 'suspended', 'rejected', 'cancelled', 'withdrawn', 'closed'];
      if (blocked.includes(row.status)) throw new Error(`cannot evaluate an internship that is ${row.status}`);
      const { type, facts } = await loadWorkflow(t, row);
      let target: InternshipStatus;
      let overridden = false;
      let missing: string[] = [];
      if (type) {
        if (row.status !== 'completed' && row.status !== 'evaluated') throw new Error('mark the internship as completed before evaluating it');
        target = 'evaluated';
        missing = missingForTransition(computeRequirements(type, { ...facts, evaluationGrade: grade }), 'evaluated');
        if (missing.length) {
          const reason = opts.reason?.trim() ?? '';
          if (!opts.override) throw new Error(`requirements not met: ${missing.join(', ')}`);
          if (reason.length < 5) throw new Error('a reason of at least 5 characters is required to override missing requirements');
          overridden = true;
        }
      } else {
        target = row.status === 'completed' || row.status === 'evaluated' ? 'evaluated' : 'completed';
      }
      await t.query(
        `UPDATE internships__internship SET evaluation_grade = $2, validated = $3, status = $4, updated_at = now() WHERE id = $1`,
        [id, grade, validated, target],
      );
      await recordEvent(t, id, 'evaluated', {
        from: row.status, to: target, actor: opts.actor, reason: overridden ? opts.reason?.trim() ?? null : null,
        details: { grade, validated, ...(overridden ? { overridden: true, missing } : {}) },
      });
      t.emit('internships.internship.evaluated', 1, { id, evaluationGrade: grade, validated });
      if (target !== row.status) {
        t.emit('internships.internship.status-changed', 1, {
          id, studentId: row.student_id, supervisorTeacherId: row.supervisor_teacher_id, from: row.status, to: target, auto: false,
        });
      }
    };


    // --- status counts (dashboard + stats) -----------------------------------------
    // `filter` narrows to what a scoped caller may see (the gateway passes the
    // caller's own student ids / teacher id); no filter = the whole school.
    const statusCounts = async (db: Queryable, filter?: { studentIds?: string[]; teacherId?: string }) => {
      const where: string[] = [];
      const params: unknown[] = [];
      if (filter?.studentIds) { params.push(filter.studentIds); where.push(`student_id = ANY($${params.length}::text[])`); }
      if (filter?.teacherId) { params.push(filter.teacherId); where.push(`supervisor_teacher_id = $${params.length}`); }
      const rows = await db.query<{ status: InternshipStatus; n: number; validated: number }>(
        `SELECT status, count(*)::int AS n, count(*) FILTER (WHERE validated)::int AS validated
           FROM internships__internship ${where.length ? `WHERE ${where.join(' AND ')}` : ''} GROUP BY status`,
        params,
      );
      const byStatusAll = Object.fromEntries(INTERNSHIP_STATUSES.map((st) => [st, 0])) as Record<InternshipStatus, number>;
      let total = 0;
      let validated = 0;
      for (const r of rows) {
        if (r.status in byStatusAll) byStatusAll[r.status] = r.n;
        total += r.n;
        validated += r.validated;
      }
      const c = byStatusAll;
      return {
        total,
        validated,
        byStatusAll,
        pipeline: c.draft + c.returned + c.submitted + c.under_review,
        // Legacy four-bucket view (see InternshipDashboardResponse).
        byStatus: {
          planned: c.planned + c.approved + c.agreement_pending + c.ready,
          inProgress: c['in-progress'] + c.suspended,
          completed: c.completed + c.evaluated + c.closed,
          cancelled: c.cancelled + c.rejected + c.withdrawn,
        },
      };
    };

    const mapEvent = (r: EventRow): InternshipEventResponse => ({
      id: r.id, internshipId: r.internship_id, kind: r.kind, fromStatus: r.from_status, toStatus: r.to_status,
      actorId: r.actor_id, actorName: r.actor_name, actorRole: r.actor_role, reason: r.reason, details: r.details, createdAt: r.created_at,
    });

    // --- internship types (configuration) -------------------------------------------
    const isUniqueViolation = (err: unknown): boolean => /duplicate key|unique constraint/i.test(String((err as Error)?.message ?? err));

    reg.onRequest('types.list', 1, async (payload, ctx) => {
      const activeOnly = (payload as { activeOnly?: unknown } | null)?.activeOnly === true;
      const programId = String((payload as { programId?: unknown } | null)?.programId ?? '').trim() || null;
      const rows = await ctx.db.query<TypeRow & { cnt: number }>(
        `SELECT ${TYPE_COLUMNS},
                (SELECT count(*)::int FROM internships__internship i WHERE i.type_id = internships__type.id) AS cnt
           FROM internships__type
          WHERE ($1::boolean = false OR is_active)
            AND ($2::text IS NULL OR program_id IS NULL OR program_id = $2)
          ORDER BY sort_order, label`,
        [activeOnly, programId],
      );
      const settings = await loadSettings(ctx.db);
      return {
        types: rows.map((r) => ({
          ...mapType(r, r.cnt),
          periodMonths: periodBounds(r, settings),
        })),
      };
    });

    /** One INSERT for a validated type (the form and the presets). Emits the change event. */
    const insertType = async (t: PluginTransaction, p: CreateInternshipTypeDto): Promise<string> => {
      const rows = await t.query<{ id: string }>(
        `INSERT INTO internships__type
           (code, label, description, is_diploma, requires_convention, requires_academic_supervisor, requires_company_supervisor,
            requires_logbook, requires_report, requires_defense, min_weeks, min_hours, required_documents, completion_documents,
            legal_reference, program_id, is_active, sort_order, pfe_workflow, min_months, max_months, nature,
            cycle, study_year, period)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
         RETURNING id::text AS id`,
        [
          p.code, p.label, p.description ?? null, p.isDiploma, p.requiresConvention, p.requiresAcademicSupervisor,
          p.requiresCompanySupervisor, p.requiresLogbook, p.requiresReport, p.requiresDefense, p.minWeeks ?? null, p.minHours ?? null,
          JSON.stringify(p.requiredDocuments), JSON.stringify(p.completionDocuments), p.legalReference ?? null, p.programId ?? null,
          p.isActive, p.sortOrder, p.pfeWorkflow, p.minMonths ?? null, p.maxMonths ?? null,
          p.nature ?? (p.pfeWorkflow ? 'pfe' : 'mandatory'),
          p.cycle || null, p.studyYear ?? null, p.period ?? null,
        ],
      );
      t.emit('internships.type.changed', 1, { id: rows[0].id });
      return rows[0].id;
    };

    reg.onRequest('types.create', 1, async (payload, ctx) => {
      const parsed = CreateInternshipTypeSchema.safeParse(payload);
      if (!parsed.success) throw new Error(`invalid internship type: ${parsed.error.issues[0]?.message ?? 'check the fields'}`);
      const p = parsed.data;
      await assertDocumentCodes(ctx.db, [...p.requiredDocuments, ...p.completionDocuments]);
      if (p.minMonths != null && p.maxMonths != null && p.minMonths > p.maxMonths) throw new Error('minMonths must not exceed maxMonths');
      let id: string;
      try {
        id = await ctx.tx((t) => insertType(t, p));
      } catch (err) {
        if (isUniqueViolation(err)) throw new Error('an internship type with that code already exists');
        throw err;
      }
      return { type: mapType((await loadTypeRow(ctx.db, id))!, 0) };
    });

    /**
     * Apply a ready-made set of types (INTERNSHIP_PATH_PRESETS). Creates the types whose code is
     * missing and leaves every existing one exactly as the school left it, so applying twice — or
     * after editing — changes nothing. A preset document the school switched off is left out.
     */
    reg.onRequest('types.applyPreset', 1, async (payload, ctx) => {
      const preset = String((payload as { preset?: unknown } | null)?.preset ?? '');
      if (!(INTERNSHIP_PATH_PRESETS as readonly string[]).includes(preset)) throw new Error('unknown preset');
      const wanted = PATH_PRESETS[preset as keyof typeof PATH_PRESETS];
      const active = new Set((await ctx.db.query<{ code: string }>(
        `SELECT code FROM internships__document_type WHERE is_active`,
      )).map((r) => r.code));
      const created: string[] = [];
      const skipped: string[] = [];
      await ctx.tx(async (t) => {
        const existing = new Set((await t.query<{ code: string }>(
          `SELECT code FROM internships__type WHERE code = ANY($1::text[])`, [wanted.map((w) => w.code)],
        )).map((r) => r.code));
        for (const w of wanted) {
          if (existing.has(w.code)) { skipped.push(w.code); continue; }
          const parsed = CreateInternshipTypeSchema.parse({
            ...w,
            requiredDocuments: w.requiredDocuments.filter((c) => active.has(c)),
            completionDocuments: w.completionDocuments.filter((c) => active.has(c)),
          });
          await insertType(t, parsed);
          created.push(w.code);
        }
      });
      ctx.logger.info('internship type preset applied', { preset, created: created.length, skipped: skipped.length });
      return { created, skipped };
    });

    reg.onRequest('types.update', 1, async (payload, ctx) => {
      const id = parseId((payload as { id?: unknown } | null)?.id);
      if (!id) throw new Error('id is required');
      const parsed = UpdateInternshipTypeSchema.safeParse(payload);
      if (!parsed.success) throw new Error(`invalid internship type: ${parsed.error.issues[0]?.message ?? 'check the fields'}`);
      const p = parsed.data;
      const sets: string[] = [];
      const params: unknown[] = [id];
      const set = (col: string, val: unknown, cast = '') => { params.push(val); sets.push(`${col} = $${params.length}${cast}`); };
      if (p.code !== undefined) set('code', p.code);
      if (p.label !== undefined) set('label', p.label);
      if (p.description !== undefined) set('description', p.description);
      if (p.isDiploma !== undefined) set('is_diploma', p.isDiploma);
      if (p.requiresConvention !== undefined) set('requires_convention', p.requiresConvention);
      if (p.requiresAcademicSupervisor !== undefined) set('requires_academic_supervisor', p.requiresAcademicSupervisor);
      if (p.requiresCompanySupervisor !== undefined) set('requires_company_supervisor', p.requiresCompanySupervisor);
      if (p.requiresLogbook !== undefined) set('requires_logbook', p.requiresLogbook);
      if (p.requiresReport !== undefined) set('requires_report', p.requiresReport);
      if (p.requiresDefense !== undefined) set('requires_defense', p.requiresDefense);
      if (p.minWeeks !== undefined) set('min_weeks', p.minWeeks);
      if (p.minHours !== undefined) set('min_hours', p.minHours);
      if (p.requiredDocuments !== undefined) set('required_documents', JSON.stringify(p.requiredDocuments), '::jsonb');
      if (p.completionDocuments !== undefined) set('completion_documents', JSON.stringify(p.completionDocuments), '::jsonb');
      if (p.legalReference !== undefined) set('legal_reference', p.legalReference);
      if (p.programId !== undefined) set('program_id', p.programId);
      if (p.isActive !== undefined) set('is_active', p.isActive);
      if (p.sortOrder !== undefined) set('sort_order', p.sortOrder);
      if (p.pfeWorkflow !== undefined) set('pfe_workflow', p.pfeWorkflow);
      if (p.nature !== undefined) set('nature', p.nature);
      if (p.minMonths !== undefined) set('min_months', p.minMonths);
      if (p.maxMonths !== undefined) set('max_months', p.maxMonths);
      if (p.cycle !== undefined) set('cycle', p.cycle || null);
      if (p.studyYear !== undefined) set('study_year', p.studyYear);
      if (p.period !== undefined) set('period', p.period);
      // Only a document ADDED to the type must be switched on. One the type already lists may have been
      // switched off since (before QA C2 refused that), and must not block every other edit of the
      // type, unticking it included (feedback #671).
      const current = await loadTypeRow(ctx.db, id);
      if (!current) throw new Error('internship type not found');
      const listed = new Set([...(current.required_documents ?? []), ...(current.completion_documents ?? [])]);
      await assertDocumentCodes(ctx.db, [...(p.requiredDocuments ?? []), ...(p.completionDocuments ?? [])].filter((c) => !listed.has(c)));
      try {
        await ctx.tx(async (t) => {
          const rows = await t.query<{ id: string }>(`UPDATE internships__type SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING id`, params);
          if (!rows[0]) throw new Error('internship type not found');
          t.emit('internships.type.changed', 1, { id });
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw new Error('an internship type with that code already exists');
        throw err;
      }
      const count = (await ctx.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM internships__internship WHERE type_id = $1`, [id]))[0]?.n ?? 0;
      return { type: mapType((await loadTypeRow(ctx.db, id))!, count) };
    });

    reg.onRequest('types.delete', 1, async (payload, ctx) => {
      const id = parseId((payload as { id?: unknown } | null)?.id);
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const used = (await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM internships__internship WHERE type_id = $1`, [id]))[0]?.n ?? 0;
        if (used > 0) throw new Error('this internship type is in use; deactivate it instead of deleting it');
        const rows = await t.query<{ id: string }>(`DELETE FROM internships__type WHERE id = $1 RETURNING id`, [id]);
        if (!rows[0]) throw new Error('internship type not found');
        t.emit('internships.type.changed', 1, { id });
      });
      return { id, deleted: true };
    });

    // --- study path -------------------------------------------------------------------
    /**
     * Where a student stands, from their records only: the programme's level is the cycle, the
     * class/cohort level gives the year. Best-effort over the bus: a plugin that does not answer
     * leaves that part null, and a null part never locks a type (pathLock).
     */
    const readStanding = async (ctx: PluginExecutionContext, studentId: string): Promise<InternshipStanding> => {
      const res = await ctx.request('students', 'get', 1, { id: studentId });
      const st = res.ok ? ((res.payload as { student?: Record<string, unknown> }).student ?? {}) : {};
      const text = (v: unknown): string | null => (v == null || String(v).trim() === '' ? null : String(v).trim());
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
    };

    reg.onRequest('path.standing', 1, async (payload, ctx) => {
      const studentId = String((payload as { studentId?: unknown } | null)?.studentId ?? '').trim();
      if (!studentId) throw new Error('studentId is required');
      return { standing: await readStanding(ctx, studentId) };
    });

    /** Refuse a type the student's year or cycle has not opened. The gateway calls it on the STUDENT's own requests only. */
    reg.onRequest('path.check', 1, async (payload, ctx) => {
      const studentId = String((payload as { studentId?: unknown } | null)?.studentId ?? '').trim();
      const typeId = parseId((payload as { typeId?: unknown } | null)?.typeId);
      if (!studentId || !typeId) return { ok: true };
      const tr = await loadTypeRow(ctx.db, typeId);
      if (!tr || tr.study_year == null) return { ok: true };
      const lock = pathLock({ cycle: tr.cycle, studyYear: tr.study_year, programId: tr.program_id }, await readStanding(ctx, studentId));
      if (lock && 'opensInYear' in lock) throw new Error(`this internship opens in year ${lock.opensInYear} of your studies`);
      if (lock) throw new Error(`this internship belongs to the ${lock.otherCycle} cycle`);
      return { ok: true };
    });

    /** Archive or restore a file (staff only; the gateway checks the caller). The status is left as it is. */
    reg.onRequest('setArchived', 1, async (payload, ctx) => {
      const id = parseId((payload as { id?: unknown }).id);
      if (!id) throw new Error('id is required');
      const archived = (payload as { archived?: unknown }).archived;
      if (typeof archived !== 'boolean') throw new Error('archived must be true or false');
      const actor = actorOf(payload);
      await ctx.tx(async (t) => {
        const cur = await fetchRowDb(t, id);
        if (!cur) throw new Error('internship not found');
        // Already in the asked state: nothing to record.
        if (!!cur.archived_at === archived) return;
        if (archived) {
          await t.query(`UPDATE internships__internship SET archived_at = now(), archived_by = $2, updated_at = now() WHERE id = $1`, [id, actor.id]);
        } else {
          await t.query(`UPDATE internships__internship SET archived_at = NULL, archived_by = NULL, updated_at = now() WHERE id = $1`, [id]);
        }
        await recordEvent(t, id, archived ? 'archived' : 'unarchived', { actor });
      });
      ctx.logger.info(archived ? 'internship archived' : 'internship restored', { id });
      return { internship: await resolveOne(ctx, (await fetchRow(ctx, id))!) };
    });

    // --- lifecycle ------------------------------------------------------------------
    reg.onRequest('transition', 1, async (payload, ctx) => {
      const id = parseId((payload as { id?: unknown } | null)?.id);
      if (!id) throw new Error('id is required');
      const parsed = TransitionInternshipSchema.safeParse(payload);
      if (!parsed.success) throw new Error('a valid status is required');
      const p = parsed.data;
      const actor = actorOf(payload);
      await ctx.tx((t) => transitionIn(ctx, t, id, p.status, { actor, reason: p.reason, override: p.override === true, shiftDates: p.shiftDates === true }));
      return { internship: await resolveOne(ctx, (await fetchRow(ctx, id))!) };
    });

    const requirementsFor = (row: InternshipRow, w: Awaited<ReturnType<typeof loadWorkflow>>): InternshipRequirementsResponse => ({
      internshipId: row.id,
      status: row.status,
      type: w.typeRow ? { id: w.typeRow.id, code: w.typeRow.code, label: w.typeRow.label } : null,
      requirements: w.requirements,
      transitions: transitionOptions(row.status, w.requirements),
    });

    reg.onRequest('getRequirements', 1, async (payload, ctx) => {
      const row = await fetchRow(ctx, String((payload as { id?: unknown } | null)?.id ?? ''));
      if (!row) throw new Error('internship not found');
      return { requirements: requirementsFor(row, await loadWorkflow(ctx.db, row)) };
    });

    reg.onRequest('listEvents', 1, async (payload, ctx) => {
      const id = parseId((payload as { id?: unknown } | null)?.id);
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<EventRow>(
        `SELECT ${EVENT_COLUMNS} FROM internships__event WHERE internship_id = $1 ORDER BY created_at DESC, id DESC LIMIT 200`,
        [id],
      );
      return { events: rows.map(mapEvent) };
    });

    // Supervision journal: a meeting held, a difficulty raised, feedback given. Internal — the gateway
    // hides these from the student; they are part of the history staff and the supervisor see.
    reg.onRequest('addNote', 1, async (payload, ctx) => {
      const id = parseId((payload as { id?: unknown } | null)?.id);
      if (!id) throw new Error('id is required');
      const text = String((payload as { text?: unknown }).text ?? '').trim();
      if (!text) throw new Error('text is required');
      if (text.length > 2000) throw new Error('text must be 2000 characters or fewer');
      const rawCategory = String((payload as { category?: unknown }).category ?? 'feedback');
      const category = ['meeting', 'difficulty', 'feedback'].includes(rawCategory) ? rawCategory : 'feedback';
      const actor = actorOf(payload);
      await ctx.tx(async (t) => {
        if (!(await fetchRowDb(t, id))) throw new Error('internship not found');
        await recordEvent(t, id, 'note', { actor, reason: text, details: { category } });
      });
      return { ok: true };
    });

    // The office tells the student about a problem on the file (feedback after #664). Unlike a note it is
    // addressed TO the student, so it stays in the history they read; the status is not touched. The
    // gateway sends the notification and the e-mail.
    reg.onRequest('reportProblem', 1, async (payload, ctx) => {
      const id = parseId((payload as { id?: unknown } | null)?.id);
      if (!id) throw new Error('id is required');
      const message = String((payload as { message?: unknown }).message ?? '').trim();
      if (!message) throw new Error('message is required');
      if (message.length > 2000) throw new Error('message must be 2000 characters or fewer');
      const actor = actorOf(payload);
      return ctx.tx(async (t) => {
        const row = await fetchRowDb(t, id);
        if (!row) throw new Error('internship not found');
        if (READ_ONLY_STATUSES.includes(row.status)) throw new Error(`internship is ${row.status}: nothing can be reported on it`);
        await recordEvent(t, id, 'problem_reported', { actor, reason: message });
        return { ok: true, studentId: row.student_id, subject: row.subject };
      });
    });

    // Everything the detail panel needs in one round trip.
    reg.onRequest('getOverview', 1, async (payload, ctx) => {
      const row = await fetchRow(ctx, String((payload as { id?: unknown } | null)?.id ?? ''));
      if (!row) throw new Error('internship not found');
      const w = await loadWorkflow(ctx.db, row);
      const events = await ctx.db.query<EventRow>(
        `SELECT ${EVENT_COLUMNS} FROM internships__event WHERE internship_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100`,
        [row.id],
      );
      const pfeSettings = isPfeType(w.typeRow) ? await loadSettings(ctx.db) : null;
      // Every internship keeps the daily journal when the school has it on (feedback #529).
      const dailyJournal = (pfeSettings ?? (await loadSettings(ctx.db))).phases.journal;
      // Same rule as assertReportAllowed: the report button is not offered before the company's authorization (QA L6).
      const reportAllowed = !pfeSettings || row.company_authorized || !pfeSettings.companyAuthorization.requiredForReport;
      const nextAction = computeNextAction(w.type, w.facts, w.requirements);
      if (dailyJournal && (nextAction.code === 'fill_logbook' || nextAction.code === 'fix_logbook')) nextAction.params = { ...(nextAction.params ?? {}), daily: 1 };
      const overview: InternshipOverviewResponse = {
        internship: await resolveOne(ctx, row),
        requirements: requirementsFor(row, w),
        nextAction,
        events: events.map(mapEvent),
        logbook: w.facts.logbook,
        dailyJournal,
        reportAllowed,
      };
      return { overview };
    });

    // --- "needs attention" + deadlines ------------------------------------------------
    reg.onRequest('getAttention', 1, async (_payload, ctx) => {
      // Drafts are the student's own business until submitted; terminal states need nothing.
      const rows = await ctx.db.query<InternshipRow>(
        `SELECT ${COLUMNS} FROM internships__internship WHERE status NOT IN ('closed','cancelled','withdrawn','rejected','draft','returned') AND archived_at IS NULL`,
      );
      const ids = rows.map((r) => r.id);
      const docRows = ids.length
        ? await ctx.db.query<{ internship_id: string; kind: string }>(
            `SELECT DISTINCT internship_id::text AS internship_id, kind FROM internships__document
              WHERE internship_id = ANY($1::bigint[]) AND ${REAL_DOCUMENT_FILTER}`,
            [ids],
          )
        : [];
      const lbRows = ids.length
        ? await ctx.db.query<{ internship_id: string; entries: number; approved: number; needs_revision: number; hours_approved: number; hours_logged: number; to_review: number }>(
            `SELECT internship_id::text AS internship_id, ${LOGBOOK_AGG}, count(*) FILTER (WHERE status = 'submitted')::int AS to_review
               FROM internships__logbook_entry WHERE internship_id = ANY($1::bigint[]) GROUP BY internship_id`,
            [ids],
          )
        : [];
      const typeRows = await ctx.db.query<TypeRow>(`SELECT ${TYPE_COLUMNS} FROM internships__type`);
      const types = new Map(typeRows.map((tr) => [tr.id, tr]));
      const docsBy = new Map<string, Set<string>>();
      for (const d of docRows) {
        if (!docsBy.has(d.internship_id)) docsBy.set(d.internship_id, new Set());
        docsBy.get(d.internship_id)!.add(d.kind);
      }
      const lbBy = new Map(lbRows.map((l) => [l.internship_id, l]));

      const counts = Object.fromEntries(INTERNSHIP_ATTENTION_FLAGS.map((f) => [f, 0])) as Record<InternshipAttentionFlag, number>;
      const flagged: Array<{ row: InternshipRow; flags: InternshipAttentionFlag[]; missing: string[]; weight: number; typeLabel: string | null }> = [];
      for (const row of rows) {
        const tr = row.type_id ? types.get(row.type_id) ?? null : null;
        const type = tr ? toWorkflowType(tr) : null;
        const lb = lbBy.get(row.id);
        const facts = buildFacts(row, docsBy.get(row.id) ?? [], toLogbookSummary(lb));
        const requirements = computeRequirements(type, facts);
        const { flags, missing } = computeAttentionFlags({
          status: row.status, startDate: row.start_date, endDate: row.end_date, facts, type, requirements, logbookToReview: lb?.to_review ?? 0,
        });
        if (!flags.length) continue;
        for (const f of flags) counts[f] += 1;
        flagged.push({ row, flags, missing, weight: attentionWeight(flags), typeLabel: tr?.label ?? null });
      }
      flagged.sort((a, b) => b.weight - a.weight || a.row.start_date.localeCompare(b.row.start_date));
      const top = flagged.slice(0, 300);

      const names = new Map<string, string>();
      if (top.length) {
        const sres = await ctx.request('students', 'getBasics', 1, { ids: [...new Set(top.map((x) => x.row.student_id))] });
        if (sres.ok) for (const s of ((sres.payload as { students?: Array<{ id: string; name: string }> }).students ?? [])) names.set(String(s.id), s.name);
      }
      const items: InternshipAttentionItem[] = top.map((x) => ({
        internshipId: x.row.id,
        studentId: x.row.student_id,
        studentName: names.get(String(x.row.student_id)) ?? null,
        company: x.row.company,
        status: x.row.status,
        typeLabel: x.typeLabel,
        startDate: x.row.start_date,
        endDate: x.row.end_date,
        flags: x.flags,
        missing: x.missing,
      }));
      const attention: InternshipAttentionResponse = { counts, items };
      return { attention };
    });

    /**
     * The only "scheduler" this module has: an idempotent pass that staff screens
     * trigger (there is no cron in the platform). It promotes a stage whose
     * paperwork is now complete, starts a `ready` stage on its start date, and
     * nudges the student once a week about what is still missing. It never touches
     * legacy `planned` rows or anything already running.
     */
    reg.onRequest('sweep', 1, async (_payload, ctx) => {
      const today = new Date().toISOString().slice(0, 10);
      const rows = await ctx.db.query<InternshipRow>(
        `SELECT ${COLUMNS} FROM internships__internship WHERE status IN ('approved','agreement_pending','ready')`,
      );
      let promoted = 0;
      let started = 0;
      let reminded = 0;
      for (const row of rows) {
        const result = await ctx.tx(async (t) => {
          const cur = await fetchRowDb(t, row.id);
          if (!cur) return 'none' as const;
          let status = cur.status;
          let did: 'promoted' | 'started' | 'none' = 'none';
          if (status === 'agreement_pending' || status === 'approved') {
            const { requirements } = await loadWorkflow(t, cur);
            if (missingFor(requirements, 'ready').length === 0) {
              status = await transitionIn(ctx, t, cur.id, 'ready', { actor: SYSTEM_ACTOR, auto: true });
              did = 'promoted';
            }
          }
          if (status === 'ready' && cur.start_date <= today) {
            const fresh = (await fetchRowDb(t, cur.id))!;
            const { requirements } = await loadWorkflow(t, fresh);
            if (missingFor(requirements, 'in-progress').length === 0) {
              await transitionIn(ctx, t, cur.id, 'in-progress', { actor: SYSTEM_ACTOR, auto: true });
              did = 'started';
            }
          }
          return did;
        });
        if (result === 'promoted') promoted += 1;
        if (result === 'started') started += 1;

        // Reminder: start within a week, something mandatory still missing, none sent in the last 7 days.
        const after = await fetchRow(ctx, row.id);
        if (!after || !['approved', 'agreement_pending', 'ready'].includes(after.status)) continue;
        const toStart = daysBetween(today, after.start_date);
        if (toStart > 7) continue;
        const { requirements } = await loadWorkflow(ctx.db, after);
        const missing = missingFor(requirements, 'in-progress');
        if (!missing.length) continue;
        const recent = await ctx.db.query<{ id: string }>(
          `SELECT id::text AS id FROM internships__event WHERE internship_id = $1 AND kind = 'reminder' AND created_at > now() - interval '7 days' LIMIT 1`,
          [after.id],
        );
        if (recent[0]) continue;
        await ctx.tx(async (t) => {
          await recordEvent(t, after.id, 'reminder', { actor: SYSTEM_ACTOR, details: { missing, startDate: after.start_date } });
          t.emit('internships.internship.reminder', 1, { id: after.id, studentId: after.student_id, missing, startDate: after.start_date });
        });
        reminded += 1;
      }
      return { promoted, started, reminded };
    });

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
      entryDate: r.entry_date,
      difficulties: r.difficulties,
      workMode: r.work_mode,
      milestoneIds: (r.milestone_ids ?? []).map(String),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    });

    // --- existing internship CRUD / docs / report / stats / companies / offers / applications / dashboard ---
    // (handlers below are preserved and extended)

    /** A type must exist, be active, and (when scoped to a programme) match the student's programme. */
    const assertType = async (db: Queryable, typeId: string, studentId: string | null, ctx: PluginExecutionContext): Promise<TypeRow> => {
      const tr = await loadTypeRow(db, typeId);
      if (!tr) throw new Error('internship type not found');
      if (!tr.is_active) throw new Error('this internship type is not active');
      if (tr.program_id && studentId) {
        const res = await ctx.request('students', 'get', 1, { id: studentId });
        const prog = res.ok ? (res.payload as { student?: { program_id?: unknown } }).student?.program_id : null;
        if (prog != null && String(prog) !== String(tr.program_id)) throw new Error('this internship type is not available for the student’s programme');
      }
      return tr;
    };

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateInternshipSchema.safeParse(payload);
      if (!parsed.success) throw new Error(contactIssue(parsed.error) ?? 'studentId, company, subject, startDate and endDate are required');
      const p = parsed.data;
      const actor = actorOf(payload);
      if (p.endDate < p.startDate) throw new Error('endDate must be on or after startDate');
      await assertStudent(ctx, p.studentId);
      if (p.supervisorTeacherId) await assertTeacher(ctx, p.supervisorTeacherId);
      const typeRow = p.typeId ? await assertType(ctx.db, p.typeId, p.studentId, ctx) : null;
      assertInternshipPeriod(typeRow, await loadSettings(ctx.db), p.startDate, p.endDate);
      await assertSupervisorNotStudent(ctx, p.professionalSupervisorEmail);
      const supervisorName = supervisorDisplayName(p.professionalSupervisorFirstName, p.professionalSupervisorLastName, p.professionalSupervisorName);
      const speciality = isPfeType(typeRow) ? await readSpeciality(ctx, p.studentId) : null;
      const matched = p.companyId ? null : await matchCompany(ctx, p.company, actor.id);
      const id = await ctx.tx(async (t) => {
        const company = p.companyId ? null : await companyFor(t, ctx.tenantId, p.company, matched);
        const rows = await t.query<{ id: string }>(
          `INSERT INTO internships__internship
             (student_id, supervisor_teacher_id, professional_supervisor_name, professional_supervisor_email,
              professional_supervisor_phone, company, company_id, subject, description, start_date, end_date, compensation, status, skills, type_id,
              speciality, company_supervisor_first_name, company_supervisor_last_name)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::date,$11::date,$12,$13,$14,$15::bigint,$16,$17,$18)
           RETURNING id`,
          [
            p.studentId, p.supervisorTeacherId ?? null, supervisorName,
            p.professionalSupervisorEmail?.trim() ?? null, p.professionalSupervisorPhone?.trim() ?? null,
            company?.name ?? p.company.trim(), p.companyId ?? company?.id ?? null, p.subject.trim(), p.description?.trim() ?? null,
            p.startDate, p.endDate, p.compensation ?? null, p.status, formatSkills(p.skills), p.typeId ?? null,
            speciality, p.professionalSupervisorFirstName ?? null, p.professionalSupervisorLastName ?? null,
          ],
        );
        await recordEvent(t, rows[0].id, 'created', { to: p.status, actor, details: { typeId: p.typeId ?? null } });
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
      if (!parsed.success) throw new Error(contactIssue(parsed.error) ?? 'at least one field is required');
      const p = parsed.data;
      const actor = actorOf(payload);
      const byStaff = (payload as { byStaff?: unknown }).byStaff === true;
      if (p.supervisorTeacherId) await assertTeacher(ctx, p.supervisorTeacherId);
      if (p.professionalSupervisorEmail) await assertSupervisorNotStudent(ctx, p.professionalSupervisorEmail);
      // A company typed on the file (no id chosen) joins the school's list, as on creation.
      const renamesCompany = p.company !== undefined && p.companyId === undefined;
      const matchedCompany = renamesCompany ? await matchCompany(ctx, p.company!, actor.id) : null;
      await ctx.tx(async (t) => {
        const cur = await fetchRowDb(t, id);
        if (!cur) throw new Error('internship not found');
        if (READ_ONLY_STATUSES.includes(cur.status)) throw new Error(`internship is ${cur.status} and can no longer be edited`);
        const effStart = p.startDate ?? cur.start_date;
        const effEnd = p.endDate ?? cur.end_date;
        if (effEnd < effStart) throw new Error('endDate must be on or after startDate');
        if (p.typeId && p.typeId !== cur.type_id) await assertType(t, p.typeId, cur.student_id, ctx);
        if (p.defenseDate && Number.isNaN(Date.parse(p.defenseDate))) throw new Error('defenseDate must be a valid date');
        const effType = await loadTypeRow(t, p.typeId !== undefined ? (p.typeId ?? null) : cur.type_id);
        if (effStart !== cur.start_date || effEnd !== cur.end_date || p.typeId !== undefined) {
          assertInternshipPeriod(effType, await loadSettings(t), effStart, effEnd);
        }
        // On a PFE dossier with matching, the academic supervisor is set ONLY by a validated
        // supervision proposal: that is where the quota is enforced and the change audited.
        if (p.supervisorTeacherId !== undefined && String(p.supervisorTeacherId ?? '') !== String(cur.supervisor_teacher_id ?? '')
          && isPfeType(effType) && (await loadSettings(t)).phases.matching) {
          throw new Error('on a PFE internship the academic supervisor changes only through a supervision proposal validated by the administration');
        }

        const reason = p.reason?.trim() || null;
        const datesChanged = effStart !== cur.start_date || effEnd !== cur.end_date;
        // QA L2/L3/L22: new dates on a file the office handles (or one already in validation) meet the
        // calendar rules now — a student's own draft meets them when it is submitted. Only the side
        // that moves is held to the window: extending a stage that began months ago stays possible.
        if (datesChanged && (byStaff || !(STUDENT_EDITABLE_STATUSES as readonly string[]).includes(cur.status))) {
          const issues = await calendarIssues(ctx, await loadSettings(t), {
            studentId: cur.student_id, start: effStart, end: effEnd, excludeId: cur.id,
            window: { start: effStart !== cur.start_date, end: effEnd !== cur.end_date },
          });
          await assertCalendar(t, id, issues, actor, p.override ? (p.overrideReason ?? '') : null);
        }
        // Once the stage has begun, moving its dates is an extension / shortening, not a typo: say why.
        const STARTED: InternshipStatus[] = ['in-progress', 'suspended', 'completed', 'evaluated'];
        if (datesChanged && STARTED.includes(cur.status) && (reason?.length ?? 0) < 3) {
          throw new Error('a reason is required to change the dates of an internship that has started');
        }

        const sets: string[] = [];
        const params: unknown[] = [id];
        // Column names below are literals; every VALUE goes through a placeholder.
        const set = (col: string, val: unknown, cast = '') => { params.push(val); sets.push(`${col} = $${params.length}${cast}`); };
        const newTeacher = p.supervisorTeacherId === undefined ? cur.supervisor_teacher_id : (p.supervisorTeacherId ?? null);
        const newCompanySup = p.professionalSupervisorName !== undefined
          ? (p.professionalSupervisorName?.trim() || null)
          : p.professionalSupervisorFirstName !== undefined || p.professionalSupervisorLastName !== undefined
            ? supervisorDisplayName(
              p.professionalSupervisorFirstName !== undefined ? p.professionalSupervisorFirstName : cur.company_supervisor_first_name,
              p.professionalSupervisorLastName !== undefined ? p.professionalSupervisorLastName : cur.company_supervisor_last_name, null)
            : cur.professional_supervisor_name;
        if (p.supervisorTeacherId !== undefined) set('supervisor_teacher_id', p.supervisorTeacherId);
        if (p.professionalSupervisorFirstName !== undefined || p.professionalSupervisorLastName !== undefined) {
          const first = p.professionalSupervisorFirstName !== undefined ? (p.professionalSupervisorFirstName?.trim() || null) : cur.company_supervisor_first_name;
          const last = p.professionalSupervisorLastName !== undefined ? (p.professionalSupervisorLastName?.trim() || null) : cur.company_supervisor_last_name;
          set('company_supervisor_first_name', first);
          set('company_supervisor_last_name', last);
          if (p.professionalSupervisorName === undefined) set('professional_supervisor_name', supervisorDisplayName(first, last, null));
        }
        if (p.professionalSupervisorName !== undefined) set('professional_supervisor_name', p.professionalSupervisorName?.trim() || null);
        if (p.professionalSupervisorEmail !== undefined) {
          set('professional_supervisor_email', p.professionalSupervisorEmail?.trim() || null);
          // Another e-mail is another person: the provisioned account no longer belongs to this stage.
          if ((p.professionalSupervisorEmail?.trim().toLowerCase() || null) !== (cur.professional_supervisor_email?.trim().toLowerCase() || null)) {
            sets.push('company_supervisor_user_id = NULL');
          }
        }
        if (p.professionalSupervisorPhone !== undefined) set('professional_supervisor_phone', p.professionalSupervisorPhone?.trim() || null);
        const listed = renamesCompany ? await companyFor(t, ctx.tenantId, p.company!, matchedCompany) : null;
        if (p.company !== undefined) set('company', listed?.name ?? p.company.trim());
        if (p.companyId !== undefined) set('company_id', p.companyId, '::bigint');
        else if (listed) set('company_id', listed.id, '::bigint');
        if (p.subject !== undefined) set('subject', p.subject.trim());
        if (p.description !== undefined) set('description', p.description?.trim() ?? null);
        if (p.startDate !== undefined) set('start_date', p.startDate, '::date');
        if (p.endDate !== undefined) set('end_date', p.endDate, '::date');
        if (p.compensation !== undefined) set('compensation', p.compensation, '::numeric');
        if (p.skills !== undefined) set('skills', formatSkills(p.skills));
        if (p.typeId !== undefined) set('type_id', p.typeId, '::bigint');
        if (p.defenseDate !== undefined) set('defense_date', p.defenseDate, '::timestamptz');
        if (p.defenseLocation !== undefined) set('defense_location', p.defenseLocation?.trim() || null);
        if (p.defenseJury !== undefined) set('defense_jury', p.defenseJury?.trim() || null);
        const supervisorsChanged = newTeacher !== cur.supervisor_teacher_id || newCompanySup !== cur.professional_supervisor_name;
        // The admin sign-off covered the OLD assignment; a new supervisor needs a new one.
        if (supervisorsChanged && cur.supervisors_validated) sets.push('supervisors_validated = false');
        if (sets.length) {
          await t.query(`UPDATE internships__internship SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, params);
        }

        if (datesChanged) {
          await recordEvent(t, id, 'dates_changed', {
            actor, reason, details: { from: { startDate: cur.start_date, endDate: cur.end_date }, to: { startDate: effStart, endDate: effEnd } },
          });
        }
        if (supervisorsChanged) {
          await recordEvent(t, id, 'supervisor_changed', {
            actor, reason,
            details: { academic: { from: cur.supervisor_teacher_id, to: newTeacher }, company: { from: cur.professional_supervisor_name, to: newCompanySup } },
          });
        }
        if (p.typeId !== undefined && (p.typeId ?? null) !== cur.type_id) {
          await recordEvent(t, id, 'type_changed', { actor, details: { from: cur.type_id, to: p.typeId ?? null } });
        }
        if (p.defenseDate !== undefined || p.defenseLocation !== undefined || p.defenseJury !== undefined) {
          await recordEvent(t, id, 'defense_scheduled', {
            actor, details: { date: p.defenseDate ?? cur.defense_date, location: p.defenseLocation ?? cur.defense_location, jury: p.defenseJury ?? cur.defense_jury },
          });
        }
        t.emit('internships.internship.updated', 1, { id });
        if (p.status && p.status !== cur.status) await transitionIn(ctx, t, id, p.status, { actor, reason });
        else await autoAdvanceIn(ctx, t, id);
      });
      ctx.logger.info('internship updated', { id });
      return { internship: await resolveOne(ctx, (await fetchRow(ctx, id))!) };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const cur = await fetchRowDb(t, id);
        if (!cur) throw new Error('internship not found');
        // An evaluated / closed stage is part of the student's record: it is closed, never erased.
        if (cur.status === 'evaluated' || cur.status === 'closed') throw new Error(`an ${cur.status} internship cannot be deleted`);
        await t.query('DELETE FROM internships__internship WHERE id = $1', [id]);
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

    /** PFE workflow: the final report waits for the company's authorization (hard rule, every path). */
    const assertReportAllowed = async (db: Queryable, row: InternshipRow): Promise<void> => {
      if (isPfeType(await loadTypeRow(db, row.type_id)) && !row.company_authorized && (await loadSettings(db)).companyAuthorization.requiredForReport) {
        throw new Error('the final report can only be filed once the company has given its authorization');
      }
    };

    reg.onRequest('submitReport', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const actor = actorOf(payload);
      await ctx.tx(async (t) => {
        const cur = await fetchRowDb(t, id);
        if (!cur) throw new Error('internship not found');
        if (!REPORT_STATUSES.includes(cur.status)) throw new Error(`cannot submit a report for an internship that is ${cur.status}`);
        await assertReportAllowed(t, cur);
        await t.query(`UPDATE internships__internship SET report_submitted = true, updated_at = now() WHERE id = $1`, [id]);
        await recordEvent(t, id, 'report_submitted', { actor });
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
      const actor = actorOf(payload);
      await ctx.tx((t) => evaluateIn(t, id, p.evaluationGrade, p.validated, { actor, override: p.override, reason: p.reason }));
      ctx.logger.info('internship evaluated', { id });
      return { internship: await resolveOne(ctx, (await fetchRow(ctx, id))!) };
    });

    reg.onRequest('getStats', 1, async (payload, ctx) => {
      const raw = payload as { studentIds?: unknown; teacherId?: unknown } | null;
      const studentIds = Array.isArray(raw?.studentIds) ? raw!.studentIds.map(String) : undefined;
      const teacherId = raw?.teacherId != null && String(raw.teacherId).trim() ? String(raw.teacherId).trim() : undefined;
      const { total, byStatus, byStatusAll, pipeline, validated } = await statusCounts(ctx.db, { studentIds, teacherId });
      return { stats: { total, byStatus, byStatusAll, pipeline, validated } };
    });

    // --- documents ---
    const DOC_COLUMNS = `id, internship_id, kind, filename, file_size, signed_by, signed_at::text AS signed_at,
      review_status, review_reason, reviewed_by, reviewed_at::text AS reviewed_at, locked, sha256,
      supersedes_id::text AS supersedes_id, superseded_at::text AS superseded_at, uploaded_by, created_at`;
    const fetchDoc = async (ctx: PluginExecutionContext, id: string): Promise<InternshipDocRow | null> => {
      const safe = parseId(id);
      if (!safe) return null;
      return (await ctx.db.query<InternshipDocRow>(`SELECT ${DOC_COLUMNS} FROM internships__document WHERE id = $1`, [safe]))[0] ?? null;
    };
    const mapDoc = (r: InternshipDocRow): InternshipDocumentResponse => ({
      id: r.id, internshipId: r.internship_id, kind: r.kind as InternshipDocumentKind, filename: r.filename,
      fileSize: r.file_size, signedBy: r.signed_by, signedAt: r.signed_at,
      reviewStatus: r.review_status, reviewReason: r.review_reason, reviewedBy: r.reviewed_by, reviewedAt: r.reviewed_at,
      locked: r.locked, sha256: r.sha256, supersedesId: r.supersedes_id, supersededAt: r.superseded_at, uploadedBy: r.uploaded_by, createdAt: r.created_at,
    });

    reg.onRequest('attachDocument', 1, async (payload, ctx) => {
      const parsed = AttachInternshipDocumentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('internshipId, kind, filename and a base64 payload are required');
      const p = parsed.data;
      const actor = actorOf(payload);
      const target = await fetchRow(ctx, p.internshipId);
      if (!target) throw new Error('internship not found');
      if (target.status === 'closed' || target.status === 'cancelled' || target.status === 'withdrawn' || target.status === 'rejected') {
        throw new Error(`cannot add documents to an internship that is ${target.status}`);
      }
      const docType = await uploadableDocType(ctx.db, p.kind, target.type_id);
      if (!docType || !docType.isActive) throw new Error(`unknown document type: ${p.kind}`);
      if (docType.generated) throw new Error('this document is generated by the platform and cannot be uploaded');
      const settings = await loadSettings(ctx.db);
      const maxMb = docType.maxMb ?? settings.uploads.defaultMaxMb;
      const bytes = Buffer.from(p.base64, 'base64');
      if (bytes.length > maxMb * 1024 * 1024) throw new Error(`file is too large (max ${maxMb} MB)`);
      const typeRow = await loadTypeRow(ctx.db, target.type_id);
      const pfe = isPfeType(typeRow);
      // The school's format allow-list for PFE dossiers. `format` is what the gateway SNIFFED from the bytes.
      const format = String((payload as { format?: unknown }).format ?? '');
      if (pfe && format && !(settings.uploads.allowedFormats as readonly string[]).includes(format)) {
        throw new Error(`unsupported file type — allowed: ${settings.uploads.allowedFormats.map((f) => f.toUpperCase()).join(', ')}`);
      }
      // Paperwork belongs to its moment (QA M3): a document « to file before completion » (internship
      // certificate…) once the stage has actually started. The start documents, agreement included, are
      // reviewed with the request, so they stay open from the draft on. The evaluation sheet keeps its
      // own, narrower window just below.
      const todayIso = new Date().toISOString().slice(0, 10);
      const completionKind = (typeRow?.completion_documents ?? []).includes(p.kind) && !(typeRow?.required_documents ?? []).includes(p.kind);
      if (completionKind && p.kind !== settings.evaluationSheet.documentCode
        && (!['in-progress', 'suspended', 'completed', 'evaluated'].includes(target.status) || target.start_date > todayIso)) {
        throw new Error(`this document is filed once the internship has started (from ${target.start_date})`);
      }
      // The signed evaluation sheet belongs to the end of a stage that STARTED (QA L9), and only in its last N days.
      if (pfe && p.kind === settings.evaluationSheet.documentCode) {
        if (!STARTED_STATUSES.includes(target.status)) throw new Error(`this document is filed once the internship has started (from ${target.start_date})`);
        const today = new Date().toISOString().slice(0, 10);
        if (!evaluationSheetOpen(today, target.end_date, settings.evaluationSheet.windowDays)) {
          throw new Error(`the evaluation sheet can be filed from ${evaluationSheetOpensOn(target.end_date, settings.evaluationSheet.windowDays)} (the last ${settings.evaluationSheet.windowDays} days of the internship)`);
        }
      }
      // Staff uploads are validated on arrival (the upload IS the check); a student's wait for review.
      const reviewed = !(pfe && settings.phases.documentReview && (payload as { uploadedByStaff?: unknown }).uploadedByStaff !== true);
      const out = await ctx.tx(async (t) => {
        // The current version of this kind is replaced, never edited: kept, marked superseded.
        const prev = (await t.query<{ id: string; review_status: string }>(
          `SELECT id::text AS id, review_status FROM internships__document
            WHERE internship_id = $1 AND kind = $2 AND superseded_at IS NULL AND NOT locked ORDER BY id DESC LIMIT 1 FOR UPDATE`,
          [p.internshipId, p.kind],
        ))[0];
        // "Other document" is a bag of attachments, not one versioned piece of paperwork.
        const rows = await t.query<{ id: string }>(
          `INSERT INTO internships__document (internship_id, kind, filename, file_size, payload, review_status, sha256, supersedes_id, uploaded_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [p.internshipId, p.kind, p.filename, bytes.length, bytes, reviewed ? 'validated' : 'pending',
            createHash('sha256').update(bytes).digest('hex'), prev?.id ?? null, actor.id ?? actor.name],
        );
        let letterStale = false;
        if (prev && pfe && p.kind !== 'autre') {
          await t.query(`UPDATE internships__document SET superseded_at = now(), superseded_by = $2, updated_at = now() WHERE id = $1`, [prev.id, rows[0].id]);
          // A VALIDATED required document replaced after the letter was issued: the letter no longer
          // attests the current paperwork — flag it (old letter kept) and tell the administration.
          const required = (typeRow!.required_documents ?? []).includes(p.kind);
          const hasLetter = (await t.query(`SELECT 1 FROM internships__document WHERE internship_id = $1 AND kind = 'lettre-affectation' AND superseded_at IS NULL`, [p.internshipId])).length > 0;
          if (prev.review_status === 'validated' && required && hasLetter) {
            await t.query(`UPDATE internships__internship SET letter_needs_regeneration = true, updated_at = now() WHERE id = $1`, [p.internshipId]);
            await recordEvent(t, p.internshipId, 'letter_regeneration', { actor, details: { cause: 'document_replaced', kind: p.kind, replacedDocumentId: prev.id } });
            t.emit('internships.letter.stale', 1, { id: p.internshipId, kind: p.kind, studentId: target.student_id });
            letterStale = true;
          }
        }
        await recordEvent(t, p.internshipId, 'document_added', {
          actor, details: { kind: p.kind, filename: p.filename, reviewStatus: reviewed ? 'validated' : 'pending', replaces: prev?.id ?? null },
        });
        t.emit('internships.document.attached', 1, { id: rows[0].id, internshipId: p.internshipId, kind: p.kind });
        if (reviewed && p.kind === 'autorisation-entreprise' && pfe && !target.company_authorized) {
          await t.query(
            `UPDATE internships__internship SET company_authorized = true, company_authorized_at = now(), company_authorized_by = $2, updated_at = now() WHERE id = $1`,
            [p.internshipId, actor.id ?? actor.name],
          );
          await recordEvent(t, p.internshipId, 'company_authorization', { actor, details: { from: false, to: true, source: 'document' } });
        }
        await autoAdvanceIn(ctx, t, p.internshipId);
        return { id: rows[0].id, letterStale };
      });
      const id = out.id;
      ctx.logger.info('internship document attached', { id, internshipId: p.internshipId, kind: p.kind, size: bytes.length });
      return { document: mapDoc((await fetchDoc(ctx, id))!), letterNeedsRegeneration: out.letterStale };
    });

    reg.onRequest('listDocuments', 1, async (payload, ctx) => {
      const internshipId = parseId((payload ?? {}).internshipId);
      if (!internshipId) return { documents: [] };
      const rows = await ctx.db.query<InternshipDocRow>(`SELECT ${DOC_COLUMNS} FROM internships__document WHERE internship_id = $1 ORDER BY created_at DESC, id DESC`, [internshipId]);
      return { documents: rows.map(mapDoc) };
    });

    reg.onRequest('getDocumentFile', 1, async (payload, ctx) => {
      const id = parseId((payload ?? {}).id);
      if (!id) return { file: null, mime: 'application/octet-stream' };
      const row = await ctx.db.query<{ payload: Buffer; filename: string; kind: string }>(`SELECT payload, filename, kind FROM internships__document WHERE id = $1`, [id]);
      return {
        file: row[0]?.payload ? row[0].payload.toString('base64') : null,
        filename: row[0]?.filename ?? null,
        kind: row[0]?.kind ?? null,
        mime: 'application/octet-stream',
      };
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
      const actor = actorOf(payload);
      await ctx.tx(async (t) => {
        const doc = (await t.query<{ internship_id: string; kind: string; filename: string; locked: boolean; reviewed_by: string | null; review_status: string }>(
          `SELECT internship_id::text AS internship_id, kind, filename, locked, reviewed_by, review_status FROM internships__document WHERE id = $1`, [id],
        ))[0];
        if (!doc) throw new Error('document not found');
        // Immutable originals: a generated document, or one staff explicitly validated, stays.
        if (doc.locked) throw new Error('this document was issued by the platform and cannot be removed');
        if (doc.review_status === 'validated' && doc.reviewed_by) throw new Error('a validated document cannot be removed');
        const owner = await fetchRowDb(t, doc.internship_id);
        if (owner && READ_ONLY_STATUSES.includes(owner.status)) throw new Error(`cannot remove documents from an internship that is ${owner.status}`);
        await t.query(`DELETE FROM internships__document WHERE id = $1`, [id]);
        await recordEvent(t, doc.internship_id, 'document_removed', { actor, details: { kind: doc.kind, filename: doc.filename } });
      });
      return { ok: true };
    });

    reg.onRequest('signDocument', 1, async (payload, ctx) => {
      const parsed = SignInternshipDocumentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('id and signedBy are required');
      const p = parsed.data;
      const doc = await fetchDoc(ctx, p.id);
      if (!doc) throw new Error('internship document not found');
      if (doc.signed_by) throw new Error('document already signed');
      await ctx.tx(async (t) => {
        await t.query(`UPDATE internships__document SET signed_by = $2, signed_at = now(), updated_at = now() WHERE id = $1`, [p.id, p.signedBy]);
        await autoAdvanceIn(ctx, t, doc.internship_id);
      });
      ctx.logger.info('internship document signed', { id: p.id, signedBy: p.signedBy });
      return { document: mapDoc((await fetchDoc(ctx, p.id))!) };
    });

    reg.onRequest('uploadReport', 1, async (payload, ctx) => {
      const id = parseId((payload ?? {}).id);
      if (!id) throw new Error('id is required');
      const actor = actorOf(payload);
      const filename = String((payload as { filename?: unknown }).filename ?? '').trim();
      const base64 = String((payload as { base64?: unknown }).base64 ?? '').trim();
      if (!filename || !base64) throw new Error('filename and a base64 payload are required');
      if (filename.length > 200) throw new Error('filename is too long');
      const bytes = Buffer.from(base64, 'base64');
      if (bytes.length > 10 * 1024 * 1024) throw new Error('file is too large (max 10 MB)');
      const internship = await fetchRow(ctx, id);
      if (!internship) throw new Error('internship not found');
      if (!REPORT_STATUSES.includes(internship.status)) throw new Error(`cannot upload a report for an internship that is ${internship.status}`);
      await assertReportAllowed(ctx.db, internship);
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE internships__internship
              SET report_filename = $2, report_file_size = $3, report_payload = $4, report_uploaded_at = now(),
                  report_submitted = true, updated_at = now()
            WHERE id = $1 RETURNING id`,
          [id, filename, bytes.length, bytes],
        );
        if (!rows[0]) throw new Error('internship not found');
        await recordEvent(t, id, 'report_submitted', { actor, details: { filename, size: bytes.length } });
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
      const actor = actorOf(payload);
      const row = await fetchRow(ctx, id);
      if (!row) throw new Error('internship not found');
      if (!row.supervisor_teacher_id || !row.professional_supervisor_name) {
        throw new Error('both an academic and a professional supervisor must be assigned before validating');
      }
      await ctx.tx(async (t) => {
        await t.query(`UPDATE internships__internship SET supervisors_validated = true, updated_at = now() WHERE id = $1`, [id]);
        await recordEvent(t, id, 'supervisors_validated', { actor });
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
      // One journal per file: a PFE file with the daily journal does not also keep a weekly one (QA M2).
      if (isPfeType(await loadTypeRow(ctx.db, internship.type_id)) && (await loadSettings(ctx.db)).phases.journal) {
        throw new Error('this internship keeps a daily journal — write it from the journal section');
      }
      if (!WORK_STATUSES.includes(internship.status)) throw new Error(`the logbook opens once the internship is approved (status: ${internship.status})`);
      if (p.endDate < p.startDate) throw new Error('endDate must be on or after startDate');
      if (p.endDate < internship.start_date || p.startDate > internship.end_date) throw new Error('the week must overlap the internship dates');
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

    // The student fixes an entry the supervisor sent back; saving resubmits it.
    reg.onRequest('logbook.updateEntry', 1, async (payload, ctx) => {
      const parsed = UpdateLogbookEntrySchema.safeParse(payload);
      if (!parsed.success) throw new Error('invalid logbook entry');
      const p = parsed.data;
      const entryId = parseUuid(p.entryId);
      if (!entryId) throw new Error('logbook entry not found');
      const cur = (await ctx.db.query<LogbookRow>(`SELECT ${LOGBOOK_COLUMNS} FROM internships__logbook_entry WHERE id = $1::uuid`, [entryId]))[0];
      if (!cur) throw new Error('logbook entry not found');
      const internship = await fetchRow(ctx, cur.internship_id);
      if (!internship) throw new Error('internship not found');
      if (String(internship.student_id) !== String(p.studentId)) throw new Error('student does not own this internship');
      if (cur.status !== 'needs_revision') throw new Error('only an entry sent back for revision can be edited');
      if (!WORK_STATUSES.includes(internship.status)) throw new Error(`cannot edit logbook entries of an internship that is ${internship.status}`);
      const start = p.startDate ?? cur.start_date;
      const end = p.endDate ?? cur.end_date;
      if (end < start) throw new Error('endDate must be on or after startDate');
      const rows = await ctx.db.query<LogbookRow>(
        `UPDATE internships__logbook_entry
            SET week_number = $2, start_date = $3::date, end_date = $4::date, tasks_summary = $5, skills_used = $6,
                hours_logged = $7, status = 'submitted', updated_at = now()
          WHERE id = $1::uuid
          RETURNING ${LOGBOOK_COLUMNS}`,
        [entryId, p.weekNumber ?? cur.week_number, start, end, p.tasksSummary ?? cur.tasks_summary, p.skillsUsed ?? cur.skills_used, p.hoursLogged ?? cur.hours_logged],
      );
      ctx.logger.info('logbook entry resubmitted', { id: entryId });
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
      const actor = actorOf(payload);
      const rows = await ctx.tx(async (t) => {
        const prev = (await t.query<{ status: string }>(`SELECT status FROM internships__logbook_entry WHERE id = $1::uuid FOR UPDATE`, [entryId]))[0];
        const out = await t.query<LogbookRow>(
          `UPDATE internships__logbook_entry
              SET status = $2, supervisor_feedback = $3, reviewed_by = $4, ai_milestone_ids = NULL, updated_at = now()
            WHERE id = $1::uuid
            RETURNING ${LOGBOOK_COLUMNS}`,
          [entryId, p.status, p.supervisorFeedback?.trim() || null, actor.id ?? actor.name],
        );
        if (out[0]) {
          await recordEvent(t, out[0].internship_id, 'journal_entry', {
            actor, reason: p.supervisorFeedback?.trim() || null, details: { entryId, action: 'reviewed', from: prev?.status ?? null, to: p.status },
          });
        }
        return out;
      });
      if (!rows[0]) throw new Error('logbook entry not found');
      // `journal_ai` formula: a validated entry is compared with the tasks right away (best-effort).
      if (p.status === 'approved') await compareJournalWithTasks(ctx, rows[0].internship_id, actor.id ?? null);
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
        // What the link is FOR is all it shows: the entries to review, or the agreement to sign.
        let entries: LogbookEntryResponse[] | undefined;
        let documents: InternshipDocumentResponse[] | undefined;
        if (tok.purpose === 'logbook_review') {
          entries = (await ctx.db.query<LogbookRow>(
            `SELECT ${LOGBOOK_COLUMNS} FROM internships__logbook_entry WHERE internship_id = $1 ORDER BY week_number ASC, created_at ASC`,
            [tok.internship_id],
          )).map(mapLogbook);
        }
        if (tok.purpose === 'convention_sign') {
          documents = (await ctx.db.query<InternshipDocRow>(
            `SELECT ${DOC_COLUMNS} FROM internships__document WHERE internship_id = $1 AND kind = 'convention' ORDER BY created_at ASC`,
            [tok.internship_id],
          )).map(mapDoc);
        }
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
            ...(entries ? { entries: entries.map((e) => ({ id: e.id, weekNumber: e.weekNumber, startDate: e.startDate, endDate: e.endDate, tasksSummary: e.tasksSummary, skillsUsed: e.skillsUsed, hoursLogged: e.hoursLogged, status: e.status, supervisorFeedback: e.supervisorFeedback })) } : {}),
            ...(documents ? { documents: documents.map((d) => ({ id: d.id, filename: d.filename, signedBy: d.signedBy, signedAt: d.signedAt })) } : {}),
          },
        };
      }

      // Read the agreement before signing it. Only for a convention_sign link, only that internship's convention.
      if (p.action === 'download_document') {
        if (tok.purpose !== 'convention_sign') throw new Error('token purpose mismatch');
        const docId = parseId(p.documentId);
        if (!docId) throw new Error('documentId is required');
        const row = await ctx.db.query<{ payload: Buffer; filename: string }>(
          `SELECT payload, filename FROM internships__document WHERE id = $1 AND internship_id = $2 AND kind = 'convention'`,
          [docId, tok.internship_id],
        );
        if (!row[0]) throw new Error('convention document not found');
        return { file: row[0].payload.toString('base64'), filename: row[0].filename };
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
        await ctx.tx(async (t) => {
          await t.query(`UPDATE internships__external_token SET used_at = now() WHERE id = $1::uuid`, [tok.id]);
          await t.query(`UPDATE internships__document SET signed_by = $2, signed_at = now(), updated_at = now() WHERE id = $1`, [docId, signedBy]);
          await autoAdvanceIn(ctx, t, tok.internship_id);
        });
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
        // Unlike signing or evaluating, reviewing is many small acts: the link is NOT consumed (it still
        // expires, still only reaches this internship's entries, and the entry check above pins it).
        await ctx.db.query(
          `UPDATE internships__logbook_entry SET status = $2, supervisor_feedback = $3, updated_at = now() WHERE id = $1::uuid`,
          [entryId, p.status, p.supervisorFeedback?.trim() || null],
        );
        return { ok: true, action: 'review_logbook' };
      }

      if (p.action === 'final_evaluation') {
        if (tok.purpose !== 'final_evaluation') throw new Error('token purpose mismatch');
        const grade = p.evaluationGrade;
        if (grade === undefined || grade < 0 || grade > 20) throw new Error('evaluationGrade between 0 and 20 is required');
        await ctx.tx(async (t) => {
          // Same engine as the staff path: the company supervisor cannot skip the type's conditions.
          await evaluateIn(t, tok.internship_id, grade, p.validated ?? true, { actor: { id: null, name: tok.email, role: 'Company supervisor' } });
          await t.query(`UPDATE internships__external_token SET used_at = now() WHERE id = $1::uuid`, [tok.id]);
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
        // The stage created from an application has no type: the school's default period applies.
        assertInternshipPeriod(null, await loadSettings(ctx.db), p.startDate, p.endDate);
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
          await recordEvent(t, newInternshipId, 'created', { to: 'planned', actor: actorOf(payload), details: { source: 'application', applicationId: id } });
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

    registerPfe(reg, { parseId, fetchRowDb, loadTypeRow, recordEvent, actorOf, autoAdvanceIn, evaluateIn });
    registerStagesPermissions(reg, internships.manifest.ui);

    reg.onRequest('getDashboardStats', 1, async (_payload, ctx) => {
      const ir = await statusCounts(ctx.db);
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
        internships: { total: ir.total, byStatus: ir.byStatus, byStatusAll: ir.byStatusAll, pipeline: ir.pipeline, validated: ir.validated },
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
