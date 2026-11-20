import { useEffect, useMemo, useState, FormEvent } from 'react';
import { CalendarDays, Plus, Loader2, ChevronLeft, ChevronRight, X, Trash2, CheckCircle2, Star } from 'lucide-react';
import {
  apiListCalendarEvents, apiCreateCalendarEvent, apiUpdateCalendarEvent, apiDeleteCalendarEvent,
  apiListAcademicYears, apiCreateAcademicYear, apiUpdateAcademicYear, apiDeleteAcademicYear,
  CalendarEvent, CalendarEventInput, CalendarEventType, AcademicYear, AcademicYearInput,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useAuth } from '../auth';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { Overlay } from '../components/ui/Modal';
import { PageTabs } from '../components/ui/Tabs';

export const TYPE_META: Record<CalendarEventType, { label: TranslationKey; chip: string; dot: string }> = {
  holiday: { label: msg('Public holiday'), chip: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300', dot: 'bg-red-500' },
  exam: { label: msg('Exam / DS period'), chip: 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300', dot: 'bg-violet-500' },
  break: { label: msg('Break / vacation'), chip: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300', dot: 'bg-amber-500' },
  event: { label: msg('Event'), chip: 'bg-navy-100 text-navy-700 dark:bg-navy-400/15 dark:text-navy-300', dot: 'bg-navy-500' },
};
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
/** Sunday 7 January 2024 … Saturday 13: the weekday headers, Sunday-first like the grid. */
const WEEK = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 7 + i));

export function CalendarPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  // Managing academic years is Admin/Manager work (writes are @Roles-gated
  // server-side); a Teacher/Student/Parent only ever reads the calendar.
  const isStaff = user?.role === 'Admin' || user?.role === 'Manager';
  const [tab, setTab] = useState<'calendar' | 'years'>('calendar');
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Academic calendar')}</h1>
        <p className="mt-1 text-surface-500">{isStaff ? t('Holidays, exams, breaks and events — plus your academic years.') : t('Holidays, exams, breaks and events.')}</p>
      </div>
      {isStaff ? (
        <>
          <PageTabs
            label={t('Calendar sections')}
            value={tab}
            onChange={setTab}
            tabs={[
              { key: 'calendar' as const, label: t('Calendar'), icon: <CalendarDays size={16} /> },
              { key: 'years' as const, label: t('Academic years'), icon: <Star size={16} /> },
            ]}
          >
            {tab === 'calendar' ? <CalendarTab /> : <YearsTab />}
          </PageTabs>
        </>
      ) : (
        <CalendarTab />
      )}
    </div>
  );
}

/* ============================= Calendar tab ============================= */

function CalendarTab() {
  const { t, formatDate } = useI18n();
  const now = new Date();
  // Events are scoped to the header's selected year; new events are created in it.
  const { academicYearId } = useAcademicYear();
  const [cursor, setCursor] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [filterType, setFilterType] = useState<'' | CalendarEventType>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ event: CalendarEvent | null; date?: string } | null>(null);

  const daysInMonth = new Date(cursor.y, cursor.m + 1, 0).getDate();
  const firstDay = new Date(cursor.y, cursor.m, 1).getDay(); // 0=Sun

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const from = iso(cursor.y, cursor.m, 1);
      const to = iso(cursor.y, cursor.m, daysInMonth);
      setEvents(await apiListCalendarEvents({ from, to, type: filterType || undefined }, academicYearId));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, [cursor.y, cursor.m, filterType, academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const e of events) {
      // A period (feedback #504) shows on every day it covers, not just its first.
      const last = e.endDate && e.endDate > e.date ? e.endDate : e.date;
      for (let d = new Date(`${e.date}T00:00:00`); iso(d.getFullYear(), d.getMonth(), d.getDate()) <= last; d.setDate(d.getDate() + 1)) {
        const key = iso(d.getFullYear(), d.getMonth(), d.getDate());
        map.set(key, [...(map.get(key) ?? []), e]);
      }
    }
    return map;
  }, [events]);

  const cells: Array<{ day: number; date: string } | null> = [];
  for (let i = 0; i < firstDay; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d, date: iso(cursor.y, cursor.m, d) });

  function move(delta: number) {
    setCursor((c) => {
      const m = c.m + delta;
      return { y: c.y + Math.floor(m / 12), m: ((m % 12) + 12) % 12 };
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => move(-1)}><ChevronLeft size={16} /></button>
          <span className="min-w-[160px] text-center text-lg font-semibold capitalize">{formatDate(new Date(cursor.y, cursor.m, 1), { month: 'long', year: 'numeric' })}</span>
          <button className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => move(1)}><ChevronRight size={16} /></button>
          <button className="ml-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800" onClick={() => setCursor({ y: now.getFullYear(), m: now.getMonth() })}>{t('Today')}</button>
        </div>
        <div className="flex items-center gap-2">
          <select className="field h-9 py-0" value={filterType} onChange={(e) => setFilterType(e.target.value as '' | CalendarEventType)}>
            <option value="">{t('All types')}</option>
            {Object.entries(TYPE_META).map(([k, v]) => (<option key={k} value={k}>{t(v.label)}</option>))}
          </select>
          <button className="btn-primary" onClick={() => setEditing({ event: null, date: iso(cursor.y, cursor.m, Math.min(now.getDate(), daysInMonth)) })}>
            <Plus size={16} className="mr-1.5" /> {t('Add event')}
          </button>
        </div>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {/* A month grid cannot usefully reflow: seven columns IS the week. At
          320px each cell was ~34px wide, far too narrow for the day number plus
          its event chips, so the grid keeps a sensible minimum and the card
          scrolls horizontally instead of crushing the cells. */}
      <div className="card overflow-x-auto p-0">
        <div className="min-w-[640px]">
        <div className="grid grid-cols-7 border-b border-surface-200 bg-surface-50 text-center text-xs font-medium text-surface-500 dark:border-surface-800 dark:bg-surface-900">
          {WEEK.map((d) => (<div key={d.getDay()} className="py-2">{formatDate(d, { weekday: 'short' })}</div>))}
        </div>
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : (
          <div className="grid grid-cols-7">
            {cells.map((cell, i) => (
              <div key={i} className={'min-h-[92px] border-b border-r border-surface-100 p-1.5 dark:border-surface-800/60 ' + (cell ? 'cursor-pointer hover:bg-surface-50 dark:hover:bg-surface-800/40' : 'bg-surface-50/50 dark:bg-surface-900/40')}
                onClick={() => cell && setEditing({ event: null, date: cell.date })}>
                {cell && (
                  <>
                    <div className="mb-1 text-right text-xs text-surface-400">{cell.day}</div>
                    <div className="space-y-1">
                      {(byDay.get(cell.date) ?? []).slice(0, 3).map((e) => (
                        <button key={e.id} className={`block w-full truncate rounded px-1.5 py-0.5 text-left text-[11px] font-medium ${TYPE_META[e.type].chip}`}
                          onClick={(ev) => { ev.stopPropagation(); setEditing({ event: e }); }} title={`${e.title}${e.startTime ? ` · ${e.startTime}` : ''}`}>
                          {e.startTime ? `${e.startTime} ` : ''}{e.title}
                        </button>
                      ))}
                      {(byDay.get(cell.date)?.length ?? 0) > 3 && <span className="block px-1.5 text-[10px] text-surface-400">{t('+{count} more', { count: byDay.get(cell.date)!.length - 3 })}</span>}
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
        </div>
      </div>

      <div className="flex flex-wrap gap-3 text-xs text-surface-500">
        {Object.entries(TYPE_META).map(([k, v]) => (<span key={k} className="inline-flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-full ${v.dot}`} />{t(v.label)}</span>))}
      </div>

      {editing && <EventModal event={editing.event} defaultDate={editing.date} academicYearId={academicYearId} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />}
    </div>
  );
}

export function EventModal({ event, defaultDate, academicYearId, onClose, onSaved }: { event: CalendarEvent | null; defaultDate?: string; academicYearId?: string; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { t } = useI18n();
  const [form, setForm] = useState<CalendarEventInput>({
    title: event?.title ?? '',
    date: event?.date ?? defaultDate ?? '',
    endDate: event?.endDate ?? '',
    type: event?.type ?? 'event',
    description: event?.description ?? '',
    startTime: event?.startTime ?? '',
    endTime: event?.endTime ?? '',
    color: event?.color ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof CalendarEventInput>(k: K, v: CalendarEventInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (form.endDate && form.endDate < form.date) { setError(t('The end date cannot be before the start date.')); return; }
    setSaving(true);
    setError(null);
    try {
      const payload: CalendarEventInput = {
        title: form.title.trim(),
        date: form.date,
        endDate: form.endDate && form.endDate !== form.date ? form.endDate : null,
        type: form.type,
        description: (form.description ?? '').toString().trim() || null,
        startTime: (form.startTime ?? '').toString().trim() || null,
        endTime: (form.endTime ?? '').toString().trim() || null,
        color: (form.color ?? '').toString().trim() || null,
      };
      if (event) await apiUpdateCalendarEvent(event.id, payload);
      else await apiCreateCalendarEvent({
        title: payload.title, date: payload.date, endDate: payload.endDate ?? undefined, type: payload.type,
        description: payload.description ?? undefined, startTime: payload.startTime ?? undefined, endTime: payload.endTime ?? undefined, color: payload.color ?? undefined, academicYearId,
      });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function onDelete() {
    if (!event) return;
    setDeleting(true);
    try {
      await apiDeleteCalendarEvent(event.id);
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
      setDeleting(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{event ? t('Edit event') : t('Add event')}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Title')}</label>
            <input className="field" value={form.title} onChange={(e) => set('title', e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Date')}</label>
            <input className="field" type="date" value={form.date} onChange={(e) => set('date', e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('End date')} <span className="text-surface-400">{t('(for a period, optional)')}</span></label>
            <input className="field" type="date" value={form.endDate ?? ''} min={form.date || undefined} onChange={(e) => set('endDate', e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Type')}</label>
            <select className="field" value={form.type} onChange={(e) => set('type', e.target.value as CalendarEventType)}>
              {Object.entries(TYPE_META).map(([k, v]) => (<option key={k} value={k}>{t(v.label)}</option>))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Start time')} <span className="text-surface-400">{t('(optional)')}</span></label>
            <input className="field" type="time" value={form.startTime ?? ''} onChange={(e) => set('startTime', e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('End time')} <span className="text-surface-400">{t('(optional)')}</span></label>
            <input className="field" type="time" value={form.endTime ?? ''} onChange={(e) => set('endTime', e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Description')} <span className="text-surface-400">{t('(optional)')}</span></label>
            <input className="field" value={form.description ?? ''} onChange={(e) => set('description', e.target.value)} />
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex items-center justify-between pt-2">
          {event ? (
            <button type="button" className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-40 dark:hover:bg-red-500/10" onClick={onDelete} disabled={deleting || saving}>
              {deleting ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />} {t('Delete')}
            </button>
          ) : <span />}
          <div className="flex gap-2">
            <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
            <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{saving ? t('Saving…') : event ? t('Save') : t('Add event')}</button>
          </div>
        </div>
      </form>
    </Overlay>
  );
}


/* =========================== Academic years =========================== */

function YearsTab() {
  const { t, rich, formatDate } = useI18n();
  const { refresh, years: contextYears } = useAcademicYear();
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ year: AcademicYear | null } | null>(null);
  const [deleting, setDeleting] = useState<AcademicYear | null>(null);
  const knownYears = useMemo(
    () => Array.from(new Map([...years, ...contextYears].map((y) => [y.id, y])).values()),
    [years, contextYears],
  );

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setYears(await apiListAcademicYears());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, []);

  // When the global context's years change (e.g., after refresh() is called),
  // update the local state so the table reflects the latest active status.
  useEffect(() => {
    setYears(contextYears);
  }, [contextYears]);

  // After any change, refresh the header selector too so a new/renamed/removed
  // year (and the single-active flip) shows in the global dropdown immediately.
  async function reloadAll() {
    await reload();
    refresh();
  }

  async function setActive(y: AcademicYear) {
    try {
      await apiUpdateAcademicYear(y.id, { isActive: true });
      await reloadAll();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteAcademicYear(deleting.id);
      setDeleting(null);
      await reloadAll();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-brand-200 bg-brand-50/70 p-4 dark:border-brand-500/30 dark:bg-brand-500/5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold text-surface-800 dark:text-surface-100">{t('Academic year settings')}</p>
            <p className="text-sm text-surface-600 dark:text-surface-300">{t('Choose the active academic year used across planning, exams and events. Only one year can be active at a time.')}</p>
          </div>
          <button className="btn-primary" onClick={() => setEditing({ year: null })}><Plus size={16} className="mr-1.5" /> {t('Add year')}</button>
        </div>
      </div>
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : years.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center"><Star size={26} className="text-surface-400" /><p className="text-sm text-surface-500">{t('No academic years yet.')}</p></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Year')}</th>
                  <th className="px-4 py-3 font-medium">{t('Period')}</th>
                  <th className="px-4 py-3 font-medium">{t('year::Active')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {years.map((y) => (
                  <tr key={y.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="px-4 py-3 font-medium">{y.name}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{formatDate(y.startDate)} → {formatDate(y.endDate)}</td>
                    <td className="px-4 py-3">
                      {y.isActive ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"><CheckCircle2 size={12} /> {t('year::Active')}</span>
                      ) : (
                        <button className="rounded-md px-2 py-0.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10" onClick={() => setActive(y)}>{t('Set active')}</button>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800" onClick={() => setEditing({ year: y })}>{t('Edit')}</button>
                        <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" title={t('Delete')} onClick={() => setDeleting(y)}><Trash2 size={15} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {editing && <YearModal year={editing.year} years={knownYears} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reloadAll(); }} />}
      {deleting && (
        <Overlay onClose={() => setDeleting(null)}>
          <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
            <h2 className="text-lg font-semibold">{t('Delete academic year?')}</h2>
            <p className="text-sm text-surface-600 dark:text-surface-300">{rich('This removes <b>{name}</b> from the selector. Records already tagged to it are kept.', { b: (c) => <span className="font-medium">{c}</span>, name: deleting.name })}</p>
            <div className="flex justify-end gap-2 pt-2">
              <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setDeleting(null)}>{t('Cancel')}</button>
              <button className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700" onClick={onDeleteConfirmed}><Trash2 size={16} className="mr-1.5" /> {t('Delete')}</button>
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
}

function academicYearNameOptions(years: AcademicYear[], editingYear: AcademicYear | null): string[] {
  const existingNames = new Set(years.filter((y) => y.id !== editingYear?.id).map((y) => y.name));
  const options: string[] = [];
  for (let startYear = new Date().getFullYear(); options.length < 10; startYear++) {
    const name = `${startYear}-${startYear + 1}`;
    if (!existingNames.has(name)) options.push(name);
  }
  if (editingYear && !options.includes(editingYear.name)) options.unshift(editingYear.name);
  return options;
}

function YearModal({ year, years, onClose, onSaved }: { year: AcademicYear | null; years: AcademicYear[]; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { t } = useI18n();
  const yearNames = academicYearNameOptions(years, year);
  const [form, setForm] = useState<AcademicYearInput>({
    name: year?.name ?? '',
    startDate: year?.startDate ?? '',
    endDate: year?.endDate ?? '',
    isActive: year?.isActive ?? false,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof AcademicYearInput>(k: K, v: AcademicYearInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (!(form.startDate < form.endDate)) throw new Error(t('The start date must be before the end date.'));
      const payload: AcademicYearInput = { name: form.name.trim(), startDate: form.startDate, endDate: form.endDate, isActive: form.isActive };
      if (year) await apiUpdateAcademicYear(year.id, payload);
      else await apiCreateAcademicYear(payload);
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{year ? t('Edit academic year') : t('Add academic year')}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <div className="space-y-4">
          <div>
            <label htmlFor="academic-year-name" className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Name')}</label>
            <select id="academic-year-name" className="field" value={form.name} onChange={(e) => set('name', e.target.value)} required>
              <option value="" disabled>{t('Select academic year…')}</option>
              {yearNames.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Start date')}</label>
              <input className="field" type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} required />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('End date')}</label>
              <input className="field" type="date" value={form.endDate} onChange={(e) => set('endDate', e.target.value)} required />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium text-surface-700 dark:text-surface-300">
            <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={form.isActive ?? false} onChange={(e) => set('isActive', e.target.checked)} />
            {t('Set as the active year (deactivates the others)')}
          </label>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{saving ? t('Saving…') : year ? t('Save changes') : t('Add year')}</button>
        </div>
      </form>
    </Overlay>
  );
}
