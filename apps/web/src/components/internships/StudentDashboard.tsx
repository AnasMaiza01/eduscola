import { useState, type ReactNode } from 'react';
import { ArrowRight, BookOpen, Download, FileText, Lock, Mail, Mic, Phone, Upload } from 'lucide-react';
import {
  apiOpenAssignmentLetter,
  apiRequestMidTermDefense,
  apiRequestSupervision,
  apiUploadInternshipDocument,
  apiUploadInternshipReport,
  apiWithdrawSupervision,
  type PfeBlocker,
  type SupervisionRequest,
} from '../../api';
import { useToast } from '../../toast';
import { msg, useI18n, type TranslationKey } from '../../i18n';
import { documentKindText, explainInternshipError, nextActionText, STATUS_TONE, statusText } from './labels';
import { pfeBlockerText } from './pfeLabels';
import { readAsBase64 } from './Modals';
import { TeacherModal } from './PfePanel';
import {
  ActionRow, btn, Card, Condition, Initials, ItemRow, PageHeading, Pill,
  type PillTone, ProgressChart, ProgressGauge, StatTile,
} from './stages-ui';
import {
  allDocsValidated, currentDoc, daysUntil, DEFENSE_STATUS, ENDED, FileButton, FORM_OPEN, monthsBetween, type PfeDossier, RUNNING, today,
} from './StudentSpace';

/**
 * The student's PFE space, written for a student who opens it for the first
 * time: one dashboard that answers "where am I, what do I do now, what is
 * blocking me", and one screen per phase (supervision, progress, closing).
 * Everything is derived from what the API already returns (the PFE overview,
 * the file's next action, the documents) — no rule is re-decided here.
 */

/** The sections of the student space a screen may link to. */
export type StudentSection = 'overview' | 'dossier' | 'form' | 'supervision' | 'journal' | 'progress' | 'closing';
export interface StudentScreenProps {
  dossier: PfeDossier;
  onChanged: () => void;
  /** Open a section; only called for sections the viewer's menu offers. */
  go: (section: StudentSection) => void;
  /** Whether the viewer's menu offers this section. */
  has: (section: StudentSection) => boolean;
}

const PILL_OF: Record<string, PillTone> = { success: 'success', warning: 'warning', danger: 'danger', info: 'accent', neutral: 'neutral' };

const REQ_STATUS: Record<SupervisionRequest['status'], TranslationKey> = {
  pending: msg('Awaiting validation'), validated: msg('Validated'), rejected: msg('Rejected'), withdrawn: msg('Withdrawn'), replaced: msg('Replaced'),
};
const REQ_TONE: Record<SupervisionRequest['status'], PillTone> = { pending: 'warning', validated: 'success', rejected: 'danger', withdrawn: 'neutral', replaced: 'neutral' };
const INITIATOR: Record<SupervisionRequest['initiator'], TranslationKey> = {
  student: msg('Proposed by you'), teacher: msg('Proposed by the teacher'), staff: msg('Assigned by the school'),
};

/** A small "Open X →" link-button to another section. */
function GoLink({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-2 text-[14px] font-semibold text-brand-700 transition hover:bg-brand-500/10 dark:text-brand-300">
      {children}<ArrowRight size={15} aria-hidden />
    </button>
  );
}

const companySupervisorName = (d: PfeDossier) => [d.pfe.companySupervisor.firstName, d.pfe.companySupervisor.lastName].filter(Boolean).join(' ');

// ===================================================================================
// Dashboard
// ===================================================================================

/**
 * Kept to the one question a student opens it with — "what do I do now?" (feedback #517, #518):
 * the file's heading and the next actions. The steps, the progress curves, the documents and the
 * supervisors each have their own entry in the menu bar and are not repeated here.
 */
export function StudentDashboard({ dossier, onChanged, go, has }: StudentScreenProps) {
  const { t, plural, formatDate } = useI18n();
  const { internship: i, pfe } = dossier;
  const title = [i.typeLabel ?? t('Internship'), pfe.speciality].filter(Boolean).join(' · ');
  const left = daysUntil(i.endDate);

  return (
    <>
      <PageHeading
        eyebrow={t('My internship')}
        title={<span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1.5">{title}<Pill tone={PILL_OF[STATUS_TONE[i.status]] ?? 'neutral'} icon={false}>{statusText(t, i.status)}</Pill></span>}
        lede={[i.company, i.subject].filter(Boolean).join(' · ')}
      />
      <NextActions dossier={dossier} go={go} has={has} onChanged={onChanged} />
      {/* The follow-up defense is requested from Progress; it stays here only when that screen is not offered. */}
      {pfe.midTerm.enabled && !has('progress') && <FollowUpDefenseCard dossier={dossier} onChanged={onChanged} />}
      {RUNNING.includes(i.status) && (
        <p className="px-1 text-[13px] text-surface-600 dark:text-surface-400">
          {left > 0 ? plural(left, { one: 'Your internship ends tomorrow ({date}).', other: 'Your internship ends in {count} days ({date}).' }, { date: formatDate(i.endDate) })
            : t('Your internship ended on {date}.', { date: formatDate(i.endDate) })}
        </p>
      )}
    </>
  );
}

/** "What do I do now?" — the things to do first (highlighted), then the conditions and their state. */
function NextActions({ dossier, go, has, onChanged }: StudentScreenProps) {
  const { t, plural, formatDate } = useI18n();
  const toast = useToast();
  const [proposing, setProposing] = useState(false);
  const { internship: i, pfe, overview, docs } = dossier;
  const closed = ['closed', 'cancelled'].includes(i.status);
  const running = RUNNING.includes(i.status);
  const todos: Array<{ key: string; title: string; detail?: string; label?: string; to?: StudentSection }> = [];

  // 1. Today's journal — the one thing a running intern does every day.
  if (running && pfe.phases.journal && pfe.journal.workingDays.includes(new Date().getDay() || 7)) {
    const filled = pfe.progress.calendar.find((c) => c.date === today())?.status === 'filled';
    if (!filled) todos.push({ key: 'journal', title: t('Today’s journal is not filled in'), label: t('Fill in my journal'), to: 'journal' });
  }
  // 2. Documents sent back, then documents still to file.
  for (const k of pfe.documents.rejected) {
    todos.push({ key: `rej-${k}`, title: t('Document rejected: {name}', { name: documentKindText(t, k) }), detail: currentDoc(docs, k)?.reviewReason ?? undefined, label: t('File it again'), to: 'dossier' });
  }
  if (pfe.documents.missing.length && !closed) {
    todos.push({ key: 'missing', title: plural(pfe.documents.missing.length, { one: '{count} document to file', other: '{count} documents to file' }),
      detail: pfe.documents.missing.map((k) => documentKindText(t, k)).join(', '), label: t('File'), to: 'dossier' });
  }
  // 3. The PFE form while it is open.
  if (FORM_OPEN.includes(i.status)) {
    todos.push({ key: 'form', title: i.status === 'rejected' || i.status === 'returned' ? t('Your PFE form needs changes') : t('Fill in and submit your PFE form'), label: t('Open the form'), to: 'form' });
  }
  // 4. The final report once it may be filed.
  if (ENDED.includes(i.status) && !i.reportSubmitted && pfe.finalReportAllowed) {
    todos.push({ key: 'report', title: t('File your final report'), label: t('File'), to: 'closing' });
  }
  const shown = todos.filter((x) => !x.to || has(x.to));

  // Conditions: where each prerequisite stands.
  const pending = pfe.supervisionRequests.find((r) => r.status === 'pending');
  const mayPropose = pfe.phases.matching && pfe.matching.studentToTeacher && !pfe.supervisionRequests.some((r) => r.status === 'pending' && r.initiator === 'student')
    && i.status !== 'draft' && !closed;
  const companySup = companySupervisorName(dossier);
  const authorizationShown = pfe.companyAuthorized || pfe.midTerm.missing.includes('company_authorization') || !pfe.finalReportAllowed;
  const next = nextActionText(t, overview.nextAction, formatDate);

  return (
    <Card title={t('Next actions')}>
      <ul className="flex flex-col gap-1">
        {shown.length === 0 && <ActionRow state="met" title={next.title} detail={next.hint} />}
        {shown.map((x) => (
          <ActionRow key={x.key} state="todo" title={x.title} detail={x.detail}
            action={x.to && x.label ? <button type="button" className={btn('primary', true, 'bg-surface-900 dark:bg-surface-50 dark:text-surface-900')} onClick={() => go(x.to!)}>{x.label}<ArrowRight size={15} aria-hidden /></button> : undefined} />
        ))}
        {pfe.documents.required.length > 0 && (
          allDocsValidated(pfe)
            ? <ActionRow state="met" title={t('All your documents are validated')} />
            : pfe.documents.pending.length > 0
              ? <ActionRow state="waiting" title={plural(pfe.documents.pending.length, { one: '{count} document awaiting review', other: '{count} documents awaiting review' })} detail={t('The school checks them; you will be notified.')} />
              : null
        )}
        {i.supervisorTeacherName
          ? <ActionRow state="met" title={t('Academic supervisor validated')} detail={i.supervisorTeacherName} />
          : pending
            ? <ActionRow state="waiting" title={t('Academic supervisor awaiting validation')} detail={pending.teacherName ?? undefined} />
            : <ActionRow state="unmet" title={t('No academic supervisor yet')}
                detail={mayPropose ? t('You can propose one; the school validates it.') : t('The school assigns your academic supervisor.')}
                action={mayPropose ? <button type="button" className={btn('secondary', true)} onClick={() => setProposing(true)}>{t('Propose')}</button> : undefined} />}
        {authorizationShown && (pfe.companyAuthorized
          ? <ActionRow state="met" title={t('Company authorization given')} detail={pfe.companyAuthorizedAt ? t('Given on {date}.', { date: formatDate(pfe.companyAuthorizedAt.slice(0, 10)) }) : undefined} />
          : <ActionRow state="unmet" title={t('Company authorization missing')}
              detail={companySup ? t('{name} has not given the authorization yet.', { name: companySup }) : t('Not given yet.')} />)}
      </ul>
      {proposing && (
        <TeacherModal title={t('Propose a supervisor')} studentView onClose={() => setProposing(false)}
          onPick={(id) => apiRequestSupervision(i.id, id)
            .then(() => { toast(t('Proposal sent'), 'success'); setProposing(false); onChanged(); })
            .catch((e) => toast(explainInternshipError(t, (e as Error).message), 'error'))} />
      )}
    </Card>
  );
}

/** The optional follow-up defense: its conditions, and the request button once they are all met. */
function FollowUpDefenseCard({ dossier, onChanged }: { dossier: PfeDossier; onChanged: () => void }) {
  const { t, plural, formatDate } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { internship: i, pfe } = dossier;
  const midTerm = pfe.defenses.find((x) => x.kind === 'mid_term' && x.status !== 'withdrawn');
  const pct = Math.round(pfe.progress.pct ?? 0);
  const above = pct > pfe.midTerm.thresholdPct;
  const authorizationShown = pfe.companyAuthorized || pfe.midTerm.missing.includes('company_authorization');
  const others = pfe.midTerm.missing.filter((c: PfeBlocker) => c !== 'progress_below_threshold' && c !== 'company_authorization');
  const missing = pfe.midTerm.missing.length;
  const locked = !midTerm && !pfe.midTerm.eligible;

  const request = async () => {
    setBusy(true);
    try {
      await apiRequestMidTermDefense(i.id);
      toast(t('Request sent'), 'success');
      onChanged();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={t('Follow-up defense')} description={t('Optional. You can request it once the conditions are met.')}
      className={locked ? 'bg-surface-50 dark:bg-surface-900/60' : ''}
      aside={midTerm ? <Pill tone={midTerm.status === 'accepted' || midTerm.status === 'held' ? 'success' : midTerm.status === 'requested' ? 'warning' : 'danger'}>{t(DEFENSE_STATUS[midTerm.status])}</Pill> : locked ? <Pill tone="neutral" locked>{t('Locked')}</Pill> : <Pill tone="success">{t('Available')}</Pill>}>
      {midTerm ? (
        <div className="flex flex-col gap-1 text-[14px]">
          {midTerm.scheduledAt
            ? <span>{t('On {date}', { date: formatDate(midTerm.scheduledAt.slice(0, 10)) })}{midTerm.location ? ` · ${midTerm.location}` : ''}</span>
            : midTerm.status === 'requested' ? <span className="text-surface-600 dark:text-surface-400">{t('Your request is with the school. You will be told the date.')}</span> : null}
          {midTerm.status === 'rejected' && midTerm.reason && <span className="text-red-700 dark:text-red-300">{midTerm.reason}</span>}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-4 rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-700 dark:bg-surface-900">
            <ul className="flex min-w-[12rem] flex-1 flex-col gap-3">
              <li><Condition state={above ? 'met' : 'unmet'} title={t('Progress above {pct} %', { pct: pfe.midTerm.thresholdPct })} detail={t('Now: {pct} %', { pct })} /></li>
              {authorizationShown && <li><Condition state={pfe.companyAuthorized ? 'met' : 'unmet'} title={t('Company authorization')} /></li>}
              {others.map((c) => <li key={c}><Condition state="unmet" title={<span className="block first-letter:uppercase">{pfeBlockerText(t, c, pfe.midTerm.thresholdPct)}</span>} /></li>)}
            </ul>
            <button type="button" className={btn('primary', true)} disabled={busy || !pfe.midTerm.eligible} onClick={() => void request()}>
              <Mic size={15} aria-hidden />{t('Request')}
            </button>
          </div>
          <span className="text-[13.5px] text-surface-600 dark:text-surface-400">
            {missing ? plural(missing, { one: '{count} condition missing', other: '{count} conditions missing' }) : t('All conditions are met: you can request it.')}
          </span>
        </>
      )}
    </Card>
  );
}

// ===================================================================================
// Supervision
// ===================================================================================

export function StudentSupervision({ dossier, onChanged, go, has }: StudentScreenProps) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [proposing, setProposing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const { internship: i, pfe } = dossier;
  const closed = ['closed', 'cancelled'].includes(i.status);
  const pending = pfe.supervisionRequests.find((r) => r.status === 'pending');
  const mayPropose = pfe.phases.matching && pfe.matching.studentToTeacher && !pfe.supervisionRequests.some((r) => r.status === 'pending' && r.initiator === 'student')
    && i.status !== 'draft' && !closed;
  const cs = pfe.companySupervisor;
  const companySup = companySupervisorName(dossier);

  const withdraw = async (id: string) => {
    setBusy(id);
    try {
      await apiWithdrawSupervision(id);
      toast(t('Request withdrawn'), 'success');
      onChanged();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeading eyebrow={t('Step {n} · {label}', { n: 3, label: t('stages::Supervision') })} title={t('stages::Supervision')}
        lede={t('Your academic supervisor follows your work for the school; your company supervisor guides you on site.')} />
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card title={t('Academic supervisor')}
          aside={i.supervisorTeacherName ? <Pill tone="success">{t('Validated')}</Pill> : pending ? <Pill tone="warning">{t('Awaiting validation')}</Pill> : <Pill tone="neutral" icon={false}>{t('Not assigned yet')}</Pill>}>
          {i.supervisorTeacherName ? (
            <div className="flex items-center gap-3"><Initials name={i.supervisorTeacherName} size={44} /><span className="text-[16px] font-semibold">{i.supervisorTeacherName}</span></div>
          ) : (
            <p className="text-[14.5px] leading-normal text-surface-600 dark:text-surface-400">
              {mayPropose ? t('Propose the teacher you would like as supervisor. The school validates the choice.') : t('The school assigns your academic supervisor. You will be notified.')}
            </p>
          )}
          {mayPropose && (
            <button type="button" className={btn(i.supervisorTeacherId ? 'secondary' : 'primary')} onClick={() => setProposing(true)}>
              {i.supervisorTeacherId ? t('Propose another supervisor') : t('Propose a supervisor')}
            </button>
          )}
          {pfe.supervisionRequests.length > 0 && (
            <div className="flex flex-col">
              <h3 className="pb-1 text-[14px] font-semibold">{t('History of the requests')}</h3>
              {pfe.supervisionRequests.map((r, idx) => (
                <ItemRow key={r.id} first={idx === 0} title={r.teacherName ?? '—'}
                  detail={`${t(INITIATOR[r.initiator])} · ${formatDate(r.createdAt.slice(0, 10))}${r.reason ? ` · ${r.reason}` : ''}`}
                  right={<span className="flex items-center gap-2">
                    <Pill tone={REQ_TONE[r.status]}>{t(REQ_STATUS[r.status])}</Pill>
                    {r.status === 'pending' && r.initiator === 'student' && (
                      <button type="button" className={btn('ghost', true)} disabled={busy === r.id} onClick={() => void withdraw(r.id)}>{t('Withdraw')}</button>
                    )}
                  </span>} />
              ))}
            </div>
          )}
        </Card>
        <Card title={t('Company supervisor')} aside={cs.hasAccount ? <Pill tone="success">{t('Account created')}</Pill> : undefined}>
          {companySup ? (
            <>
              <div className="flex items-center gap-3">
                <Initials name={companySup} size={44} />
                <span className="flex flex-col">
                  <span className="text-[16px] font-semibold">{companySup}</span>
                  <span className="text-[13.5px] text-surface-600 dark:text-surface-400">{[cs.position, i.company].filter(Boolean).join(' · ')}</span>
                </span>
              </div>
              <div className="flex flex-col gap-1.5 text-[14px]">
                {cs.email && <span className="inline-flex items-center gap-2 break-all"><Mail size={15} className="flex-none text-surface-500" aria-hidden />{cs.email}</span>}
                {cs.phone && <span className="inline-flex items-center gap-2"><Phone size={15} className="flex-none text-surface-500" aria-hidden />{cs.phone}</span>}
              </div>
              {!cs.hasAccount && <p className="text-[13px] text-surface-600 dark:text-surface-400">{t('Their account is created when your request is approved.')}</p>}
            </>
          ) : <p className="text-[14.5px] text-surface-600 dark:text-surface-400">{t('You give your company supervisor’s details in the PFE form.')}</p>}
          {FORM_OPEN.includes(i.status) && has('form') && <GoLink onClick={() => go('form')}>{t('Edit in the PFE form')}</GoLink>}
        </Card>
      </div>
      {(pfe.companyAuthorized || pfe.midTerm.missing.includes('company_authorization') || !pfe.finalReportAllowed) && (
        <Card title={t('Authorization')} description={t('Needed for the follow-up defense and to file the final report.')}>
          <Condition state={pfe.companyAuthorized ? 'met' : 'waiting'} title={t('Authorization of your company supervisor')}
            detail={pfe.companyAuthorized && pfe.companyAuthorizedAt ? t('Given on {date}.', { date: formatDate(pfe.companyAuthorizedAt.slice(0, 10)) }) : t('Not given yet.')} />
        </Card>
      )}
      {proposing && (
        <TeacherModal title={i.supervisorTeacherId ? t('Propose another supervisor') : t('Propose a supervisor')} studentView onClose={() => setProposing(false)}
          onPick={(id) => apiRequestSupervision(i.id, id)
            .then(() => { toast(t('Proposal sent'), 'success'); setProposing(false); onChanged(); })
            .catch((e) => toast(explainInternshipError(t, (e as Error).message), 'error'))} />
      )}
    </>
  );
}

// ===================================================================================
// Progress
// ===================================================================================

export function StudentProgress({ dossier, onChanged, go, has }: StudentScreenProps) {
  const { t, plural, formatDate } = useI18n();
  const { internship: i, pfe } = dossier;
  const p = pfe.progress;
  const pct = p.pct === null ? null : Math.round(p.pct);
  const reached = p.milestones.filter((m) => m.reached).length;
  const left = daysUntil(i.endDate);
  const months = monthsBetween(i.startDate, i.endDate);
  return (
    <>
      <PageHeading eyebrow={t('Step {n} · {label}', { n: 4, label: t('Follow-up') })} title={t('Progress')}
        lede={p.formula === 'journal_ai'
          ? t('Your progress compares your validated journal entries with the tasks of the specifications: a task counts once an entry shows work on it, by weight.')
          : p.formula === 'milestones_by_journal'
          ? t('Your progress counts the milestones of the specifications covered by a validated journal entry, by weight.')
          : t('Your progress combines the milestones reached and the journal days filled.')}
        actions={RUNNING.includes(i.status) && pfe.phases.journal && has('journal') ? <button type="button" className={btn('primary')} onClick={() => go('journal')}><BookOpen size={17} aria-hidden />{t('Open the journal')}</button> : undefined} />
      <Card>
        <div className="flex flex-wrap items-center gap-6">
          <ProgressGauge pct={pct} size={184}
            caption={p.milestones.length ? t('{n}/{total} milestones', { n: reached, total: p.milestones.length }) : undefined}
            label={pct === null ? t('Progress not computed yet') : t('Progress {pct} %', { pct })} />
          <div className="grid min-w-[240px] flex-1 grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2.5">
            <StatTile label={t('Milestones reached')} value={t('{n} of {total}', { n: reached, total: p.milestones.length })} />
            {pfe.phases.journal && <StatTile label={t('Days filled')} value={t('{n} of {total}', { n: p.filledDays, total: p.expectedDays })} />}
            <StatTile label={t('End of the internship')} value={left > 0 ? t('in {n} days', { n: left }) : left === 0 ? t('Today') : formatDate(i.endDate)} />
            {months !== null && <StatTile label={t('Period')} value={t('{n} months', { n: months })} />}
          </div>
        </div>
        {p.formula === 'journal_ai' && !!p.aiPendingEntries && (
          <p className="text-[13px] text-surface-600 dark:text-surface-400">
            {plural(p.aiPendingEntries, { one: '{count} validated journal entry has not been compared with the specifications yet.', other: '{count} validated journal entries have not been compared with the specifications yet.' })}
          </p>
        )}
        {p.formula === 'weighted' && (
          <p className="text-[13px] text-surface-600 dark:text-surface-400">
            {t('Tasks {tasks} % × {wt} % + journal {journal} % × {wj} %', { tasks: Math.round(p.tasksPct), wt: p.weights.tasksPct, journal: Math.round(p.journalPct), wj: p.weights.journalPct })}
          </p>
        )}
      </Card>
      <Card title={t('Progress over time')} description={pfe.midTerm.enabled ? t('The dashed line is the threshold of the follow-up defense.') : undefined}>
        {p.series.length > 0 ? (
          <ProgressChart series={p.series} thresholdPct={p.thresholdPct}
            thresholdLabel={t('Follow-up defense threshold: {pct} %', { pct: p.thresholdPct })}
            ariaLabel={t('Progress {pct} %, threshold {threshold} %', { pct: pct ?? 0, threshold: p.thresholdPct })} />
        ) : <p className="text-sm text-surface-600 dark:text-surface-400">{t('The curve appears with the first validated journal entry.')}</p>}
      </Card>
      {pfe.midTerm.enabled && <FollowUpDefenseCard dossier={dossier} onChanged={onChanged} />}
      <Card title={t('Milestones of the specifications')} description={t('Each milestone counts once it is validated.')}>
        {p.milestones.length === 0 ? <p className="text-sm text-surface-600 dark:text-surface-400">{t('No milestone yet.')}</p> : (
          <ul className="flex flex-col">
            {p.milestones.map((m, idx) => (
              <li key={m.id} className={`flex flex-wrap items-center gap-3 py-3 ${idx ? 'border-t border-surface-200 dark:border-surface-800' : ''}`}>
                <Condition state={m.reached ? 'met' : m.reportedOn ? 'waiting' : 'unmet'} title={m.title}
                  detail={m.reached && m.reachedOn ? t('Reached on {date}', { date: formatDate(m.reachedOn) }) : m.dueDate ? t('Due on {date}', { date: formatDate(m.dueDate) }) : undefined} />
                <span className="ml-auto text-[13px] text-surface-600 tabular-nums dark:text-surface-400">{t('Weight {n}', { n: m.weight })}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

// ===================================================================================
// Closing
// ===================================================================================

export function StudentClosing({ dossier, onChanged }: StudentScreenProps) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const { internship: i, pfe, docs } = dossier;
  const finalDefense = pfe.defenses.find((x) => x.kind === 'final' && x.status !== 'withdrawn' && x.status !== 'cancelled');
  const sheet = pfe.evaluationSheet;
  const sheetDoc = sheet.opensOn ? currentDoc(docs, sheet.documentCode) : undefined;

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      await fn();
      toast(ok, 'success');
      onChanged();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setBusy(null);
    }
  };

  const steps: Array<{ key: string; icon: ReactNode; title: string; detail: string; right: ReactNode }> = [];
  if (pfe.phases.pv && sheet.opensOn) {
    steps.push({
      key: 'sheet', icon: <Upload size={19} aria-hidden />, title: documentKindText(t, sheet.documentCode),
      detail: sheetDoc ? sheetDoc.filename : sheet.open ? t('To file now, signed by the company') : t('To file from {date}, signed by the company', { date: formatDate(sheet.opensOn) }),
      right: sheetDoc ? <Pill tone="success">{t('Filed')}</Pill> : sheet.open
        ? <FileButton label={t('File')} primary busy={busy === 'sheet'} onFile={(f) => void run('sheet', async () => apiUploadInternshipDocument(i.id, sheet.documentCode as never, f.name, await readAsBase64(f)), t('Document sent for review'))} />
        : <Pill tone="neutral" icon={false}>{t('Later')}</Pill>,
    });
  }
  steps.push({
    key: 'report', icon: pfe.finalReportAllowed ? <FileText size={19} aria-hidden /> : <Lock size={19} aria-hidden />, title: t('Final report'),
    detail: i.reportSubmitted ? (i.reportFilename ?? '') : pfe.finalReportAllowed ? t('PDF of your report, filed once your internship is over.') : t('Needs the authorization of your company supervisor'),
    right: i.reportSubmitted ? <Pill tone="success">{t('Filed')}</Pill> : pfe.finalReportAllowed && (ENDED.includes(i.status) || i.status === 'in-progress')
      ? <FileButton label={t('File')} primary busy={busy === 'report'} onFile={(f) => void run('report', async () => apiUploadInternshipReport(i.id, f.name, await readAsBase64(f)), t('Report filed'))} />
      : <Pill tone="neutral" locked>{t('Locked')}</Pill>,
  });
  if (pfe.phases.pv) {
    steps.push({
      key: 'defense', icon: <Mic size={19} aria-hidden />, title: t('Final defense'),
      detail: finalDefense?.scheduledAt ? `${formatDate(finalDefense.scheduledAt.slice(0, 10))}${finalDefense.location ? ` · ${finalDefense.location}` : ''}` : t('Not scheduled yet. You will be told the date.'),
      right: finalDefense ? <Pill tone={finalDefense.status === 'held' || finalDefense.status === 'accepted' ? 'success' : finalDefense.status === 'requested' ? 'warning' : 'danger'}>{t(DEFENSE_STATUS[finalDefense.status])}</Pill> : <Pill tone="neutral" icon={false}>{t('Later')}</Pill>,
    });
    steps.push({
      key: 'pv', icon: <FileText size={19} aria-hidden />, title: t('Defense report (PV)'),
      detail: pfe.pv?.status === 'locked' ? (pfe.pv.finalGrade !== null ? t('Final grade: {grade} / 20.', { grade: pfe.pv.finalGrade }) : t('Validated')) : t('Filled in by the jury after your defense.'),
      right: pfe.pv?.status === 'locked' ? <Pill tone="success">{t('PV validated')}</Pill> : <Pill tone="neutral" icon={false}>{t('Later')}</Pill>,
    });
  }

  return (
    <>
      <PageHeading eyebrow={t('Step {n} · {label}', { n: 5, label: t('Closing') })} title={t('Closing')}
        lede={t('The last steps of your internship, in order. Each one unlocks when its time comes.')} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card title={t('What is left to do')}>
          <ol className="list-none">
            {steps.map((s, idx) => <li key={s.key}><ItemRow first={idx === 0} icon={s.icon} title={s.title} detail={s.detail} right={s.right} /></li>)}
          </ol>
        </Card>
        <Card title={t('My official documents')}>
          <ItemRow first icon={<FileText size={19} aria-hidden />} title={t('Assignment letter')}
            detail={pfe.letterDocumentId ? 'PDF' : t('Generated once every document is validated')}
            right={pfe.letterDocumentId
              ? <button type="button" className={btn('secondary', true)} onClick={() => apiOpenAssignmentLetter(i.id).catch((e) => toast(explainInternshipError(t, (e as Error).message), 'error'))}><Download size={16} aria-hidden />{t('Download')}</button>
              : <Pill tone="neutral" locked>{t('Not available yet')}</Pill>} />
        </Card>
      </div>
    </>
  );
}
