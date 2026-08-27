import type { ComponentChildren, JSX } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

export function useData<T>(loader: () => Promise<T>, deps: unknown[]): {
  data: T | null;
  error: string;
  loading: boolean;
  reload: () => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const reload = useCallback(() => {
    setLoading(true);
    loaderRef
      .current()
      .then((d) => {
        setData(d);
        setError('');
      })
      .catch((e) => setError(e?.message ?? String(e)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(reload, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, loading, reload };
}

export const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/* ---------- buttons ---------- */

type BtnKind = 'primary' | 'secondary' | 'danger' | 'ghost' | 'success';

const btnStyles: Record<BtnKind, string> = {
  primary: 'bg-indigo-600 text-white hover:bg-indigo-700 border-transparent',
  secondary: 'bg-white text-slate-700 hover:bg-slate-50 border-slate-300',
  danger: 'bg-white text-rose-600 hover:bg-rose-50 border-rose-200',
  ghost: 'bg-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100 border-transparent',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700 border-transparent',
};

export function Btn(
  props: JSX.IntrinsicElements['button'] & { kind?: BtnKind },
): JSX.Element {
  const { kind = 'primary', class: cls = '', ...rest } = props;
  return (
    <button
      {...rest}
      class={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${btnStyles[kind]} ${cls}`}
    />
  );
}

export const iconBtn =
  'text-slate-400 hover:text-indigo-600 transition px-1.5 py-0.5 rounded hover:bg-indigo-50';

/* ---------- layout ---------- */

export function Card(props: {
  title?: ComponentChildren;
  right?: ComponentChildren;
  children: ComponentChildren;
  class?: string;
}) {
  return (
    <section class={`rounded-xl border border-slate-200 bg-white shadow-sm ${props.class ?? ''}`}>
      {(props.title || props.right) && (
        <header class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <h2 class="text-sm font-semibold text-slate-800">{props.title}</h2>
          {props.right && <div class="flex items-center gap-2">{props.right}</div>}
        </header>
      )}
      <div class="p-4">{props.children}</div>
    </section>
  );
}

export function PageHeader(props: { title: string; subtitle?: string; children?: ComponentChildren }) {
  return (
    <div class="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-xl font-bold text-slate-900">{props.title}</h1>
        {props.subtitle && <p class="mt-0.5 text-sm text-slate-500">{props.subtitle}</p>}
      </div>
      {props.children && <div class="flex items-center gap-2">{props.children}</div>}
    </div>
  );
}

export function Modal(props: { title: string; onClose: () => void; children: ComponentChildren; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props.onClose]);
  return (
    <div
      class="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 pt-[8vh]"
      onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}
    >
      <div class={`w-full ${props.wide ? 'max-w-2xl' : 'max-w-lg'} rounded-xl bg-white shadow-2xl`}>
        <header class="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <h3 class="font-semibold text-slate-900">{props.title}</h3>
          <button onClick={props.onClose} class="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Fermer">
            ✕
          </button>
        </header>
        <div class="px-5 py-4">{props.children}</div>
      </div>
    </div>
  );
}

/* ---------- forms ---------- */

const inputCls =
  'w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-800 shadow-inner outline-none transition focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500';

export function Field(props: { label: string; required?: boolean; children: ComponentChildren; hint?: string }) {
  return (
    <label class="block">
      <span class="mb-1 block text-xs font-medium text-slate-600">
        {props.label}
        {props.required && <span class="text-rose-500"> *</span>}
      </span>
      {props.children}
      {props.hint && <span class="mt-1 block text-xs text-slate-400">{props.hint}</span>}
    </label>
  );
}

export function TextInput(props: JSX.IntrinsicElements['input']) {
  return <input {...props} class={`${inputCls} ${props.class ?? ''}`} />;
}

export function SelectInput(props: JSX.IntrinsicElements['select']) {
  const { class: cls = '', children, ...rest } = props;
  return (
    <select {...rest} class={`${inputCls} ${cls}`}>
      {children}
    </select>
  );
}

/* ---------- display ---------- */

const badgeTones: Record<string, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  amber: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  red: 'bg-rose-50 text-rose-700 ring-rose-600/20',
  blue: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  slate: 'bg-slate-100 text-slate-600 ring-slate-500/20',
  violet: 'bg-violet-50 text-violet-700 ring-violet-600/20',
};

export const STATUS_TONE: Record<string, keyof typeof badgeTones> = {
  paid: 'green',
  completed: 'green',
  active: 'green',
  sent: 'blue',
  draft: 'slate',
  pending: 'amber',
  overdue: 'red',
  failed: 'red',
  expired: 'red',
  cancelled: 'red',
  dropped_out: 'red',
  graduated: 'blue',
  inactive: 'slate',
};

export function Badge(props: { value: string; label: string }) {
  const tone = badgeTones[STATUS_TONE[props.value] ?? 'slate'];
  return (
    <span class={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${tone}`}>
      {props.label}
    </span>
  );
}

export function StatCard(props: {
  label: string;
  value: string;
  sub?: string;
  tone?: 'indigo' | 'emerald' | 'rose' | 'amber';
}) {
  const tones = {
    indigo: 'text-indigo-600',
    emerald: 'text-emerald-600',
    rose: 'text-rose-600',
    amber: 'text-amber-600',
  };
  return (
    <div class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div class="text-xs font-medium uppercase tracking-wide text-slate-500">{props.label}</div>
      <div class={`mt-1 truncate text-2xl font-bold tabular-nums ${tones[props.tone ?? 'indigo']}`}>{props.value}</div>
      {props.sub && <div class="mt-0.5 text-xs text-slate-400">{props.sub}</div>}
    </div>
  );
}

export function ErrorBox(props: { message: string }) {
  if (!props.message) return null;
  return (
    <div class="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
      {props.message}
    </div>
  );
}

export function Loading() {
  return <div class="animate-pulse rounded-lg bg-slate-100 p-6 text-sm text-slate-400">Chargement…</div>;
}

export function EmptyRow(props: { colSpan: number; label?: string }) {
  return (
    <tr>
      <td colSpan={props.colSpan} class="px-3 py-8 text-center text-sm text-slate-400">
        {props.label ?? 'Aucune donnée'}
      </td>
    </tr>
  );
}

export const thCls = 'whitespace-nowrap px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500';
export const tdCls = 'px-3 py-2 text-sm text-slate-700';
export const rowHover = 'hover:bg-slate-50 transition';

/* ---------- charts (dependency-free) ---------- */

export function BarChart(props: {
  data: Array<{ label: string; value: number }>;
  color?: string;
  height?: number;
}) {
  const max = Math.max(1, ...props.data.map((d) => d.value));
  if (!props.data.length)
    return <div class="flex h-40 items-center justify-center text-sm text-slate-400">Aucune donnée sur la période</div>;
  const step = Math.max(1, Math.ceil(props.data.length / 12));
  return (
    <div>
      <div class="flex items-end gap-[3px]" style={{ height: `${props.height ?? 160}px` }}>
        {props.data.map((d, i) => (
          <div key={i} class="group relative flex h-full flex-1 items-end">
            <div
              class={`w-full rounded-t ${props.color ?? 'bg-indigo-500'} opacity-80 transition group-hover:opacity-100`}
              style={{ height: `${Math.max(2, (d.value / max) * 100)}%` }}
            />
            <div class="pointer-events-none absolute -top-7 left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded bg-slate-800 px-1.5 py-0.5 text-xs text-white group-hover:block">
              {d.label}: {d.value.toLocaleString('fr-FR')}
            </div>
          </div>
        ))}
      </div>
      <div class="mt-1 flex gap-[3px]">
        {props.data.map((d, i) => (
          <div key={i} class="flex-1 overflow-visible text-center text-[9px] leading-tight text-slate-400">
            {i % step === 0 ? d.label.slice(5) : ''}
          </div>
        ))}
      </div>
    </div>
  );
}

export function HBars(props: {
  items: Array<{ label: string; value: number }>;
  total?: number;
  colorClass?: string;
  fmt?: (v: number) => string;
}) {
  const total = props.total ?? Math.max(1, ...props.items.map((i) => i.value));
  const max = Math.max(1, ...props.items.map((i) => i.value));
  if (!props.items.length) return <div class="py-6 text-center text-sm text-slate-400">—</div>;
  return (
    <div class="space-y-2">
      {props.items.map((it) => (
        <div key={it.label} class="flex items-center gap-2 text-sm">
          <div class="w-32 shrink-0 truncate text-right text-xs text-slate-500" title={it.label}>
            {it.label}
          </div>
          <div class="relative h-4 flex-1 overflow-hidden rounded-full bg-slate-100">
            <div
              class={`h-full rounded-full ${props.colorClass ?? 'bg-indigo-500'}`}
              style={{ width: `${(it.value / max) * 100}%` }}
            />
          </div>
          <div class="w-28 shrink-0 text-right text-xs font-medium tabular-nums text-slate-700">
            {props.fmt ? props.fmt(it.value) : it.value.toLocaleString('fr-FR')}
            {props.total != null && total > 0 && (
              <span class="ml-1 text-[10px] text-slate-400">{Math.round((it.value / total) * 100)}%</span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
