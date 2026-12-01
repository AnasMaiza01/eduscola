import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Building2, CalendarDays, ChevronRight, FileCheck2, Presentation } from 'lucide-react';
import { apiMyStages, type JournalEntry, type Stage, type StageStanding, type StageType } from '../../../api';
import { useI18n } from '../../../i18n';
import { LoadingState } from '../../ui/States';
import { explainStageError, yearText } from '../labels';
import { Card, Pill, Stepper, progressOf, stepStates } from './parts';
import { RequestForm } from './RequestForm';
import { ReviewPanel } from './ReviewPanel';
import { JournalTab } from './JournalTab';
import { DeliverablesTab } from './DeliverablesTab';
import { DefenceTab } from './DefenceTab';

export type DossierTab = 'journal' | 'final' | 'defence';

/**
 * One internship seen by its student, as a four-step path:
 *
 *   1. Dépôt & convention — the request form (new, draft, or sent back for correction);
 *   2. Validation — the office reviews it (or turned it down);
 *   3. Suivi & journal — once validated, one journal entry a week;
 *   4. Rendu final & soutenance — the report, the slides, then the defence and the grade.
 *
 * Steps 3 and 4 share one screen with three tabs. What the student may change is decided by the
 * API; this screen only shows the moves the status allows.
 */
export function StudentDossier({
  stageId, typeId, initialTab, onBack, onOpen,
}: {
  /** An existing internship; absent with `typeId` for a new request. */
  stageId?: string;
  typeId?: string;
  initialTab?: string;
  onBack: () => void;
  /** Go to an internship (after the first save of a new request) or to one of its tabs. */
  onOpen: (id: string, tab?: DossierTab) => void;
}) {
  const { t } = useI18n();
  const [data, setData] = useState<{ standing: StageStanding; types: StageType[]; stages: Stage[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [journal, setJournal] = useState<JournalEntry[] | null>(null);

  const load = useCallback(() => {
    apiMyStages().then(setData).catch((e) => setError(explainStageError((e as Error).message)));
  }, []);
  useEffect(load, [load]);

  if (error) return <p role="alert" className="text-sm text-red-600">{error}</p>;
  if (!data) return <LoadingState />;

  const stage = stageId ? data.stages.find((s) => s.id === stageId) ?? null : null;
  const type = data.types.find((ty) => ty.id === (stage?.typeId ?? typeId)) ?? null;
  if ((stageId && !stage) || !type) return <p role="alert" className="text-sm text-red-600">{t('stage::This internship was not found.')}</p>;

  const replace = (s: Stage) => setData((d) => d && ({ ...d, stages: d.stages.some((x) => x.id === s.id) ? d.stages.map((x) => (x.id === s.id ? s : x)) : [...d.stages, s] }));

  const status = stage?.status ?? 'new';
  const states = stepStates(status);
  const steps = [
    { title: t('stage::1. Request & agreement'), hint: status === 'new' || status === 'draft' ? t('stage::Being filled in') : status === 'returned' ? t('stage::To correct') : t('stage::Sent'), state: states[0] },
    { title: t('stage::2. Validation'), hint: t('stage::Internship office'), state: states[1] },
    { title: t('stage::3. Follow-up & journal'), hint: t('stage::Weekly entries'), state: states[2] },
    { title: type.hasDefence ? t('stage::4. Final report & defence') : t('stage::4. Final report'), hint: type.hasDefence ? t('stage::Jury & grade') : t('stage::Documents to hand in'), state: states[3] },
  ];

  const inForm = status === 'new' || status === 'draft' || (status === 'returned' && editing);
  const running = status === 'validated' || status === 'completed';

  const crumb = (
    <nav className="flex items-center gap-1 text-sm text-surface-500" aria-label={t('stage::Breadcrumb')}>
      <button type="button" onClick={onBack} className="hover:text-surface-800 hover:underline dark:hover:text-surface-200">{t('stage::Internships')}</button>
      <ChevronRight size={14} aria-hidden />
      <span className="font-medium text-brand-700 dark:text-brand-300">{type.label}</span>
    </nav>
  );

  return (
    <div className="flex flex-col gap-6">
      {running && stage ? (
        <RunningHeader stage={stage} type={type} crumb={crumb} journal={journal} />
      ) : (
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            {crumb}
            <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
              {inForm ? t('stage::Request and agreement — {type}', { type: type.label }) : t('stage::Approval status')}
            </h1>
          </div>
          <span className="inline-flex items-center gap-2 rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-800 dark:bg-brand-500/10 dark:text-brand-200">
            <CalendarDays size={14} aria-hidden />
            {[type.studyYear ? yearText(t, type.studyYear) : null, type.cycle].filter(Boolean).join(' • ') || type.label}
          </span>
        </header>
      )}

      <Stepper steps={steps} />

      {inForm ? (
        <RequestForm type={type} stage={stage}
          onSaved={(s) => { replace(s); if (!stage) onOpen(s.id); }}
          onSubmitted={(s) => { replace(s); setEditing(false); if (!stage) onOpen(s.id); }}
          onCancel={stage?.status === 'returned' ? () => setEditing(false) : onBack} />
      ) : !running && stage ? (
        <ReviewPanel stage={stage} type={type} onChanged={replace} onEdit={() => setEditing(true)} onBack={onBack} />
      ) : stage ? (
        <RunningTabs stage={stage} type={type} initialTab={initialTab} onTab={(tab) => onOpen(stage.id, tab)} onChanged={replace} onJournal={setJournal} />
      ) : null}
    </div>
  );
}

/** Steps 3–4: the header with the week counter, and the journal / final report / defence tabs. */
function RunningHeader({ stage, type, crumb, journal }: { stage: Stage; type: StageType; crumb: React.ReactNode; journal: JournalEntry[] | null }) {
  const { t, formatDate } = useI18n();
  const p = progressOf(stage.startDate, stage.endDate);
  const commented = journal?.filter((e) => e.notes.length > 0).length ?? 0;
  const waiting = journal ? journal.length - commented : 0;
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        {crumb}
        <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">{t('stage::Internship journal — {type}', { type: type.label })}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-surface-600 dark:text-surface-300">
          <span className="inline-flex items-center gap-1.5 font-medium text-brand-700 dark:text-brand-300"><Building2 size={14} aria-hidden /> {stage.company}</span>
          <span className="truncate">{stage.subject}</span>
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        <Card className="min-w-[15rem] px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            {stage.status === 'completed'
              ? <Pill tone="done">{t('stage::Internship completed')}</Pill>
              : <Pill tone="active">{t('stage::Week {n} / {total}', { n: p.week, total: p.total })}</Pill>}
            <span className="text-sm font-bold tabular-nums">{stage.status === 'completed' ? 100 : p.percent}%</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-200 dark:bg-surface-800" aria-hidden>
            <div className="h-full rounded-full bg-brand-600" style={{ width: `${stage.status === 'completed' ? 100 : p.percent}%` }} />
          </div>
          <p className="mt-1.5 flex justify-between gap-3 text-xs text-surface-500 tabular-nums">
            <span>{t('stage::Start: {date}', { date: formatDate(stage.startDate) })}</span>
            <span>{t('stage::End: {date}', { date: formatDate(stage.endDate) })}</span>
          </p>
        </Card>
        {journal && (
          <Card className="px-4 py-3 text-sm">
            <p className="flex items-center gap-3">
              <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-emerald-500" aria-hidden /> <b className="text-base tabular-nums">{commented}</b> {t('stage::commented')}</span>
              <span><b className="text-base tabular-nums text-brand-700 dark:text-brand-300">{waiting}</b> {t('stage::awaiting a comment')}</span>
            </p>
            <p className="mt-1 text-xs text-surface-500">{t('stage::{n} week(s) written', { n: journal.length })}</p>
          </Card>
        )}
      </div>
    </header>
  );
}

function RunningTabs({ stage, type, initialTab, onTab, onChanged, onJournal }: {
  stage: Stage;
  type: StageType;
  initialTab?: string;
  onTab: (tab: DossierTab) => void;
  onChanged: (s: Stage) => void;
  onJournal: (entries: JournalEntry[]) => void;
}) {
  const { t } = useI18n();
  const fallback: DossierTab = stage.status === 'completed' && type.hasDefence ? 'defence' : 'journal';
  const tab: DossierTab = initialTab === 'final' || initialTab === 'journal' || (initialTab === 'defence' && type.hasDefence) ? initialTab : fallback;
  const deliverablesDone = !!stage.report;
  const tabs: Array<{ id: DossierTab; label: string; icon: React.ReactNode; tag?: React.ReactNode }> = [
    { id: 'journal', label: t('stage::Internship journal'), icon: <BookOpen size={16} aria-hidden />,
      tag: stage.status === 'validated' ? <span className="rounded-full bg-brand-100 px-2 py-0.5 text-[10px] font-bold uppercase text-brand-700 dark:bg-brand-500/20 dark:text-brand-200">{t('stage::Active')}</span> : null },
    { id: 'final', label: t('stage::Final report'), icon: <FileCheck2 size={16} aria-hidden />,
      tag: deliverablesDone ? null : <span className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-600 dark:bg-red-500/10 dark:text-red-300">{t('stage::To hand in')}</span> },
    ...(type.hasDefence ? [{ id: 'defence' as const, label: t('stage::Defence & grade'), icon: <Presentation size={16} aria-hidden />,
      tag: stage.finalGrade != null ? <span className="rounded-full bg-emerald-700 px-2 py-0.5 text-[10px] font-bold uppercase text-white">{t('stage::Graded')}</span> : null }] : []),
  ];
  return (
    <div className="flex flex-col gap-5">
      <nav className="flex flex-wrap gap-1 self-start rounded-xl bg-surface-100 p-1 dark:bg-surface-800/60" aria-label={t('stage::Internship sections')}>
        {tabs.map((x) => (
          <button key={x.id} type="button" onClick={() => onTab(x.id)} aria-current={tab === x.id ? 'page' : undefined}
            className={'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition '
              + (tab === x.id ? 'bg-white text-brand-700 shadow-sm dark:bg-surface-900 dark:text-brand-300' : 'text-surface-600 hover:text-surface-900 dark:text-surface-300 dark:hover:text-white')}>
            {x.icon} {x.label} {x.tag}
          </button>
        ))}
      </nav>
      {/* The journal stays mounted so the header's counters stay right on the other tabs. */}
      <div hidden={tab !== 'journal'}><JournalTab stage={stage} onEntries={onJournal} /></div>
      {tab === 'final' && <DeliverablesTab stage={stage} type={type} onChanged={onChanged} />}
      {tab === 'defence' && type.hasDefence && <DefenceTab stage={stage} />}
    </div>
  );
}
