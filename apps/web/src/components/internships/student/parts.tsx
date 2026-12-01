import { useRef, useState, type ReactNode } from 'react';
import { Check, CloudUpload, Loader2 } from 'lucide-react';
import type { Stage, StageType } from '../../../api';
import { STAGE_LIVE } from '../../../api';
import { useI18n } from '../../../i18n';

/**
 * Small building blocks shared by the student's internship screens (the "Stages & PFE" portal):
 * the card surface, the uppercase eyebrow, the four-step progress bar of a request, a file drop
 * zone, and the week arithmetic the journal and the cards show.
 */

export function Card({ className = '', children }: { className?: string; children: ReactNode }) {
  return (
    <section className={'rounded-xl border border-surface-200 bg-white shadow-sm dark:border-surface-800 dark:bg-surface-900 ' + className}>
      {children}
    </section>
  );
}

/** The small uppercase label above a value. */
export function Eyebrow({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <p className={'text-[11px] font-semibold uppercase tracking-wider text-surface-500 ' + className}>{children}</p>;
}

/** A pill: green (done), blue (under way), grey (to come), amber (waiting), red (problem). */
export type PillTone = 'done' | 'active' | 'todo' | 'waiting' | 'danger';
const PILL: Record<PillTone, string> = {
  done: 'bg-emerald-50 text-emerald-800 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30',
  active: 'bg-brand-50 text-brand-700 ring-brand-200 dark:bg-brand-500/10 dark:text-brand-300 dark:ring-brand-500/30',
  todo: 'bg-surface-100 text-surface-600 ring-surface-200 dark:bg-surface-800 dark:text-surface-300 dark:ring-surface-700',
  waiting: 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/30',
  danger: 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-500/30',
};
const DOT: Record<PillTone, string> = { done: 'bg-emerald-500', active: 'bg-brand-600', todo: 'bg-surface-400', waiting: 'bg-amber-500', danger: 'bg-red-500' };

export function Pill({ tone, children, dot = true }: { tone: PillTone; children: ReactNode; dot?: boolean }) {
  return (
    <span className={'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ' + PILL[tone]}>
      {dot && <span className={'h-1.5 w-1.5 rounded-full ' + DOT[tone]} aria-hidden />}
      {children}
    </span>
  );
}

/** Two letters for an avatar. */
export function initials(name: string | null | undefined): string {
  const parts = String(name ?? '').replace(/^(pr|dr|m|mme|mr)\.?\s+/i, '').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

export function Avatar({ name, className = '' }: { name: string | null | undefined; className?: string }) {
  return (
    <span aria-hidden className={'flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-bold text-white ' + className}>
      {initials(name)}
    </span>
  );
}

// --- the four steps of a request -----------------------------------------------------------

export type StepState = 'done' | 'current' | 'todo' | 'failed';

/** Where an internship stands on « Dépôt → Validation → Suivi & journal → Rendu final ». */
export function stepStates(status: Stage['status'] | 'new'): StepState[] {
  switch (status) {
    case 'new':
    case 'draft':
    case 'returned': return ['current', 'todo', 'todo', 'todo'];
    case 'submitted': return ['done', 'current', 'todo', 'todo'];
    case 'rejected':
    case 'cancelled': return ['done', 'failed', 'todo', 'todo'];
    case 'validated': return ['done', 'done', 'current', 'current'];
    case 'completed': return ['done', 'done', 'done', 'done'];
  }
}

export function Stepper({ steps }: { steps: Array<{ title: string; hint: string; state: StepState }> }) {
  const { t } = useI18n();
  return (
    <Card className="p-2">
      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" aria-label={t('stage::Steps')}>
        {steps.map((s, i) => {
          const box = s.state === 'current' ? 'bg-brand-50 ring-1 ring-inset ring-brand-200 dark:bg-brand-500/10 dark:ring-brand-500/30'
            : s.state === 'failed' ? 'bg-red-50 dark:bg-red-500/10' : '';
          const dot = s.state === 'done' ? 'bg-emerald-600 text-white'
            : s.state === 'current' ? 'bg-brand-600 text-white'
              : s.state === 'failed' ? 'bg-red-600 text-white' : 'bg-surface-100 text-surface-500 dark:bg-surface-800';
          return (
            <li key={s.title} aria-current={s.state === 'current' ? 'step' : undefined} className={'flex items-center gap-3 rounded-lg px-3 py-2.5 ' + box}>
              <span className={'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ' + dot}>
                {s.state === 'done' ? <Check size={16} aria-hidden /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className={'block truncate text-sm font-semibold ' + (s.state === 'todo' ? 'text-surface-500' : s.state === 'current' ? 'text-brand-700 dark:text-brand-300' : '')}>{s.title}</span>
                <span className="block truncate text-xs text-surface-500">{s.hint}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

// --- file drop zone -------------------------------------------------------------------------

/** Click or drop a file. `busy` shows a spinner in place of the cloud. */
export function FileDrop({
  accept, onFile, busy = false, title, hint, disabled = false,
}: {
  accept: string;
  onFile: (file: File) => void;
  busy?: boolean;
  title: string;
  hint: string;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      onDragOver={(e) => { if (disabled) return; e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f && !disabled && !busy) onFile(f); }}
      className={'flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition '
        + (over ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-surface-300 bg-surface-50 dark:border-surface-700 dark:bg-surface-800/40')
        + (disabled ? ' opacity-60' : '')}
    >
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-brand-600 shadow-sm dark:bg-surface-900">
        {busy ? <Loader2 size={20} className="animate-spin" aria-hidden /> : <CloudUpload size={20} aria-hidden />}
      </span>
      <p className="text-sm font-medium">
        {title}{' '}
        <button type="button" disabled={disabled || busy} onClick={() => input.current?.click()} className="font-semibold text-brand-700 underline hover:text-brand-800 disabled:no-underline dark:text-brand-300">
          {t('stage::browse')}
        </button>
      </p>
      <p className="text-xs text-surface-500">{hint}</p>
      <input ref={input} type="file" accept={accept} className="sr-only" tabIndex={-1}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
    </div>
  );
}

/** "1.2 MB" */
export function sizeText(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// --- weeks ---------------------------------------------------------------------------------

const DAY = 86_400_000;
const at = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).getTime();

/** Whole weeks an internship lasts (a started week counts). */
export function weeksOf(start: string, end: string): number {
  if (!start || !end || end < start) return 0;
  return Math.max(1, Math.ceil((at(end) - at(start) + DAY) / (7 * DAY)));
}

/** The running week (1-based, clamped to the internship), and the share of time gone. */
export function progressOf(start: string, end: string, today = new Date()): { week: number; total: number; percent: number } {
  const total = weeksOf(start, end);
  const now = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const span = at(end) - at(start) + DAY;
  const gone = Math.min(Math.max(now - at(start), 0), span);
  const week = Math.min(total, Math.max(1, Math.floor((now - at(start)) / (7 * DAY)) + 1));
  return { week, total, percent: span > 0 ? Math.round((gone / span) * 100) : 0 };
}

/** Days left until a date (negative once past). */
export function daysUntil(iso: string, today = new Date()): number {
  const now = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  return Math.round((at(iso) - now) / DAY);
}

/** Monday of the current week (YYYY-MM-DD). */
export function thisMonday(): string {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The student's internship of a type: a live one, the most recent first. */
export function stageOfType(stages: Stage[], typeId: string): Stage | null {
  return stages.filter((s) => s.typeId === typeId && STAGE_LIVE.includes(s.status))
    .sort((a, b) => b.startDate.localeCompare(a.startDate))[0] ?? null;
}

/** What a request still lacks before it can be sent (mirrors the plugin's `missingFor('submit')`). */
export function readiness(stage: Stage | null, type: Pick<StageType, 'requiresAcademic'>): Array<{ key: 'agreement' | 'company' | 'academic'; done: boolean }> {
  return [
    { key: 'agreement', done: !!stage?.agreement },
    { key: 'company', done: !!stage?.companySupervisor },
    ...(type.requiresAcademic ? [{ key: 'academic' as const, done: !!stage?.academicTeacherId }] : []),
  ];
}
