/**
 * Where each tenant table lives once academic years get their own schema
 * (docs/architecture/year-schemas.md).
 *
 *   base schema  `t_<tenant>`        SHARED tables - one copy for every year
 *   year schema  `t_<tenant>_y<id>`  PER-YEAR tables - one copy per academic year
 *
 * A request runs with `search_path = "<year>", "<base>"`, so plugin SQL keeps
 * using unqualified names and never learns which schema a table sits in.
 *
 * The rule that makes the split sound: every foreign key points per-year ->
 * shared (student -> person, teacher_year -> teacher, ...), never the other way.
 * Row ids of per-year tables come from sequences owned by the base schema, so a
 * `student_id` stored as plain TEXT in another plugin stays unique across years.
 *
 * This list is the single source for the migration runner, the split script and
 * the placement check (`npm run e2e:table-placement` fails when a table in
 * prisma/tenant/schema.prisma has no placement).
 */

export const YEAR_TABLES: readonly string[] = [
  'students__student',
  'students__enrollment',
  'students__student_request',
  'classes__class',
  'classes__class_student',
  'classes__cohort',
  'classes__class_course_teacher',
  'grades__grade',
  'grades__publication',
  'deliberation__deliberation',
  'transcripts__transcript',
  'attendance__session',
  'attendance__record',
  'exams__exam',
  'exams__seating',
  'exams__absence',
  'exams__group_assignment',
  'exams__group_assignment_group',
  'exams__group_assignment_member',
  'planning__seance',
  'planning__seance_exception',
  'scheduling__calendar_event',
  'scheduling__timetable_slot',
  'payments__payment',
  'payments__receipt',
  'payments__invoice',
  'payments__invoice_item',
  'payments__scholarship',
  'cash__installment_plan',
  'cash__installment',
  'teacher_payments__payment',
  'teacher_sessions__session',
  'teacher_sessions__attendance',
  'documents__document_request',
  // Placeholder values hang off a per-year request (FK per-year → per-year), so they follow it.
  'documents__request_field',
  'internships__internship',
  'internships__application',
  'internships__document',
  // Hang off a per-year internship (FK per-year → per-year), so they follow it.
  'internships__logbook_entry',
  'internships__external_token',
  'internships__event',
  // PFE workflow: all hang off a per-year internship.
  'internships__supervision_request',
  'internships__milestone',
  'internships__defense',
  'internships__pv',
  'internships__pv_jury',
  // 0013: journal comments and the reminder ledger hang off a per-year internship too.
  'internships__journal_comment',
  'internships__reminder_log',
  // 0015: academic authorizations and jury members hang off a per-year internship / defense.
  'internships__authorization',
  'internships__jury_member',
  'iso_competency__student_competency',
  'complaints__complaint',
  'import__file',
  'import__staging_workspace',
  'import__staged_entity',
  'import__staged_file_import',
];

/**
 * Shared tables. Three of them are keyed by a per-year row id
 * (parents__student_parent, documents__student_document, cash__transaction's
 * student references) - that still resolves, because per-year ids are unique
 * across the tenant's year schemas.
 */
export const SHARED_TABLES: readonly string[] = [
  'students__person',
  'teachers__teacher',
  // A bridge keyed by (teacher, year): it exists to answer "which years is this teacher in", which
  // is a cross-year question by nature, and splitting it would make every teacher list stitch
  // the membership back together. Its only foreign key points at teachers__teacher (shared).
  'teachers__teacher_year',
  'parents__parent',
  'parents__student_parent',
  'programs__program',
  'modules__module',
  'modules__module_group',
  'courses__course',
  'courses__course_teacher',
  'courses__module_course',
  'payments__fee_template',
  'teacher_payments__rate',
  'teacher_payments__fee_configuration',
  'scheduling__academic_year',
  'scheduling__room',
  'scheduling__equipment',
  'scheduling__room_equipment',
  'planning__slot',
  'documents__document_type',
  'documents__generated_template',
  'documents__student_document',
  'documents__setting',
  // The school's file archive (Import → Library): kept across years, not split by them.
  'documents__archive_file',
  'iso_competency__competency',
  'iso_competency__course_competency',
  'iso_competency__iso_requirement',
  'iso_competency__audit',
  'internships__company',
  'internships__offer',
  // Configuration, shared by every year; per-year internships point AT it.
  'internships__type',
  'internships__settings',
  'internships__document_type',
  // A teacher's quota is per teacher, not per year (the COUNT it caps is per year).
  'internships__teacher_quota',
  // Role → permission mapping of the Stages module (configuration, every year).
  'internships__role_grant',
  // QA L12: verified supervisor e-mails hang off a company (shared); the fallback-access log names
  // internships by plain id, so it stays shared and points at nothing per-year.
  'internships__company_contact',
  'internships__company_fallback_access',
  'cash__transaction',
  'cash__expense',
  'materials__material',
  'messages__message',
  'notifications__notification',
  // The assistant's memory follows the user, not an academic year.
  'ai_assistant__conversation',
  'ai_assistant__message',
  'ai_assistant__action',
  'audit__log',
  'audit__error_log',
  'blog__post',
  'contact__inquiry',
  'feedback__feedback',
  'admissions__applicant',
  'import__script',
  'test_ping__ping_log',
];

export type TablePlacement = 'year' | 'shared';

const YEAR_SET = new Set(YEAR_TABLES);
const SHARED_SET = new Set(SHARED_TABLES);

/** `undefined` for a table nobody has placed yet - callers must treat that as an error, not a default. */
export function tablePlacement(table: string): TablePlacement | undefined {
  if (YEAR_SET.has(table)) return 'year';
  if (SHARED_SET.has(table)) return 'shared';
  return undefined;
}
