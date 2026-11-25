import { useNavigate } from 'react-router-dom';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Briefcase, Download, Loader2, Plus, RotateCcw, Search, X } from 'lucide-react';
import {
  apiInternshipAttention,
  apiInternshipStats,
  apiListInternshipTypes,
  apiListInternships,
  apiSetInternshipArchived,
  apiListTeachers,
  apiSweepInternships,
  apiTransitionInternship,
  INTERNSHIP_STATUSES,
  Internship,
  InternshipAttention,
  InternshipAttentionFlag,
  InternshipStats,
  InternshipStatus,
  InternshipType,
  Teacher,
} from '../../api';
import { Badge } from '../ui/Badge';
import { EmptyState } from '../ui/States';
import { Pager, usePaged } from '../ui/Pager';
import { useAcademicYear } from '../../academic-year';
import { useToast } from '../../toast';
import { msg, useI18n, type TranslationKey } from '../../i18n';
import { InternshipModal, studentLabel } from './Modals';
import {
  FLAG_LABEL,
  FLAG_TONE,
  STATUS_TONE,
  explainInternshipError,
  statusText,
} from './labels';
import { spacePath } from './spaces';

/**
 * Staff view (Admin / Manager): every internship of the school, what needs a
 * decision, and the tools to run them — search, filters, sorting, bulk actions,
 * export. A row opens the internship sheet (InternshipDetail).
 */

type Sort = { key: 'student' | 'company' | 'start' | 'status'; dir: 'asc' | 'desc' };

/** Nature of a stage (set on its type): obligatoire, optionnel or PFE. */
const NATURE_LABEL: Record<'mandatory' | 'optional' | 'pfe', TranslationKey> = {
  mandatory: msg('Mandatory'), optional: msg('Optional'), pfe: msg('PFE'),
};
type Nature = keyof typeof NATURE_LABEL;

/** Quick views: groups of statuses a person actually thinks in. */
const VIEWS: Array<{ key: string; label: TranslationKey; statuses: InternshipStatus[] | null }> = [
  { key: 'all', label: msg('All'), statuses: null },
  { key: 'pipeline', label: msg('To handle'), statuses: ['submitted', 'under_review'] },
  { key: 'upcoming', label: msg('Upcoming'), statuses: ['approved', 'agreement_pending', 'ready', 'planned'] },
  { key: 'running', label: msg('Running'), statuses: ['in-progress', 'suspended'] },
  { key: 'finished', label: msg('Finished'), statuses: ['completed', 'evaluated', 'closed'] },
  { key: 'stopped', label: msg('Stopped'), statuses: ['rejected', 'cancelled', 'withdrawn', 'draft', 'returned'] },
];

/** Distinct (id, name) pairs, named ones only, sorted by name. */
function distinctOptions(pairs: Array<[string | null, string | null]>): Array<{ id: string; name: string }> {
  const out = new Map<string, string>();
  for (const [id, name] of pairs) if (id && name) out.set(id, name);
  return [...out].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

export function StaffManager() {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();

  const [rows, setRows] = useState<Internship[]>([]);
  const [stats, setStats] = useState<InternshipStats | null>(null);
  const [attention, setAttention] = useState<InternshipAttention | null>(null);
  const [types, setTypes] = useState<InternshipType[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [q, setQ] = useState('');
  const [view, setView] = useState('all');
  const [status, setStatus] = useState<InternshipStatus | ''>('');
  const [typeId, setTypeId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [nature, setNature] = useState<Nature | ''>('');
  const [programId, setProgramId] = useState('');
  const [classId, setClassId] = useState('');
  const [flag, setFlag] = useState<InternshipAttentionFlag | ''>('');
  const [sort, setSort] = useState<Sort>({ key: 'start', dir: 'desc' });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // The file opens as a page of its own; Back returns here.
  const navigate = useNavigate();
  const setOpen = (id: string) => navigate(spacePath('validations', 'files', id));
  const [creating, setCreating] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  // Archived files leave the working list; this switch shows them, and only them (feedback #509).
  const [showArchived, setShowArchived] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      // The platform has no scheduler: opening this screen is what promotes ready stages, starts due ones and sends reminders.
      await apiSweepInternships().catch(() => undefined);
      // "Needs attention" is Admin/Manager only: for another unscoped role the list and counters still load.
      const [list, s, a] = await Promise.all([apiListInternships(), apiInternshipStats(), apiInternshipAttention().catch(() => null)]);
      setRows(list);
      setStats(s);
      setAttention(a);
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    apiListInternshipTypes(false).then(setTypes).catch(() => undefined);
    apiListTeachers({ academicYearId }).then(setTeachers).catch(() => undefined);
  }, [academicYearId]);

  const flagsById = useMemo(() => new Map((attention?.items ?? []).map((it) => [it.internshipId, it.flags])), [attention]);
  const viewStatuses = VIEWS.find((v) => v.key === view)?.statuses ?? null;
  const natureByType = useMemo(() => new Map(types.map((ty) => [ty.id, ty.nature ?? (ty.pfeWorkflow ? 'pfe' : 'mandatory')] as const)), [types]);
  // Filière and class options come from the internships themselves: only values that can match something.
  const programOptions = useMemo(() => distinctOptions(rows.map((r) => [r.programId, r.programName])), [rows]);
  const classOptions = useMemo(() => distinctOptions(rows.map((r) => [r.classId, r.className])), [rows]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (!!r.archivedAt !== showArchived) return false;
      if (viewStatuses && !viewStatuses.includes(r.status)) return false;
      if (status && r.status !== status) return false;
      if (typeId && r.typeId !== typeId) return false;
      if (teacherId && r.supervisorTeacherId !== teacherId) return false;
      if (nature && (r.typeId ? natureByType.get(r.typeId) : undefined) !== nature) return false;
      if (programId && r.programId !== programId) return false;
      if (classId && r.classId !== classId) return false;
      if (flag && !(flagsById.get(r.id) ?? []).includes(flag)) return false;
      if (needle) {
        const hay = `${r.studentName ?? ''} ${r.company} ${r.subject} ${r.typeLabel ?? ''} ${r.supervisorTeacherName ?? ''} ${r.professionalSupervisorName ?? ''} ${r.programName ?? ''} ${r.className ?? ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    const dir = sort.dir === 'asc' ? 1 : -1;
    const order = (s: InternshipStatus) => INTERNSHIP_STATUSES.indexOf(s);
    return [...list].sort((a, b) => {
      switch (sort.key) {
        case 'student': return dir * (a.studentName ?? '').localeCompare(b.studentName ?? '');
        case 'company': return dir * a.company.localeCompare(b.company);
        case 'status': return dir * (order(a.status) - order(b.status));
        default: return dir * a.startDate.localeCompare(b.startDate);
      }
    });
  }, [rows, showArchived, viewStatuses, status, typeId, teacherId, nature, programId, classId, natureByType, flag, q, sort, flagsById]);
  const archivedCount = useMemo(() => rows.filter((r) => r.archivedAt).length, [rows]);

  const paged = usePaged(filtered, 20);
  const pickedRows = filtered.filter((r) => picked.has(r.id));
  const activeFilters = [status, typeId, teacherId, nature, programId, classId, flag, q.trim()].filter(Boolean).length + (view !== 'all' ? 1 : 0);
  function resetFilters() {
    setQ(''); setView('all'); setStatus(''); setTypeId(''); setTeacherId(''); setNature(''); setProgramId(''); setClassId(''); setFlag('');
  }

  function toggleSort(key: Sort['key']) {
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));
  }
  const SortIcon = ({ k }: { k: Sort['key'] }) => (sort.key === k ? (sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : null);

  /** One bulk move; each stage is judged on its own, so one refusal never blocks the others. */
  async function bulk(target: InternshipStatus) {
    const eligible = pickedRows.filter((r) => r.nextStatuses.includes(target));
    if (eligible.length === 0) return toast(t('None of the selected internships can make this move.'), 'info');
    setBulkBusy(true);
    let ok = 0;
    const failed: string[] = [];
    for (const r of eligible) {
      try { await apiTransitionInternship(r.id, { status: target }); ok += 1; } catch { failed.push(studentLabel(r)); }
    }
    setBulkBusy(false);
    setPicked(new Set());
    toast(failed.length ? t('{ok} updated, {failed} not updated: {names}', { ok, failed: failed.length, names: failed.slice(0, 3).join(', ') }) : t('{ok} internship(s) updated', { ok }), failed.length ? 'info' : 'success');
    await load();
  }

  /** Archive (or restore) every selected file, whatever its status; one failure never blocks the others. */
  async function bulkArchive(archived: boolean) {
    setBulkBusy(true);
    let ok = 0;
    const failed: string[] = [];
    for (const r of pickedRows) {
      try { await apiSetInternshipArchived(r.id, archived); ok += 1; } catch { failed.push(studentLabel(r)); }
    }
    setBulkBusy(false);
    setPicked(new Set());
    toast(failed.length
      ? t('{ok} updated, {failed} not updated: {names}', { ok, failed: failed.length, names: failed.slice(0, 3).join(', ') })
      : archived ? t('{ok} file(s) archived', { ok }) : t('{ok} file(s) restored', { ok }), failed.length ? 'info' : 'success');
    await load();
  }

  function exportCsv() {
    const source = pickedRows.length ? pickedRows : filtered;
    const head = [t('Student'), t('Company'), t('Subject'), t('Internship type'), t('Status'), t('Start date'), t('End date'), t('Academic supervisor'), t('Company supervisor'), t('Compensation'), t('Grade (/20)')];
    const cell = (v: unknown) => {
      let text = String(v ?? '');
      // A spreadsheet runs a cell that starts with = + - @ as a formula: defuse it.
      if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    const lines = [head, ...source.map((r) => [
      r.studentName ?? '', r.company, r.subject, r.typeLabel ?? '', statusText(t, r.status), r.startDate, r.endDate,
      r.supervisorTeacherName ?? '', r.professionalSupervisorName ?? '', r.compensation ?? '', r.evaluationGrade ?? '',
    ])];
    // ";" and a BOM: what French Excel opens correctly.
    const csv = '﻿' + lines.map((l) => l.map(cell).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `stages-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  const counters = stats ? [
    { label: t('To handle'), value: stats.pipeline, view: 'pipeline' },
    // « Validated » counted only PASSED stages, so a school with files in progress read 0 (QA L7): each counter says what it counts.
    { label: t('In progress'), value: (stats.byStatusAll?.['in-progress'] ?? 0) + (stats.byStatusAll?.suspended ?? 0), view: 'running' },
    { label: t('Evaluated and validated'), value: stats.validated, view: 'finished' },
  ] : [];

  const ATTENTION_ORDER: InternshipAttentionFlag[] = ['pending_review', 'start_overdue', 'end_overdue', 'missing_requirements', 'report_missing', 'logbook_to_review', 'supervisor_missing', 'starting_soon', 'ending_soon'];
  const allSelected = paged.rows.length > 0 && paged.rows.every((r) => picked.has(r.id));
  const input = 'h-11 w-full rounded-xl border border-surface-200 bg-white px-3 text-sm outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-surface-700 dark:bg-surface-800';
  const th = 'px-3 py-3 font-medium';

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight">{t('Internship follow-up')}</h2>
          <p className="text-sm text-surface-500">{t('Every internship of the school, what needs a decision, and what is late.')}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={exportCsv} disabled={filtered.length === 0} className="inline-flex items-center gap-2 rounded-lg border border-surface-200 px-3 py-2 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800" title={t('Download the list as a CSV (opens in Excel)')}>
            <Download size={16} /> {pickedRows.length ? t('Export selection') : t('Export')}
          </button>
          <button type="button" onClick={() => setCreating(true)} className="btn-primary inline-flex items-center gap-2"><Plus size={16} /> {t('New internship')}</button>
        </div>
      </div>

      {/* what needs attention — each chip filters the table */}
      {attention && ATTENTION_ORDER.some((f) => attention.counts[f] > 0) && (
        <section aria-label={t('Needs attention')} className="flex flex-wrap gap-2">
          {ATTENTION_ORDER.filter((f) => attention.counts[f] > 0).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={flag === f}
              onClick={() => { setFlag(flag === f ? '' : f); setView('all'); }}
              className={'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm transition ' + (flag === f ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-surface-200 hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800')}
            >
              <Badge tone={FLAG_TONE[f]}>{attention.counts[f]}</Badge>
              {t(FLAG_LABEL[f])}
            </button>
          ))}
        </section>
      )}

      {stats && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {counters.map((c) => (
            <button key={c.label} type="button" onClick={() => { setView(c.view); setFlag(''); }} className="rounded-xl border border-surface-200 bg-white p-4 text-left transition hover:border-brand-300 dark:border-surface-800 dark:bg-surface-900">
              <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{c.label}</p>
              <p className="text-2xl font-bold tabular-nums">{c.value}</p>
            </button>
          ))}
        </div>
      )}

      <section aria-label={t('Search')} className="flex flex-col gap-3 rounded-2xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
        <div className="relative">
          <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-brand-600 dark:text-brand-300" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search a student, company, subject, programme or class…')} aria-label={t('Search')}
            className="h-12 w-full rounded-xl border border-surface-200 bg-surface-50 pl-11 pr-11 text-[15px] outline-none transition placeholder:text-surface-400 focus:border-brand-500 focus:bg-white focus:ring-2 focus:ring-brand-500/20 dark:border-surface-700 dark:bg-surface-800 dark:focus:bg-surface-900" />
          {q && (
            <button type="button" onClick={() => setQ('')} aria-label={t('Clear search')} className="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-surface-500 hover:bg-surface-200/70 dark:hover:bg-surface-700"><X size={16} /></button>
          )}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <select value={programId} onChange={(e) => setProgramId(e.target.value)} className={input} aria-label={t('Program')}>
            <option value="">{t('All programmes')}</option>
            {programOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
          <select value={classId} onChange={(e) => setClassId(e.target.value)} className={input} aria-label={t('Class')}>
            <option value="">{t('All classes')}</option>
            {classOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
          <select value={nature} onChange={(e) => setNature(e.target.value as Nature | '')} className={input} aria-label={t('Nature')}>
            <option value="">{t('All natures')}</option>
            {(Object.keys(NATURE_LABEL) as Nature[]).map((n) => <option key={n} value={n}>{t(NATURE_LABEL[n])}</option>)}
          </select>
          <select value={typeId} onChange={(e) => setTypeId(e.target.value)} className={input} aria-label={t('Internship type')}>
            <option value="">{t('All types')}</option>
            {types.map((ty) => <option key={ty.id} value={ty.id}>{ty.label}</option>)}
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value as InternshipStatus | '')} className={input} aria-label={t('Status')}>
            <option value="">{t('All statuses')}</option>
            {INTERNSHIP_STATUSES.map((s) => <option key={s} value={s}>{statusText(t, s)}</option>)}
          </select>
          <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} className={input} aria-label={t('Academic supervisor')}>
            <option value="">{t('All supervisors')}</option>
            {teachers.map((tc) => <option key={tc.id} value={String(tc.id)}>{tc.name}</option>)}
          </select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-surface-600 dark:text-surface-400">
          <span role="status">{t('Showing {shown} of {total}', { shown: filtered.length, total: showArchived ? archivedCount : rows.length - archivedCount })}</span>
          {activeFilters > 0 && (
            <button type="button" onClick={resetFilters} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-semibold text-brand-700 hover:bg-brand-500/10 dark:text-brand-300"><RotateCcw size={14} /> {t('Reset filters')}</button>
          )}
        </div>
      </section>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('Views')}>
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            role="tab"
            aria-selected={view === v.key}
            onClick={() => setView(v.key)}
            className={'rounded-full px-3 py-1 text-xs font-semibold transition ' + (view === v.key ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300')}
          >
            {t(v.label)}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={showArchived}
          onClick={() => { setShowArchived((v) => !v); setPicked(new Set()); }}
          className={'ml-auto inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition ' + (showArchived ? 'bg-surface-700 text-white dark:bg-surface-200 dark:text-surface-900' : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300')}
        >
          <Archive size={13} aria-hidden /> {showArchived ? t('Back to current files') : t('Archived ({count})', { count: archivedCount })}
        </button>
      </div>

      {pickedRows.length > 0 && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm dark:border-brand-500/30 dark:bg-brand-500/10">
          <span className="font-medium">{t('{count} selected', { count: pickedRows.length })}</span>
          {!showArchived && <button type="button" disabled={bulkBusy} onClick={() => void bulk('under_review')} className="rounded-lg border border-surface-300 bg-white px-2.5 py-1 text-xs font-semibold hover:bg-surface-50 dark:border-surface-700 dark:bg-surface-800">{t('Start review')}</button>}
          {!showArchived && <button type="button" disabled={bulkBusy} onClick={() => void bulk('approved')} className="rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-700">{bulkBusy ? <Loader2 size={12} className="animate-spin" /> : t('Approve')}</button>}
          <button type="button" disabled={bulkBusy} onClick={() => void bulkArchive(!showArchived)} className="inline-flex items-center gap-1 rounded-lg border border-surface-300 bg-white px-2.5 py-1 text-xs font-semibold hover:bg-surface-50 dark:border-surface-700 dark:bg-surface-800">
            {showArchived ? <ArchiveRestore size={12} aria-hidden /> : <Archive size={12} aria-hidden />} {showArchived ? t('Restore') : t('Archive')}
          </button>
          <button type="button" onClick={() => setPicked(new Set())} className="ml-auto text-xs text-surface-500 hover:underline">{t('Clear selection')}</button>
        </div>
      )}

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {loading ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : filtered.length === 0 ? (
          <EmptyState icon={<Briefcase size={26} />} title={rows.length === 0 ? t('No internships yet') : showArchived && archivedCount === 0 ? t('No archived file') : t('No internship matches these filters')} action={rows.length === 0 ? <button type="button" onClick={() => setCreating(true)} className="btn-primary">{t('New internship')}</button> : undefined} />
        ) : (
          <>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="w-8 px-3 py-3"><input type="checkbox" aria-label={t('Select all on this page')} checked={allSelected} onChange={(e) => setPicked((p) => { const n = new Set(p); paged.rows.forEach((r) => (e.target.checked ? n.add(r.id) : n.delete(r.id))); return n; })} /></th>
                  <th className={th}><button type="button" onClick={() => toggleSort('student')} className="inline-flex items-center gap-1 uppercase">{t('Student')} <SortIcon k="student" /></button></th>
                  <th className={th}><button type="button" onClick={() => toggleSort('company')} className="inline-flex items-center gap-1 uppercase">{t('Company / Subject')} <SortIcon k="company" /></button></th>
                  <th className={th}>{t('internship::Supervisor')}</th>
                  <th className={th}><button type="button" onClick={() => toggleSort('start')} className="inline-flex items-center gap-1 uppercase">{t('Period')} <SortIcon k="start" /></button></th>
                  <th className={th}><button type="button" onClick={() => toggleSort('status')} className="inline-flex items-center gap-1 uppercase">{t('Status')} <SortIcon k="status" /></button></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {paged.rows.map((r) => {
                  const flags = flagsById.get(r.id) ?? [];
                  return (
                    <tr key={r.id} className="cursor-pointer hover:bg-surface-50 dark:hover:bg-surface-800/40" onClick={() => setOpen(r.id)}>
                      <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" aria-label={t('Select {name}', { name: studentLabel(r) })} checked={picked.has(r.id)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} />
                      </td>
                      <td className="px-3 py-3 font-medium">
                        <button type="button" onClick={(e) => { e.stopPropagation(); setOpen(r.id); }} className="text-left hover:underline">{studentLabel(r)}</button>
                      </td>
                      <td className="px-3 py-3">
                        <p className="font-medium">{r.company}</p>
                        <p className="text-xs text-surface-500">{r.subject}</p>
                        {r.typeLabel && <Badge tone="neutral" className="mt-1">{r.typeLabel}</Badge>}
                      </td>
                      <td className="px-3 py-3 text-xs">
                        {r.supervisorTeacherName ?? <span className="text-surface-400">—</span>}
                        {r.professionalSupervisorName && <span className="block text-surface-500">{r.professionalSupervisorName}</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-xs">{formatDate(r.startDate)} → {formatDate(r.endDate)}</td>
                      <td className="px-3 py-3">
                        <Badge tone={STATUS_TONE[r.status]}>{statusText(t, r.status)}</Badge>
                        {flags.length > 0 && (
                          <span className="mt-1 flex flex-wrap gap-1">
                            {/* A stage made ready despite a gap was an override: said so, not as a contradiction (QA L7). */}
                            {flags.slice(0, 3).map((f) => <Badge key={f} tone={FLAG_TONE[f]}>{f === 'missing_requirements' && ['ready', 'planned'].includes(r.status) ? t('Ready despite missing items') : f === 'missing_requirements' && r.status === 'in-progress' ? t('End documents missing') : t(FLAG_LABEL[f])}</Badge>)}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager paged={paged} />
          </>
        )}
      </div>

      {creating && <InternshipModal internship={null} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); void load(); }} />}
    </div>
  );
}
