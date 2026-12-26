import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, BadgeCheck, BookOpen, Briefcase, CalendarClock, CheckCircle2, Circle, ExternalLink, GraduationCap, Lock, Rocket, Star, Timer } from 'lucide-react';
import { apiMyStages, type Stage, type StageStanding, type StageType } from '../../../api';
import { useI18n } from '../../../i18n';
import { useAcademicYear } from '../../../academic-year';
import { ErrorState, LoadingState } from '../../ui/States';
import { StageList } from '../StageList';
import { pathTypes } from '../StudyPathGrid';
import { PERIOD_LABEL, durationText, explainStageError, statusText, yearText } from '../labels';
import { Card, Eyebrow, Pill, readiness, stageOfType, weeksOf, type PillTone } from './parts';
import { StarterDocs } from '../StarterDocs';

/**
 * The student's internship home — « Choix du stage ».
 *
 * One card per internship of their study path, in year order: the ones done (company, period,
 * grade), the one of this year highlighted with what its file still needs and a single button,
 * the later ones locked. Under the cards, four figures. Which type opens in which year is the
 * school's configuration; the server refuses a locked request on its own (plugin services/path.ts).
 */
export function StudentPortal({ onOpen, onStart }: { onOpen: (s: Stage, tab?: string) => void; onStart: (type: StageType) => void }) {
  const { t } = useI18n();
  const { academicYearId } = useAcademicYear();
  const [data, setData] = useState<{ standing: StageStanding; types: StageType[]; stages: Stage[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    let live = true;
    setData(null);
    setError(null);
    apiMyStages()
      .then((d) => { if (live) setData(d); })
      .catch((e) => { if (live) setError(explainStageError((e as Error).message)); });
    return () => { live = false; };
  }, []);
  // The server answers for the year being browsed, so picking another year asks again.
  useEffect(load, [load, academicYearId]);
  if (error) return <ErrorState description={error} action={<button type="button" className="btn-secondary" onClick={load}>{t('Try again')}</button>} />;
  if (!data) return <LoadingState />;

  const { standing, types, stages } = data;
  const path = pathTypes(types, standing);
  const yearKnown = standing.studyYear != null;
  const onPath = new Set(path.map((ty) => stageOfType(stages, ty.id)?.id).filter(Boolean));
  const others = stages.filter((s) => !onPath.has(s.id));

  const completed = stages.filter((s) => s.status === 'completed');
  const graded = stages.filter((s) => s.finalGrade != null);
  const average = graded.length ? graded.reduce((n, s) => n + (s.finalGrade ?? 0), 0) / graded.length : null;
  const weeks = stages.filter((s) => s.status === 'completed' || s.status === 'validated').reduce((n, s) => n + weeksOf(s.startDate, s.endDate), 0);
  const current = path.find((ty) => yearKnown && ty.studyYear === standing.studyYear);
  const currentStage = current ? stageOfType(stages, current.id) : null;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-brand-700 dark:text-brand-300">
            <GraduationCap size={15} aria-hidden /> {t('stage::Internships portal')}
          </p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight">{t('stage::Choose your internship')}</h1>
          <p className="mt-1 text-sm text-surface-600 dark:text-surface-300">
            {path.length ? path.map((ty) => ty.label).join(' • ') : t('stage::Your internships, year by year.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-surface-200 bg-white px-3 py-2 dark:border-surface-800 dark:bg-surface-900">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-surface-500">{t('stage::Legend')}</span>
          <Pill tone="done">{t('stage::Completed')}</Pill>
          <Pill tone="active">{t('stage::Validated')}</Pill>
          <Pill tone="todo">{t('stage::To come')}</Pill>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl bg-brand-50/70 px-4 py-3 text-sm dark:bg-brand-500/10">
        <span className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-brand-600" aria-hidden />
          <span className="text-surface-600 dark:text-surface-300">{t('stage::Programme')}:</span>
          <span className="font-semibold">{standing.programName ?? '—'}</span>
        </span>
        {standing.cycle && (
          <span><span className="text-surface-600 dark:text-surface-300">{t('stage::Cycle')}:</span> <span className="font-semibold">{standing.cycle}</span></span>
        )}
        <span>
          <span className="text-surface-600 dark:text-surface-300">{t('stage::Year of study')}:</span>{' '}
          <span className="rounded-md bg-white px-2 py-0.5 font-semibold dark:bg-surface-900">{standing.studyYear ? yearText(t, standing.studyYear) : t('stage::not on file')}</span>
        </span>
      </div>

      <StarterDocs canWrite={false} />

      {path.length === 0 ? (
        <Card className="p-8 text-center text-sm text-surface-500">{t('stage::Your school has not set up the internships of your path yet.')}</Card>
      ) : (
        <div className={'grid gap-5 ' + (path.length >= 3 ? 'md:grid-cols-2 xl:grid-cols-3' : path.length === 2 ? 'md:grid-cols-2' : '')}>
          {path.map((ty, i) => (
            <PathCard key={ty.id} index={i + 1} type={ty} stage={stageOfType(stages, ty.id)}
              open={!yearKnown || ty.studyYear === standing.studyYear} highlight={yearKnown && ty.studyYear === standing.studyYear}
              onOpen={onOpen} onStart={onStart} />
          ))}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={<BadgeCheck size={20} aria-hidden />} tone="emerald" label={t('stage::Internships completed')}
          value={<>{completed.length}<span className="text-base font-medium text-surface-500"> / {path.length || stages.length}</span></>} />
        <Kpi icon={<Timer size={20} aria-hidden />} tone="brand" label={t('stage::Time in a company')}
          value={<>{weeks} <span className="text-base font-medium text-surface-500">{t('stage::weeks')}</span></>} />
        <Kpi icon={<Star size={20} aria-hidden />} tone="brand" label={t('stage::Internship average')}
          value={average == null ? '—' : <>{average.toFixed(2)}<span className="text-base font-medium text-surface-500"> / 20</span></>} />
        <Kpi icon={<Briefcase size={20} aria-hidden />} tone="brand" label={t('stage::This year’s internship')}
          value={<span className="text-xl text-brand-700 dark:text-brand-300">{currentStage ? statusText(t, currentStage.status) : current ? t('stage::To start') : '—'}</span>} />
      </div>

      {others.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-base font-bold">{t('stage::My other internships')}</h2>
          <StageList stages={others} showStudent={false} onOpen={(s) => onOpen(s)} empty="" />
        </section>
      )}
    </div>
  );
}

function Kpi({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: React.ReactNode; tone: 'emerald' | 'brand' }) {
  return (
    <Card className="flex items-center gap-4 p-5">
      <span className={'flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ' + (tone === 'emerald' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300')}>{icon}</span>
      <div className="min-w-0">
        <Eyebrow>{label}</Eyebrow>
        <p className="mt-0.5 text-2xl font-bold tabular-nums">{value}</p>
      </div>
    </Card>
  );
}

/** The status pill of a card. */
function cardPill(t: ReturnType<typeof useI18n>['t'], stage: Stage | null, open: boolean): { tone: PillTone; text: string } {
  if (stage?.status === 'completed') return { tone: 'done', text: statusText(t, 'completed') };
  if (stage?.status === 'validated') return { tone: 'active', text: statusText(t, 'validated') };
  if (stage) return { tone: stage.status === 'returned' ? 'danger' : 'waiting', text: statusText(t, stage.status) };
  return open ? { tone: 'active', text: t('stage::Open now') } : { tone: 'todo', text: t('stage::To come') };
}

function PathCard({ index, type, stage, open, highlight, onOpen, onStart }: {
  index: number;
  type: StageType;
  stage: Stage | null;
  open: boolean;
  highlight: boolean;
  onOpen: (s: Stage, tab?: string) => void;
  onStart: (type: StageType) => void;
}) {
  const { t, formatDate } = useI18n();
  const pill = cardPill(t, stage, open);
  const duration = durationText(t, type);
  const sub = [type.period ? t(PERIOD_LABEL[type.period]) : null, duration].filter(Boolean).join(' • ');
  const locked = !stage && !open;
  const step = String(index).padStart(2, '0');
  const Icon = type.hasDefence ? Rocket : stage?.status === 'completed' ? CheckCircle2 : Briefcase;

  // The one action of the card.
  let action: { label: string; run: () => void; primary: boolean } | null = null;
  if (stage) {
    if (['draft', 'returned'].includes(stage.status)) action = { label: t('stage::Continue my request'), run: () => onOpen(stage), primary: true };
    else if (stage.status === 'submitted') action = { label: t('stage::Follow my file'), run: () => onOpen(stage), primary: highlight };
    else if (stage.status === 'validated') action = { label: t('stage::Open my journal'), run: () => onOpen(stage, 'journal'), primary: true };
    else action = { label: t('stage::View the file'), run: () => onOpen(stage), primary: false };
  } else if (open) {
    action = { label: type.hasDefence ? t('stage::Start my PFE') : t('stage::Start my internship'), run: () => onStart(type), primary: true };
  }

  return (
    <Card className={'flex flex-col p-5 ' + (highlight ? 'ring-2 ring-emerald-400 dark:ring-emerald-500/60' : '') + (locked ? ' bg-surface-50 dark:bg-surface-900/60' : '')}>
      <div className="flex items-start justify-between gap-2">
        <Eyebrow className={highlight ? 'text-brand-700 dark:text-brand-300' : ''}>
          {t('stage::Step {n}', { n: step })}{type.studyYear ? ` • ${yearText(t, type.studyYear)}` : ''}
        </Eyebrow>
        {highlight && !stage ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-900 px-2.5 py-0.5 text-xs font-semibold text-white">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden /> {t('stage::Active')}
          </span>
        ) : locked ? (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-surface-500"><Lock size={13} aria-hidden /> {pill.text}</span>
        ) : <Pill tone={pill.tone}>{pill.text}</Pill>}
      </div>

      <div className="mt-3 flex items-start gap-3">
        <span className={'flex h-12 w-12 shrink-0 items-center justify-center rounded-xl '
          + (highlight ? 'bg-brand-700 text-white' : locked ? 'bg-surface-200 text-surface-400 dark:bg-surface-800' : 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300')}>
          {locked ? <Lock size={22} aria-hidden /> : <Icon size={22} aria-hidden />}
        </span>
        <div className="min-w-0">
          <h3 className={'text-lg font-bold leading-snug ' + (locked ? 'text-surface-500' : '')}>{type.label}</h3>
          {sub && <p className="text-sm text-surface-600 dark:text-surface-300">{sub}</p>}
        </div>
      </div>

      <div className="mt-4 flex-1">
        {stage ? (
          <div className="rounded-lg bg-surface-50 p-3 text-sm dark:bg-surface-800/50">
            <Eyebrow>{t('stage::Company')}</Eyebrow>
            <p className="mt-0.5 font-medium">{stage.company}{stage.companyCity ? ` (${stage.companyCity})` : ''}</p>
            <div className="mt-3 flex items-end justify-between gap-3">
              <div>
                <Eyebrow>{t('stage::Period')}</Eyebrow>
                <p className="mt-0.5 tabular-nums">{formatDate(stage.startDate)} – {formatDate(stage.endDate)} <span className="text-surface-500">({t('stage::{n} wk.', { n: weeksOf(stage.startDate, stage.endDate) })})</span></p>
              </div>
              {stage.finalGrade != null && (
                <div className="text-right">
                  <Eyebrow>{t('stage::Final grade')}</Eyebrow>
                  <p className="mt-0.5 font-bold tabular-nums">{stage.finalGrade.toFixed(2)} / 20</p>
                </div>
              )}
            </div>
            {stage.academicTeacherName && <p className="mt-3 text-xs text-surface-500">{t('stage::Academic supervisor')}: <span className="font-medium text-surface-700 dark:text-surface-200">{stage.academicTeacherName}</span></p>}
            {stage.status === 'returned' && stage.staffNote && <p className="mt-3 rounded-md bg-red-50 px-2 py-1.5 text-xs text-red-700 dark:bg-red-500/10 dark:text-red-300">{stage.staffNote}</p>}
          </div>
        ) : locked ? (
          <p className="rounded-lg bg-surface-100 px-3 py-2 text-sm text-surface-500 dark:bg-surface-800">
            {t('stage::Unlocked in {year}', { year: type.studyYear ? yearText(t, type.studyYear) : '' })}
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-lg bg-brand-50/70 p-3 text-sm dark:bg-brand-500/10">
              <dt className="text-surface-600 dark:text-surface-300">{t('stage::Required duration')}</dt>
              <dd className="font-semibold">{duration ?? '—'}</dd>
              <dt className="text-surface-600 dark:text-surface-300">{t('stage::Period')}</dt>
              <dd className="font-semibold text-brand-700 dark:text-brand-300">{type.period ? t(PERIOD_LABEL[type.period]) : '—'}</dd>
            </dl>
            <div>
              <Eyebrow>{t('stage::What your file needs')}</Eyebrow>
              <ul className="mt-2 flex flex-col gap-1.5 text-sm">
                {readiness(null, type).map((r) => (
                  <li key={r.key} className="flex items-center gap-2">
                    <Circle size={15} className="text-surface-400" aria-hidden />
                    {r.key === 'agreement' ? t('stage::The agreement signed by the company') : r.key === 'company' ? t('stage::Your company supervisor’s details') : t('stage::An academic supervisor (proposed)')}
                  </li>
                ))}
                {type.hasDefence && (
                  <li className="flex items-center gap-2"><CalendarClock size={15} className="text-surface-400" aria-hidden /> {t('stage::A defence before a jury at the end')}</li>
                )}
              </ul>
            </div>
          </div>
        )}
      </div>

      {action && (
        <button type="button" onClick={action.run}
          className={'mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition '
            + (action.primary ? 'bg-brand-700 text-white hover:bg-brand-800' : 'bg-brand-50 text-brand-800 hover:bg-brand-100 dark:bg-brand-500/10 dark:text-brand-200 dark:hover:bg-brand-500/20')}>
          {stage?.status === 'validated' ? <BookOpen size={16} aria-hidden /> : null}
          {action.label}
          {action.primary ? <ArrowRight size={16} aria-hidden /> : <ExternalLink size={15} aria-hidden />}
        </button>
      )}
    </Card>
  );
}
