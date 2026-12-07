import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, Building2, FileText, Link2, Loader2, MessageSquare, Send, UserRound } from 'lucide-react';
import {
  STAGE_ACTION_ACTOR,
  STAGE_REASON_REQUIRED,
  STAGE_TRANSITIONS,
  apiAddJournalEntry,
  apiAddJournalNote,
  apiDeleteJournalEntry,
  apiGetStage,
  apiOpenStageAgreement,
  apiSendStageCompanyLink,
  apiSetStageDefence,
  apiSetStageSupervisors,
  apiStageAction,
  apiStageJournal,
  apiStageLog,
  apiStageTeachers,
  type JournalEntry,
  type Stage,
  type StageAction,
  type StageLogEntry,
} from '../../api';
import { useI18n } from '../../i18n';
import { useToast } from '../../toast';
import { Badge } from '../ui/Badge';
import { Modal } from '../ui/Modal';
import { LoadingState } from '../ui/States';
import { EntityPicker } from '../EntityPicker';
import { ACTION_LABEL, LOG_LABEL, STATUS_TONE, explainStageError, statusText } from './labels';

export type StageViewer = 'student' | 'staff' | 'teacher' | 'parent';
type Tab = 'overview' | 'journal' | 'history';

/**
 * One internship, as each kind of viewer may see it. Who may do what is decided by the API;
 * this screen only offers the moves the viewer is entitled to so that nothing renders then 403s.
 */
export function StageDetail({
  stageId, viewer, initialTab = 'overview', onBack, onChanged, onContinue,
}: {
  stageId: string;
  viewer: StageViewer;
  initialTab?: Tab;
  onBack: () => void;
  onChanged?: () => void;
  /** Resume the 3-step request (student: draft / returned; staff: edit until it is closed). */
  onContinue?: (stage: Stage) => void;
}) {
  const { t, formatDate } = useI18n();
  const [stage, setStage] = useState<Stage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(initialTab);

  const load = useCallback(() => {
    apiGetStage(stageId).then(setStage).catch((e) => setError(explainStageError((e as Error).message)));
  }, [stageId]);
  useEffect(load, [load]);

  const changed = (s: Stage) => { setStage(s); onChanged?.(); };

  if (error) return <p role="alert" className="text-sm text-red-600">{error}</p>;
  if (!stage) return <LoadingState />;

  const tabs: Array<[Tab, string]> = [['overview', t('stage::Overview')], ['journal', t('stage::Journal')], ['history', t('stage::History')]];
  return (
    <div className="flex flex-col gap-5">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 self-start text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300">
        <ArrowLeft size={15} aria-hidden /> {t('stage::Back to the list')}
      </button>

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-surface-500">{stage.typeLabel ?? ''}</p>
          <h2 className="text-xl font-bold">{stage.subject}</h2>
          <p className="text-sm text-surface-600 dark:text-surface-300">
            {viewer !== 'student' && stage.studentName ? <span className="font-semibold">{stage.studentName} · </span> : null}
            {stage.company}{stage.companyCity ? ` (${stage.companyCity})` : ''} · {formatDate(stage.startDate)} → {formatDate(stage.endDate)}
          </p>
        </div>
        <Badge tone={STATUS_TONE[stage.status]}>{statusText(t, stage.status)}</Badge>
      </header>

      {stage.staffNote && ['returned', 'rejected', 'cancelled'].includes(stage.status) && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
          {t('stage::Office note: {reason}', { reason: stage.staffNote })}
        </p>
      )}

      <nav className="flex gap-1 border-b border-surface-200 dark:border-surface-800" aria-label={t('stage::Internship sections')}>
        {tabs.map(([id, label]) => (
          <button key={id} type="button" onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined}
            className={'-mb-px border-b-2 px-3 py-2 text-sm font-semibold ' + (tab === id ? 'border-brand-600 text-brand-700 dark:text-brand-300' : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200')}>
            {label}
          </button>
        ))}
      </nav>

      {tab === 'overview' && <Overview stage={stage} viewer={viewer} onChanged={changed} onContinue={onContinue} />}
      {tab === 'journal' && <Journal stage={stage} viewer={viewer} />}
      {tab === 'history' && <History stageId={stage.id} />}
    </div>
  );
}

// --- overview ----------------------------------------------------------------------------

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-surface-500">{label}</dt>
      <dd className="mt-0.5 text-sm">{children}</dd>
    </div>
  );
}

function Overview({ stage, viewer, onChanged, onContinue }: { stage: Stage; viewer: StageViewer; onChanged: (s: Stage) => void; onContinue?: (s: Stage) => void }) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [pending, setPending] = useState<StageAction | null>(null);
  const [busy, setBusy] = useState(false);

  const moves = (Object.keys(STAGE_TRANSITIONS[stage.status]) as StageAction[])
    .filter((a) => (viewer === 'staff' ? STAGE_ACTION_ACTOR[a] === 'staff' : viewer === 'student' ? STAGE_ACTION_ACTOR[a] === 'student' && a !== 'submit' : false));

  async function act(action: StageAction, reason?: string) {
    setBusy(true);
    try {
      onChanged(await apiStageAction(stage.id, action, reason));
      setPending(null);
      toast(t('stage::Saved.'), 'success');
    } catch (e) {
      toast(explainStageError((e as Error).message), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function sendLink() {
    setBusy(true);
    try {
      const r = await apiSendStageCompanyLink(stage.id);
      if (r.sent) toast(t('stage::The link was e-mailed to the company supervisor.'), 'success');
      else {
        if (r.url) await navigator.clipboard?.writeText(r.url).catch(() => undefined);
        toast(t('stage::No e-mail could be sent: the link was copied, send it yourself.'), 'info');
      }
      onChanged(await apiGetStage(stage.id));
    } catch (e) {
      toast(explainStageError((e as Error).message), 'error');
    } finally {
      setBusy(false);
    }
  }

  // The student resumes a request in their hands; the office edits any internship not closed yet.
  const canContinue = !!onContinue && (viewer === 'student'
    ? ['draft', 'returned'].includes(stage.status)
    : viewer === 'staff' && ['draft', 'submitted', 'returned', 'validated'].includes(stage.status));
  const sup = stage.companySupervisor;
  const showCompanyEval = viewer === 'staff' || viewer === 'teacher';
  return (
    <div className="flex flex-col gap-6">
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Fact label={t('stage::Internship agreement')}>
          {stage.agreement ? (
            <button type="button" onClick={() => void apiOpenStageAgreement(stage.id).catch((e) => toast(explainStageError((e as Error).message), 'error'))}
              className="inline-flex items-center gap-1.5 font-semibold text-brand-700 hover:underline dark:text-brand-300">
              <FileText size={15} aria-hidden /> {stage.agreement.filename}
            </button>
          ) : <span className="text-surface-500">{t('stage::Not uploaded yet')}</span>}
        </Fact>
        <Fact label={t('stage::Company supervisor')}>
          {sup ? (
            <span className="flex flex-col">
              <span className="font-semibold">{sup.name}{sup.jobTitle ? ` — ${sup.jobTitle}` : ''}</span>
              <span className="text-surface-600 dark:text-surface-300">{sup.email}{sup.phone ? ` · ${sup.phone}` : ''}</span>
            </span>
          ) : <span className="text-surface-500">{t('stage::Not given yet')}</span>}
        </Fact>
        <Fact label={t('stage::Academic supervisor')}>
          {stage.academicTeacherName ?? <span className="text-surface-500">{stage.requiresAcademic ? t('stage::To be assigned') : t('stage::Not required')}</span>}
        </Fact>
        {stage.hasDefence && (
          <>
            <Fact label={t('stage::Defence')}>
              {stage.defenceDate ? `${formatDate(stage.defenceDate.slice(0, 10))}${stage.defenceDate.length > 10 ? ` ${stage.defenceDate.slice(11, 16)}` : ''}${stage.defenceRoom ? ` · ${stage.defenceRoom}` : ''}` : <span className="text-surface-500">{t('stage::Not scheduled')}</span>}
              {stage.juryNames.length > 0 && <span className="block text-surface-600 dark:text-surface-300">{t('stage::Jury: {names}', { names: stage.juryNames.join(', ') })}</span>}
            </Fact>
            <Fact label={t('stage::Final grade')}>
              {stage.finalGrade != null ? <span className="font-semibold">{stage.finalGrade} / 20</span> : <span className="text-surface-500">—</span>}
              {stage.gradeComment && <span className="block text-surface-600 dark:text-surface-300">{stage.gradeComment}</span>}
            </Fact>
          </>
        )}
        {showCompanyEval && (
          <Fact label={t('stage::Company supervisor’s answer')}>
            {stage.companyEvaluatedAt
              ? <span className="flex flex-col"><span className="font-semibold">{stage.companyGrade} / 20</span><span className="text-surface-600 dark:text-surface-300">{stage.companyComment}</span></span>
              : stage.companyConfirmedAt ? t('stage::Internship confirmed, evaluation to come')
                : stage.companyLinkSentAt ? t('stage::Link sent on {date}', { date: formatDate(stage.companyLinkSentAt.slice(0, 10)) })
                  : <span className="text-surface-500">{t('stage::No link sent yet')}</span>}
          </Fact>
        )}
      </dl>

      {(moves.length > 0 || canContinue) && (
        <div className="flex flex-wrap gap-2">
          {canContinue && (
            <button type="button" onClick={() => onContinue!(stage)} className={viewer === 'student' ? 'btn-primary inline-flex items-center gap-2' : 'inline-flex items-center gap-2 rounded-lg border border-surface-300 px-3 py-2 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800'}>
              <Send size={15} aria-hidden /> {viewer === 'student' ? t('stage::Continue my request') : t('stage::Edit the request')}
            </button>
          )}
          {moves.map((a) => (
            <button key={a} type="button" disabled={busy}
              title={a === 'complete' ? t('stage::Closing the file ends the internship: the student can no longer hand in documents or write in the journal. You can reopen it.') : undefined}
              onClick={() => (STAGE_REASON_REQUIRED.includes(a) || a === 'withdraw' ? setPending(a) : void act(a))}
              className={a === 'validate' || a === 'complete' ? 'btn-primary' : ['reject', 'cancel', 'withdraw'].includes(a)
                ? 'rounded-lg border border-red-300 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 dark:border-red-500/40 dark:text-red-300 dark:hover:bg-red-500/10'
                : 'rounded-lg border border-surface-300 px-3 py-2 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800'}>
              {t(ACTION_LABEL[a])}
            </button>
          ))}
        </div>
      )}

      {viewer === 'staff' && !['completed', 'rejected', 'cancelled'].includes(stage.status) && <AssignAcademic stage={stage} onChanged={onChanged} />}
      {viewer === 'staff' && stage.hasDefence && ['submitted', 'validated', 'completed'].includes(stage.status) && <DefenceForm stage={stage} onChanged={onChanged} />}
      {viewer === 'staff' && ['validated', 'completed'].includes(stage.status) && sup && (
        <section className="rounded-xl border border-surface-200 p-4 dark:border-surface-800">
          <h3 className="flex items-center gap-2 text-sm font-bold"><Building2 size={15} aria-hidden /> {t('stage::Company supervisor’s link')}</h3>
          <p className="mt-1 text-sm text-surface-600 dark:text-surface-300">{t('stage::They confirm the internship and evaluate the student from a personal link, with no account. A new link replaces the previous one.')}</p>
          <button type="button" disabled={busy} onClick={() => void sendLink()} className="mt-3 inline-flex items-center gap-2 rounded-lg border border-surface-300 px-3 py-2 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
            <Link2 size={15} aria-hidden /> {stage.companyLinkSentAt ? t('stage::Send a new link') : t('stage::Send the link')}
          </button>
        </section>
      )}

      {pending && <ReasonModal action={pending} busy={busy} onClose={() => setPending(null)} onConfirm={(reason) => void act(pending, reason)} />}
    </div>
  );
}

function ReasonModal({ action, busy, onClose, onConfirm }: { action: StageAction; busy: boolean; onClose: () => void; onConfirm: (reason?: string) => void }) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const required = STAGE_REASON_REQUIRED.includes(action);
  return (
    <Modal onClose={onClose} size="sm" title={t(ACTION_LABEL[action])}
      onSubmit={(e) => { e.preventDefault(); if (!required || reason.trim()) onConfirm(reason.trim() || undefined); }}
      footer={(
        <>
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={busy || (required && !reason.trim())} className="btn-primary">{t('stage::Confirm')}</button>
        </>
      )}>
      {required ? (
        <label className="text-sm font-medium">{t('stage::Reason (the student reads it)')}
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required autoFocus
            className="mt-1 w-full rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900" />
        </label>
      ) : <p className="text-sm">{t('stage::Withdraw this request? You can start a new one afterwards.')}</p>}
    </Modal>
  );
}

function useStageTeachers(): Array<{ id: string; name: string }> | null {
  const [teachers, setTeachers] = useState<Array<{ id: string; name: string }> | null>(null);
  useEffect(() => { apiStageTeachers().then(setTeachers).catch(() => setTeachers([])); }, []);
  return teachers;
}

/** Staff: assign or change the academic supervisor (keeps the company supervisor as it is). */
function AssignAcademic({ stage, onChanged }: { stage: Stage; onChanged: (s: Stage) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const teachers = useStageTeachers();
  const [value, setValue] = useState(stage.academicTeacherId ?? '');
  const [busy, setBusy] = useState(false);
  if (!stage.companySupervisor) return null;
  const cs = stage.companySupervisor;
  async function save() {
    setBusy(true);
    try {
      onChanged(await apiSetStageSupervisors(stage.id, {
        companySupervisor: { name: cs.name, email: cs.email, ...(cs.phone ? { phone: cs.phone } : {}), ...(cs.jobTitle ? { jobTitle: cs.jobTitle } : {}) },
        academicTeacherId: value || null,
      }));
      toast(t('stage::Saved.'), 'success');
    } catch (e) {
      toast(explainStageError((e as Error).message), 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="rounded-xl border border-surface-200 p-4 dark:border-surface-800">
      <h3 className="flex items-center gap-2 text-sm font-bold"><UserRound size={15} aria-hidden /> {t('stage::Academic supervisor')}</h3>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <div className="min-w-[16rem] flex-1">
          {teachers === null ? <Loader2 className="animate-spin" size={16} aria-label={t('Loading…')} /> : (
            <EntityPicker options={teachers.map((x) => ({ id: x.id, label: x.name }))} value={value} onChange={setValue} label={t('stage::Teacher')} hideLabel allowClear emptyText={t('stage::No teacher found')} />
          )}
        </div>
        <button type="button" disabled={busy || value === (stage.academicTeacherId ?? '')} onClick={() => void save()} className="btn-primary">{t('Save')}</button>
      </div>
    </section>
  );
}

/** Staff: defence date, room, jury and the final grade (types with a defence). */
function DefenceForm({ stage, onChanged }: { stage: Stage; onChanged: (s: Stage) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const teachers = useStageTeachers();
  const [form, setForm] = useState({
    defenceDate: stage.defenceDate ?? '',
    defenceRoom: stage.defenceRoom ?? '',
    finalGrade: stage.finalGrade == null ? '' : String(stage.finalGrade),
    gradeComment: stage.gradeComment ?? '',
  });
  const [jury, setJury] = useState<string[]>(stage.juryTeacherIds);
  const [add, setAdd] = useState('');
  const [busy, setBusy] = useState(false);
  const canGrade = stage.status === 'validated' || stage.status === 'completed';
  const input = 'mt-1 w-full rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900';
  async function save() {
    const grade = form.finalGrade.trim() === '' ? null : Number(form.finalGrade.replace(',', '.'));
    if (grade != null && (!Number.isFinite(grade) || grade < 0 || grade > 20)) return toast(t('stage::The grade is out of 20.'), 'error');
    setBusy(true);
    try {
      onChanged(await apiSetStageDefence(stage.id, {
        defenceDate: form.defenceDate || null,
        defenceRoom: form.defenceRoom.trim() || null,
        juryTeacherIds: jury,
        ...(canGrade ? { finalGrade: grade, gradeComment: form.gradeComment.trim() || null } : {}),
      }));
      toast(t('stage::Saved.'), 'success');
    } catch (e) {
      toast(explainStageError((e as Error).message), 'error');
    } finally {
      setBusy(false);
    }
  }
  const nameOf = (id: string) => teachers?.find((x) => x.id === id)?.name ?? stage.juryNames[stage.juryTeacherIds.indexOf(id)] ?? id;
  return (
    <section className="rounded-xl border border-surface-200 p-4 dark:border-surface-800">
      <h3 className="text-sm font-bold">{t('stage::Defence and grade')}</h3>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">{t('stage::Date and time')}<input type="datetime-local" value={form.defenceDate} onChange={(e) => setForm({ ...form, defenceDate: e.target.value })} className={input} /></label>
        <label className="text-sm font-medium">{t('stage::Room')}<input value={form.defenceRoom} onChange={(e) => setForm({ ...form, defenceRoom: e.target.value })} className={input} /></label>
      </div>
      <div className="mt-3">
        <p className="text-sm font-medium">{t('stage::Jury')}</p>
        <ul className="mt-1 flex flex-wrap gap-1.5">
          {jury.map((id) => (
            <li key={id}><button type="button" onClick={() => setJury(jury.filter((x) => x !== id))} className="rounded-full bg-surface-100 px-2.5 py-1 text-xs font-medium hover:bg-red-50 dark:bg-surface-800" title={t('stage::Remove')}>{nameOf(id)} ×</button></li>
          ))}
        </ul>
        {teachers && (
          <div className="mt-2 flex items-end gap-2">
            <div className="min-w-[14rem] flex-1">
              <EntityPicker options={teachers.filter((x) => !jury.includes(x.id)).map((x) => ({ id: x.id, label: x.name }))} value={add} onChange={setAdd} label={t('stage::Add a jury member')} hideLabel placeholder={t('stage::Add a jury member')} emptyText={t('stage::No teacher found')} />
            </div>
            <button type="button" disabled={!add} onClick={() => { setJury([...jury, add]); setAdd(''); }} className="rounded-lg border border-surface-300 px-3 py-2 text-sm font-semibold dark:border-surface-700">{t('stage::Add')}</button>
          </div>
        )}
      </div>
      {canGrade ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-[8rem_1fr]">
          <label className="text-sm font-medium">{t('stage::Grade / 20')}<input inputMode="decimal" value={form.finalGrade} onChange={(e) => setForm({ ...form, finalGrade: e.target.value })} className={input} /></label>
          <label className="text-sm font-medium">{t('stage::The jury’s comment')}<input value={form.gradeComment} onChange={(e) => setForm({ ...form, gradeComment: e.target.value })} className={input} /></label>
        </div>
      ) : <p className="mt-3 text-xs text-surface-500">{t('stage::The grade is entered once the internship is validated.')}</p>}
      <button type="button" disabled={busy} onClick={() => void save()} className="btn-primary mt-3">{t('Save')}</button>
    </section>
  );
}

// --- journal -------------------------------------------------------------------------------

/** Monday of the current week (YYYY-MM-DD). */
function thisMonday(): string {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function Journal({ stage, viewer }: { stage: Stage; viewer: StageViewer }) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [entries, setEntries] = useState<JournalEntry[] | null>(null);
  const [week, setWeek] = useState(thisMonday());
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [note, setNote] = useState('');

  useEffect(() => { apiStageJournal(stage.id).then(setEntries).catch((e) => toast(explainStageError((e as Error).message), 'error')); }, [stage.id, toast]);

  const writer = viewer === 'student' && stage.status === 'validated';
  const commenter = viewer === 'staff' || viewer === 'teacher';

  async function run(fn: () => Promise<JournalEntry[]>, ok?: () => void) {
    setBusy(true);
    try {
      setEntries(await fn());
      ok?.();
    } catch (e) {
      toast(explainStageError((e as Error).message), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {viewer === 'student' && stage.status !== 'validated' && (
        <p className="flex items-center gap-2 rounded-lg bg-surface-50 px-3 py-2 text-sm text-surface-600 dark:bg-surface-800/60 dark:text-surface-300">
          <BookOpen size={15} aria-hidden /> {stage.status === 'completed' ? t('stage::The internship is completed: the journal is closed.') : t('stage::The journal opens once the internship is validated.')}
        </p>
      )}
      {writer && (
        <form onSubmit={(e) => { e.preventDefault(); if (body.trim()) void run(() => apiAddJournalEntry(stage.id, { weekStart: week, body: body.trim() }), () => setBody('')); }}
          className="flex flex-col gap-2 rounded-xl border border-surface-200 p-4 dark:border-surface-800">
          <label className="text-sm font-medium">{t('stage::Week of')}
            <input type="date" value={week} onChange={(e) => setWeek(e.target.value)} required className="ml-2 rounded-lg border border-surface-300 bg-white px-2 py-1 text-sm dark:border-surface-700 dark:bg-surface-900" />
          </label>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} required placeholder={t('stage::What did you do this week? What did you learn?')}
            className="w-full rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900" />
          <button type="submit" disabled={busy || !body.trim()} className="btn-primary self-end">{t('stage::Add to my journal')}</button>
        </form>
      )}
      {entries === null ? <LoadingState /> : entries.length === 0 ? (
        <p className="text-sm text-surface-500">{t('stage::No journal entry yet.')}</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {entries.map((e) => (
            <li key={e.id} className="rounded-xl border border-surface-200 p-4 dark:border-surface-800">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold">{t('stage::Week of {date}', { date: formatDate(e.weekStart) })}</p>
                {writer && (
                  <button type="button" disabled={busy} onClick={() => void run(() => apiDeleteJournalEntry(stage.id, e.id))} className="text-xs font-semibold text-red-600 hover:underline">{t('Delete')}</button>
                )}
              </div>
              <p className="mt-1 whitespace-pre-line text-sm">{e.body}</p>
              {e.notes.map((n) => (
                <p key={n.id} className="mt-2 flex gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm dark:bg-brand-500/10">
                  <MessageSquare size={14} className="mt-0.5 shrink-0 text-brand-600" aria-hidden />
                  <span><span className="font-semibold">{n.authorName ?? t('stage::Supervisor')}</span> — {n.body}</span>
                </p>
              ))}
              {commenter && (noteFor === e.id ? (
                <form onSubmit={(ev) => { ev.preventDefault(); if (note.trim()) void run(() => apiAddJournalNote(stage.id, e.id, note.trim()), () => { setNote(''); setNoteFor(null); }); }} className="mt-2 flex gap-2">
                  <input value={note} onChange={(ev) => setNote(ev.target.value)} autoFocus placeholder={t('stage::Your comment')}
                    className="flex-1 rounded-lg border border-surface-300 bg-white px-3 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-900" />
                  <button type="submit" disabled={busy || !note.trim()} className="btn-primary">{t('stage::Comment')}</button>
                </form>
              ) : (
                <button type="button" onClick={() => { setNoteFor(e.id); setNote(''); }} className="mt-2 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300">{t('stage::Comment')}</button>
              ))}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

// --- history --------------------------------------------------------------------------------

function History({ stageId }: { stageId: string }) {
  const { t, formatDateTime } = useI18n();
  const [log, setLog] = useState<StageLogEntry[] | null>(null);
  useEffect(() => { apiStageLog(stageId).then(setLog).catch(() => setLog([])); }, [stageId]);
  if (!log) return <LoadingState />;
  return (
    <ol className="flex flex-col gap-2">
      {log.map((e) => (
        <li key={e.id} className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="text-surface-500">{formatDateTime(e.createdAt)}</span>
          <span className="font-semibold">{LOG_LABEL[e.action] ? t(LOG_LABEL[e.action]) : e.action}</span>
          {e.actorName && <span className="text-surface-500">· {e.actorName}</span>}
          {e.reason && <span className="w-full text-surface-600 dark:text-surface-300">« {e.reason} »</span>}
        </li>
      ))}
    </ol>
  );
}
