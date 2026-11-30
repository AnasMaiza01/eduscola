import type { BadgeTone } from '../ui/Badge';
import type {
  InternshipAttentionFlag,
  InternshipEvent,
  InternshipNextAction,
  InternshipRequirement,
  InternshipStatus,
} from '../../api';
import { INTERNSHIP_DOCUMENT_LABELS } from '../../api';
import { msg, useI18n, type TranslationKey } from '../../i18n';

/**
 * Everything the internship screens show that is not data: status names, the
 * wording of a requirement, the "what do I do next" card, the history lines.
 *
 * The API only ever sends STABLE CODES (a status, a requirement key such as
 * `document:livret`, a next-action code, an event kind) — never display text —
 * so each one is turned into words here, through an explicit table, in the
 * interface language. An unknown code is shown as-is rather than hidden.
 */

type T = ReturnType<typeof useI18n>['t'];

// --- statuses -------------------------------------------------------------------

export const STATUS_LABEL: Record<InternshipStatus, TranslationKey> = {
  draft: msg('Draft'),
  submitted: msg('Submitted'),
  under_review: msg('Under review'),
  approved: msg('Approved'),
  agreement_pending: msg('Agreement pending'),
  ready: msg('Ready to start'),
  planned: msg('internship::Planned'),
  'in-progress': msg('In progress'),
  suspended: msg('internship::Suspended'),
  completed: msg('internship::Completed'),
  evaluated: msg('internship::Evaluated'),
  closed: msg('internship::Closed'),
  rejected: msg('Rejected'),
  cancelled: msg('internship::Cancelled'),
  returned: msg('internship::To correct'),
  withdrawn: msg('internship::Withdrawn'),
};

export const STATUS_TONE: Record<InternshipStatus, BadgeTone> = {
  draft: 'neutral',
  submitted: 'info',
  under_review: 'warning',
  approved: 'success',
  agreement_pending: 'warning',
  ready: 'info',
  planned: 'neutral',
  'in-progress': 'info',
  suspended: 'danger',
  completed: 'success',
  evaluated: 'accent',
  closed: 'neutral',
  rejected: 'danger',
  cancelled: 'danger',
  returned: 'warning',
  withdrawn: 'neutral',
};

export function statusText(t: T, status: InternshipStatus | string): string {
  const key = STATUS_LABEL[status as InternshipStatus];
  return key ? t(key) : status;
}

/** The happy path, in order — what the timeline draws. `planned` is the legacy "scheduled" step. */
export const LIFECYCLE: InternshipStatus[] = [
  'draft', 'submitted', 'under_review', 'approved', 'agreement_pending', 'ready', 'in-progress', 'completed', 'evaluated', 'closed',
];

/**
 * The lifecycle as people read it: six steps, each grouping the statuses that
 * belong together (feedback #616 — ten phases were too many to follow). Display
 * only: the transition engine still moves the real status, one at a time. The names
 * say what happens in each phase, not just a stage word (feedback #504).
 */
export type LifecycleStep = { key: string; label: TranslationKey; statuses: InternshipStatus[]; what: TranslationKey; who: TranslationKey };
export const LIFECYCLE_STEPS: LifecycleStep[] = [
  { key: 'request', label: msg('internshipStep::Internship request'), statuses: ['draft', 'returned'],
    what: msg('The request is prepared: company, subject, dates and company supervisor. Nothing is sent yet.'), who: msg('The student') },
  { key: 'validation', label: msg('internshipStep::Request review'), statuses: ['submitted', 'under_review', 'approved', 'rejected'],
    what: msg('The internship office examines the request, then approves it or asks for corrections.'), who: msg('The internship office') },
  { key: 'preparation', label: msg('internshipStep::Agreement and documents'), statuses: ['agreement_pending', 'ready', 'planned'],
    what: msg('The signed agreement and the required documents are collected; the internship can then start on its start date.'), who: msg('The student and the internship office') },
  { key: 'running', label: msg('internshipStep::In the company'), statuses: ['in-progress', 'suspended'],
    what: msg('The student is in the company and keeps the logbook up to date; the supervisors follow the progress.'), who: msg('The student and the supervisors') },
  { key: 'evaluation', label: msg('internshipStep::Report and evaluation'), statuses: ['completed', 'evaluated'],
    what: msg('The report and the final documents are handed in, then the supervisors give the evaluation and the final grade.'), who: msg('The student and the supervisors') },
  { key: 'closed', label: msg('internshipStep::File closed'), statuses: ['closed'],
    what: msg('The file is complete and archived.'), who: msg('The internship office') },
];
/** Index of the step a status belongs to; -1 for a cancelled file (it left the path). */
export function lifecycleStepIndex(status: InternshipStatus): number {
  return LIFECYCLE_STEPS.findIndex((s) => s.statuses.includes(status));
}

/** Statuses a person can sit in while the stage is still being prepared (before it runs). */
/** Mirrors contracts INTERNSHIP_REVIEW_STATUSES: the office reviews, the student corrects (feedback #644). */
export const INTERNSHIP_REVIEW_STATUSES: InternshipStatus[] = ['submitted', 'under_review'];
export const PRESTART: InternshipStatus[] = ['draft', 'returned', 'submitted', 'under_review', 'approved', 'agreement_pending', 'ready', 'planned'];
export const TERMINAL: InternshipStatus[] = ['closed', 'cancelled', 'withdrawn', 'rejected'];
/** Moves that always need a written reason (mirrors the backend). */
export const REASON_REQUIRED: InternshipStatus[] = ['rejected', 'cancelled', 'suspended', 'returned'];

/** The button label for MOVING TO a status (an action, not a state). */
export const ACTION_LABEL: Record<InternshipStatus, TranslationKey> = {
  draft: msg('Send back for changes'),
  submitted: msg('Submit request'),
  // Not 'Start review' ("Examiner la candidature", the admissions wording): this move
  // opens nothing, it only tells the student the office has picked the file up (feedback #642).
  under_review: msg('internship::Start review'),
  approved: msg('Approve'),
  agreement_pending: msg('Wait for agreement'),
  ready: msg('Mark ready'),
  planned: msg('internship::Planned'),
  'in-progress': msg('Start / resume'),
  suspended: msg('Suspend'),
  completed: msg('Mark completed'),
  evaluated: msg('Mark evaluated'),
  closed: msg('Close'),
  rejected: msg('Reject'),
  cancelled: msg('Cancel internship'),
  returned: msg('Send back for changes'),
  withdrawn: msg('Withdraw request'),
};

// --- attention flags -------------------------------------------------------------

export const FLAG_LABEL: Record<InternshipAttentionFlag, TranslationKey> = {
  pending_review: msg('Awaiting review'),
  missing_requirements: msg('Missing requirements'),
  start_overdue: msg('Start overdue'),
  starting_soon: msg('Starts soon'),
  ending_soon: msg('Ends soon'),
  end_overdue: msg('End overdue'),
  report_missing: msg('Report missing'),
  logbook_to_review: msg('Logbook to review'),
  supervisor_missing: msg('No supervisor'),
};
export const FLAG_TONE: Record<InternshipAttentionFlag, BadgeTone> = {
  pending_review: 'warning',
  missing_requirements: 'warning',
  start_overdue: 'danger',
  starting_soon: 'info',
  ending_soon: 'info',
  end_overdue: 'danger',
  report_missing: 'danger',
  logbook_to_review: 'warning',
  supervisor_missing: 'warning',
};

// --- document kinds ----------------------------------------------------------------

export const UPLOAD_ONLY_LABEL: Record<string, TranslationKey> = {
  'feuille-presence': msg('Attendance sheet'),
  avenant: msg('Agreement amendment'),
  'pv-soutenance': msg('Defense minutes'),
  'attestation-stage': msg('Internship certificate (certified copy)'),
  'attestation-paiement': msg('Payment certificate'),
  'attestation-stage-ete': msg('Summer internship certificate (1 or 2)'),
  'accord-confidentialite': msg('Confidentiality agreement'),
  'declaration-accident': msg('Accident report'),
  autre: msg('Other document'),
  'fiche-eval-scan': msg('Evaluation sheet signed by the company (scan)'),
  'autorisation-entreprise': msg('Company authorization'),
  'lettre-affectation': msg('Assignment letter'),
  'pv-jury': msg('Defense report (PV)'),
};

export function documentKindText(t: T, kind: string): string {
  const key = (INTERNSHIP_DOCUMENT_LABELS as Record<string, TranslationKey>)[kind] ?? UPLOAD_ONLY_LABEL[kind];
  return key ? t(key) : kind;
}

// --- requirements --------------------------------------------------------------------

/** Full sentence for one checklist line ("32 of 140 validated hours"). */
export function requirementText(t: T, r: Pick<InternshipRequirement, 'key' | 'params'>): string {
  const p = r.params ?? {};
  if (r.key.startsWith('document:')) return t('Required document: {name}', { name: documentKindText(t, r.key.slice('document:'.length)) });
  if (r.key.startsWith('completion_document:')) return t('Document to file before completion: {name}', { name: documentKindText(t, r.key.slice('completion_document:'.length)) });
  switch (r.key) {
    case 'start_date': return t('The start date is reached');
    case 'academic_supervisor': return t('An academic supervisor is assigned');
    case 'company_supervisor': return t('The company supervisor is named');
    case 'convention': return t('Signed internship agreement on file');
    case 'min_weeks': return t('Planned length of at least {required} weeks (currently {planned})', { required: p.required ?? '—', planned: p.planned ?? '—' });
    case 'min_hours': return t('{done} of {required} validated hours', { done: p.done ?? 0, required: p.required ?? '—' });
    case 'logbook': return t('Logbook approved by the supervisor ({approved} approved, {pending} waiting)', { approved: p.approved ?? 0, pending: p.pending ?? 0 });
    case 'report': return t('Internship report submitted');
    case 'defense_held': return t('Defense held');
    case 'evaluation': return t('Evaluation recorded');
    default: return r.key;
  }
}

/** Compact name of a requirement, for inline lists ("convention, insurance"). */
export function requirementShort(t: T, key: string): string {
  if (key.startsWith('document:')) return documentKindText(t, key.slice('document:'.length));
  if (key.startsWith('completion_document:')) return documentKindText(t, key.slice('completion_document:'.length));
  switch (key) {
    case 'start_date': return t('start date');
    case 'academic_supervisor': return t('academic supervisor');
    case 'company_supervisor': return t('company supervisor');
    case 'convention': return t('signed agreement');
    case 'min_weeks': return t('minimum length');
    case 'min_hours': return t('validated hours');
    case 'logbook': return t('approved logbook');
    case 'report': return t('report');
    case 'defense_held': return t('defense');
    case 'evaluation': return t('evaluation');
    default: return key;
  }
}

// --- the student's next step ------------------------------------------------------------

export interface NextActionText { title: string; hint: string }

export function nextActionText(t: T, a: InternshipNextAction, formatDate: (iso: string) => string): NextActionText {
  const p = a.params ?? {};
  const date = typeof p.date === 'string' && p.date ? formatDate(p.date) : null;
  switch (a.code) {
    case 'submit_request':
      return { title: t('Submit your request'), hint: t('Your request is still a draft. Check the details, then send it to the internship office.') };
    case 'await_review':
      return { title: t('Waiting for validation'), hint: t('The internship office is reviewing your request. You will be notified as soon as it moves.') };
    case 'fix_request':
      return { title: t('Your request needs changes'), hint: t('Correct your request, then submit it again.') };
    case 'upload_convention':
      return { title: t('Upload the signed agreement'), hint: t('Your request is approved. Upload the signed internship agreement (convention) to move forward.') };
    case 'upload_documents':
      return { title: t('Upload the missing documents'), hint: t('{count} required document(s) are still missing before your internship can start.', { count: p.count ?? 1 }) };
    case 'assign_supervisor':
      return { title: t('Supervisors still to be named'), hint: t('Add your company supervisor’s details. The office assigns your academic supervisor.') };
    case 'await_start':
      return { title: t('You are ready to start'), hint: date ? t('Your internship starts on {date}.', { date }) : t('Your internship is ready to start.') };
    case 'fill_logbook':
      return p.daily
        ? { title: t('Write your daily journal'), hint: t('One entry for each working day. {entries} entries so far.', { entries: p.entries ?? 0 }) }
        : { title: t('Fill in your logbook'), hint: t('Log what you did this week. {entries} entries so far.', { entries: p.entries ?? 0 }) };
    case 'fix_logbook':
      return { title: t('Correct your logbook'), hint: t('Your supervisor sent {count} entry(ies) back with comments. Fix them to resubmit.', { count: p.count ?? 1 }) };
    case 'upload_report':
      return { title: t('Upload your report'), hint: t('Your internship report is required before the evaluation.') };
    case 'await_defense':
      return { title: t('Defense'), hint: date ? t('Your defense is scheduled on {date}.', { date }) : t('Your defense is not scheduled yet. You will be told the date.') };
    case 'await_evaluation':
      return { title: t('Waiting for your evaluation'), hint: t('Your supervisors are evaluating your internship.') };
    case 'view_result':
      return { title: t('Your result'), hint: p.grade != null ? t('Final grade: {grade} / 20.', { grade: p.grade }) : t('Your internship is evaluated.') };
    default:
      return { title: t('Nothing to do right now'), hint: t('Nothing is needed from you at this step.') };
  }
}

/**
 * The same step told to everyone who is NOT the student (staff, supervisors, jury):
 * the student's guide says "your request" / "you will be notified", which reads
 * as nonsense to the office that has to act (feedback #642).
 */
export function staffNextActionText(t: T, a: InternshipNextAction, formatDate: (iso: string) => string): NextActionText {
  const p = a.params ?? {};
  const date = typeof p.date === 'string' && p.date ? formatDate(p.date) : null;
  switch (a.code) {
    case 'submit_request':
      return { title: t('Draft request'), hint: t('The student has not submitted the request yet.') };
    case 'await_review':
      return { title: t('Waiting for validation'), hint: t('The request awaits the internship office’s decision: approve it, send it back for changes or reject it. The student’s files are under “Documents”, at the bottom of this page.') };
    case 'fix_request':
      return { title: t('Changes requested'), hint: t('The request was sent back to the student for changes.') };
    case 'upload_convention':
      return { title: t('Signed agreement awaited'), hint: t('The request is approved. The signed internship agreement (convention) has not been uploaded yet.') };
    case 'upload_documents':
      return { title: t('Documents missing'), hint: t('{count} required document(s) are still missing before the internship can start.', { count: p.count ?? 1 }) };
    case 'assign_supervisor':
      return { title: t('Supervisors still to be named'), hint: t('The company supervisor’s details or the academic supervisor are still missing.') };
    case 'await_start':
      return { title: t('Ready to start'), hint: date ? t('The internship starts on {date}.', { date }) : t('The internship is ready to start.') };
    case 'fill_logbook':
      return { title: t('Internship in progress'), hint: t('The student fills in the logbook: {entries} entries so far.', { entries: p.entries ?? 0 }) };
    case 'fix_logbook':
      return { title: t('Logbook entries to correct'), hint: t('{count} logbook entry(ies) were sent back to the student with comments.', { count: p.count ?? 1 }) };
    case 'upload_report':
      return { title: t('Report awaited'), hint: t('The student has not uploaded the internship report yet.') };
    case 'await_defense':
      return { title: t('Defense'), hint: date ? t('The defense is scheduled on {date}.', { date }) : t('The defense is not scheduled yet.') };
    case 'await_evaluation':
      return { title: t('Evaluation awaited'), hint: t('The supervisors have not evaluated the internship yet.') };
    case 'view_result':
      return { title: t('internship::Result'), hint: p.grade != null ? t('Final grade: {grade} / 20.', { grade: p.grade }) : t('The internship is evaluated.') };
    default:
      return { title: t('Nothing pending'), hint: t('No action is pending at this step.') };
  }
}

// --- history lines --------------------------------------------------------------------------

export function eventText(t: T, e: InternshipEvent): string {
  const from = e.fromStatus ? statusText(t, e.fromStatus) : '—';
  const to = e.toStatus ? statusText(t, e.toStatus) : '—';
  const d = e.details ?? {};
  switch (e.kind) {
    case 'created': return t('Internship created');
    case 'status_changed': return t('Status changed: {from} → {to}', { from, to });
    case 'override': return t('Status changed despite missing requirements: {from} → {to}', { from, to });
    case 'dates_changed': return t('Dates changed: {from} → {to}', {
      from: `${d.from?.startDate ?? '—'} / ${d.from?.endDate ?? '—'}`,
      to: `${d.to?.startDate ?? '—'} / ${d.to?.endDate ?? '—'}`,
    });
    // Its own context: the bare key reads « Surveillants » (exam proctors) in French (QA T9).
    case 'supervisor_changed': return t('internship::Supervisors updated');
    case 'type_changed': return t('Internship type changed');
    case 'document_added': return t('Document added: {name}', { name: documentKindText(t, String(d.kind ?? '')) });
    case 'document_removed': return t('Document removed: {name}', { name: documentKindText(t, String(d.kind ?? '')) });
    case 'report_submitted': return t('Report submitted');
    case 'evaluated': return t('Evaluated: {grade} / 20', { grade: d.grade ?? '—' });
    case 'supervisors_validated': return t('Supervisors validated by the office');
    case 'defense_scheduled': return t('Defense scheduled');
    case 'reminder': return t('Reminder sent about missing documents');
    case 'note': return t('Supervision note');
    case 'document_reviewed': return d.to === 'validated'
      ? t('Document validated: {name}', { name: documentKindText(t, String(d.kind ?? '')) })
      : t('Document rejected: {name}', { name: documentKindText(t, String(d.kind ?? '')) });
    case 'letter_issued': return t('Assignment letter issued');
    case 'pfe_form_saved': return t('PFE form saved');
    case 'company_account': return t('Company supervisor account set up');
    case 'supervision_requested': return t('Supervision requested');
    case 'supervision_decided': return d.to === 'validated' ? t('Supervision validated') : d.to === 'withdrawn' ? t('Supervision request withdrawn') : t('Supervision refused');
    case 'quota_refused': return t('Supervision refused: quota reached');
    case 'company_authorization': {
      const base = d.to ? t('Company authorization given') : t('Company authorization withdrawn');
      return d.onBehalfOf === 'company' ? `${base} ${t('(on behalf of the company supervisor)')}` : base;
    }
    case 'task_validated': {
      const base = d.to ? t('Task validated: {name}', { name: String(d.title ?? '') }) : t('Task validation withdrawn: {name}', { name: String(d.title ?? '') });
      return d.onBehalfOf === 'company' ? `${base} ${t('(on behalf of the company supervisor)')}` : base;
    }
    case 'milestone_changed': return t('Milestones updated');
    case 'journal_entry': return d.action === 'reviewed' ? t('Journal entry reviewed') : t('Journal entry written');
    case 'journal_locked': return t('Journal entry locked');
    case 'journal_unlocked': return t('Journal entry unlocked');
    case 'defense_requested': return t('Mid-term defense requested');
    case 'defense_decided': return t('Defense request decided');
    case 'pv_jury_set': return t('Jury set');
    case 'pv_row_saved': return t('Jury grade entered');
    case 'pv_locked': return t('Defense report locked: {grade} / 20', { grade: d.finalGrade ?? '—' });
    case 'archived': return t('File archived');
    case 'unarchived': return t('File restored from the archive');
    case 'problem_reported': return t('Problem reported to the student');
    default: return e.kind;
  }
}

export const NOTE_CATEGORY_LABEL: Record<string, TranslationKey> = {
  meeting: msg('Meeting'),
  difficulty: msg('Difficulty'),
  feedback: msg('Feedback'),
};

// --- server messages we recognise ------------------------------------------------------------

/**
 * The workflow answers refusals with short English sentences. The ones a person
 * can act on are mapped to proper wording here (matched by pattern, like an enum);
 * anything else is shown exactly as the server sent it.
 */
const YEAR_LABEL: Record<number, TranslationKey> = {
  1: msg('1st year'), 2: msg('2nd year'), 3: msg('3rd year'), 4: msg('4th year'), 5: msg('5th year'),
};
/** "2nd year" / « 2ème année » — a year of study on the internship path. */
export const yearText = (t: T, n: number): string => (YEAR_LABEL[n] ? t(YEAR_LABEL[n]) : t('Year {n}', { n }));

export function explainInternshipError(t: T, message: string): string {
  const m = String(message ?? '');
  let hit: RegExpMatchArray | null;
  if ((hit = m.match(/requirements not met: (.+)$/))) {
    const list = hit[1].split(',').map((k) => requirementShort(t, k.trim())).join(', ');
    return t('Some requirements are not met yet: {list}.', { list });
  }
  // Study path (2026-11-30): a type that the student's year or cycle has not opened.
  if ((hit = m.match(/this internship opens in year (\d+) of your studies/))) return t('This internship opens in {year}.', { year: yearText(t, Number(hit[1])) });
  if ((hit = m.match(/this internship belongs to the (.+) cycle/))) return t('This internship belongs to the {cycle} cycle.', { cycle: hit[1] });
  // QA report « Parcours Stages » 2026-11-25.
  if (/only a student can declare an internship/.test(m)) return t('Your account is not linked to a student record, so it cannot declare an internship. Sign in with your school account or contact the internship office.');
  if ((hit = m.match(/the internship cannot start before (\d{4}-\d{2}-\d{2}) \(at most (\d+) days ago\)/))) return t('The internship cannot start before {date} (at most {n} days ago).', { date: hit[1], n: hit[2] });
  if ((hit = m.match(/the internship cannot end after (\d{4}-\d{2}-\d{2})/))) return t('The internship cannot end after {date} (end of the allowed academic years).', { date: hit[1] });
  if ((hit = m.match(/overlaps internship #(\d+) of the same student \((\d{4}-\d{2}-\d{2}) → (\d{4}-\d{2}-\d{2})/))) return t('These dates overlap another internship of the student (no. {id}, {start} → {end}).', { id: hit[1], start: hit[2], end: hit[3] });
  if (/a reason of at least 5 characters is required to override the date rules/.test(m)) return t('Write a reason of at least 5 characters to keep these dates anyway.');
  if (/company supervisor e-mail belongs to a student/.test(m)) return t('The company supervisor cannot be a student: give the e-mail address of the person who supervises you in the company.');
  if (/company supervisor e-mail could not be checked/.test(m)) return t('The company supervisor’s e-mail could not be checked. Try again in a moment.');
  if (/the company authorization can be given once the internship has started/.test(m)) return t('The company’s authorization can be given once the internship has started.');
  if (/the company of this internship is not verified yet/.test(m)) return t('The internship office has not verified this company yet: you can read the file, but not act on it.');
  if (/only the student can withdraw their request/.test(m)) return t('Only the student withdraws a request: cancel or reject it instead.');
  if (/the file names no valid company supervisor e-mail to verify/.test(m)) return t('The file has no valid company supervisor e-mail to verify.');
  if (/^request under review/.test(m)) return t('This request is awaiting validation: only the student corrects it. Send it back for changes if something is wrong.');
  if (/a reason of at least 5 characters/.test(m)) return t('Write a reason of at least 5 characters to continue anyway.');
  if (/a reason is required to change the dates/.test(m)) return t('Explain why the dates change (extension, shortening…).');
  if (/a reason is required to move an internship to/.test(m)) return t('A reason is required for this change.');
  if (/professional supervisor e-mail is invalid/.test(m)) return t('The company supervisor’s e-mail address is not valid.');
  if (/professional supervisor phone is invalid/.test(m)) return t('The company supervisor’s phone number is not valid.');
  if ((hit = m.match(/this document is filed once the internship has started \(from (\d{4}-\d{2}-\d{2})\)/))) return t('This document is filed once the internship has started (from {date}).', { date: hit[1] });
  if ((hit = m.match(/a task is due between (\d{4}-\d{2}-\d{2}) and (\d{4}-\d{2}-\d{2})/))) return t('A task is due within the internship: between {start} and {end}.', { start: hit[1], end: hit[2] });
  if ((hit = m.match(/a follow-up defense takes place before the end of the internship \((\d{4}-\d{2}-\d{2})\)/))) return t('A follow-up defense takes place before the end of the internship ({date}).', { date: hit[1] });
  if (/a reason is required to act on behalf of the company supervisor/.test(m)) return t('Say why you act on behalf of the company supervisor: it is recorded in the history.');
  if (/the entry date must fall within the internship period/.test(m)) return t('The date must fall within the internship period.');
  if (/a journal entry cannot be dated in the future/.test(m)) return t('A journal entry cannot be dated in the future.');
  if (/^unknown document type/.test(m)) return t('This document is not offered by the school any more. Contact the internship office.');
  if ((hit = m.match(/this document type is required by: (.+?) — remove it there first/))) return t('This document type is still required by: {list}. Remove it from those internship types first.', { list: hit[1] });
  if (/a reason is required to send a request back/.test(m)) return t('Say what the student must change: the reason is shown to them.');
  if (/cannot move an internship from/.test(m)) return t('This change is not possible from the current status.');
  if ((hit = m.match(/the file name ends in \.(\S+) but the file is a (\S+) —/))) return t('The file name ends in .{ext} but the file is a {format}. Rename it or choose the right file.', { ext: hit[1], format: hit[2] });
  if ((hit = m.match(/unsupported file type — allowed: (.+)$/))) return t('Unsupported file. Allowed formats: {formats}.', { formats: hit[1] });
  if (/the file could not be read/.test(m)) return t('The file could not be read. Try again.');
  if (/the week must overlap the internship dates/.test(m)) return t('The week must fall within the internship dates.');
  if (/an internship type is required/.test(m)) return t('Choose an internship type.');
  if (/changed by someone else/.test(m)) return t('Someone else just changed this internship. Reload and try again.');
  if (/mark the internship as completed before evaluating/.test(m)) return t('Mark the internship as completed before evaluating it.');
  // Document types (Settings): checked before the generic « cannot be deleted » below, which is about a closed internship (feedback #508).
  if (/built-in document type cannot be deleted/.test(m)) return t('A built-in document type cannot be deleted: untick « Active » to hide it.');
  if (/this document type is in use/.test(m)) return t('This document type is already used (uploaded files or internship types): untick « Active » to hide it instead.');
  if (/this internship keeps a daily journal/.test(m)) return t('This internship keeps a daily journal: write it in the « Daily journal » section.');
  if (/the logbook opens once the internship is approved/.test(m)) return t('The logbook opens once the internship is approved.');
  // Only a closed / cancelled / rejected file is « closed »: an active one told so was wrong (QA M2).
  if (/can no longer be edited|cannot be deleted/.test(m) || (/cannot add|cannot remove|cannot edit/.test(m) && /\b(closed|cancelled|rejected)\b/.test(m))) return t('This internship is closed: it can no longer be changed.');
  if (/only an entry sent back for revision can be edited/.test(m)) return t('Only an entry sent back for changes can be edited.');
  if ((hit = m.match(/must last at least (\d+) months/))) return t('The internship must last at least {n} months.', { n: hit[1] });
  if ((hit = m.match(/must last at most (\d+) months/))) return t('The internship must last at most {n} months.', { n: hit[1] });
  if (/^quota reached/.test(m)) return t('This teacher has no supervision place left.');
  if (/mid-term defense not available/.test(m)) return t('The follow-up defense is not available yet: the progress threshold and, if required, the company’s authorization are needed.');
  if (/this journal entry is locked/.test(m)) return t('This journal entry is locked. Ask the administration to unlock it.');
  if (/a validated journal entry is locked|validated journal entry is final/.test(m)) return t('A validated journal entry can no longer be changed.');
  if (/a journal entry is written for a working day/.test(m)) return t('A journal entry is written for a working day.');
  if ((hit = m.match(/the evaluation sheet can be filed from (\d{4}-\d{2}-\d{2})/))) return t('The evaluation sheet can be filed from {date} (end of the internship).', { date: hit[1] });
  if ((hit = m.match(/the jury needs at least (\d+) members/))) return t('The jury needs at least {n} members.', { n: hit[1] });
  if (/your line is already submitted/.test(m)) return t('Your grade is already submitted.');
  if (/every jury member must submit a grade/.test(m)) return t('Every jury member must submit a grade first.');
  if (/this version was replaced/.test(m)) return t('This version was replaced: review the current one.');
  if (/a task validated by the company/.test(m)) return t('A task validated by the company can no longer be changed.');
  if (/supervisor changes only through a supervision proposal/.test(m)) return t('On a PFE internship, the supervisor changes only through a proposal validated by the administration.');
  if (/too many uploads/.test(m)) return t('Too many uploads in a short time. Wait a few minutes.');
  if (/refused by the antivirus/.test(m)) return t('The file was refused by the antivirus.');
  if (/the internships module is not enabled/.test(m)) return t('The internships module is not enabled for this school.');
  if (/final report can only be filed once the company/.test(m)) return t('The final report can be filed once the company has given its authorization.');
  if (/already a journal entry for this day/.test(m)) return t('There is already a journal entry for this day.');
  if (/cannot be dated in the future/.test(m)) return t('A journal entry cannot be dated in the future.');
  if (/you can only edit your own line/.test(m)) return t('You can only edit your own line of the PV.');
  if (/the PV is locked/.test(m)) return t('The PV is locked.');
  if (/every jury member must enter a grade/.test(m)) return t('Every jury member must enter a grade first.');
  if (/a validated document cannot be removed|issued by the platform and cannot be removed/.test(m)) return t('A validated or issued document cannot be removed.');
  if (/file is too large \(max (\d+) MB\)/.test(m)) return t('The file is too large.');
  return m;
}

/**
 * What a file picker offers for a document kind — one list for every uploader (QA T12: the checklist
 * offered .xlsx, « My file » did not). Mirrors the built-in formats: spreadsheets only for the journal
 * and the evaluation form; the server still checks each type's own list.
 */
export function uploadAccept(kind: string): string {
  const base = '.pdf,.png,.jpg,.jpeg,.docx,application/pdf,image/png,image/jpeg,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  return kind === 'journal' || kind === 'fiche-evaluation' ? `${base},.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` : base;
}
