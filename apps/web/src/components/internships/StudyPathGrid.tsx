import { CheckCircle2, Lock, Unlock } from 'lucide-react';
import type { Stage, StageType } from '../../api';
import { STAGE_LIVE } from '../../api';
import { useI18n } from '../../i18n';
import { Badge } from '../ui/Badge';
import { PERIOD_LABEL, STATUS_TONE, durationText, normalizeCycle, statusText, yearText } from './labels';

/**
 * The study path as a spreadsheet-like grid: one column per internship type the school placed on
 * the path for the student's cycle, in year order (« Stage d'initiation | Stage d'été /
 * Perfectionnement | Stage PFE » with the Tunisian preset).
 *
 *  - the column of the student's current year is OPEN: green, Unlock icon, clickable;
 *  - the others are LOCKED: grey, Lock icon, tooltip « Débloqué en Xème année »;
 *  - a column where the student already has an internship shows it instead.
 *
 * Which type opens in which year is the school's configuration (Internship types). This grid is
 * only the picture: the server refuses a locked request on its own (plugin services/path.ts).
 */

export interface PathStanding {
  cycle: string | null;
  studyYear: number | null;
}

/** The types on the student's path: a year set and the student's cycle (when both name one). */
export function pathTypes(types: StageType[], s: PathStanding): StageType[] {
  return types
    .filter((ty) => ty.active && ty.studyYear != null)
    .filter((ty) => !(ty.cycle && s.cycle && normalizeCycle(ty.cycle) !== normalizeCycle(s.cycle)))
    .sort((a, b) => (a.studyYear! - b.studyYear!) || (a.sortOrder - b.sortOrder));
}

/** The distinct cycles the school's path types name (for the staff preview). */
export function pathCycles(types: StageType[]): string[] {
  const seen = new Map<string, string>();
  for (const ty of types) if (ty.active && ty.studyYear != null && ty.cycle) seen.set(normalizeCycle(ty.cycle), ty.cycle);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** The student's internship of a type: a live one, the most recent first. */
function stageFor(stages: Stage[], typeId: string): Stage | null {
  return stages.filter((s) => s.typeId === typeId && STAGE_LIVE.includes(s.status))
    .sort((a, b) => b.startDate.localeCompare(a.startDate))[0] ?? null;
}

export function StudyPathGrid({
  types, standing, stages = [], onStart, onOpen, preview = false,
}: {
  types: StageType[];
  standing: PathStanding;
  stages?: Stage[];
  /** The open column was clicked (no internship of that type yet). Absent in the staff preview. */
  onStart?: (type: StageType) => void;
  onOpen?: (stage: Stage) => void;
  /** Staff preview: nothing is clickable. */
  preview?: boolean;
}) {
  const { t } = useI18n();
  const columns = pathTypes(types, standing);
  if (columns.length === 0) return null;
  // Unknown year: nothing is highlighted as "this year", and nothing is locked (the server does not refuse).
  const yearKnown = standing.studyYear != null;

  return (
    <div className="overflow-x-auto">
      <div
        role="table"
        aria-label={t('stage::My internship path')}
        className="grid min-w-[560px] overflow-hidden rounded-xl border border-surface-300 dark:border-surface-700"
        style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}
      >
        {columns.map((ty, idx) => (
          <div key={`h${ty.id}`} role="columnheader"
            className={'border-b border-surface-300 bg-surface-100 px-3 py-2.5 dark:border-surface-700 dark:bg-surface-800' + (idx > 0 ? ' border-l' : '')}>
            <p className="text-[13.5px] font-bold leading-snug">{ty.label}</p>
            <p className="text-xs text-surface-500">{yearText(t, ty.studyYear!)}{ty.cycle ? ` · ${ty.cycle}` : ''}</p>
          </div>
        ))}
        {columns.map((ty, idx) => {
          const stage = preview ? null : stageFor(stages, ty.id);
          const open = !yearKnown || ty.studyYear === standing.studyYear;
          const duration = durationText(t, ty);
          const facts = (
            <span className="mt-2 flex flex-wrap gap-1">
              {duration && <Badge tone="neutral">{duration}</Badge>}
              {ty.period && <Badge tone="neutral">{t(PERIOD_LABEL[ty.period])}</Badge>}
              {ty.requiresAcademic && <Badge tone="info">{t('stage::Academic supervisor')}</Badge>}
            </span>
          );
          const edge = idx > 0 ? ' border-l border-surface-300 dark:border-surface-700' : '';

          if (stage) {
            return (
              <div key={ty.id} role="cell" className={'flex flex-col bg-white p-3 dark:bg-surface-900' + edge}>
                <span className="flex items-center gap-1.5 text-sm font-semibold">
                  {stage.status === 'completed' && <CheckCircle2 size={16} className="text-emerald-600" aria-hidden />}
                  <Badge tone={STATUS_TONE[stage.status]}>{statusText(t, stage.status)}</Badge>
                </span>
                <span className="mt-1 truncate text-sm text-surface-600 dark:text-surface-300">{stage.company}</span>
                {onOpen && (
                  <button type="button" onClick={() => onOpen(stage)} className="mt-auto self-start pt-2 text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300">
                    {t('stage::Open')}
                  </button>
                )}
              </div>
            );
          }

          if (!open) {
            const tip = t('stage::Unlocked in {year}', { year: yearText(t, ty.studyYear!) });
            return (
              <div key={ty.id} role="cell" aria-disabled="true" title={tip}
                className={'flex cursor-not-allowed flex-col bg-surface-50 p-3 text-surface-400 dark:bg-surface-900/60 dark:text-surface-500' + edge}>
                <span className="flex items-center gap-1.5 text-sm font-semibold"><Lock size={16} aria-hidden /> {t('stage::Locked')}</span>
                <span className="mt-1 text-xs">{tip}</span>
                <span className="opacity-60">{facts}</span>
              </div>
            );
          }

          const body = (
            <>
              <span className="flex items-center gap-1.5 text-sm font-bold text-emerald-800 dark:text-emerald-300">
                <Unlock size={16} aria-hidden /> {yearKnown ? t('stage::Open this year') : t('stage::Open now')}
              </span>
              {!preview && onStart && <span className="mt-1 text-sm text-emerald-900 dark:text-emerald-200">{t('stage::Start my request')}</span>}
              {facts}
            </>
          );
          const green = 'flex flex-col bg-emerald-50 p-3 text-left ring-2 ring-inset ring-emerald-500 dark:bg-emerald-500/10' + edge;
          return preview || !onStart ? (
            <div key={ty.id} role="cell" className={green}>{body}</div>
          ) : (
            <div key={ty.id} role="cell" className="flex">
              <button type="button" onClick={() => onStart(ty)}
                className={green + ' w-full transition hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-4 dark:hover:bg-emerald-500/20'}
                aria-label={t('stage::Start my request: {name}', { name: ty.label })}>
                {body}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
