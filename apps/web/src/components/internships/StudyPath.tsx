import { CheckCircle2, Lock, Unlock } from 'lucide-react';
import type { Internship, InternshipPeriod, InternshipType } from '../../api';
import { msg, useI18n, type TranslationKey } from '../../i18n';
import { STATUS_TONE, statusText, yearText } from './labels';

export { yearText };
import { Badge } from '../ui/Badge';

/**
 * The study path as a grid: one column per internship type the school placed on the path for
 * the student's cycle, in year order (« Stage d'initiation | Stage d'été | Stage PFE » for the
 * Tunisian preset). The column of the student's current year is open (green, Unlock); the
 * others are locked (grey, Lock, "Unlocked in Nth year"). A column where the student already
 * has a file shows that file instead.
 *
 * Which types are on the path, for which cycle and year, is the school's configuration
 * (Configuration › Internship types). The matching below mirrors the plugin's
 * `services/path.ts`, which is what actually refuses a locked request: this grid is only the
 * picture of it.
 */

/** Mirrors plugins/internships/src/services/path.ts normalizeCycle. */
export const normalizeCycle = (s: string | null | undefined): string =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

export interface PathStanding {
  cycle: string | null;
  studyYear: number | null;
  programId?: string | null;
}

/** The types on the student's path: a year set, the student's cycle (when both say one), their programme (when the type names one). */
export function pathTypes(types: InternshipType[], s: PathStanding): InternshipType[] {
  return types
    .filter((ty) => ty.isActive && ty.studyYear != null)
    .filter((ty) => !(ty.programId && s.programId && String(ty.programId) !== String(s.programId)))
    .filter((ty) => !(ty.cycle && s.cycle && normalizeCycle(ty.cycle) !== normalizeCycle(s.cycle)))
    .sort((a, b) => (a.studyYear! - b.studyYear!) || (a.sortOrder - b.sortOrder));
}

/** The distinct cycles the school's path types name (for the staff preview). */
export function pathCycles(types: InternshipType[]): string[] {
  const seen = new Map<string, string>();
  for (const ty of types) if (ty.isActive && ty.studyYear != null && ty.cycle) seen.set(normalizeCycle(ty.cycle), ty.cycle);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

export const PERIOD_LABEL: Record<InternshipPeriod, TranslationKey> = {
  summer: msg('Summer'),
  s1: msg('Semester 1'),
  s2: msg('Semester 2'),
  year: msg('Full year'),
};


/** "1 month", "4–6 months", "At least 1 month" — from the type's own bounds only (empty = no line). */
function durationText(i18n: ReturnType<typeof useI18n>, ty: InternshipType): string | null {
  const { t, plural } = i18n;
  const min = ty.minMonths ?? null;
  const max = ty.maxMonths ?? null;
  if (min != null && max != null) return min === max ? plural(min, { one: '{count} month', other: '{count} months' }) : t('{min}–{max} months', { min, max });
  if (min != null && min > 0) return plural(min, { one: 'At least {count} month', other: 'At least {count} months' });
  if (max != null) return plural(max, { one: 'At most {count} month', other: 'At most {count} months' });
  return null;
}

/** The student's file for a type: a live one first, else the latest finished one. Withdrawn/rejected/cancelled files do not count. */
const IGNORED = new Set(['cancelled', 'withdrawn', 'rejected']);
function fileFor(files: Internship[], typeId: string): Internship | null {
  const mine = files.filter((f) => f.typeId === typeId && !IGNORED.has(f.status));
  return mine.sort((a, b) => Number(DONE.has(a.status)) - Number(DONE.has(b.status)) || b.startDate.localeCompare(a.startDate))[0] ?? null;
}
const DONE = new Set(['completed', 'evaluated', 'closed']);

export function StudyPathGrid({
  types, standing, files = [], onStart, onOpen, preview = false,
}: {
  types: InternshipType[];
  standing: PathStanding;
  files?: Internship[];
  /** The open column was clicked (no file yet). Absent in the staff preview. */
  onStart?: (type: InternshipType) => void;
  onOpen?: (internshipId: string) => void;
  /** Staff preview: nothing is clickable, the open column is only shown. */
  preview?: boolean;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const columns = pathTypes(types, standing);
  if (columns.length === 0) return null;
  // Unknown year: nothing can be highlighted, and nothing is locked either (the server does not refuse).
  const yearKnown = standing.studyYear != null;

  return (
    <div className="overflow-x-auto">
      <div
        role="table"
        aria-label={t('My internship path')}
        className="grid min-w-[560px] overflow-hidden rounded-xl border border-surface-300 dark:border-surface-700"
        style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}
      >
        {/* header row: like a spreadsheet's column headers */}
        {columns.map((ty, idx) => (
          <div key={`h${ty.id}`} role="columnheader" className={'border-b border-surface-300 bg-surface-100 px-3 py-2.5 dark:border-surface-700 dark:bg-surface-800 ' + (idx > 0 ? 'border-l' : '')}>
            <p className="text-[13.5px] font-bold leading-snug">{ty.label}</p>
            <p className="text-xs text-surface-500">{yearText(t, ty.studyYear!)}{ty.cycle ? ` · ${ty.cycle}` : ''}</p>
          </div>
        ))}
        {columns.map((ty, idx) => {
          const file = fileFor(files, ty.id);
          const open = !yearKnown || ty.studyYear === standing.studyYear;
          const duration = durationText(i18n, ty);
          const facts = (
            <span className="mt-2 flex flex-wrap gap-1">
              {duration && <Badge tone="neutral">{duration}</Badge>}
              {ty.period && <Badge tone="neutral">{t(PERIOD_LABEL[ty.period])}</Badge>}
              {ty.requiresAcademicSupervisor && <Badge tone="info">{t('Academic supervisor')}</Badge>}
            </span>
          );
          const edge = idx > 0 ? ' border-l border-surface-300 dark:border-surface-700' : '';

          if (file) {
            const done = DONE.has(file.status);
            return (
              <div key={ty.id} role="cell" className={'flex flex-col bg-white p-3 dark:bg-surface-900' + edge}>
                <span className="flex items-center gap-1.5 text-sm font-semibold">
                  {done ? <CheckCircle2 size={16} className="text-emerald-600" aria-hidden /> : null}
                  <Badge tone={STATUS_TONE[file.status]}>{statusText(t, file.status)}</Badge>
                </span>
                <span className="mt-1 truncate text-sm text-surface-600 dark:text-surface-300">{file.company}</span>
                {!preview && onOpen && (
                  <button type="button" onClick={() => onOpen(file.id)} className="mt-auto self-start pt-2 text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300">{t('action::Open')}</button>
                )}
              </div>
            );
          }

          if (!open) {
            const tip = t('Unlocked in {year}', { year: yearText(t, ty.studyYear!) });
            return (
              <div key={ty.id} role="cell" aria-disabled="true" title={tip}
                className={'flex cursor-not-allowed flex-col bg-surface-50 p-3 text-surface-400 dark:bg-surface-900/60 dark:text-surface-500' + edge}>
                <span className="flex items-center gap-1.5 text-sm font-semibold"><Lock size={16} aria-hidden /> {t('Locked')}</span>
                <span className="mt-1 text-xs">{tip}</span>
                <span className="opacity-60">{facts}</span>
              </div>
            );
          }

          const body = (
            <>
              <span className="flex items-center gap-1.5 text-sm font-bold text-emerald-800 dark:text-emerald-300"><Unlock size={16} aria-hidden /> {yearKnown ? t('Open this year') : t('Open')}</span>
              {!preview && onStart && <span className="mt-1 text-sm text-emerald-900 dark:text-emerald-200">{t('Start my request')}</span>}
              {facts}
            </>
          );
          const green = 'flex flex-col bg-emerald-50 p-3 text-left ring-2 ring-inset ring-emerald-500 dark:bg-emerald-500/10' + edge;
          return preview || !onStart ? (
            <div key={ty.id} role="cell" className={green}>{body}</div>
          ) : (
            <div key={ty.id} role="cell" className="flex">
              <button type="button" onClick={() => onStart(ty)} className={green + ' w-full transition hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-4 dark:hover:bg-emerald-500/20'}
                aria-label={t('Start my request: {name}', { name: ty.label })}>
                {body}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
