import { createHash } from 'crypto';
import {
  AiError,
  CompanyAuthorizationSchema,
  CreateInternshipDocumentTypeSchema,
  DecideDefenseSchema,
  DecideSchema,
  JournalCommentResponse,
  JournalCommentSchema,
  PvGridCriterion,
  ReasonSchema,
  ValidateTaskSchema,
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
  DEFAULT_INTERNSHIP_SETTINGS,
  mergeInternshipSettings,
  pruneInternshipSettingsNulls,
  resolveInternshipSettings,
  isValidSupervisorEmail,
  INTERNSHIP_NON_BLOCKING_STATUSES,
} from '@eduscola/contracts';
import {
  PERIOD_MESSAGES,
  aggregateGrades,
  canMoveDefense,
  canMovePv,
  canMoveSupervisionRequest,
  canReviewDocument,
  checkPeriod,
  checkDateWindow,
  DATE_WINDOW_MESSAGES,
  journalStateOf,
  latestAllowedEnd,
  periodBoundsFor,
  splitPersonName,
  computePfePhase,
  documentReviewState,
  effectiveQuota,
  finalReportAllowed,
  letterAction,
  midTermGate,
  pvAllGraded,
  pvFinalGrade,
  pvLockBlocker,
  pvMissingRoles,
  pvRowEditable,
  pvRowGrade,
  pvRowVisible,
  quotaAllows,
  scoresFromGrade,
} from './services/pfe-rules';
import {
  computeProgress,
  milestoneCoverage,
  evaluationSheetOpen,
  evaluationSheetOpensOn,
  isWorkingDay,
  journalEntryEditable,
  previousWorkingDay,
} from './services/progress';
import { JOURNAL_AI_BATCH, buildJournalComparison, readJournalComparison } from './services/journal-ai';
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
  'attestation-assurance': ['Lettre d’affectation à un stage (sous demande)', 'Internship assignment letter (on request)', 1],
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
  'fiche-eval-scan': ['Fiche d’évaluation signée par l’entreprise (scan)', 'Evaluation sheet signed by the company (scan)', 5],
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

/**
 * 0013: the specification's remaining rules — tasks validated by the company,
 * journal edit window / unlock / comments, document versions + a letter that
 * must be regenerated after a replacement, the PV grid, reopening, defense juries,
 * and the reminder ledger that makes the daily job idempotent.
 */
export const PFE_CDC_MIGRATION = {
  id: '0013_pfe_cdc_rules',
  up: `
          ALTER TABLE internships__milestone
            ADD COLUMN IF NOT EXISTS validated_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS validated_by TEXT;
          ALTER TABLE internships__logbook_entry
            ADD COLUMN IF NOT EXISTS unlocked_until TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS unlocked_by    TEXT;
          ALTER TABLE internships__document
            ADD COLUMN IF NOT EXISTS superseded_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS superseded_by BIGINT;
          CREATE INDEX IF NOT EXISTS idx_internships__document_internship_kind ON internships__document (internship_id, kind);
          ALTER TABLE internships__internship
            ADD COLUMN IF NOT EXISTS letter_needs_regeneration BOOLEAN NOT NULL DEFAULT false;
          ALTER TABLE internships__pv
            ADD COLUMN IF NOT EXISTS technical_grade NUMERIC(5,2),
            ADD COLUMN IF NOT EXISTS reopen_count    INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE internships__pv_jury
            ADD COLUMN IF NOT EXISTS scores          JSONB,
            ADD COLUMN IF NOT EXISTS technical_grade NUMERIC(5,2);
          ALTER TABLE internships__defense
            ADD COLUMN IF NOT EXISTS jury JSONB NOT NULL DEFAULT '[]'::jsonb;
          CREATE TABLE IF NOT EXISTS internships__journal_comment (
            id            BIGSERIAL PRIMARY KEY,
            internship_id BIGINT NOT NULL REFERENCES internships__internship(id) ON DELETE CASCADE,
            entry_id      UUID NOT NULL REFERENCES internships__logbook_entry(id) ON DELETE CASCADE,
            author_id     TEXT,
            author_name   TEXT,
            author_role   TEXT NOT NULL,
            body          TEXT NOT NULL,
            created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_internships__journal_comment_entry ON internships__journal_comment (entry_id, created_at);
          CREATE TABLE IF NOT EXISTS internships__reminder_log (
            internship_id BIGINT NOT NULL REFERENCES internships__internship(id) ON DELETE CASCADE,
            kind          TEXT NOT NULL,
            day           DATE NOT NULL,
            created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (internship_id, kind, day)
          );
          -- One VALIDATED academic supervision per stage: a change goes through a new
          -- proposal, and validating it moves the previous one to 'replaced'.
          CREATE UNIQUE INDEX IF NOT EXISTS uq_internships__supervision_request_validated
            ON internships__supervision_request (internship_id) WHERE status = 'validated';`,
  down: `
          DROP INDEX IF EXISTS uq_internships__supervision_request_validated;
          DROP TABLE IF EXISTS internships__reminder_log;
          DROP TABLE IF EXISTS internships__journal_comment;
          ALTER TABLE internships__defense DROP COLUMN IF EXISTS jury;
          ALTER TABLE internships__pv_jury DROP COLUMN IF EXISTS scores, DROP COLUMN IF EXISTS technical_grade;
          ALTER TABLE internships__pv DROP COLUMN IF EXISTS technical_grade, DROP COLUMN IF EXISTS reopen_count;
          ALTER TABLE internships__internship DROP COLUMN IF EXISTS letter_needs_regeneration;
          DROP INDEX IF EXISTS idx_internships__document_internship_kind;
          ALTER TABLE internships__document DROP COLUMN IF EXISTS superseded_at, DROP COLUMN IF EXISTS superseded_by;
          ALTER TABLE internships__logbook_entry DROP COLUMN IF EXISTS unlocked_until, DROP COLUMN IF EXISTS unlocked_by;
          ALTER TABLE internships__milestone DROP COLUMN IF EXISTS validated_at, DROP COLUMN IF EXISTS validated_by;`,
};

/**
 * Keep `internships__jury_member` equal to a defense's jury (0015). Called in
 * the same transaction as every write of `internships__defense.jury`.
 */
async function syncJuryMembers(t: Queryable, defenseId: string, jury: ReadonlyArray<{ teacherId: string; role: string }>): Promise<void> {
  await t.query('DELETE FROM internships__jury_member WHERE defense_id = $1', [defenseId]);
  for (const m of jury) {
    await t.query(
      `INSERT INTO internships__jury_member (defense_id, teacher_id, jury_role) VALUES ($1, $2, $3)
       ON CONFLICT (defense_id, teacher_id) DO UPDATE SET jury_role = EXCLUDED.jury_role`,
      [defenseId, m.teacherId, m.role],
    );
  }
}

/**
 * Plugin migration 0015 — schema alignment with the "Stages & PFE" spec
 * (2026-11-18). Additive and idempotent; `prisma/tenant/migrations/
 * 20261118120000_stages_spec_alignment` mirrors it.
 *  - `internships__type.nature` (mandatory | optional | pfe): the spec's
 *    STAGE_NORMAL / PFE split, which decides e.g. that a cahier des charges is
 *    required for a PFE only. Backfilled from `pfe_workflow` and the seeded
 *    `facultatif` type; `pfe_workflow` stays the WORKFLOW switch.
 *  - `internships__authorization`: the academic supervisor's authorizations
 *    (decision D4 — mid-term defense, final-report upload), one ACTIVE row per
 *    kind (partial unique index, so not declared in the Prisma template). The
 *    legacy `company_authorized` flag is kept, read-only, and not copied: it
 *    was given by someone else.
 *  - `internships__jury_member`: who sits on WHICH defense, one row per
 *    teacher — what the jury-space relation and conflict checks query. The
 *    `defense.jury` JSON stays (no DROP: it would stall the Prisma align step)
 *    and both write paths keep the two in sync; backfilled from it. `FROM ONLY`:
 *    on a year-split tenant a child-schema defense cannot be referenced by a
 *    base-table FK, so those are left to the write path.
 *  - Company evaluation score + submitted-at/by (the form locks on submit).
 *  - Built-in document types `rapport-final` (versioned upload, phase 5) and
 *    `convocation` (generated, phase 5). Inserted HERE rather than added to the
 *    0012 seed, whose SQL is derived from BUILT_IN_LABELS and already applied.
 */
export const STAGES_SPEC_MIGRATION = {
  id: '0015_stages_spec_alignment',
  up: `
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
          ON CONFLICT (code) DO NOTHING;`,
  down: `
          DELETE FROM internships__document_type WHERE code IN ('rapport-final', 'convocation') AND built_in;
          DROP TABLE IF EXISTS internships__jury_member;
          DROP INDEX IF EXISTS uq_internships__authorization_active;
          DROP TABLE IF EXISTS internships__authorization;
          ALTER TABLE internships__internship
            DROP COLUMN IF EXISTS company_evaluation_score,
            DROP COLUMN IF EXISTS company_evaluation_submitted_at,
            DROP COLUMN IF EXISTS company_evaluation_submitted_by;
          ALTER TABLE internships__type DROP COLUMN IF EXISTS nature;`,
};

/**
 * 0016 (feedback #632, the internship office's own document list):
 *  - « Autorisation PFE » is really the authorization to FILE the PFE report
 *    (« Autorisation de dépôt PFE »), the internship certificate is filed as a
 *    certified copy, and the evaluation form is the COMPANY's;
 *  - a payment certificate (« Attestation de paiement ») is part of the file;
 *  - there is no insurance certificate, and the « livret de stage » is not used:
 *    both are switched off and no type requires the insurance certificate any more.
 * Only rows still carrying the shipped label / state are touched, so a school
 * that already renamed or re-enabled one keeps its choice. An admin can switch
 * either back on in the document configuration. Idempotent.
 */
export const DOCUMENT_LIST_MIGRATION = {
  id: '0016_document_list_632',
  up: `
          UPDATE internships__document_type SET label = 'Autorisation de dépôt PFE', label_en = 'PFE report submission authorization', updated_at = now()
           WHERE code = 'autorisation-pfe' AND label = 'Autorisation PFE';
          UPDATE internships__document_type SET label = 'Attestation de stage (copie conforme)', label_en = 'Internship certificate (certified copy)', updated_at = now()
           WHERE code = 'attestation-stage' AND label = 'Attestation de stage';
          UPDATE internships__document_type SET label = 'Fiche d’évaluation entreprise', label_en = 'Company evaluation form', updated_at = now()
           WHERE code = 'fiche-evaluation' AND label = 'Fiche d’évaluation';
          INSERT INTO internships__document_type (code, label, label_en, formats, phase, built_in, generated, sort_order) VALUES
            ('attestation-paiement', 'Attestation de paiement', 'Payment certificate', '["pdf","png","jpg","docx"]', 5, true, false, 135)
          ON CONFLICT (code) DO NOTHING;
          UPDATE internships__document_type SET is_active = false, updated_at = now()
           WHERE code IN ('attestation-assurance', 'livret') AND built_in AND is_active
             AND updated_at = created_at;
          UPDATE internships__type
             SET required_documents = required_documents - 'attestation-assurance',
                 completion_documents = completion_documents - 'attestation-assurance',
                 updated_at = now()
           WHERE (required_documents ? 'attestation-assurance' OR completion_documents ? 'attestation-assurance')
             AND EXISTS (SELECT 1 FROM internships__document_type WHERE code = 'attestation-assurance' AND NOT is_active);`,
  down: `
          DELETE FROM internships__document_type WHERE code = 'attestation-paiement' AND built_in
            AND NOT EXISTS (SELECT 1 FROM internships__document WHERE kind = 'attestation-paiement');`,
};

export const PFE_RPC = [
  'pfe.settings.get', 'pfe.settings.update',
  'pfe.docTypes.list', 'pfe.docTypes.get', 'pfe.docTypes.create', 'pfe.docTypes.update', 'pfe.docTypes.delete',
  'pfe.documents.review', 'pfe.letter.state', 'pfe.letter.store',
  'pfe.form.save', 'pfe.companyAccount.pending', 'pfe.companyAccount.link', 'pfe.companySupervisors.list', 'pfe.company.scope',
  'pfe.supervision.capacity', 'pfe.supervision.unassigned', 'pfe.supervision.request', 'pfe.supervision.list',
  'pfe.supervision.get', 'pfe.supervision.decide', 'pfe.supervision.withdraw', 'pfe.quota.set',
  'pfe.milestones.list', 'pfe.milestones.create', 'pfe.milestones.update', 'pfe.milestones.delete',
  'pfe.journal.create', 'pfe.journal.update', 'pfe.progress.get', 'pfe.companyAuth.set',
  'pfe.defenses.list', 'pfe.defenses.get', 'pfe.defenses.request', 'pfe.defenses.create', 'pfe.defenses.decide',
  'pfe.defenses.schedule', 'pfe.defenses.withdraw', 'pfe.defenses.held',
  'pfe.pv.get', 'pfe.pv.setJury', 'pfe.pv.saveRow', 'pfe.pv.lock', 'pfe.pv.storePdf', 'pfe.jury.internships',
  'pfe.overview',
  // 0013: tasks, journal lock / comments / reminders, letter versions, PV reopening, company suggestions.
  'pfe.milestones.validate', 'pfe.journal.list', 'pfe.journal.unlock', 'pfe.journal.comment', 'pfe.journal.comments',
  'pfe.journal.remind', 'pfe.journal.validateAll', 'pfe.letter.markStale', 'pfe.pv.reopen', 'pfe.companies.suggest',
  // Staff validations desk (read-only queues).
  'pfe.validations.queue',
  // 0023 (QA L12): verified company contacts.
  'pfe.company.verify', 'pfe.company.fallbackAccess', 'pfe.company.fallbackAccesses',
  // 0024 (feedback #668): an Admin locks a journal entry (no time window any more).
  'pfe.journal.lock',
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
  'internships.defense.scheduled',
  'internships.pv.locked',
  'internships.pv.reopened',
  'internships.letter.stale',
  'internships.task.validated',
  'internships.journal.reminder',
  'internships.journal.commented',
] as const;

// --- shared helpers (also used by index.ts) -----------------------------------------

/**
 * 0018 (feedback #519): the `journal_ai` progress formula stores, on each validated journal
 * entry, the tasks the AI found it covers. NULL = not compared yet (or the comparison was reset
 * because the entry or the task list changed). Idempotent; ADD COLUMN on the base table reaches
 * the per-year children (INHERITS).
 */
export const JOURNAL_AI_MIGRATION = {
  id: '0018_journal_ai_coverage',
  up: `
          ALTER TABLE internships__logbook_entry
            ADD COLUMN IF NOT EXISTS ai_milestone_ids JSONB;`,
  down: `
          ALTER TABLE internships__logbook_entry
            DROP COLUMN IF EXISTS ai_milestone_ids;`,
};

/**
 * 0019 (feedback #649): the internship certificate (« attestation de stage ») is part of the
 * « To finish » checklist of every typed internship, filed before the stage is completed. Appended
 * once per type that does not list it and only while the document type is active; a school that
 * removes it afterwards keeps that choice (the migration never runs twice). Idempotent.
 */
export const COMPLETION_CERTIFICATE_MIGRATION = {
  id: '0019_completion_certificate_649',
  up: `
          UPDATE internships__type
             SET completion_documents = completion_documents || '["attestation-stage"]'::jsonb,
                 updated_at = now()
           WHERE NOT (completion_documents ? 'attestation-stage')
             AND EXISTS (SELECT 1 FROM internships__document_type WHERE code = 'attestation-stage' AND is_active);`,
  down: `
          UPDATE internships__type
             SET completion_documents = completion_documents - 'attestation-stage', updated_at = now()
           WHERE completion_documents ? 'attestation-stage';`,
};

/**
 * 0020 (feedback #652): the scanned evaluation sheet is the one SIGNED BY THE COMPANY. Only a row
 * still carrying the shipped label is renamed, so a school's own wording is kept. Idempotent.
 */
export const EVAL_SCAN_LABEL_MIGRATION = {
  id: '0020_eval_scan_label_652',
  up: `
          UPDATE internships__document_type
             SET label = 'Fiche d’évaluation signée par l’entreprise (scan)',
                 label_en = 'Evaluation sheet signed by the company (scan)', updated_at = now()
           WHERE code = 'fiche-eval-scan' AND label = 'Fiche d’évaluation signée (scan)';`,
  down: `
          UPDATE internships__document_type
             SET label = 'Fiche d’évaluation signée (scan)', label_en = 'Signed evaluation sheet (scan)', updated_at = now()
           WHERE code = 'fiche-eval-scan' AND label = 'Fiche d’évaluation signée par l’entreprise (scan)';`,
};

/**
 * 0021 (feedback #653): the former « Attestation d'assurance » row (code unchanged, still an upload
 * type, switched off by 0016 unless re-enabled) is the school's on-request internship assignment
 * letter. Only a row still at the shipped label is renamed. Idempotent.
 */
export const ASSIGNMENT_LETTER_LABEL_MIGRATION = {
  id: '0021_assignment_letter_label_653',
  up: `
          UPDATE internships__document_type
             SET label = 'Lettre d’affectation à un stage (sous demande)',
                 label_en = 'Internship assignment letter (on request)', updated_at = now()
           WHERE code = 'attestation-assurance' AND label IN ('Attestation d’assurance', 'Attestation d''assurance');`,
  down: `
          UPDATE internships__document_type
             SET label = 'Attestation d’assurance', label_en = 'Insurance certificate', updated_at = now()
           WHERE code = 'attestation-assurance' AND label = 'Lettre d’affectation à un stage (sous demande)';`,
};

/**
 * 0022 (feedback #526): « Attestation de stage d'été (1 ou 2) », an upload-only document type.
 * Required by no type: an Admin adds it to the types it concerns. Idempotent.
 */
export const SUMMER_CERTIFICATE_MIGRATION = {
  id: '0022_summer_certificate_526',
  up: `
          INSERT INTO internships__document_type (code, label, label_en, formats, phase, built_in, generated, sort_order) VALUES
            ('attestation-stage-ete', 'Attestation de stage d’été (1 ou 2)', 'Summer internship certificate (1 or 2)', '["pdf","png","jpg","docx"]', 5, true, false, 137)
          ON CONFLICT (code) DO NOTHING;`,
  down: `
          DELETE FROM internships__document_type WHERE code = 'attestation-stage-ete' AND built_in
            AND NOT EXISTS (SELECT 1 FROM internships__document WHERE kind = 'attestation-stage-ete');`,
};

/**
 * 0023 (QA L12): a company supervisor's access rests on a company the OFFICE verified, not on the
 * e-mail a student typed. `internships__company_contact` lists the e-mails the office verified for a
 * company; a file is fully reachable by its company supervisor only when its company is verified and
 * its supervisor e-mail is one of those contacts. Until then the supervisor keeps READ access (each
 * such access lands in `internships__company_fallback_access`). Reversible: `down` drops it all.
 * The company also gets its legal representative, printed on the convention (QA L13).
 */
export const COMPANY_VERIFICATION_MIGRATION = {
  id: '0023_company_verification_l12',
  up: `
          ALTER TABLE internships__company
            ADD COLUMN IF NOT EXISTS legal_representative TEXT,
            ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS verified_by TEXT;
          CREATE TABLE IF NOT EXISTS internships__company_contact (
            id          BIGSERIAL PRIMARY KEY,
            company_id  BIGINT NOT NULL REFERENCES internships__company(id) ON DELETE CASCADE,
            email       TEXT NOT NULL,
            verified_by TEXT,
            verified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT internships__company_contact_company_id_email_key UNIQUE (company_id, email)
          );
          CREATE TABLE IF NOT EXISTS internships__company_fallback_access (
            id            BIGSERIAL PRIMARY KEY,
            internship_id BIGINT NOT NULL,
            email         TEXT NOT NULL,
            action        TEXT NOT NULL,
            accessed_at   TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_internships__company_fallback_access_internship
            ON internships__company_fallback_access (internship_id, accessed_at);`,
  down: `
          DROP TABLE IF EXISTS internships__company_fallback_access;
          DROP TABLE IF EXISTS internships__company_contact;
          ALTER TABLE internships__company
            DROP COLUMN IF EXISTS legal_representative,
            DROP COLUMN IF EXISTS verified_at,
            DROP COLUMN IF EXISTS verified_by;`,
};

/**
 * 0024 (feedback #668): a journal entry no longer locks by itself 48 h after it was written; the
 * student may correct any day of the stage until an Admin LOCKS the entry (`locked_at`, with a
 * reason in the history). The old `unlocked_until` / `unlocked_by` columns stay (no DROP) but are
 * no longer read. Idempotent; ADD COLUMN on the base table reaches the per-year children.
 */
export const JOURNAL_LOCK_MIGRATION = {
  id: '0024_journal_admin_lock_668',
  up: `
          ALTER TABLE internships__logbook_entry
            ADD COLUMN IF NOT EXISTS locked_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS locked_by TEXT;`,
  down: `
          ALTER TABLE internships__logbook_entry
            DROP COLUMN IF EXISTS locked_at,
            DROP COLUMN IF EXISTS locked_by;`,
};

/**
 * `journal_ai` formula: compare the validated journal entries of one internship that were not
 * compared yet with its task list, and store the answer on each entry. Called after a supervisor
 * validates an entry. One AI call for up to JOURNAL_AI_BATCH entries, oldest first.
 *
 * Never throws: validating an entry must not fail because the AI is off, over budget or wrong.
 * An entry that could not be compared stays NULL and is picked up by the next validation.
 */
export async function compareJournalWithTasks(ctx: PluginExecutionContext, internshipId: string, userId: string | null): Promise<void> {
  try {
    if ((await loadSettings(ctx.db)).progress.formula !== 'journal_ai') return;
    const tasks = await ctx.db.query<{ id: string; title: string }>(
      `SELECT id::text AS id, title FROM internships__milestone WHERE internship_id = $1 ORDER BY sort_order, id`, [internshipId]);
    if (!tasks.length) return;
    const entries = await ctx.db.query<{ id: string; date: string; tasks: string; skills: string | null; difficulties: string | null }>(
      `SELECT id::text AS id, entry_date::text AS date, tasks_summary AS tasks, skills_used AS skills, difficulties
         FROM internships__logbook_entry
        WHERE internship_id = $1 AND status = 'approved' AND entry_date IS NOT NULL AND ai_milestone_ids IS NULL
        ORDER BY entry_date LIMIT $2`,
      [internshipId, JOURNAL_AI_BATCH],
    );
    if (!entries.length) return;
    const { system, prompt, tool } = buildJournalComparison(tasks, entries);
    const res = await ctx.ai.extract({ feature: 'internship-progress', system, prompt, tool, userId, cacheSystem: true, maxTokens: 2000 });
    const covered = readJournalComparison(res.input, tasks, entries);
    for (const [entryId, taskIds] of covered) {
      // Still validated and still not compared: a revision or a task change in the meantime wins.
      await ctx.db.query(
        `UPDATE internships__logbook_entry SET ai_milestone_ids = $2::jsonb WHERE id::text = $1 AND status = 'approved' AND ai_milestone_ids IS NULL`,
        [entryId, JSON.stringify(taskIds)],
      );
    }
    ctx.logger.info('journal compared with the tasks', { internshipId, entries: entries.length, compared: covered.size });
  } catch (e) {
    ctx.logger.warn('journal comparison skipped', { internshipId, code: e instanceof AiError ? e.code : 'error', message: (e as Error).message });
  }
}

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
  // A tenant whose seed has not run yet (or lost a built-in row) still knows every built-in kind.
  const builtIn = BUILT_IN_LABELS[code];
  if (builtIn) {
    const generated = (INTERNSHIP_GENERATED_DOCUMENT_KINDS as readonly string[]).includes(code);
    return {
      code, label: builtIn[0], labelEn: builtIn[1], formats: generated ? ['pdf'] : ['pdf', 'png', 'jpg', 'docx'], maxMb: null,
      phase: builtIn[2], builtIn: true, generated, isActive: true, sortOrder: 0,
    };
  }
  return (INTERNSHIP_ALL_DOCUMENT_KINDS as readonly string[]).includes(code)
    ? { code, label: code, labelEn: null, formats: ['pdf', 'png', 'jpg', 'docx', 'xlsx'], maxMb: null, phase: null, builtIn: true, generated: false, isActive: true, sortOrder: 0 }
    : null;
}

/**
 * The document type to file `code` on a given internship. A kind the file's own type asks for (start
 * or completion list) or the school's evaluation-sheet kind is always fileable, even when the row was
 * switched off later: the requirement would otherwise be impossible to meet (QA C2).
 */
export async function uploadableDocType(db: Queryable, code: string, internshipTypeId: string | null): Promise<InternshipDocumentTypeResponse | null> {
  const dt = await docTypeByCode(db, code);
  if (!dt) return null;
  if (dt.isActive) return dt;
  const settings = await loadSettings(db);
  if (settings.evaluationSheet.documentCode === code) return { ...dt, isActive: true };
  if (internshipTypeId) {
    const ref = await db.query(
      `SELECT 1 FROM internships__type WHERE id = $1 AND (required_documents ? $2 OR completion_documents ? $2)`,
      [internshipTypeId, code],
    );
    if (ref.length) return { ...dt, isActive: true };
  }
  return dt;
}

/** Every code referenced by a type must exist and be active. */
export async function assertDocumentCodes(db: Queryable, codes: string[]): Promise<void> {
  for (const c of codes) {
    const dt = await docTypeByCode(db, c);
    if (!dt || !dt.isActive) throw new Error(`unknown document type: ${c}`);
  }
}

export const isPfeType = (t: TypeRow | null | undefined): boolean => !!t?.pfe_workflow;
/** Statuses in which a file's professional supervisor does not get an account (yet): before approval, or cancelled. */
const COMPANY_ACCOUNT_NOT_YET: readonly string[] = ['draft', 'returned', 'submitted', 'under_review', 'rejected', 'cancelled', 'withdrawn'];

const todayIso = (): string => new Date().toISOString().slice(0, 10);

/** The duration band a stage of this type must fit (see periodBoundsFor). */
export function periodBounds(type: TypeRow | null, settings: InternshipSettings): { min: number; max: number } {
  return periodBoundsFor(type ? { pfeWorkflow: !!type.pfe_workflow, minMonths: type.min_months, maxMonths: type.max_months } : null, settings);
}

/**
 * The hard period rule, for EVERY stage (a type-less one included): its length lies within the
 * type's own bounds, and each side the type leaves unset falls back to the school's setting —
 * `durationMonths` (default 4–6 months) for a PFE-workflow type or a type-less stage (feedback #499),
 * `nonPfeDurationMonths` (default 1 day–6 months) for any other type (QA L14/C5). Nothing is
 * hardcoded here: an admin changes both defaults in the configuration and overrides them per type.
 */
export function assertInternshipPeriod(type: TypeRow | null, settings: InternshipSettings, start: string, end: string): void {
  const bounds = periodBounds(type, settings);
  const err = checkPeriod(start, end, bounds);
  if (err) throw new Error(PERIOD_MESSAGES[err](bounds));
}

/**
 * The calendar rules a request must meet (QA L2/L22 window, QA L3 overlap), as readable refusals.
 * Empty = fine. The caller refuses unless staff override with a written reason (recorded).
 * Reads across academic years: another stage of the student may sit in another year's schema.
 */
export async function calendarIssues(
  ctx: PluginExecutionContext,
  settings: InternshipSettings,
  p: { studentId: string; start: string; end: string; excludeId?: string | null; window: { start: boolean; end: boolean } | false },
): Promise<string[]> {
  const issues: string[] = [];
  if (p.window) {
    const res = await ctx.request('scheduling', 'listYears', 1, {}).catch(() => null);
    const years = res?.ok ? ((res.payload as { years?: Array<{ startDate: string; endDate: string; isActive?: boolean }> }).years ?? []) : [];
    const w = { today: todayIso(), maxPastDays: settings.dates.maxPastDays, latestEnd: latestAllowedEnd(years, todayIso(), settings.dates.futureAcademicYears) };
    const issue = checkDateWindow(p.start, p.end, w);
    if (issue && p.window[issue === 'start_too_early' ? 'start' : 'end']) issues.push(DATE_WINDOW_MESSAGES[issue](w));
    // Both sides may be wrong: checkDateWindow reports the start first, so look at the end on its own too.
    if (issue === 'start_too_early' && p.window.end && p.end > w.latestEnd) issues.push(DATE_WINDOW_MESSAGES.end_too_late(w));
  }
  const others = await ctx.db.allYears().query<{ id: string; start_date: string; end_date: string; status: string }>(
    `SELECT id::text AS id, start_date::text AS start_date, end_date::text AS end_date, status FROM internships__internship
      WHERE student_id = $1 AND status <> ALL($2::text[]) AND ($3::text IS NULL OR id::text <> $3)
        AND start_date <= $5::date AND end_date >= $4::date
      ORDER BY start_date LIMIT 3`,
    [p.studentId, [...INTERNSHIP_NON_BLOCKING_STATUSES], p.excludeId ?? null, p.start, p.end],
  );
  for (const o of others) {
    issues.push(`the internship overlaps internship #${o.id} of the same student (${o.start_date} → ${o.end_date}, ${o.status})`);
  }
  return issues;
}

/** The speciality ALWAYS comes from the academic record; null when the student has none on file. */
export async function readSpeciality(ctx: PluginExecutionContext, studentId: string): Promise<string | null> {
  const res = await ctx.request('students', 'get', 1, { id: studentId });
  if (!res.ok) return null;
  const student = (res.payload as { student?: { specialization?: unknown; programId?: unknown; program_id?: unknown } }).student;
  const s = student?.specialization;
  if (typeof s === 'string' && s.trim()) return s.trim();
  // No speciality on file: the programme the student is enrolled in IS their speciality on the PFE
  // sheet — the assignment letter already printed it while the sheet said « — » (QA M10).
  const programId = student?.programId ?? student?.program_id;
  if (programId == null || String(programId).trim() === '') return null;
  const prog = await ctx.request('programs', 'getById', 1, { id: String(programId) });
  const name = prog.ok ? (prog.payload as { program?: { name?: unknown } }).program?.name : null;
  return typeof name === 'string' && name.trim() ? name.trim() : null;
}

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const READ_ONLY: InternshipStatus[] = ['closed', 'cancelled', 'withdrawn'];
/** Statuses in which a dossier is still alive for quota purposes. */
const QUOTA_EXCLUDED = `('closed','cancelled','rejected','withdrawn')`;
/** The stage has actually begun: end-of-stage paperwork and the company's authorization open only here (QA L9/L10). */
export const STARTED_STATUSES: InternshipStatus[] = ['in-progress', 'suspended', 'completed', 'evaluated'];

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
  /** The daily journal is kept on EVERY internship, not only a PFE file (feedback #529). */
  const journalRow = async (db: Queryable, id: unknown) => {
    const row = await d.fetchRowDb(db, String(id ?? ''));
    if (!row) throw new Error('internship not found');
    return { row };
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
    // A null in the patch resets that knob to the platform default.
    const next = pruneInternshipSettingsNulls(mergeInternshipSettings(stored, patch));
    // Validate the EFFECTIVE result, but store only the school's own overrides, so a
    // later platform default still reaches every knob the school never changed.
    const parsed = InternshipSettingsSchema.safeParse(mergeInternshipSettings(DEFAULT_INTERNSHIP_SETTINGS, next));
    if (!parsed.success) throw new Error(`invalid settings: ${firstIssue(parsed.error)}`);
    await ctx.db.query(
      `INSERT INTO internships__settings (key, value, updated_by, updated_at) VALUES ('default', $1::jsonb, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(next), actor.id],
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
  reg.onRequest('pfe.docTypes.get', 1, async (payload, ctx) => {
    const typeId = (payload as { internshipTypeId?: unknown }).internshipTypeId;
    // With an internship's type: the kind as that file may file it (a required kind stays fileable).
    if (typeId !== undefined) return { documentType: await uploadableDocType(ctx.db, str(payload, 'code'), typeId === null ? null : String(typeId)) };
    return { documentType: await docTypeByCode(ctx.db, str(payload, 'code')) };
  });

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
    // Switching off a kind an internship type still asks for would leave every such file unable to
    // file it (QA C2: « unknown document type: fiche-eval-scan »). Take it off the types first.
    if (p.isActive === false && cur.is_active) {
      const refs = await ctx.db.query<{ label: string }>(
        `SELECT label FROM internships__type WHERE is_active AND (required_documents ? $1 OR completion_documents ? $1) ORDER BY sort_order, label`,
        [code],
      );
      const sheet = (await loadSettings(ctx.db)).evaluationSheet.documentCode === code;
      if (refs.length || sheet) {
        throw new Error(`this document type is required by: ${[...refs.map((r) => r.label), ...(sheet ? ['evaluation sheet setting'] : [])].join(', ')} — remove it there first`);
      }
    }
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
  /** The CURRENT version of every document (a replaced version no longer counts). */
  const reviewDocs = (db: Queryable, internshipId: string) =>
    db.query<{ id: string; kind: string; review_status: 'pending' | 'validated' | 'rejected' }>(
      `SELECT id::text AS id, kind, review_status FROM internships__document
        WHERE internship_id = $1 AND superseded_at IS NULL AND NOT (filename LIKE 'convention-hydrated-%' AND signed_by IS NULL)`,
      [internshipId],
    );
  /** The current assignment letter (older versions are kept, superseded). */
  const letterId = async (db: Queryable, internshipId: string): Promise<string | null> =>
    (await db.query<{ id: string }>(
      `SELECT id::text AS id FROM internships__document WHERE internship_id = $1 AND kind = 'lettre-affectation' AND superseded_at IS NULL ORDER BY id DESC LIMIT 1`,
      [internshipId],
    ))[0]?.id ?? null;
  const letterVersions = async (db: Queryable, internshipId: string): Promise<number> =>
    (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM internships__document WHERE internship_id = $1 AND kind = 'lettre-affectation'`, [internshipId]))[0].n;

  /** What the letter needs now: issue the first one, a new version after a replacement, or nothing. */
  const letterNeed = async (db: Queryable, row: InternshipRow, type: TypeRow, settings: InternshipSettings) => {
    const docs = (await reviewDocs(db, row.id)).map((x) => ({ kind: x.kind, reviewStatus: x.review_status }));
    const required = type.required_documents ?? [];
    return letterAction({
      enabled: settings.phases.assignmentLetter, status: row.status, requiredCount: required.length,
      allValidated: documentReviewState(required, docs).allValidated, hasLetter: !!(await letterId(db, row.id)),
      needsRegeneration: !!row.letter_needs_regeneration,
    });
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
      const doc = (await t.query<{ internship_id: string; kind: string; review_status: 'pending' | 'validated' | 'rejected'; locked: boolean; superseded: boolean }>(
        `SELECT internship_id::text AS internship_id, kind, review_status, locked, superseded_at IS NOT NULL AS superseded
           FROM internships__document WHERE id = $1 FOR UPDATE`,
        [docId],
      ))[0];
      if (!doc) throw new Error('document not found');
      if (doc.locked) throw new Error('a generated document is not reviewed');
      if (doc.superseded) throw new Error('this version was replaced by a newer one: review the current version');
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
      // The reason and the document's name travel with the event: the student's notification says them (QA T1).
      const kindLabel = (await docTypeByCode(t, doc.kind))?.label ?? doc.kind;
      t.emit('internships.document.reviewed', 1, { id: docId, internshipId: doc.internship_id, kind: doc.kind, kindLabel, decision, reason: reason ?? null, studentId: row.student_id });
      if (decision === 'validated' && doc.kind === 'autorisation-entreprise') {
        await setCompanyAuthorizationIn(t, row, true, 'document', actor, null);
      }
      await d.autoAdvanceIn(ctx, t, doc.internship_id);
      const type = await d.loadTypeRow(t, row.type_id);
      const fresh = (await d.fetchRowDb(t, doc.internship_id))!;
      const need = isPfeType(type) ? await letterNeed(t, fresh, type!, await loadSettings(t)) : 'none';
      return { internshipId: doc.internship_id, kind: doc.kind, studentId: row.student_id, letterDue: need !== 'none', letterAction: need };
    });
    return result;
  });

  reg.onRequest('pfe.letter.state', 1, async (payload, ctx) => {
    const { row, type } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    const need = await letterNeed(ctx.db, row, type, await loadSettings(ctx.db));
    return {
      documentId: await letterId(ctx.db, row.id), due: need !== 'none', action: need,
      needsRegeneration: !!row.letter_needs_regeneration, versions: await letterVersions(ctx.db, row.id),
    };
  });

  /** Staff ask for a new letter (e.g. the school changed its template or a detail of the dossier). */
  reg.onRequest('pfe.letter.markStale', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = ReasonSchema.safeParse(payload);
    if (!parsed.success) throw new Error('a reason of at least 5 characters is required to regenerate the letter');
    const id = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (!id) throw new Error('internship not found');
    await ctx.tx(async (t) => {
      await lockRow(t, id);
      const { row } = await pfeRow(t, id);
      if (!(await letterId(t, id))) throw new Error('no assignment letter was issued yet');
      if (READ_ONLY.includes(row.status)) throw new Error(`cannot change an internship that is ${row.status}`);
      await t.query(`UPDATE internships__internship SET letter_needs_regeneration = true, updated_at = now() WHERE id = $1`, [id]);
      await d.recordEvent(t, id, 'letter_regeneration', { actor, reason: parsed.data.reason, details: { cause: 'staff' } });
    });
    return { ok: true };
  });

  /**
   * Store the rendered letter. Idempotent under concurrency: the row lock
   * serialises two reviewers finishing at the same moment. The first letter is
   * issued once; a NEW version is stored only when one is owed (a validated
   * document was replaced) — the previous version is kept, superseded, so what a
   * student once held is never rewritten.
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
      const need = await letterNeed(t, row, type, await loadSettings(t));
      if (need === 'none') {
        if (existing) return { documentId: existing, created: false };
        throw new Error('the assignment letter is not due: every required document must be validated first');
      }
      const version = (await letterVersions(t, id)) + 1;
      const ins = await t.query<{ id: string }>(
        `INSERT INTO internships__document (internship_id, kind, filename, file_size, payload, review_status, locked, sha256, uploaded_by, supersedes_id)
         VALUES ($1,'lettre-affectation',$2,$3,$4,'validated',true,$5,$6,$7) RETURNING id::text AS id`,
        [id, version > 1 ? `lettre-affectation-${id}-v${version}.pdf` : `lettre-affectation-${id}.pdf`, bytes.length, bytes, sha256(bytes), 'system', existing],
      );
      if (existing) {
        await t.query(`UPDATE internships__document SET superseded_at = now(), superseded_by = $2, updated_at = now() WHERE id = $1`, [existing, ins[0].id]);
      }
      await t.query(`UPDATE internships__internship SET letter_needs_regeneration = false, updated_at = now() WHERE id = $1`, [id]);
      await d.recordEvent(t, id, 'letter_issued', { actor, details: { documentId: ins[0].id, sha256: sha256(bytes), version, replaces: existing } });
      t.emit('internships.letter.issued', 1, { id, documentId: ins[0].id, studentId: row.student_id, version });
      return { documentId: ins[0].id, created: true, version };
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
    // QA L11: never a student's address (own or another's) as the company supervisor. Fails closed.
    const who = await ctx.request('students', 'findByEmail', 1, { email: p.companySupervisor.email.trim().toLowerCase() });
    if (!who.ok) throw new Error('the company supervisor e-mail could not be checked — try again');
    if ((who.payload as { student?: unknown }).student) throw new Error('the company supervisor e-mail belongs to a student account');
    await ctx.tx(async (t) => {
      await lockRow(t, id);
      const { row, type } = await pfeRow(t, id);
      if (!['draft', 'returned', 'rejected'].includes(row.status)) throw new Error(`the PFE form can no longer be changed: the internship is ${row.status}`);
      assertInternshipPeriod(type, settings, p.startDate, p.endDate);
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

  /**
   * The supervisor contact whose account the gateway should create (null = nothing to do).
   * Every internship type, not only PFE (feedback #520): any approved file naming a professional
   * supervisor's e-mail gets that supervisor an account. Not before approval (a request still in
   * review is not the company's to see, see pfe.company.scope) and not for a cancelled file.
   */
  reg.onRequest('pfe.companyAccount.pending', 1, async (payload, ctx) => {
    const row = await d.fetchRowDb(ctx.db, str(payload, 'internshipId'));
    if (!row) throw new Error('internship not found');
    const settings = await loadSettings(ctx.db);
    const eligible = !COMPANY_ACCOUNT_NOT_YET.includes(row.status);
    // An address that is not one never gets an account (QA C3: one was being created for « not-an-email »).
    if (!settings.phases.companyAccounts || !eligible || row.company_supervisor_user_id || !isValidSupervisorEmail(row.professional_supervisor_email)) {
      return { pending: null };
    }
    return {
      pending: {
        internshipId: row.id,
        email: (row.professional_supervisor_email ?? '').trim().toLowerCase(),
        firstName: row.company_supervisor_first_name,
        lastName: row.company_supervisor_last_name,
        studentId: row.student_id,
        company: row.company,
        subject: row.subject,
      },
      linkHours: settings.accountSetupLinkHours,
    };
  });

  /**
   * Staff directory of the professional supervisors named on the school's internship files
   * (feedback #520), one line per e-mail — what the student typed, so the latest file's name and
   * phone win. `missingInternshipIds` are the approved files whose supervisor has no account yet:
   * what "create the missing accounts" provisions. A supervisor named without an e-mail cannot
   * get an account and is listed by name.
   */
  reg.onRequest('pfe.companySupervisors.list', 1, async (_payload, ctx) => {
    const rows = await ctx.db.query<{
      id: string; status: string; email: string | null; name: string | null; first_name: string | null; last_name: string | null;
      phone: string | null; position: string | null; company: string | null; user_id: string | null;
    }>(
      `SELECT id::text AS id, status, NULLIF(trim(professional_supervisor_email), '') AS email, professional_supervisor_name AS name,
              company_supervisor_first_name AS first_name, company_supervisor_last_name AS last_name,
              professional_supervisor_phone AS phone, company_contact_position AS position, company, company_supervisor_user_id AS user_id
         FROM internships__internship
        WHERE (NULLIF(trim(professional_supervisor_email), '') IS NOT NULL
               OR NULLIF(trim(COALESCE(professional_supervisor_name, company_supervisor_last_name)), '') IS NOT NULL)
          AND status <> 'cancelled'
        ORDER BY updated_at DESC, id DESC`,
    );
    interface Line {
      key: string; email: string | null; name: string | null; phone: string | null; position: string | null; companies: string[];
      internships: number; internshipIds: string[]; userId: string | null; linkedInternships: number; missingInternshipIds: string[]; awaitingApproval: number;
    }
    const lines = new Map<string, Line>();
    for (const r of rows) {
      const name = (r.name?.trim() || [r.first_name, r.last_name].filter(Boolean).join(' ').trim()) || null;
      const email = r.email?.toLowerCase() ?? null;
      const key = email ?? `name:${(name ?? '').toLowerCase()}|${(r.company ?? '').toLowerCase()}`;
      let l = lines.get(key);
      if (!l) {
        // Rows come newest first: the first one seen gives the contact details.
        l = { key, email, name, phone: r.phone, position: r.position, companies: [], internships: 0, internshipIds: [], userId: null, linkedInternships: 0, missingInternshipIds: [], awaitingApproval: 0 };
        lines.set(key, l);
      }
      l.internships += 1;
      l.internshipIds.push(r.id);
      if (r.company && !l.companies.includes(r.company)) l.companies.push(r.company);
      if (r.user_id) { l.linkedInternships += 1; l.userId = l.userId ?? r.user_id; }
      else if (email && COMPANY_ACCOUNT_NOT_YET.includes(r.status)) l.awaitingApproval += 1;
      else if (email) l.missingInternshipIds.push(r.id);
    }
    const settings = await loadSettings(ctx.db);
    return {
      accountsEnabled: settings.phases.companyAccounts,
      supervisors: [...lines.values()].sort((a, b) => (a.name ?? a.email ?? '').localeCompare(b.name ?? b.email ?? '', 'fr')),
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
  /**
   * The files a company supervisor reaches, each flagged `verified` (QA L12): the office verified the
   * file's company and this e-mail as one of its contacts. An unverified file is the fallback — the
   * supervisor may READ it (each access logged), never act on it.
   */
  reg.onRequest('pfe.company.scope', 1, async (payload, ctx) => {
    const email = str(payload, 'email').toLowerCase();
    if (!email) return { internships: [] };
    const rows = await ctx.db.query<{ id: string; student_id: string; verified: boolean }>(
      // Only once the school approved the stage: a request still in review is not the company's to see.
      `SELECT i.id::text AS id, i.student_id,
              EXISTS (SELECT 1 FROM internships__company co JOIN internships__company_contact cc ON cc.company_id = co.id
                       WHERE co.id = i.company_id AND co.verified_at IS NOT NULL AND cc.email = $1) AS verified
         FROM internships__internship i
        WHERE lower(i.professional_supervisor_email) = $1 AND i.status NOT IN ('draft','returned','submitted','under_review','rejected','withdrawn')`,
      [email],
    );
    return { internships: rows.map((r) => ({ id: r.id, studentId: r.student_id, verified: r.verified })) };
  });

  /** Record that a company supervisor read files through the unverified fallback (QA L12). */
  reg.onRequest('pfe.company.fallbackAccess', 1, async (payload, ctx) => {
    const email = str(payload, 'email').toLowerCase();
    const action = str(payload, 'action').slice(0, 80) || 'read';
    const ids = (((payload as { internshipIds?: unknown }).internshipIds ?? []) as unknown[]).map((x) => d.parseId(x)).filter((x): x is string => !!x);
    if (!email || !ids.length) return { logged: 0 };
    await ctx.db.query(
      `INSERT INTO internships__company_fallback_access (internship_id, email, action) SELECT unnest($1::bigint[]), $2, $3`,
      [ids, email, action],
    );
    ctx.logger.warn('company supervisor fallback access (unverified company)', { email, action, internshipIds: ids });
    return { logged: ids.length };
  });

  /** The fallback accesses, newest first (staff report). */
  reg.onRequest('pfe.company.fallbackAccesses', 1, async (payload, ctx) => {
    const limit = Math.min(Math.max(Number((payload as { limit?: unknown }).limit) || 200, 1), 1000);
    const rows = await ctx.db.query<{ internship_id: string; email: string; action: string; accessed_at: string }>(
      `SELECT internship_id::text AS internship_id, email, action, accessed_at FROM internships__company_fallback_access
        ORDER BY accessed_at DESC, id DESC LIMIT $1`,
      [limit],
    );
    return { accesses: rows.map((r) => ({ internshipId: r.internship_id, email: r.email, action: r.action, accessedAt: r.accessed_at })) };
  });

  /**
   * The office verifies the company of a file and its supervisor's e-mail as a contact of that company
   * (QA L12) — the only way a company supervisor gets to ACT on the file. The file is linked to a
   * company row first (matched by name, else created) when it has none. The legal representative and
   * the address, printed on the convention, may be completed in the same act.
   */
  reg.onRequest('pfe.company.verify', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const id = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (!id) throw new Error('internship not found');
    const legalRepresentative = str(payload, 'legalRepresentative').slice(0, 200) || null;
    const address = str(payload, 'address').slice(0, 500) || null;
    return ctx.tx(async (t) => {
      await lockRow(t, id);
      const row = await d.fetchRowDb(t, id);
      if (!row) throw new Error('internship not found');
      if (READ_ONLY.includes(row.status)) throw new Error(`cannot change an internship that is ${row.status}`);
      const email = (row.professional_supervisor_email ?? '').trim().toLowerCase();
      if (!isValidSupervisorEmail(email)) throw new Error('the file names no valid company supervisor e-mail to verify');
      let companyId = row.company_id;
      if (!companyId) {
        const found = (await t.query<{ id: string }>(
          `SELECT id::text AS id FROM internships__company WHERE deleted_at IS NULL AND lower(btrim(name)) = lower(btrim($1)) ORDER BY id LIMIT 1`,
          [row.company],
        ))[0];
        companyId = found?.id ?? (await t.query<{ id: string }>(`INSERT INTO internships__company (name) VALUES ($1) RETURNING id::text AS id`, [row.company.trim()]))[0].id;
        await t.query(`UPDATE internships__internship SET company_id = $2::bigint, updated_at = now() WHERE id = $1`, [id, companyId]);
      }
      const who = actor.id ?? actor.name ?? null;
      await t.query(
        `UPDATE internships__company SET verified_at = COALESCE(verified_at, now()), verified_by = COALESCE(verified_by, $2),
                legal_representative = COALESCE($3, legal_representative), address = COALESCE($4, address), updated_at = now()
          WHERE id = $1::bigint`,
        [companyId, who, legalRepresentative, address],
      );
      await t.query(
        `INSERT INTO internships__company_contact (company_id, email, verified_by) VALUES ($1::bigint, $2, $3)
         ON CONFLICT (company_id, email) DO NOTHING`,
        [companyId, email, who],
      );
      await d.recordEvent(t, id, 'company_verified', { actor, details: { companyId, email } });
      return { internshipId: id, companyId, verified: true };
    });
  });

  /** Company names already known to THIS school (its directory + its past stages), for the form's suggestions. */
  reg.onRequest('pfe.companies.suggest', 1, async (payload, ctx) => {
    const q = str(payload, 'q').slice(0, 100);
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await ctx.db.query<{ name: string }>(
      `SELECT name FROM (
         SELECT name FROM internships__company WHERE name ILIKE $1
         UNION
         SELECT DISTINCT company AS name FROM internships__internship WHERE company ILIKE $1 AND company <> ''
       ) n ORDER BY lower(name) LIMIT 10`,
      [like],
    );
    return { companies: rows.map((r) => r.name) };
  });

  // --- phase 3: matching + quota --------------------------------------------------------------
  const quotaOf = async (db: Queryable, teacherId: string, settings: InternshipSettings) => {
    const o = (await db.query<{ max_students: number }>(`SELECT max_students FROM internships__teacher_quota WHERE teacher_id = $1`, [teacherId]))[0];
    return { quota: effectiveQuota(o?.max_students ?? null, settings.defaultTeacherQuota), overridden: !!o };
  };
  /**
   * Live stages a teacher supervises under the quota (this academic year: the table is
   * per-year): every PFE dossier, plus any other stage whose supervision came through a
   * validated proposal. A supervisor staff set directly on a non-PFE stage does not count.
   */
  const activeCount = async (db: Queryable, teacherId: string): Promise<number> =>
    (await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM internships__internship i LEFT JOIN internships__type ty ON ty.id = i.type_id
        WHERE i.supervisor_teacher_id = $1 AND i.status NOT IN ${QUOTA_EXCLUDED}
          AND (COALESCE(ty.pfe_workflow, false) OR EXISTS (
                SELECT 1 FROM internships__supervision_request r
                 WHERE r.internship_id = i.id AND r.teacher_id = i.supervisor_teacher_id AND r.status = 'validated'))`,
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

  // Every stage still without an academic supervisor — PFE dossier, other type or no type
  // at all (feedback #618: a school whose stages are PFA saw an empty list and had no
  // way to propose). The administration still decides each proposal.
  reg.onRequest('pfe.supervision.unassigned', 1, async (payload, ctx) => {
    const teacherId = str(payload, 'teacherId');
    const rows = await ctx.db.query<{ id: string; student_id: string; speciality: string | null; company: string; subject: string; start_date: string; end_date: string; label: string | null; mine: boolean }>(
      `SELECT i.id::text AS id, i.student_id, i.speciality, i.company, i.subject, i.start_date::text AS start_date,
              i.end_date::text AS end_date, ty.label,
              EXISTS (SELECT 1 FROM internships__supervision_request r WHERE r.internship_id = i.id AND r.teacher_id = $1 AND r.status = 'pending') AS mine
         FROM internships__internship i LEFT JOIN internships__type ty ON ty.id = i.type_id
        WHERE i.supervisor_teacher_id IS NULL AND i.status NOT IN ('draft','closed','cancelled','rejected')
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
    if (!['student', 'teacher', 'staff'].includes(initiator)) throw new Error('initiator must be student, teacher or staff');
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
      // Any stage may be matched, whoever proposes (feedback #492 for students, #618 for teachers).
      const row = await d.fetchRowDb(t, iid);
      if (!row) throw new Error('internship not found');
      // A teacher selects only UNASSIGNED students; a change of supervisor is proposed by the
      // student or the administration and, like any proposal, validated explicitly.
      if (row.supervisor_teacher_id && initiator === 'teacher') throw new Error('this internship already has an academic supervisor');
      if (row.supervisor_teacher_id && String(row.supervisor_teacher_id) === teacherId) throw new Error('this teacher is already the academic supervisor');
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
      await d.recordEvent(t, iid, 'supervision_requested', {
        actor, details: { requestId: ins[0].id, teacherId, initiator, change: !!row.supervisor_teacher_id, currentTeacherId: row.supervisor_teacher_id },
      });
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
        if (r.initiator === 'teacher' && row.supervisor_teacher_id) throw new Error('this internship already has an academic supervisor');
        if (String(row.supervisor_teacher_id ?? '') === String(r.teacher_id)) throw new Error('this teacher is already the academic supervisor');
        if (['closed', 'cancelled', 'rejected'].includes(row.status)) throw new Error(`cannot assign a supervisor to an internship that is ${row.status}`);
        const { quota } = await quotaOf(t, r.teacher_id, settings);
        const active = await activeCount(t, r.teacher_id);
        if (!quotaAllows(active, quota)) throw new Error(`quota reached: this teacher already supervises ${active} of ${quota} students`);
        // A change: the previously validated supervision is REPLACED (kept, audited) — never two at once.
        await t.query(
          `UPDATE internships__supervision_request SET status = 'replaced', decided_by = $2, decided_at = now(), updated_at = now()
            WHERE internship_id = $1 AND status = 'validated'`,
          [r.internship_id, actor.id],
        );
        await t.query(
          `UPDATE internships__internship SET supervisor_teacher_id = $2, supervisors_validated = false, updated_at = now() WHERE id = $1`,
          [r.internship_id, r.teacher_id],
        );
        await d.recordEvent(t, r.internship_id, 'supervisor_changed', { actor, details: { from: row.supervisor_teacher_id, to: r.teacher_id, via: 'supervision_request' } });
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
      t.emit('internships.supervision.decided', 1, { id: r.id, internshipId: r.internship_id, teacherId: r.teacher_id, decision, reason: reason ?? null, studentId: row.student_id });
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

  // --- phase 4: tasks, journal, progress, company authorization, mid-term ---------------
  interface MsRow {
    id: string; internship_id: string; title: string; weight: number; due_date: string | null; sort_order: number;
    validated_at: string | null; validated_by: string | null;
  }
  const MS_COLUMNS = `id::text AS id, internship_id::text AS internship_id, title, weight, due_date::text AS due_date, sort_order,
    validated_at::text AS validated_at, validated_by`;
  interface EntryRow { id: string; date: string; status: string; milestone_ids: string[] | null; ai_milestone_ids: string[] | null }
  const today = (): string => new Date().toISOString().slice(0, 10);

  const progressOf = async (db: Queryable, row: InternshipRow, settingsIn?: InternshipSettings): Promise<ProgressResponse> => {
    const settings = settingsIn ?? (await loadSettings(db));
    const ms = await db.query<MsRow>(`SELECT ${MS_COLUMNS} FROM internships__milestone WHERE internship_id = $1 ORDER BY sort_order, id`, [row.id]);
    const entries = await db.query<EntryRow>(
      `SELECT id::text AS id, COALESCE(entry_date, end_date)::text AS date, status, milestone_ids, ai_milestone_ids FROM internships__logbook_entry WHERE internship_id = $1`,
      [row.id],
    );
    const { reportedOn, coveredOn } = milestoneCoverage(entries.map((e) => ({ date: e.date, status: e.status, milestoneIds: e.milestone_ids })));
    const formula = settings.progress.formula;
    // `journal_ai`: same rule as `milestones_by_journal`, but the links are the AI's reading of each
    // validated entry (compareJournalWithTasks), not the student's own.
    const aiCoveredOn = milestoneCoverage(entries.map((e) => ({ date: e.date, status: e.status, milestoneIds: e.ai_milestone_ids }))).coveredOn;
    const byJournal = formula === 'milestones_by_journal' || formula === 'journal_ai';
    const reachedOn = (m: MsRow): string | null =>
      formula === 'journal_ai' ? aiCoveredOn.get(m.id) ?? null
        : formula === 'milestones_by_journal' ? coveredOn.get(m.id) ?? null : m.validated_at ? m.validated_at.slice(0, 10) : null;
    const aiPendingEntries = formula !== 'journal_ai' ? null
      : ms.length ? entries.filter((e) => e.date && e.status === 'approved' && e.ai_milestone_ids === null).length : 0;
    const weights = { tasksPct: settings.progress.tasksPct, journalPct: settings.progress.journalPct };
    const p = computeProgress({
      tasks: ms.map((m) => ({ id: m.id, weight: m.weight, validatedOn: reachedOn(m) })),
      // A daily entry counts as a filled day; the older weekly logbook rows have no entry_date and do not.
      entryDates: entries.filter((e) => e.date).map((e) => e.date),
      start: row.start_date, end: row.end_date, today: today(),
      // The cahier des charges' formulas are milestones only: the milestone rate carries 100 %.
      weights: byJournal ? { tasksPct: 100, journalPct: 0 } : weights,
      workingDays: settings.journal.workingDays,
    });
    const milestones: MilestoneResponse[] = ms.map((m) => ({
      id: m.id, internshipId: m.internship_id, title: m.title, weight: m.weight, dueDate: m.due_date, sortOrder: m.sort_order,
      reached: !!reachedOn(m), reachedOn: reachedOn(m), validatedBy: m.validated_by,
      reportedOn: reportedOn.get(m.id) ?? null,
    }));
    return {
      pct: p.pct, tasksPct: p.tasksPct, journalPct: p.journalPct, weights, formula, aiPendingEntries, thresholdPct: settings.midTermThresholdPct,
      totalWeight: p.totalWeight, reachedWeight: p.reachedWeight, filledDays: p.filledDays, expectedDays: p.expectedDays,
      series: p.series, calendar: p.calendar, milestones,
    };
  };

  reg.onRequest('pfe.progress.get', 1, async (payload, ctx) => {
    const { row } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    return { progress: await progressOf(ctx.db, row) };
  });
  reg.onRequest('pfe.milestones.list', 1, async (payload, ctx) => {
    const { row } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    return { milestones: (await progressOf(ctx.db, row)).milestones };
  });

  reg.onRequest('pfe.milestones.create', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = MilestoneSchema.safeParse(payload);
    if (!parsed.success) throw new Error(`invalid task: ${firstIssue(parsed.error)}`);
    const p = parsed.data;
    const { row } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    if (READ_ONLY.includes(row.status)) throw new Error(`cannot change the tasks of an internship that is ${row.status}`);
    assertDueInPeriod(p.dueDate, row);
    const id = await ctx.tx(async (t) => {
      const ins = await t.query<{ id: string }>(
        `INSERT INTO internships__milestone (internship_id, title, weight, due_date, sort_order, created_by) VALUES ($1,$2,$3,$4::date,$5,$6) RETURNING id::text AS id`,
        [row.id, p.title, p.weight, p.dueDate ?? null, p.sortOrder, actor.id],
      );
      // A new task was never compared with the journal: the stored AI comparisons are redone.
      await t.query(`UPDATE internships__logbook_entry SET ai_milestone_ids = NULL WHERE internship_id = $1 AND ai_milestone_ids IS NOT NULL`, [row.id]);
      await d.recordEvent(t, row.id, 'milestone_changed', { actor, details: { milestoneId: ins[0].id, action: 'created', title: p.title, weight: p.weight } });
      return ins[0].id;
    });
    return { milestone: (await progressOf(ctx.db, row)).milestones.find((m) => m.id === id) };
  });

  /** A task of the internship falls due within the internship (QA M6: 31 Dec 2028 for a stage ending 30 Jun 2027). */
  const assertDueInPeriod = (due: string | null | undefined, row: InternshipRow) => {
    if (due && (due < row.start_date || due > row.end_date)) throw new Error(`a task is due between ${row.start_date} and ${row.end_date}`);
  };
  /**
   * A follow-up defense happens during the internship (QA L3). A past date stays possible — the
   * office records a defense that already took place — and the dialog warns about it.
   */
  const assertDefenseDate = (at: string, row: InternshipRow, kind: InternshipDefenseKind) => {
    const day = new Date(at).toISOString().slice(0, 10);
    if (kind === 'mid_term' && day > row.end_date) throw new Error(`a follow-up defense takes place before the end of the internship (${row.end_date})`);
  };

  const loadMilestone = async (db: Queryable, internshipId: string, id: unknown) => {
    const safe = d.parseId(id);
    const m = safe ? (await db.query<MsRow>(`SELECT ${MS_COLUMNS} FROM internships__milestone WHERE id = $1 AND internship_id = $2`, [safe, internshipId]))[0] : null;
    if (!m) throw new Error('task not found');
    return m;
  };

  reg.onRequest('pfe.milestones.update', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = UpdateMilestoneSchema.safeParse(payload);
    if (!parsed.success) throw new Error(`invalid task: ${firstIssue(parsed.error)}`);
    const p = parsed.data;
    const { row } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    if (READ_ONLY.includes(row.status)) throw new Error(`cannot change the tasks of an internship that is ${row.status}`);
    const m = await loadMilestone(ctx.db, row.id, (payload as { milestoneId?: unknown }).milestoneId);
    if (m.validated_at) throw new Error('a task validated by the company can no longer be changed');
    if (p.dueDate !== undefined) assertDueInPeriod(p.dueDate, row);
    await ctx.tx(async (t) => {
      await t.query(
        `UPDATE internships__milestone SET title = $2, weight = $3, due_date = $4::date, sort_order = $5, updated_at = now() WHERE id = $1`,
        [m.id, p.title ?? m.title, p.weight ?? m.weight, p.dueDate !== undefined ? p.dueDate : m.due_date, p.sortOrder ?? m.sort_order],
      );
      // The AI compared the journal with the old wording.
      if (p.title !== undefined && p.title !== m.title) await t.query(`UPDATE internships__logbook_entry SET ai_milestone_ids = NULL WHERE internship_id = $1 AND ai_milestone_ids IS NOT NULL`, [row.id]);
      await d.recordEvent(t, row.id, 'milestone_changed', { actor, details: { milestoneId: m.id, action: 'updated', before: { title: m.title, weight: m.weight } } });
    });
    return { milestone: (await progressOf(ctx.db, row)).milestones.find((x) => x.id === m.id) };
  });

  reg.onRequest('pfe.milestones.delete', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const { row } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    if (READ_ONLY.includes(row.status)) throw new Error(`cannot change the tasks of an internship that is ${row.status}`);
    const m = await loadMilestone(ctx.db, row.id, (payload as { milestoneId?: unknown }).milestoneId);
    if (m.validated_at) throw new Error('a task validated by the company can no longer be deleted');
    await ctx.tx(async (t) => {
      await t.query(`DELETE FROM internships__milestone WHERE id = $1`, [m.id]);
      await d.recordEvent(t, row.id, 'milestone_changed', { actor, details: { milestoneId: m.id, action: 'deleted', title: m.title } });
    });
    return { ok: true };
  });

  /** The company supervisor (or staff) validates a task of the specifications — or withdraws that, with a reason. */
  reg.onRequest('pfe.milestones.validate', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = ValidateTaskSchema.safeParse(payload);
    if (!parsed.success) throw new Error('validated (true/false) is required');
    const { row } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    if (READ_ONLY.includes(row.status)) throw new Error(`cannot change the tasks of an internship that is ${row.status}`);
    // Validating a task is an end-of-work act: only once the stage has actually started (QA L10).
    if (!['in-progress', 'suspended', 'completed'].includes(row.status)) {
      throw new Error('tasks are validated once the internship has started');
    }
    const m = await loadMilestone(ctx.db, row.id, (payload as { milestoneId?: unknown }).milestoneId);
    const { validated, reason } = parsed.data;
    const onBehalf = (payload as { onBehalf?: unknown }).onBehalf === true;
    if (validated === !!m.validated_at) throw new Error(validated ? 'this task is already validated' : 'this task is not validated');
    if (!validated && !reason) throw new Error('a reason is required to withdraw a task validation');
    if (onBehalf && (reason?.trim().length ?? 0) < 3) throw new Error('a reason is required to act on behalf of the company supervisor');
    await ctx.tx(async (t) => {
      await t.query(
        `UPDATE internships__milestone SET validated_at = CASE WHEN $2 THEN now() ELSE NULL END, validated_by = CASE WHEN $2 THEN $3 ELSE NULL END, updated_at = now() WHERE id = $1`,
        [m.id, validated, actor.id ?? actor.name],
      );
      await d.recordEvent(t, row.id, 'task_validated', { actor, reason: reason ?? null, details: { milestoneId: m.id, title: m.title, from: !!m.validated_at, to: validated, ...(onBehalf ? { onBehalfOf: 'company' } : {}) } });
      t.emit('internships.task.validated', 1, { id: row.id, milestoneId: m.id, validated, studentId: row.student_id });
    });
    return { milestone: (await progressOf(ctx.db, row)).milestones.find((x) => x.id === m.id) };
  });

  // A completed stage (not yet evaluated) still takes the days the student missed (feedback #530).
  // An approved file opens from its start date too, convention pending or not (QA L4, decision Q5).
  const JOURNAL_STATUSES: InternshipStatus[] = ['approved', 'agreement_pending', 'planned', 'ready', 'in-progress', 'completed'];
  const assertMilestonesOf = async (db: Queryable, internshipId: string, ids: string[]) => {
    if (!ids.length) return;
    const n = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM internships__milestone WHERE internship_id = $1 AND id = ANY($2::bigint[])`, [internshipId, ids]))[0].n;
    if (n !== new Set(ids).size) throw new Error('a task does not belong to this internship');
  };

  reg.onRequest('pfe.journal.create', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = JournalEntrySchema.safeParse(payload);
    if (!parsed.success) throw new Error(`invalid journal entry: ${firstIssue(parsed.error)}`);
    const p = parsed.data;
    const settings = await loadSettings(ctx.db);
    if (!settings.phases.journal) throw new Error('the daily journal is turned off in this school');
    const { row } = await journalRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    if (String(row.student_id) !== str(payload, 'studentId')) throw new Error('student does not own this internship');
    if (!JOURNAL_STATUSES.includes(row.status)) throw new Error(`cannot add journal entries to an internship that is ${row.status}`);
    if (p.entryDate < row.start_date || p.entryDate > row.end_date) throw new Error('the entry date must fall within the internship period');
    if (p.entryDate > today()) throw new Error('a journal entry cannot be dated in the future');
    if (!isWorkingDay(p.entryDate, settings.journal.workingDays)) throw new Error('a journal entry is written for a working day');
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

  interface JournalRow {
    id: string; internship_id: string; entry_date: string | null; status: string; created_at: string; locked_at: string | null;
    tasks_summary: string; skills_used: string; difficulties: string | null; work_mode: string | null; hours_logged: number;
    milestone_ids: string[] | null; supervisor_feedback: string | null;
  }
  const JOURNAL_COLUMNS = `id::text AS id, internship_id::text AS internship_id, entry_date::text AS entry_date, status, created_at,
    locked_at, tasks_summary, skills_used, difficulties, work_mode, hours_logged::float8 AS hours_logged, milestone_ids, supervisor_feedback`;
  const editable = (e: JournalRow) => journalEntryEditable({ lockedAt: e.locked_at, status: e.status });

  /** The daily journal with what the caller may do on each entry, and its comments. */
  reg.onRequest('pfe.journal.list', 1, async (payload, ctx) => {
    const { row } = await journalRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    const rows = await ctx.db.query<JournalRow>(
      `SELECT ${JOURNAL_COLUMNS} FROM internships__logbook_entry WHERE internship_id = $1 AND entry_date IS NOT NULL ORDER BY entry_date DESC`,
      [row.id],
    );
    const comments = await ctx.db.query<{ id: string; entry_id: string; author_role: JournalCommentResponse['authorRole']; author_name: string | null; body: string; created_at: string }>(
      `SELECT id::text AS id, entry_id::text AS entry_id, author_role, author_name, body, created_at FROM internships__journal_comment
        WHERE internship_id = $1 ORDER BY created_at`,
      [row.id],
    );
    return {
      entries: rows.map((e) => ({
        id: e.id, entryDate: e.entry_date, status: e.status, createdAt: e.created_at, tasks: e.tasks_summary, skills: e.skills_used,
        difficulties: e.difficulties, workMode: e.work_mode, hours: e.hours_logged, milestoneIds: (e.milestone_ids ?? []).map(String),
        feedback: e.supervisor_feedback, lockedAt: e.locked_at, editable: editable(e),
        comments: comments.filter((c) => c.entry_id === e.id).map((c): JournalCommentResponse => ({
          id: c.id, entryId: c.entry_id, authorRole: c.author_role, authorName: c.author_name, body: c.body, createdAt: c.created_at,
        })),
      })),
      // The real state, so the screen never says « closed » for a journal that has not opened yet (QA T8).
      state: journalStateOf(row.status, row.start_date, today()),
      opensOn: row.start_date,
    };
  });

  const loadEntry = async (db: Queryable, internshipId: string, entryId: string, forUpdate = false): Promise<JournalRow> => {
    const e = (await db.query<JournalRow>(
      `SELECT ${JOURNAL_COLUMNS} FROM internships__logbook_entry WHERE id::text = $1 AND internship_id = $2 ${forUpdate ? 'FOR UPDATE' : ''}`,
      [entryId, internshipId],
    ))[0];
    if (!e || !e.entry_date) throw new Error('journal entry not found');
    return e;
  };

  reg.onRequest('pfe.journal.update', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = JournalEntrySchema.partial().safeParse(payload);
    if (!parsed.success) throw new Error(`invalid journal entry: ${firstIssue(parsed.error)}`);
    const p = parsed.data;
    const { row } = await journalRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    if (String(row.student_id) !== str(payload, 'studentId')) throw new Error('student does not own this internship');
    if (READ_ONLY.includes(row.status)) throw new Error(`cannot change the journal of an internship that is ${row.status}`);
    const entryId = str(payload, 'entryId');
    if (p.milestoneIds) await assertMilestonesOf(ctx.db, row.id, p.milestoneIds);
    await ctx.tx(async (t) => {
      const cur = await loadEntry(t, row.id, entryId, true);
      if (!editable(cur)) {
        throw new Error(cur.status === 'approved'
          ? 'a validated journal entry is locked'
          : 'this journal entry is locked by the administration — ask it to unlock the entry');
      }
      await t.query(
        `UPDATE internships__logbook_entry SET
            tasks_summary = COALESCE($2, tasks_summary), skills_used = COALESCE($3, skills_used), difficulties = COALESCE($4, difficulties),
            work_mode = COALESCE($5, work_mode), hours_logged = COALESCE($6, hours_logged), milestone_ids = COALESCE($7::jsonb, milestone_ids),
            status = 'submitted', ai_milestone_ids = NULL, updated_at = now()
          WHERE id::text = $1`,
        [entryId, p.tasks ?? null, p.skills ?? null, p.difficulties ?? null, p.workMode ?? null, p.hours ?? null, p.milestoneIds ? JSON.stringify(p.milestoneIds) : null],
      );
      await d.recordEvent(t, row.id, 'journal_entry', { actor, details: { entryId, date: cur.entry_date, action: cur.status === 'needs_revision' ? 'resubmitted' : 'edited' } });
    });
    return { entryId };
  });

  /**
   * The administration locks a journal entry, or unlocks it, with a reason (audited). Nothing else
   * locks an entry (feedback #668): the student may correct any day of the stage until then.
   */
  const setJournalLock = (locked: boolean) => async (payload: unknown, ctx: PluginExecutionContext) => {
    const actor = d.actorOf(payload);
    const parsed = ReasonSchema.safeParse(payload);
    if (!parsed.success) throw new Error(`a reason of at least 5 characters is required to ${locked ? 'lock' : 'unlock'} a journal entry`);
    const { row } = await journalRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    if (READ_ONLY.includes(row.status)) throw new Error(`cannot change the journal of an internship that is ${row.status}`);
    const entryId = str(payload, 'entryId');
    const lockedAt = await ctx.tx(async (t) => {
      const cur = await loadEntry(t, row.id, entryId, true);
      if (cur.status === 'approved') throw new Error(`a validated journal entry is final: send it back for revision instead`);
      if (locked === !!cur.locked_at) throw new Error(locked ? 'this journal entry is already locked' : 'this journal entry is not locked');
      const r = await t.query<{ locked_at: string | null }>(
        `UPDATE internships__logbook_entry
            SET locked_at = CASE WHEN $2 THEN now() ELSE NULL END, locked_by = CASE WHEN $2 THEN $3 ELSE NULL END, updated_at = now()
          WHERE id::text = $1 RETURNING locked_at::text AS locked_at`,
        [entryId, locked, actor.id ?? actor.name],
      );
      await d.recordEvent(t, row.id, locked ? 'journal_locked' : 'journal_unlocked', { actor, reason: parsed.data.reason, details: { entryId, date: cur.entry_date } });
      return r[0].locked_at;
    });
    return { entryId, lockedAt };
  };
  reg.onRequest('pfe.journal.lock', 1, setJournalLock(true));
  reg.onRequest('pfe.journal.unlock', 1, setJournalLock(false));

  /**
   * A supervisor validates every daily entry still awaiting review in one act: a stage written
   * after the fact (backdated) arrives with dozens of entries at once, and the `logbook`
   * requirement to complete it wants none left pending. Entries sent back for revision are
   * untouched (the student owes a new version). The `journal_ai` comparison then runs over the
   * batch here, instead of once per entry. The gateway checks who may validate.
   */
  reg.onRequest('pfe.journal.validateAll', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const { row } = await journalRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    if (READ_ONLY.includes(row.status)) throw new Error(`cannot change the journal of an internship that is ${row.status}`);
    const validated = await ctx.tx(async (t) => {
      await lockRow(t, row.id);
      const r = await t.query<{ id: string; entry_date: string }>(
        `UPDATE internships__logbook_entry SET status = 'approved', reviewed_by = $2, ai_milestone_ids = NULL, updated_at = now()
          WHERE internship_id = $1 AND entry_date IS NOT NULL AND status = 'submitted'
          RETURNING id::text AS id, entry_date::text AS entry_date`,
        [row.id, actor.id ?? actor.name],
      );
      if (r.length) {
        await d.recordEvent(t, row.id, 'journal_entry', {
          actor, details: { action: 'reviewed', to: 'approved', count: r.length, entryIds: r.map((e) => e.id) },
        });
      }
      return r.length;
    });
    // One AI call compares up to JOURNAL_AI_BATCH entries: enough passes to cover what was just validated.
    for (let pass = 0; pass < Math.ceil(validated / JOURNAL_AI_BATCH); pass++) await compareJournalWithTasks(ctx, row.id, actor.id ?? null);
    return { validated };
  });

  /** A supervisor (academic or company) or staff comments one entry. The role is the gateway's, from the session. */
  reg.onRequest('pfe.journal.comment', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = JournalCommentSchema.safeParse(payload);
    if (!parsed.success) throw new Error('a comment of 1 to 2000 characters is required');
    const role = str(payload, 'authorRole');
    if (!['academic', 'company', 'staff'].includes(role)) throw new Error('authorRole must be academic, company or staff');
    const { row } = await journalRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    if (READ_ONLY.includes(row.status)) throw new Error(`cannot comment the journal of an internship that is ${row.status}`);
    const entryId = str(payload, 'entryId');
    const id = await ctx.tx(async (t) => {
      const cur = await loadEntry(t, row.id, entryId);
      const ins = await t.query<{ id: string }>(
        `INSERT INTO internships__journal_comment (internship_id, entry_id, author_id, author_name, author_role, body) VALUES ($1,$2::uuid,$3,$4,$5,$6) RETURNING id::text AS id`,
        [row.id, entryId, actor.id, str(payload, 'authorName') || actor.name, role, parsed.data.body],
      );
      // The history records THAT a comment was made, not what it says.
      await d.recordEvent(t, row.id, 'journal_comment', { actor, details: { entryId, date: cur.entry_date, commentId: ins[0].id, authorRole: role } });
      t.emit('internships.journal.commented', 1, { id: row.id, entryId, authorRole: role, studentId: row.student_id });
      return ins[0].id;
    });
    return { commentId: id };
  });
  reg.onRequest('pfe.journal.comments', 1, async (payload, ctx) => {
    const { row } = await journalRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    const rows = await ctx.db.query<{ id: string; entry_id: string; author_role: JournalCommentResponse['authorRole']; author_name: string | null; body: string; created_at: string }>(
      `SELECT id::text AS id, entry_id::text AS entry_id, author_role, author_name, body, created_at FROM internships__journal_comment
        WHERE internship_id = $1 AND ($2 = '' OR entry_id::text = $2) ORDER BY created_at`,
      [row.id, str(payload, 'entryId')],
    );
    return { comments: rows.map((c): JournalCommentResponse => ({ id: c.id, entryId: c.entry_id, authorRole: c.author_role, authorName: c.author_name, body: c.body, createdAt: c.created_at })) };
  });

  /**
   * The daily reminder job, for ONE tenant: every stage in progress whose
   * student wrote nothing for the last working day gets one notification. The
   * job carries its tenant and is refused anywhere else; the ledger makes a
   * second run the same day a no-op.
   */
  reg.onRequest('pfe.journal.remind', 1, async (payload, ctx) => {
    const target = str(payload, 'tenantId');
    if (!target || target !== ctx.tenantId) throw new Error('reminder job refused: it was issued for another tenant');
    const settings = await loadSettings(ctx.db);
    if (!settings.phases.journal || !settings.journal.dailyReminder) return { day: null, reminded: 0, skipped: 'disabled' };
    const ref = /^\d{4}-\d{2}-\d{2}$/.test(str(payload, 'today')) ? str(payload, 'today') : today();
    const day = previousWorkingDay(ref, settings.journal.workingDays);
    if (!day) return { day: null, reminded: 0 };
    const due = await ctx.db.query<{ id: string; student_id: string }>(
      `SELECT i.id::text AS id, i.student_id FROM internships__internship i
        WHERE i.status = 'in-progress' AND i.start_date <= $1::date AND i.end_date >= $1::date
          AND NOT EXISTS (SELECT 1 FROM internships__logbook_entry e WHERE e.internship_id = i.id AND e.entry_date = $1::date)`,
      [day],
    );
    let reminded = 0;
    for (const r of due) {
      await ctx.tx(async (t) => {
        const ins = await t.query(
          `INSERT INTO internships__reminder_log (internship_id, kind, day) VALUES ($1, 'journal', $2::date) ON CONFLICT DO NOTHING RETURNING internship_id`,
          [r.id, day],
        );
        if (!ins.length) return;
        reminded++;
        t.emit('internships.journal.reminder', 1, { id: r.id, studentId: r.student_id, day });
      });
    }
    ctx.logger.info('journal reminders', { day, reminded });
    return { day, reminded };
  });

  const setCompanyAuthorizationIn = async (
    t: Queryable, row: InternshipRow, authorized: boolean, source: 'supervisor' | 'document' | 'staff', actor: InternshipActor, reason: string | null,
    onBehalf = false,
  ) => {
    if (row.company_authorized === authorized) return;
    if (!authorized && row.report_submitted) throw new Error('the company authorization cannot be withdrawn after the final report was filed');
    await t.query(
      `UPDATE internships__internship SET company_authorized = $2, company_authorized_at = CASE WHEN $2 THEN now() ELSE NULL END,
              company_authorized_by = $3, updated_at = now() WHERE id = $1`,
      [row.id, authorized, actor.id ?? actor.name],
    );
    await d.recordEvent(t, row.id, 'company_authorization', { actor, reason, details: { from: row.company_authorized, to: authorized, source, ...(onBehalf ? { onBehalfOf: 'company' } : {}) } });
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
      // The authorization is about a report on work done: only once the stage has started (QA L10).
      if (parsed.data.authorized && !STARTED_STATUSES.includes(row.status)) {
        throw new Error('the company authorization can be given once the internship has started');
      }
      if (!parsed.data.authorized && !parsed.data.reason) throw new Error('a reason is required to withdraw the company authorization');
      const onBehalf = (payload as { onBehalf?: unknown }).onBehalf === true;
      if (onBehalf && (parsed.data.reason?.trim().length ?? 0) < 3) throw new Error('a reason is required to act on behalf of the company supervisor');
      await setCompanyAuthorizationIn(t, row, parsed.data.authorized, source, actor, parsed.data.reason ?? null, onBehalf);
    });
    return { internshipId: id };
  });

  // --- defenses -----------------------------------------------------------------------------
  interface DefRow {
    id: string; internship_id: string; kind: InternshipDefenseKind; status: InternshipDefenseStatus; scheduled_at: string | null;
    location: string | null; reason: string | null; requested_by: string | null; decided_by: string | null; decided_at: string | null; created_at: string;
    jury: Array<{ teacherId: string; role: PvJuryRole }> | null;
  }
  const DEF_COLUMNS = `id::text AS id, internship_id::text AS internship_id, kind, status,
    to_char(scheduled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS scheduled_at, location, reason, requested_by, decided_by, decided_at, created_at, jury`;
  const mapDef = (r: DefRow): DefenseResponse => ({
    id: r.id, internshipId: r.internship_id, kind: r.kind, status: r.status, scheduledAt: r.scheduled_at, location: r.location,
    reason: r.reason, requestedBy: r.requested_by, decidedBy: r.decided_by, decidedAt: r.decided_at, createdAt: r.created_at,
    jury: r.jury ?? [],
  });
  type JuryMember = { teacherId: string; role: PvJuryRole };
  /** A jury: distinct teachers of this school, one president at most, at least `min` members. */
  const assertJury = async (ctx: PluginExecutionContext, members: JuryMember[], min: number) => {
    if (members.length < min) throw new Error(`the jury needs at least ${min} members`);
    if (new Set(members.map((m) => m.teacherId)).size !== members.length) throw new Error('a teacher can only sit once on a jury');
    if (members.filter((m) => m.role === 'president').length > 1) throw new Error('a jury has one president');
    for (const m of members) {
      const r = await ctx.request('teachers', 'getById', 1, { id: m.teacherId });
      if (!r.ok || !(r.payload as { teacher?: unknown }).teacher) throw new Error(`teacher not found: ${m.teacherId}`);
    }
  };
  const listDefs = (db: Queryable, internshipId: string) =>
    db.query<DefRow>(`SELECT ${DEF_COLUMNS} FROM internships__defense WHERE internship_id = $1 ORDER BY created_at`, [internshipId]);
  const fetchDef = async (db: Queryable, id: unknown, forUpdate = false) => {
    const safe = d.parseId(id);
    return safe ? ((await db.query<DefRow>(`SELECT ${DEF_COLUMNS} FROM internships__defense WHERE id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`, [safe]))[0] ?? null) : null;
  };
  const ACTIVE_DEFENSE: InternshipDefenseStatus[] = ['requested', 'accepted'];

  /** The mid-term gate, read from the database. */
  const midTermState = async (db: Queryable, row: InternshipRow, settings: InternshipSettings) => {
    const progress = await progressOf(db, row, settings);
    return {
      progress,
      missing: midTermGate(progress.pct, settings.midTermThresholdPct, row.company_authorized, settings.companyAuthorization.requiredForMidTerm),
    };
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

  /**
   * Staff schedule the FINAL defense: date, room or link, and a jury of at least
   * the configured size (sent here, or already set on the PV). It starts accepted;
   * the jury also becomes the PV's.
   */
  reg.onRequest('pfe.defenses.create', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const sched = ScheduleDefenseSchema.safeParse(payload);
    if (!sched.success || Number.isNaN(Date.parse(sched.data.scheduledAt))) throw new Error('scheduledAt must be a valid date');
    const id = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (!id) throw new Error('internship not found');
    const settings = await loadSettings(ctx.db);
    if (sched.data.jury) await assertJury(ctx, sched.data.jury, settings.pv.minJurors);
    const defId = await ctx.tx(async (t) => {
      await lockRow(t, id);
      const { row } = await pfeRow(t, id);
      assertDefenseDate(sched.data.scheduledAt, row, 'final');
      if (READ_ONLY.includes(row.status) || ['draft', 'rejected', 'submitted', 'under_review'].includes(row.status)) {
        throw new Error(`cannot schedule a defense for an internship that is ${row.status}`);
      }
      if ((await listDefs(t, id)).some((x) => x.kind === 'final' && (ACTIVE_DEFENSE.includes(x.status) || x.status === 'held'))) {
        throw new Error('the final defense is already scheduled');
      }
      let jury: JuryMember[] = sched.data.jury ?? [];
      if (settings.phases.pv) {
        if (jury.length) await setJuryIn(t, row, jury, settings, actor);
        else {
          const pv = await fetchPv(t, id);
          jury = pv ? (await juryRows(t, pv.id)).map((r) => ({ teacherId: r.teacher_id, role: r.jury_role })) : [];
          if (jury.length < settings.pv.minJurors) throw new Error(`the jury needs at least ${settings.pv.minJurors} members`);
        }
      }
      const ins = await t.query<{ id: string }>(
        `INSERT INTO internships__defense (internship_id, kind, status, scheduled_at, location, requested_by, decided_by, decided_at, jury)
         VALUES ($1,'final','accepted',$2::timestamptz,$3,$4,$4,now(),$5::jsonb) RETURNING id::text AS id`,
        [id, sched.data.scheduledAt, sched.data.location ?? null, actor.id, JSON.stringify(jury)],
      );
      await syncJuryMembers(t, ins[0].id, jury);
      // Mirror onto the internship so the v2 `defense_held` requirement sees it.
      await t.query(`UPDATE internships__internship SET defense_date = $2::timestamptz, defense_location = $3, updated_at = now() WHERE id = $1`, [id, sched.data.scheduledAt, sched.data.location ?? null]);
      await d.recordEvent(t, id, 'defense_scheduled', { actor, details: { defenseId: ins[0].id, kind: 'final', scheduledAt: sched.data.scheduledAt, location: sched.data.location ?? null, jury } });
      t.emit('internships.defense.scheduled', 1, { id: ins[0].id, internshipId: id, kind: 'final', scheduledAt: sched.data.scheduledAt, studentId: row.student_id });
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
      if (opts.emit) t.emit('internships.defense.decided', 1, { id: r.id, internshipId: r.internship_id, kind: r.kind, decision: to, reason: reason ?? null, studentId: row.student_id });
    });
    return { defense: mapDef((await fetchDef(ctx.db, pre.id))!) };
  };

  /**
   * Accept a mid-term request WITH its date, place or link and jury, or reject it
   * with a reason. Optional and never blocking: a rejection changes nothing else.
   */
  reg.onRequest('pfe.defenses.decide', 1, async (payload, ctx) => {
    const parsed = DecideDefenseSchema.safeParse(payload);
    if (!parsed.success) throw new Error('decision must be validated or rejected');
    const p = parsed.data;
    if (p.decision === 'validated') {
      if (!p.scheduledAt || Number.isNaN(Date.parse(p.scheduledAt))) throw new Error('scheduledAt must be a valid date to accept a defense');
      if (!p.jury?.length) throw new Error('the jury is required to accept a defense');
      await assertJury(ctx, p.jury, 1);
      const pre = await fetchDef(ctx.db, (payload as { id?: unknown }).id);
      const owner = pre ? await d.fetchRowDb(ctx.db, pre.internship_id) : null;
      if (pre && owner) assertDefenseDate(p.scheduledAt, owner, pre.kind);
    }
    const res = await moveDefense(ctx, payload, p.decision === 'validated' ? 'accepted' : 'rejected', {
      reasonRequired: p.decision === 'rejected', kind: 'defense_decided', emit: true,
    });
    if (p.decision === 'validated') {
      const actor = d.actorOf(payload);
      await ctx.tx(async (t) => {
        await t.query(
          `UPDATE internships__defense SET scheduled_at = $2::timestamptz, location = $3, jury = $4::jsonb, updated_at = now() WHERE id = $1`,
          [res.defense.id, p.scheduledAt, p.location ?? null, JSON.stringify(p.jury)],
        );
        await syncJuryMembers(t, res.defense.id, p.jury ?? []);
        await d.recordEvent(t, res.defense.internshipId, 'defense_scheduled', {
          actor, details: { defenseId: res.defense.id, kind: res.defense.kind, scheduledAt: p.scheduledAt, location: p.location ?? null, jury: p.jury },
        });
        const owner = await d.fetchRowDb(t, res.defense.internshipId);
        t.emit('internships.defense.scheduled', 1, { id: res.defense.id, internshipId: res.defense.internshipId, kind: res.defense.kind, scheduledAt: p.scheduledAt, studentId: owner?.student_id ?? null });
      });
      return { defense: mapDef((await fetchDef(ctx.db, res.defense.id))!) };
    }
    return res;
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
    assertDefenseDate(sched.data.scheduledAt, (await d.fetchRowDb(ctx.db, pre.internship_id))!, pre.kind);
    await ctx.tx(async (t) => {
      await t.query(`UPDATE internships__defense SET scheduled_at = $2::timestamptz, location = $3, updated_at = now() WHERE id = $1`, [pre.id, sched.data.scheduledAt, sched.data.location ?? null]);
      if (pre.kind === 'final') {
        await t.query(`UPDATE internships__internship SET defense_date = $2::timestamptz, defense_location = $3, updated_at = now() WHERE id = $1`, [pre.internship_id, sched.data.scheduledAt, sched.data.location ?? null]);
      }
      await d.recordEvent(t, pre.internship_id, 'defense_scheduled', { actor, details: { defenseId: pre.id, kind: pre.kind, scheduledAt: sched.data.scheduledAt, location: sched.data.location ?? null } });
      const owner = await d.fetchRowDb(t, pre.internship_id);
      t.emit('internships.defense.scheduled', 1, { id: pre.id, internshipId: pre.internship_id, kind: pre.kind, scheduledAt: sched.data.scheduledAt, studentId: owner?.student_id ?? null });
    });
    return { defense: mapDef((await fetchDef(ctx.db, pre.id))!) };
  });

  // --- phase 5: jury PV ---------------------------------------------------------------------
  interface PvRowDb {
    id: string; internship_id: string; status: InternshipPvStatus; final_grade: number | null; technical_grade: number | null;
    reopen_count: number; locked_by: string | null; locked_at: string | null; document_id: string | null;
  }
  interface JuryRowDb {
    teacher_id: string; jury_role: PvJuryRole; grade: number | null; technical_grade: number | null; scores: Record<string, number> | null;
    comment: string | null; submitted_at: string | null;
  }
  const PV_COLUMNS = `id::text AS id, internship_id::text AS internship_id, status, final_grade::float8 AS final_grade,
    technical_grade::float8 AS technical_grade, reopen_count, locked_by, locked_at, document_id::text AS document_id`;
  const fetchPv = async (db: Queryable, internshipId: string, forUpdate = false) =>
    (await db.query<PvRowDb>(`SELECT ${PV_COLUMNS} FROM internships__pv WHERE internship_id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`, [internshipId]))[0] ?? null;
  const juryRows = (db: Queryable, pvId: string) =>
    db.query<JuryRowDb>(
      `SELECT teacher_id, jury_role, grade::float8 AS grade, technical_grade::float8 AS technical_grade, scores, comment, submitted_at
         FROM internships__pv_jury WHERE pv_id = $1
        ORDER BY CASE jury_role WHEN 'president' THEN 0 WHEN 'rapporteur' THEN 1 ELSE 2 END, id`,
      [pvId],
    );
  const ruleRows = (rows: JuryRowDb[]) => rows.map((r) => ({ teacherId: r.teacher_id, role: r.jury_role, grade: r.grade, submitted: !!r.submitted_at }));
  type PvViewer = { kind: 'staff' | 'jury' | 'other'; teacherId?: string | null };
  const viewerOf = (payload: unknown): PvViewer => {
    const v = (payload as { viewer?: { kind?: unknown; teacherId?: unknown } }).viewer;
    const kind = v?.kind === 'staff' || v?.kind === 'jury' ? v.kind : 'other';
    return { kind, teacherId: v?.teacherId != null ? String(v.teacherId) : null };
  };
  const pvResponse = async (ctx: PluginExecutionContext, db: Queryable, pv: PvRowDb, settings: InternshipSettings, viewer: PvViewer): Promise<PvResponse> => {
    const rows = await juryRows(db, pv.id);
    const names = await teacherNames(ctx, rows.map((r) => r.teacher_id));
    const rules = ruleRows(rows);
    const seeAll = viewer.kind === 'staff' || pv.status === 'locked';
    return {
      id: pv.id, internshipId: pv.internship_id, status: pv.status,
      rows: rows.map((r) => {
        const visible = pvRowVisible(viewer, pv.status, { teacherId: r.teacher_id }, rules);
        return {
          teacherId: r.teacher_id, teacherName: names.get(r.teacher_id) ?? null, role: r.jury_role,
          grade: visible ? r.grade : null, technicalGrade: visible ? r.technical_grade : null, scores: visible ? r.scores : null,
          comment: visible ? r.comment : null, submittedAt: r.submitted_at, submitted: !!r.submitted_at, hidden: !visible,
        };
      }),
      allGraded: pvAllGraded(rules),
      minJurors: settings.pv.minJurors,
      grid: settings.pv.grid,
      gradeMode: settings.pv.gradeMode,
      missingRoles: pvMissingRoles(rules, settings.pv.requiredRoles),
      // The aggregate reveals the others' grades: only staff (or anyone once locked) see it.
      finalGrade: pv.status === 'locked' ? pv.final_grade : seeAll ? pvFinalGrade(rules, settings.pv.gradeMode) : null,
      technicalGrade: pv.status === 'locked' ? pv.technical_grade
        : seeAll && pvAllGraded(rules) ? aggregateGrades(rows.map((r) => r.technical_grade ?? 0), 'mean') : null,
      reopenCount: pv.reopen_count,
      lockedBy: pv.locked_by, lockedAt: pv.locked_at, documentId: pv.document_id,
    };
  };

  reg.onRequest('pfe.pv.get', 1, async (payload, ctx) => {
    const { row } = await pfeRow(ctx.db, (payload as { internshipId?: unknown }).internshipId);
    const pv = await fetchPv(ctx.db, row.id);
    return { pv: pv ? await pvResponse(ctx, ctx.db, pv, await loadSettings(ctx.db), viewerOf(payload)) : null };
  });

  reg.onRequest('pfe.jury.internships', 1, async (payload, ctx) => {
    const rows = await ctx.db.query<{ internship_id: string }>(
      `SELECT p.internship_id::text AS internship_id FROM internships__pv_jury j JOIN internships__pv p ON p.id = j.pv_id WHERE j.teacher_id = $1`,
      [str(payload, 'teacherId')],
    );
    return { internshipIds: rows.map((r) => r.internship_id) };
  });

  /**
   * Staff "Validations" desk: across every PFE dossier still open, the documents
   * waiting for review (current versions only), the follow-up defense requests and
   * the PVs whose every juror has submitted. Read-only; each decision still goes
   * through its own route and its own checks (a PV listed here can still refuse to
   * lock on a missing role).
   */
  reg.onRequest('pfe.validations.queue', 1, async (_payload, ctx) => {
    const settings = await loadSettings(ctx.db);
    // « Filed again after a rejection » only when the replaced version WAS rejected: a validated one
    // replaced by the student is said as such (QA M7).
    const docs = await ctx.db.query<{ id: string; internship_id: string; student_id: string; kind: string; filename: string; created_at: string; resubmitted: boolean; replaced_status: string | null; type_label: string | null }>(
      `SELECT d.id::text AS id, d.internship_id::text AS internship_id, i.student_id, d.kind, d.filename, d.created_at::text AS created_at,
              (prev.review_status = 'rejected') AS resubmitted, prev.review_status AS replaced_status, ty.label AS type_label
         FROM internships__document d
         JOIN internships__internship i ON i.id = d.internship_id
         JOIN internships__type ty ON ty.id = i.type_id
         LEFT JOIN internships__document prev ON prev.id = d.supersedes_id
         LEFT JOIN internships__document_type dt ON dt.code = d.kind
        WHERE ty.pfe_workflow AND d.review_status = 'pending' AND d.superseded_at IS NULL
          AND COALESCE(dt.generated, false) = false
          AND i.status NOT IN ('closed','cancelled','rejected')
        ORDER BY d.created_at, d.id
        LIMIT 200`,
      [],
    );
    const defenses = await ctx.db.query<{ id: string; internship_id: string; student_id: string; created_at: string; company: string }>(
      `SELECT f.id::text AS id, f.internship_id::text AS internship_id, i.student_id, f.created_at::text AS created_at, i.company
         FROM internships__defense f JOIN internships__internship i ON i.id = f.internship_id
        WHERE f.kind = 'mid_term' AND f.status = 'requested' AND i.status NOT IN ('closed','cancelled')
        ORDER BY f.created_at, f.id
        LIMIT 200`,
      [],
    );
    const pvs = await ctx.db.query<{ internship_id: string; student_id: string; members: number; updated_at: string }>(
      `SELECT p.internship_id::text AS internship_id, i.student_id, count(j.id)::int AS members, max(j.submitted_at)::text AS updated_at
         FROM internships__pv p
         JOIN internships__internship i ON i.id = p.internship_id
         JOIN internships__pv_jury j ON j.pv_id = p.id
        WHERE p.status = 'open' AND i.status NOT IN ('closed','cancelled')
        GROUP BY p.id, p.internship_id, i.student_id
       HAVING count(j.id) >= $1 AND bool_and(j.submitted_at IS NOT NULL)
        ORDER BY max(j.submitted_at)
        LIMIT 200`,
      [settings.pv.minJurors],
    );
    // A filed final report waits for the office until the final defense is scheduled (QA M5: it reached no queue).
    const reports = await ctx.db.query<{ internship_id: string; student_id: string; filename: string | null; uploaded_at: string | null; type_label: string | null }>(
      `SELECT i.id::text AS internship_id, i.student_id, i.report_filename AS filename, i.report_uploaded_at::text AS uploaded_at, ty.label AS type_label
         FROM internships__internship i
         JOIN internships__type ty ON ty.id = i.type_id
        WHERE ty.pfe_workflow AND i.report_submitted AND i.archived_at IS NULL
          AND i.status NOT IN ('closed','cancelled','rejected','evaluated')
          AND NOT EXISTS (SELECT 1 FROM internships__defense f WHERE f.internship_id = i.id AND f.kind = 'final' AND f.status NOT IN ('cancelled','withdrawn','rejected'))
        ORDER BY i.report_uploaded_at NULLS LAST, i.id
        LIMIT 200`,
      [],
    );
    const sn = await studentNames(ctx, [...docs, ...defenses, ...pvs, ...reports].map((r) => String(r.student_id)));
    const name = (id: string) => sn.get(String(id)) ?? null;
    return {
      documents: docs.map((r) => ({
        documentId: r.id, internshipId: r.internship_id, studentName: name(r.student_id), kind: r.kind, filename: r.filename,
        createdAt: r.created_at, resubmitted: r.resubmitted === true, replacedStatus: r.replaced_status, typeLabel: r.type_label,
      })),
      midTermRequests: defenses.map((r) => ({ defenseId: r.id, internshipId: r.internship_id, studentName: name(r.student_id), company: r.company, createdAt: r.created_at })),
      pvsReady: pvs.map((r) => ({ internshipId: r.internship_id, studentName: name(r.student_id), members: r.members, submittedAt: r.updated_at })),
      reportsFiled: reports.map((r) => ({ internshipId: r.internship_id, studentName: name(r.student_id), filename: r.filename, uploadedAt: r.uploaded_at, typeLabel: r.type_label })),
    };
  });

  /** Set the PV's jury inside a transaction (shared by the jury route and the final-defense scheduling). */
  const setJuryIn = async (t: Queryable, row: InternshipRow, members: JuryMember[], settings: InternshipSettings, actor: InternshipActor) => {
    if (READ_ONLY.includes(row.status)) throw new Error(`cannot set the jury of an internship that is ${row.status}`);
    let pv = await fetchPv(t, row.id, true);
    if (!pv) {
      await t.query(`INSERT INTO internships__pv (internship_id) VALUES ($1)`, [row.id]);
      pv = (await fetchPv(t, row.id, true))!;
    }
    if (pv.status === 'locked') throw new Error('the PV is locked');
    if (members.length < settings.pv.minJurors) throw new Error(`the jury needs at least ${settings.pv.minJurors} members`);
    // Members who stay keep what they already entered; removed members' rows go.
    await t.query(`DELETE FROM internships__pv_jury WHERE pv_id = $1 AND NOT (teacher_id = ANY($2::text[]))`, [pv.id, members.map((m) => m.teacherId)]);
    for (const m of members) {
      await t.query(
        `INSERT INTO internships__pv_jury (pv_id, teacher_id, jury_role) VALUES ($1,$2,$3)
         ON CONFLICT (pv_id, teacher_id) DO UPDATE SET jury_role = EXCLUDED.jury_role, updated_at = now()`,
        [pv.id, m.teacherId, m.role],
      );
    }
    await d.recordEvent(t, row.id, 'pv_jury_set', { actor, details: { members } });
    // Keep the v2 free-text field readable for the existing screens / PDFs.
    await t.query(`UPDATE internships__internship SET defense_jury = $2, updated_at = now() WHERE id = $1`, [row.id, members.map((m) => `${m.role}:${m.teacherId}`).join(', ')]);
  };

  reg.onRequest('pfe.pv.setJury', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = SetPvJurySchema.safeParse(payload);
    if (!parsed.success) throw new Error(`invalid jury: ${firstIssue(parsed.error)}`);
    const settings = await loadSettings(ctx.db);
    if (!settings.phases.pv) throw new Error('the jury PV is turned off in this school');
    await assertJury(ctx, parsed.data.members, 1);
    const id = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (!id) throw new Error('internship not found');
    await ctx.tx(async (t) => {
      await lockRow(t, id);
      const { row } = await pfeRow(t, id);
      await setJuryIn(t, row, parsed.data.members, settings, actor);
    });
    return { pv: await pvResponse(ctx, ctx.db, (await fetchPv(ctx.db, id))!, settings, { kind: 'staff' }) };
  });

  /**
   * A jury member enters THEIR OWN scores + comment (the teacher id comes from the
   * gateway's verified scope). Saved as a draft until `submit`; a submitted line
   * is frozen. Grades are never written to the logs or the history.
   */
  reg.onRequest('pfe.pv.saveRow', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = PvRowSchema.safeParse(payload);
    if (!parsed.success) throw new Error(`invalid grade: ${firstIssue(parsed.error)}`);
    const settings = await loadSettings(ctx.db);
    const grid: PvGridCriterion[] = settings.pv.grid;
    const scores = parsed.data.scores ?? scoresFromGrade(grid, parsed.data.grade as number);
    const { grade, technicalGrade } = pvRowGrade(grid, scores);
    const teacherId = str(payload, 'teacherId');
    const id = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (!id) throw new Error('internship not found');
    await ctx.tx(async (t) => {
      const pv = await fetchPv(t, id, true);
      if (!pv) throw new Error('PV not found');
      const rows = await juryRows(t, pv.id);
      if (!pvRowEditable(pv.status, ruleRows(rows), teacherId)) {
        throw new Error(pv.status === 'locked'
          ? 'the PV is locked'
          : rows.some((r) => r.teacher_id === teacherId) ? 'your line is already submitted' : 'you can only edit your own line of the PV');
      }
      await t.query(
        `UPDATE internships__pv_jury SET grade = $3, technical_grade = $4, scores = $5::jsonb, comment = $6,
                submitted_at = CASE WHEN $7 THEN now() ELSE NULL END, updated_at = now()
          WHERE pv_id = $1 AND teacher_id = $2`,
        [pv.id, teacherId, grade, technicalGrade, JSON.stringify(scores), parsed.data.comment ?? null, parsed.data.submit],
      );
      await d.recordEvent(t, id, parsed.data.submit ? 'pv_row_submitted' : 'pv_row_saved', { actor, details: { teacherId } });
    });
    return { pv: await pvResponse(ctx, ctx.db, (await fetchPv(ctx.db, id))!, settings, { kind: 'jury', teacherId }) };
  });

  /**
   * Admin validation: only once every member SUBMITTED. Freezes the PV, records
   * the final grade (school's method) through the v2 evaluation engine so the
   * type's completion conditions still apply. The PDF is stored separately (pfe.pv.storePdf).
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
      const jr = await juryRows(t, pv.id);
      const rows = ruleRows(jr);
      const blocker = pvLockBlocker(pv.status, rows, settings.pv.requiredRoles, settings.pv.minJurors);
      if (blocker) throw new Error(blocker);
      if (!canMovePv(pv.status, 'locked')) throw new Error('the PV is already locked');
      if (row.status !== 'completed' && row.status !== 'evaluated') throw new Error('mark the internship as completed before locking the PV');
      const final = pvFinalGrade(rows, settings.pv.gradeMode)!;
      const technical = aggregateGrades(jr.map((r) => r.technical_grade ?? 0), 'mean');
      await t.query(
        `UPDATE internships__pv SET status = 'locked', final_grade = $2, technical_grade = $3, locked_by = $4, locked_at = now(), document_id = NULL, updated_at = now() WHERE id = $1`,
        [pv.id, final, technical, actor.id],
      );
      await d.evaluateIn(t, id, final, true, { actor, override: (payload as { override?: unknown }).override === true, reason: str(payload, 'reason') || null });
      await d.recordEvent(t, id, 'pv_locked', { actor, details: { pvId: pv.id, finalGrade: final, technicalGrade: technical, members: rows.length, mode: settings.pv.gradeMode } });
      t.emit('internships.pv.locked', 1, { id, pvId: pv.id, studentId: row.student_id });
      return final;
    });
    return { pv: await pvResponse(ctx, ctx.db, (await fetchPv(ctx.db, id))!, settings, { kind: 'staff' }), finalGrade: grade };
  });

  /**
   * Reopening a validated PV is explicit and audited: a written reason, the
   * previous PDF kept (superseded), every line back to draft so the jury can
   * correct and submit again. Refused once the dossier is closed.
   */
  reg.onRequest('pfe.pv.reopen', 1, async (payload, ctx) => {
    const actor = d.actorOf(payload);
    const parsed = ReasonSchema.safeParse(payload);
    if (!parsed.success) throw new Error('a reason of at least 5 characters is required to reopen the PV');
    const id = d.parseId((payload as { internshipId?: unknown }).internshipId);
    if (!id) throw new Error('internship not found');
    const settings = await loadSettings(ctx.db);
    await ctx.tx(async (t) => {
      await lockRow(t, id);
      const { row } = await pfeRow(t, id);
      if (READ_ONLY.includes(row.status)) throw new Error(`cannot reopen the PV of an internship that is ${row.status}`);
      const pv = await fetchPv(t, id, true);
      if (!pv) throw new Error('PV not found');
      if (!canMovePv(pv.status, 'open')) throw new Error('the PV is not locked');
      if (pv.document_id) {
        await t.query(`UPDATE internships__document SET superseded_at = now(), updated_at = now() WHERE id = $1`, [pv.document_id]);
      }
      await t.query(
        `UPDATE internships__pv SET status = 'open', reopen_count = reopen_count + 1, document_id = NULL, updated_at = now() WHERE id = $1`,
        [pv.id],
      );
      await t.query(`UPDATE internships__pv_jury SET submitted_at = NULL, updated_at = now() WHERE pv_id = $1`, [pv.id]);
      await d.recordEvent(t, id, 'pv_reopened', { actor, reason: parsed.data.reason, details: { pvId: pv.id, previousDocumentId: pv.document_id, reopenCount: pv.reopen_count + 1 } });
      t.emit('internships.pv.reopened', 1, { id, pvId: pv.id, studentId: row.student_id });
    });
    return { pv: await pvResponse(ctx, ctx.db, (await fetchPv(ctx.db, id))!, settings, { kind: 'staff' }) };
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
      const version = pv.reopen_count + 1;
      const ins = await t.query<{ id: string }>(
        `INSERT INTO internships__document (internship_id, kind, filename, file_size, payload, review_status, locked, sha256, uploaded_by)
         VALUES ($1,'pv-jury',$2,$3,$4,'validated',true,$5,'system') RETURNING id::text AS id`,
        [id, version > 1 ? `pv-soutenance-${id}-v${version}.pdf` : `pv-soutenance-${id}.pdf`, bytes.length, bytes, sha256(bytes)],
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
    const empty: ProgressResponse = {
      pct: null, tasksPct: 0, journalPct: 0, weights: { tasksPct: settings.progress.tasksPct, journalPct: settings.progress.journalPct },
      formula: settings.progress.formula, aiPendingEntries: null, thresholdPct: settings.midTermThresholdPct, totalWeight: 0,
      reachedWeight: 0, filledDays: 0, expectedDays: 0, series: [], calendar: [], milestones: [],
    };
    // Supervision proposals exist for every stage, not only PFE dossiers.
    const reqs = await ctx.db.query<ReqRow>(`SELECT ${REQ_COLUMNS} FROM ${REQ_FROM} WHERE r.internship_id = $1 ORDER BY r.created_at DESC`, [row.id]);
    const supervisionRequests = await mapRequests(ctx, reqs);
    const bounds = periodBounds(type, settings);
    const opensOn = evaluationSheetOpensOn(row.end_date, settings.evaluationSheet.windowDays);
    // A file declared with one « Nom » field: split it, never copy it whole into the first name (QA T3).
    const split = row.company_supervisor_first_name || row.company_supervisor_last_name
      ? { firstName: row.company_supervisor_first_name, lastName: row.company_supervisor_last_name }
      : splitPersonName(row.professional_supervisor_name);
    const journalState = journalStateOf(row.status, row.start_date, today());
    const base: PfeOverviewResponse = {
      // Frozen at submission; before that (or for a file submitted without one) read live (QA M10).
      internshipId: row.id, enabled: false, phase: 1, speciality: row.speciality ?? (await readSpeciality(ctx, row.student_id).catch(() => null)),
      companySupervisor: {
        firstName: split.firstName, lastName: split.lastName, email: row.professional_supervisor_email,
        phone: row.professional_supervisor_phone, position: row.company_contact_position, hasAccount: !!row.company_supervisor_user_id,
      },
      durationMonths: bounds, companyAuthorized: row.company_authorized, companyAuthorizedAt: row.company_authorized_at,
      progress: empty, midTerm: { enabled: settings.phases.midTermDefense, eligible: false, missing: [], thresholdPct: settings.midTermThresholdPct },
      finalReportAllowed: finalReportAllowed(row.company_authorized, settings.companyAuthorization.requiredForReport), letterDocumentId: null,
      letterNeedsRegeneration: false, letterVersions: 0,
      journal: {
        workingDays: settings.journal.workingDays, dailyReminder: settings.journal.dailyReminder,
        companyMayValidate: settings.journal.companyMayValidate, state: journalState, opensOn: journalState === 'closed' ? null : row.start_date,
      },
      // Who holds a task-validation button (QA L5/C8): the company supervisor always, the academic one when allowed.
      tasks: { academicMayValidate: settings.tasks.academicMayValidate },
      // The sheet belongs to the end of a stage that STARTED (QA L9): never offered on a request still in review.
      evaluationSheet: {
        documentCode: settings.evaluationSheet.documentCode, opensOn,
        open: STARTED_STATUSES.includes(row.status) && evaluationSheetOpen(today(), row.end_date, settings.evaluationSheet.windowDays),
      },
      documents: { required: [], validated: [], pending: [], rejected: [], missing: [] }, supervisionRequests, defenses: [], pv: null,
      phases: settings.phases, matching: settings.matching,
    };
    // Every internship keeps the daily journal (feedback #529): its calendar comes with the file.
    if (!isPfeType(type)) return { pfe: settings.phases.journal ? { ...base, progress: await progressOf(ctx.db, row, settings) } : base };
    const docs = (await reviewDocs(ctx.db, row.id)).map((x) => ({ kind: x.kind, reviewStatus: x.review_status }));
    const state = documentReviewState(type!.required_documents ?? [], docs);
    const letter = await letterId(ctx.db, row.id);
    const { progress, missing } = await midTermState(ctx.db, row, settings);
    const defenses = (await listDefs(ctx.db, row.id)).map(mapDef);
    const alreadyMidTerm = defenses.some((x) => x.kind === 'mid_term' && ['requested', 'accepted', 'held'].includes(x.status));
    const pv = await fetchPv(ctx.db, row.id);
    const blockers: PfeBlockerCode[] = [...missing];
    if (row.status !== 'in-progress') blockers.push('not_in_progress');
    if (alreadyMidTerm) blockers.push('already_requested');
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
        eligible: settings.phases.midTermDefense && blockers.length === 0,
        missing: blockers,
        thresholdPct: settings.midTermThresholdPct,
      },
      letterDocumentId: letter,
      letterNeedsRegeneration: !!row.letter_needs_regeneration,
      letterVersions: await letterVersions(ctx.db, row.id),
      documents: { required: type!.required_documents ?? [], validated: state.validated, pending: state.pending, rejected: state.rejected, missing: state.missing },
      defenses,
      pv: pv ? await pvResponse(ctx, ctx.db, pv, settings, viewerOf(payload)) : null,
    };
    return { pfe };
  });
}
