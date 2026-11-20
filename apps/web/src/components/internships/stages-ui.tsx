import { ReactNode, useId } from 'react';
import { AlertTriangle, Check, CheckCircle2, Circle, Clock, Hourglass, Lock, X, XCircle } from 'lucide-react';
import { twMerge } from 'tailwind-merge';
import { useI18n } from '../../i18n';

/**
 * The Stages & PFE design language (internships_module_design): quiet neutral
 * cards on the page background, one accent (the school's brand colour and its
 * 8 % tint), semantic pills, 44 px+ targets, Geist (scoped by .stages-ui).
 * Presentation only — every screen keeps reading what the API returns.
 */

/** The module's page frame: typeface scope + the design's 1220 px column. */
export function StagesFrame({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={twMerge('stages-ui mx-auto flex w-full max-w-[1220px] flex-col gap-6 text-surface-900 dark:text-surface-50', className)}>{children}</div>;
}

/** Eyebrow (step / space), title, one-line lede and the page's main actions. */
export function PageHeading({ eyebrow, title, lede, actions }: { eyebrow?: ReactNode; title: ReactNode; lede?: ReactNode; actions?: ReactNode }) {
  return (
    <section className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex max-w-[720px] flex-col gap-1.5">
        {eyebrow && <span className="text-[13.5px] font-semibold text-brand-700 dark:text-brand-300">{eyebrow}</span>}
        <h1 className="text-[30px] font-bold leading-tight tracking-[-0.8px]">{title}</h1>
        {lede && <p className="text-[15px] leading-normal text-surface-600 dark:text-surface-400">{lede}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2.5">{actions}</div>}
    </section>
  );
}

/**
 * Colour tones of the administration's screens: one per kind of thing (files,
 * people, money-free counters…), so a screen can be scanned by colour. Class
 * names are spelled out in full: Tailwind only ships what it can read.
 */
export const TONE = {
  brand: { chip: 'bg-brand-500/10 text-brand-700 dark:bg-brand-500/20 dark:text-brand-300', bar: 'bg-brand-500', edge: 'border-l-brand-500' },
  sky: { chip: 'bg-navy-100 text-navy-700 dark:bg-navy-400/15 dark:text-navy-300', bar: 'bg-navy-500', edge: 'border-l-navy-500' },
  emerald: { chip: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300', bar: 'bg-emerald-500', edge: 'border-l-emerald-500' },
  amber: { chip: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300', bar: 'bg-amber-500', edge: 'border-l-amber-500' },
  violet: { chip: 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300', bar: 'bg-violet-500', edge: 'border-l-violet-500' },
  rose: { chip: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300', bar: 'bg-rose-500', edge: 'border-l-rose-500' },
} as const;
export type Tone = keyof typeof TONE;

/** The administration's page banner: brand gradient, the current screen as a chip, title and lede. */
export function HeroBanner({ eyebrow, title, lede, icon, badge }: { eyebrow?: ReactNode; title: ReactNode; lede?: ReactNode; icon?: ReactNode; badge?: ReactNode }) {
  return (
    <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 px-6 py-6 text-white shadow-sm sm:px-8">
      <span aria-hidden className="pointer-events-none absolute -right-10 -top-16 h-56 w-56 rounded-full bg-white/10" />
      <span aria-hidden className="pointer-events-none absolute -bottom-20 right-24 h-40 w-40 rounded-full bg-white/5" />
      <div className="relative flex flex-wrap items-center gap-5">
        {icon && <span aria-hidden className="grid h-14 w-14 flex-none place-items-center rounded-2xl bg-white/15 ring-1 ring-white/25">{icon}</span>}
        <div className="flex min-w-0 max-w-[760px] flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-semibold text-white/85">
            {eyebrow && <span>{eyebrow}</span>}
            {badge && <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-white">{badge}</span>}
          </div>
          <h1 className="text-[30px] font-bold leading-tight tracking-[-0.8px]">{title}</h1>
          {lede && <p className="text-[15px] leading-normal text-white/85">{lede}</p>}
        </div>
      </div>
    </section>
  );
}

/** A coloured figure tile: tinted icon, label, big number. */
export function ColorStat({ icon, label, value, suffix, tone = 'brand' }: { icon: ReactNode; label: ReactNode; value: ReactNode; suffix?: ReactNode; tone?: Tone }) {
  return (
    <div className={`flex items-center gap-4 rounded-2xl border border-l-4 border-surface-200 bg-white px-5 py-4 dark:border-surface-800 dark:bg-surface-900 ${TONE[tone].edge}`}>
      <span aria-hidden className={`grid h-11 w-11 flex-none place-items-center rounded-xl ${TONE[tone].chip}`}>{icon}</span>
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-[13.5px] font-medium text-surface-600 dark:text-surface-400">{label}</span>
        <span className="text-[26px] font-bold leading-tight tracking-[-0.6px] tabular-nums">{value}{suffix && <span className="text-sm font-normal text-surface-500"> {suffix}</span>}</span>
      </div>
    </div>
  );
}

/** The centred "nothing here yet" state of a list, with its icon. */
export function EmptyState({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 py-14 text-center text-[14.5px] text-surface-500 dark:text-surface-400">
      <span aria-hidden className="grid h-14 w-14 place-items-center rounded-2xl bg-surface-100 text-surface-400 dark:bg-surface-800">{icon}</span>
      {children}
    </div>
  );
}

/** A white section card with an optional heading row (title, description, aside). */
export function Card({ title, description, aside, children, className = '', labelledBy }: {
  title?: ReactNode; description?: ReactNode; aside?: ReactNode; children?: ReactNode; className?: string; labelledBy?: string;
}) {
  const id = useId();
  const headingId = labelledBy ?? (title ? id : undefined);
  return (
    <section aria-labelledby={headingId} className={twMerge('flex min-w-0 flex-col gap-4 rounded-2xl border border-surface-200 bg-white p-6 dark:border-surface-800 dark:bg-surface-900', className)}>
      {(title || aside) && (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            {title && <h2 id={headingId} className="text-[17px] font-semibold">{title}</h2>}
            {description && <p className="text-sm text-surface-600 dark:text-surface-400">{description}</p>}
          </div>
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

const PILL = {
  success: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  warning: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  danger: 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300',
  neutral: 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300',
  accent: 'bg-brand-500/10 text-brand-700 dark:bg-brand-500/20 dark:text-brand-300',
} as const;
export type PillTone = keyof typeof PILL;
const PILL_ICON: Partial<Record<PillTone, ReactNode>> = {
  success: <Check size={13} strokeWidth={2.4} aria-hidden />,
  warning: <Clock size={13} strokeWidth={2.4} aria-hidden />,
  danger: <X size={13} strokeWidth={2.4} aria-hidden />,
};

/** A status pill. `icon` false drops the tone's default glyph; `locked` shows a padlock. */
export function Pill({ tone = 'neutral', icon = true, locked = false, children }: { tone?: PillTone; icon?: boolean | ReactNode; locked?: boolean; children: ReactNode }) {
  const glyph = locked ? <Lock size={13} strokeWidth={2.4} aria-hidden /> : icon === true ? PILL_ICON[tone] : icon || null;
  return <span className={`inline-flex h-[26px] items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[12.5px] font-semibold ${PILL[tone]}`}>{glyph}{children}</span>;
}

type BtnKind = 'primary' | 'secondary' | 'danger' | 'ghost';
const BTN: Record<BtnKind, string> = {
  primary: 'bg-brand-600 text-white hover:brightness-95 disabled:bg-surface-100 disabled:text-surface-500 dark:disabled:bg-surface-800',
  secondary: 'border border-surface-200 bg-white text-surface-900 hover:bg-surface-50 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-50 dark:hover:bg-surface-800',
  danger: 'border border-red-200 bg-white text-red-700 hover:bg-red-50 dark:border-red-500/40 dark:bg-surface-900 dark:text-red-300 dark:hover:bg-red-500/10',
  ghost: 'text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800',
};
/** Button class for the design's buttons: 46 px (default) or 40 px (`small`). */
export function btn(kind: BtnKind = 'primary', small = false, extra = '') {
  return twMerge(
    'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl font-semibold transition disabled:cursor-not-allowed',
    small ? 'h-10 px-3.5 text-[13.5px]' : 'h-[46px] px-[18px] text-[14.5px]',
    BTN[kind],
    extra,
  );
}

/** A thin horizontal meter. */
export function Meter({ value, max, label, tone = 'success', thick = false }: { value: number; max: number; label: string; tone?: 'success' | 'accent'; thick?: boolean }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, Math.round((value / max) * 100))) : 0;
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}
      className={`min-w-[60px] flex-1 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800 ${thick ? 'h-2.5' : 'h-2'}`}>
      <div className={`h-full rounded-full transition-all ${tone === 'accent' ? 'bg-brand-600' : 'bg-emerald-600'}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** A small grey tile: label above, value below. */
export function StatTile({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="rounded-xl bg-surface-50 px-3.5 py-3 dark:bg-surface-800/60">
      <span className="block text-[13px] text-surface-600 dark:text-surface-400">{label}</span>
      <span className="text-lg font-bold tabular-nums">{value}</span>
    </div>
  );
}

/** Label / value rows separated by hairlines. */
export function KeyValues({ rows }: { rows: Array<{ k: ReactNode; v: ReactNode } | null | false> }) {
  const list = rows.filter(Boolean) as Array<{ k: ReactNode; v: ReactNode }>;
  return (
    <dl className="flex flex-col">
      {list.map((r, i) => (
        <div key={i} className={`grid grid-cols-[minmax(110px,190px)_minmax(0,1fr)] gap-3.5 py-3 ${i ? 'border-t border-surface-200 dark:border-surface-800' : ''}`}>
          <dt className="text-sm text-surface-600 dark:text-surface-400">{r.k}</dt>
          <dd className="min-w-0 break-words text-[14.5px] font-medium">{r.v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Initials in a tinted circle (people lists). Derived from the name only. */
export function Initials({ name, size = 38 }: { name: string | null | undefined; size?: number }) {
  const letters = (name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '·';
  return (
    <span aria-hidden className="flex flex-none items-center justify-center rounded-full bg-brand-500/10 font-bold text-brand-700 dark:bg-brand-500/20 dark:text-brand-300"
      style={{ width: size, height: size, fontSize: size * 0.37 }}>{letters}</span>
  );
}

/** A list row with a leading icon tile: title, detail, and whatever sits on the right. */
export function ItemRow({ icon, title, detail, right, first = false, children }: {
  icon?: ReactNode; title: ReactNode; detail?: ReactNode; right?: ReactNode; first?: boolean; children?: ReactNode;
}) {
  return (
    <div className={`flex flex-col gap-2 py-3 ${first ? '' : 'border-t border-surface-200 dark:border-surface-800'}`}>
      <div className="flex flex-wrap items-center gap-3">
        {icon && <span className="flex h-10 w-10 flex-none items-center justify-center rounded-[10px] bg-surface-50 text-surface-600 dark:bg-surface-800 dark:text-surface-300">{icon}</span>}
        <div className="flex min-w-[10rem] flex-1 flex-col gap-0.5">
          <span className="text-[14.5px] font-semibold">{title}</span>
          {detail && <span className="text-[13.5px] text-surface-600 dark:text-surface-400">{detail}</span>}
        </div>
        {right}
      </div>
      {children}
    </div>
  );
}

/** A condition (met / waiting / not met) with its explanation. */
export function Condition({ state, title, detail }: { state: 'met' | 'waiting' | 'unmet'; title: ReactNode; detail?: ReactNode }) {
  const { t } = useI18n();
  const cls = state === 'met' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
    : state === 'waiting' ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
      : 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300';
  return (
    <div className="flex items-start gap-3">
      <span className={`flex h-[30px] w-[30px] flex-none items-center justify-center rounded-full ${cls}`}>
        {state === 'met' ? <Check size={16} strokeWidth={2.6} aria-hidden /> : state === 'waiting' ? <Clock size={16} strokeWidth={2.6} aria-hidden /> : <X size={16} strokeWidth={2.6} aria-hidden />}
        <span className="sr-only">{state === 'met' ? t('Met') : state === 'waiting' ? t('Pending') : t('Not met')}</span>
      </span>
      <div className="flex flex-col gap-0.5">
        <span className="text-[14.5px] font-semibold">{title}</span>
        {detail && <span className="text-[13.5px] text-surface-600 dark:text-surface-400">{detail}</span>}
      </div>
    </div>
  );
}

/**
 * Progress over time against the follow-up defense threshold: gridlines every
 * 25 %, a dashed threshold line, the filled area and the latest point. Plain
 * SVG (no chart library on this screen); the aria-label carries the reading.
 */
export function ProgressChart({ series, thresholdPct, ariaLabel, thresholdLabel }: {
  series: Array<{ date: string; pct: number }>; thresholdPct: number; ariaLabel: string; thresholdLabel: string;
}) {
  const { formatDate } = useI18n();
  const W = 640; const H = 224; const L = 44; const R = 620; const T = 20; const B = 196;
  const y = (v: number) => B - (Math.max(0, Math.min(100, v)) / 100) * (B - T);
  const pts = series.length === 1 ? [{ date: series[0].date, pct: 0 }, series[0]] : series;
  const x = (i: number) => (pts.length <= 1 ? R : L + (i / (pts.length - 1)) * (R - L));
  const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.pct).toFixed(1)}`).join(' ');
  const area = pts.length ? `M${L},${B} L${line.split(' ').join(' L')} L${x(pts.length - 1).toFixed(1)},${B} Z` : '';
  const ticks = pts.length > 1 ? [0, Math.round((pts.length - 1) / 3), Math.round(((pts.length - 1) * 2) / 3), pts.length - 1].filter((v, i, a) => a.indexOf(v) === i) : [];
  const last = pts[pts.length - 1];
  return (
    <svg role="img" aria-label={ariaLabel} viewBox={`0 0 ${W} ${H}`} width="100%" className="block text-brand-600">
      {[0, 25, 50, 75, 100].map((g) => (
        <g key={g}>
          <line x1={L} x2={R} y1={y(g)} y2={y(g)} className="stroke-surface-200 dark:stroke-surface-700" strokeWidth="1" />
          <text x={L - 10} y={y(g) + 4} textAnchor="end" fontSize="11" className="fill-surface-500">{g} %</text>
        </g>
      ))}
      <line x1={L} x2={R} y1={y(thresholdPct)} y2={y(thresholdPct)} className="stroke-amber-700 dark:stroke-amber-400" strokeWidth="1.5" strokeDasharray="6 5" />
      <text x={R} y={y(thresholdPct) - 7} textAnchor="end" fontSize="11.5" fontWeight="600" className="fill-amber-700 dark:fill-amber-400">{thresholdLabel}</text>
      {area && <path d={area} fill="currentColor" fillOpacity="0.07" />}
      {pts.length > 1 && <polyline points={line} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />}
      {last && <circle cx={x(pts.length - 1)} cy={y(last.pct)} r="5.5" fill="currentColor" className="stroke-white dark:stroke-surface-900" strokeWidth="2.5" />}
      {ticks.map((i) => (
        <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" className="fill-surface-500">{pts[i].pct === 0 && i === 0 && series.length === 1 ? '' : formatDate(pts[i].date)}</text>
      ))}
    </svg>
  );
}

/** A segmented control (two or three exclusive options), keyboard-friendly radios. */
export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-xl border border-surface-200 p-1 dark:border-surface-700">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={`h-10 min-w-[7rem] rounded-lg px-4 text-sm font-semibold transition ${value === o.value ? 'bg-surface-900 text-white dark:bg-surface-50 dark:text-surface-900' : 'text-surface-600 hover:bg-surface-50 dark:text-surface-300 dark:hover:bg-surface-800'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Sub-navigation of a space (the design's sidebar items), as tabs above the content. */
export function SpaceTabs<T extends string>({ label, value, tabs, onChange }: { label: string; value: T; tabs: Array<{ key: T; label: string; icon?: ReactNode }>; onChange: (v: T) => void }) {
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-1 rounded-2xl border border-surface-200 bg-white p-1.5 dark:border-surface-800 dark:bg-surface-900">
      {tabs.map((tb) => (
        <button key={tb.key} type="button" role="tab" aria-selected={value === tb.key} onClick={() => onChange(tb.key)}
          className={`inline-flex min-h-[44px] items-center gap-2.5 rounded-[10px] px-3 text-[14.5px] transition ${value === tb.key ? 'bg-brand-500/10 font-semibold text-brand-700 dark:bg-brand-500/20 dark:text-brand-300' : 'font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800'}`}>
          {tb.icon}{tb.label}
        </button>
      ))}
    </div>
  );
}

/** A big counter card (validations desk). */
export function CounterCard({ icon, label, value, detail, onClick }: { icon: ReactNode; label: string; value: number; detail?: string; onClick?: () => void }) {
  const body = (
    <>
      <span className="flex items-center gap-2 text-[14.5px] font-medium text-surface-600 dark:text-surface-400">{icon}{label}</span>
      <span className="text-[34px] font-bold leading-[1.1] tracking-[-1px] tabular-nums">{value}</span>
      {detail && <span className="text-[13.5px] text-surface-600 dark:text-surface-400">{detail}</span>}
    </>
  );
  const cls = 'flex flex-col gap-2 rounded-2xl border border-surface-200 bg-white px-5 py-[18px] text-left dark:border-surface-800 dark:bg-surface-900';
  return onClick ? <button type="button" onClick={onClick} className={`${cls} transition hover:border-brand-300 dark:hover:border-brand-500/50`}>{body}</button> : <div className={cls}>{body}</div>;
}

/** The design's form field: label above, 46 px control, hint below. */
export const fieldCls = 'h-[46px] w-full rounded-xl border border-surface-200 bg-white px-3.5 text-[14.5px] outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 disabled:bg-surface-50 disabled:text-surface-600 dark:border-surface-700 dark:bg-surface-900 dark:disabled:bg-surface-800';
export const areaCls = 'w-full rounded-xl border border-surface-200 bg-white px-3.5 py-3 text-[14.5px] outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-surface-700 dark:bg-surface-900';
export function Field({ label, hint, error, children, className = '' }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={twMerge('flex flex-col gap-1.5 text-sm font-semibold', className)}>
      {label}
      {children}
      {error ? <span role="alert" className="text-[13px] font-medium text-red-700 dark:text-red-300">{error}</span>
        : hint ? <span className="text-[13px] font-normal text-surface-600 dark:text-surface-400">{hint}</span> : null}
    </label>
  );
}

// ===================================================================================
// Student dashboard (phase stepper, gauge, trend, checklist, next actions)
// ===================================================================================

export interface Phase { key: string; label: string; state: 'done' | 'current' | 'todo'; onOpen?: () => void }

/**
 * The file's big phases on one line, joined by a rail: done (green check),
 * current (accent dot), upcoming (outlined number). A phase with `onOpen`
 * is a button leading to its screen, so the stepper doubles as a map.
 */
export function PhaseStepper({ phases, label }: { phases: Phase[]; label: string }) {
  const { t } = useI18n();
  return (
    <ol aria-label={label} className="flex w-full list-none">
      {phases.map((p, i) => {
        const prev = phases[i - 1];
        const rail = !prev ? null : prev.state === 'done' && p.state === 'done' ? 'bg-emerald-600'
          : prev.state === 'done' ? 'bg-brand-600' : 'bg-surface-200 dark:bg-surface-700';
        const dot = p.state === 'done' ? (
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-600 text-white"><Check size={16} strokeWidth={3} aria-hidden /></span>
        ) : p.state === 'current' ? (
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-600 ring-[5px] ring-brand-500/15"><span className="h-2.5 w-2.5 rounded-full bg-white" /></span>
        ) : (
          <span className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-surface-300 bg-white text-[13px] font-semibold text-surface-500 dark:border-surface-600 dark:bg-surface-900 dark:text-surface-400">{i + 1}</span>
        );
        const body = (
          <>
            <span className="relative z-10">{dot}</span>
            <span className={`text-[12.5px] leading-tight sm:text-[14px] ${p.state === 'current' ? '' : 'max-sm:sr-only'} ${p.state === 'current' ? 'font-bold text-surface-900 dark:text-surface-50' : p.state === 'done' ? 'font-medium text-surface-700 dark:text-surface-200' : 'font-medium text-surface-500 dark:text-surface-400'}`}>{p.label}</span>
            <span className="sr-only">{p.state === 'done' ? t('Done') : p.state === 'current' ? t('Current step') : t('Upcoming')}</span>
          </>
        );
        return (
          <li key={p.key} aria-current={p.state === 'current' ? 'step' : undefined} className="relative flex min-w-0 flex-1 flex-col items-center">
            {rail && <span aria-hidden className={`absolute right-1/2 top-4 h-[3px] w-full -translate-y-1/2 rounded-full ${rail}`} />}
            {p.onOpen ? (
              <button type="button" onClick={p.onOpen} className="flex min-h-[44px] flex-col items-center gap-2 rounded-xl px-1 pb-1 text-center outline-none transition focus-visible:ring-2 focus-visible:ring-brand-500/40 [&:hover>span:nth-child(2)]:underline">{body}</button>
            ) : <div className="flex flex-col items-center gap-2 px-1 pb-1 text-center">{body}</div>}
          </li>
        );
      })}
    </ol>
  );
}

/** A 270° ring gauge (open at the bottom) with the value and a caption in the middle. */
export function ProgressGauge({ pct, caption, label, size = 168 }: { pct: number | null; caption?: ReactNode; label: string; size?: number }) {
  const gid = useId().replace(/:/g, '');
  const r = 64; const c = 2 * Math.PI * r; const arc = c * 0.75;
  const v = Math.max(0, Math.min(100, pct ?? 0));
  return (
    <div role="img" aria-label={label} className="relative flex-none" style={{ width: size, height: size }}>
      <svg viewBox="0 0 160 160" width={size} height={size} aria-hidden>
        <defs>
          <linearGradient id={gid} x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" style={{ stopColor: 'rgb(var(--accent-500))' }} />
            <stop offset="100%" style={{ stopColor: 'rgb(var(--brand-600))' }} />
          </linearGradient>
        </defs>
        <circle cx="80" cy="80" r={r} fill="none" strokeWidth="13" strokeLinecap="round" strokeDasharray={`${arc} ${c}`} transform="rotate(135 80 80)" className="stroke-surface-100 dark:stroke-surface-800" />
        {v > 0 && <circle cx="80" cy="80" r={r} fill="none" strokeWidth="13" strokeLinecap="round" stroke={`url(#${gid})`} strokeDasharray={`${(arc * v) / 100} ${c}`} transform="rotate(135 80 80)" className="transition-all duration-700" />}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-0.5">
        <span className="text-[34px] font-bold leading-none tracking-[-1px] tabular-nums">{pct === null ? '—' : `${Math.round(v)} %`}</span>
        {caption && <span className="text-[12.5px] text-surface-600 dark:text-surface-400">{caption}</span>}
      </div>
    </div>
  );
}

/**
 * A soft area curve of the progress over time (no axes: the gauge carries the
 * number). Plain SVG; the aria-label carries the reading.
 */
export function TrendArea({ series, ariaLabel }: { series: Array<{ date: string; pct: number }>; ariaLabel: string }) {
  const { formatDate } = useI18n();
  const gid = useId().replace(/:/g, '');
  const W = 400; const H = 110; const T = 8; const B = 92;
  const pts = series.length === 1 ? [{ date: series[0].date, pct: 0 }, series[0]] : series;
  if (pts.length < 2) return null;
  const x = (i: number) => (i / (pts.length - 1)) * W;
  const y = (v: number) => B - (Math.max(0, Math.min(100, v)) / 100) * (B - T);
  // Midpoint-smoothed curve (never overshoots the data, unlike a spline).
  let d = `M0,${y(pts[0].pct).toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const mx = (x(i - 1) + x(i)) / 2;
    d += ` C${mx.toFixed(1)},${y(pts[i - 1].pct).toFixed(1)} ${mx.toFixed(1)},${y(pts[i].pct).toFixed(1)} ${x(i).toFixed(1)},${y(pts[i].pct).toFixed(1)}`;
  }
  return (
    <figure className="flex flex-col gap-1">
      <svg role="img" aria-label={ariaLabel} viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="none" className="block h-[110px]">
        <defs>
          <linearGradient id={`${gid}s`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" style={{ stopColor: 'rgb(var(--accent-500))' }} />
            <stop offset="100%" style={{ stopColor: 'rgb(var(--brand-600))' }} />
          </linearGradient>
          <linearGradient id={`${gid}f`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style={{ stopColor: 'rgb(var(--brand-600))', stopOpacity: 0.35 }} />
            <stop offset="100%" style={{ stopColor: 'rgb(var(--accent-500))', stopOpacity: 0.03 }} />
          </linearGradient>
        </defs>
        <path d={`${d} L${W},${B} L0,${B} Z`} fill={`url(#${gid}f)`} />
        <path d={d} fill="none" stroke={`url(#${gid}s)`} strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
      </svg>
      <figcaption className="flex justify-between text-[12px] text-surface-500 dark:text-surface-400" aria-hidden>
        <span>{formatDate(pts[0].date)}</span><span>{formatDate(pts[pts.length - 1].date)}</span>
      </figcaption>
    </figure>
  );
}

export type CheckState = 'done' | 'waiting' | 'rejected' | 'missing' | 'locked';
const CHECK_ICON: Record<CheckState, ReactNode> = {
  done: <Check size={17} strokeWidth={2.6} className="text-emerald-600 dark:text-emerald-400" aria-hidden />,
  waiting: <Hourglass size={16} strokeWidth={2.2} className="text-amber-600 dark:text-amber-400" aria-hidden />,
  rejected: <X size={17} strokeWidth={2.6} className="text-red-600 dark:text-red-400" aria-hidden />,
  missing: <Circle size={15} strokeWidth={2} className="text-surface-400" aria-hidden />,
  locked: <Lock size={15} strokeWidth={2.2} className="text-amber-500" aria-hidden />,
};
/** One line of a checklist: a state glyph, the label and (screen readers) the state's name. */
export function CheckItem({ state, children, stateLabel }: { state: CheckState; children: ReactNode; stateLabel: string }) {
  return (
    <li className="flex min-w-0 items-center gap-2.5 py-1.5 text-[14.5px]">
      <span className="flex w-5 flex-none justify-center">{CHECK_ICON[state]}</span>
      <span className={`min-w-0 truncate ${state === 'done' ? '' : state === 'missing' || state === 'locked' ? 'text-surface-600 dark:text-surface-400' : ''}`}>{children}</span>
      <span className="sr-only">· {stateLabel}</span>
    </li>
  );
}

/**
 * A "next action" row. `todo` is the highlighted thing to do now (amber, with
 * its button); `met` / `waiting` / `unmet` are conditions with their reason.
 */
export function ActionRow({ state, title, detail, action }: { state: 'todo' | 'met' | 'waiting' | 'unmet'; title: ReactNode; detail?: ReactNode; action?: ReactNode }) {
  const { t } = useI18n();
  if (state === 'todo') {
    return (
      <li className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 dark:border-amber-500/40 dark:bg-amber-500/10">
        <AlertTriangle size={18} className="flex-none text-amber-600 dark:text-amber-400" aria-hidden />
        <span className="flex min-w-[10rem] flex-1 flex-col gap-0.5">
          <span className="text-[14.5px] font-semibold text-amber-900 dark:text-amber-200"><span className="sr-only">{t('To do')}: </span>{title}</span>
          {detail && <span className="text-[13px] text-amber-800/90 dark:text-amber-200/80">{detail}</span>}
        </span>
        {action}
      </li>
    );
  }
  const icon = state === 'met' ? <CheckCircle2 size={19} className="text-emerald-600 dark:text-emerald-400" aria-hidden />
    : state === 'waiting' ? <Clock size={19} className="text-amber-600 dark:text-amber-400" aria-hidden />
      : <XCircle size={19} className="text-red-600 dark:text-red-400" aria-hidden />;
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-2 border-t border-surface-200 px-1 py-3 first:border-t-0 dark:border-surface-800">
      <span className="mt-0.5 flex-none">{icon}</span>
      <span className="flex min-w-[10rem] flex-1 flex-col gap-0.5">
        <span className="text-[14.5px] font-medium"><span className="sr-only">{state === 'met' ? t('Met') : state === 'waiting' ? t('Pending') : t('Not met')}: </span>{title}</span>
        {detail && <span className="text-[13px] text-surface-600 dark:text-surface-400">{detail}</span>}
      </span>
      {action}
    </li>
  );
}
