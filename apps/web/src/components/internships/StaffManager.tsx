import { useCallback, useEffect, useMemo, useState } from 'react';
import { useStagesAccess } from './stages-access';
import { ArrowDown, ArrowUp, Briefcase, Download, Loader2, Plus, Search } from 'lucide-react';
import {
  apiInternshipAttention,
  apiInternshipStats,
  apiListInternshipTypes,
  apiListInternships,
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
import { InternshipDetail } from './InternshipDetail';
import { InternshipModal, studentLabel } from './Modals';
import {
  FLAG_LABEL,
  FLAG_TONE,
  STATUS_TONE,
  explainInternshipError,
  statusText,
} from './labels';

/**
 * Staff view (Admin / Manager): every internship of the school, what needs a
 * decision, and the tools to run them — search, filters, sorting, bulk actions,
 * export. A row opens the internship sheet (InternshipDetail).
 */

type Sort = { key: 'student' | 'company' | 'start' | 'status'; dir: 'asc' | 'desc' };

/** Quick views: groups of statuses a person actually thinks in. */
const VIEWS: Array<{ key: string; label: TranslationKey; statuses: InternshipStatus[] | null }> = [
  { key: 'all', label: msg('All'), statuses: null },
  { key: 'pipeline', label: msg('To handle'), statuses: ['submitted', 'under_review'] },
  { key: 'upcoming', label: msg('Upcoming'), statuses: ['approved', 'agreement_pending', 'ready', 'planned'] },
  { key: 'running', label: msg('Running'), statuses: ['in-progress', 'suspended'] },
  { key: 'finished', label: msg('Finished'), statuses: ['completed', 'evaluated', 'closed'] },
  { key: 'stopped', label: msg('Stopped'), statuses: ['rejected', 'cancelled', 'draft'] },
];

export function StaffManager() {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  // May force a move past the engine's checks: a validation permission, not a role name.
  const isAdmin = useStagesAccess().has('stages.documents.validate');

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
  const [flag, setFlag] = useState<InternshipAttentionFlag | ''>('');
  const [sort, setSort] = useState<Sort>({ key: 'start', dir: 'desc' });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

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

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (viewStatuses && !viewStatuses.includes(r.status)) return false;
      if (status && r.status !== status) return false;
      if (typeId && r.typeId !== typeId) return false;
      if (teacherId && r.supervisorTeacherId !== teacherId) return false;
      if (flag && !(flagsById.get(r.id) ?? []).includes(flag)) return false;
      if (needle) {
        const hay = `${r.studentName ?? ''} ${r.company} ${r.subject} ${r.typeLabel ?? ''} ${r.supervisorTeacherName ?? ''} ${r.professionalSupervisorName ?? ''}`.toLowerCase();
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
  }, [rows, viewStatuses, status, typeId, teacherId, flag, q, sort, flagsById]);

  const paged = usePaged(filtered, 20);
  const pickedRows = filtered.filter((r) => picked.has(r.id));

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
    { label: t('Upcoming'), value: stats.byStatus.planned, view: 'upcoming' },
    { label: t('Running'), value: stats.byStatus.inProgress, view: 'running' },
    { label: t('Finished'), value: stats.byStatus.completed, view: 'finished' },
    { label: t('internships::Validated'), value: stats.validated, view: 'finished' },
  ] : [];

  const ATTENTION_ORDER: InternshipAttentionFlag[] = ['pending_review', 'start_overdue', 'end_overdue', 'missing_requirements', 'report_missing', 'logbook_to_review', 'supervisor_missing', 'starting_soon', 'ending_soon'];
  const allSelected = paged.rows.length > 0 && paged.rows.every((r) => picked.has(r.id));
  const input = 'rounded-lg border border-surface-200 bg-white px-2 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800';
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
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {counters.map((c) => (
            <button key={c.label} type="button" onClick={() => { setView(c.view); setFlag(''); }} className="rounded-xl border border-surface-200 bg-white p-4 text-left transition hover:border-brand-300 dark:border-surface-800 dark:bg-surface-900">
              <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{c.label}</p>
              <p className="text-2xl font-bold tabular-nums">{c.value}</p>
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[14rem] flex-1">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search a student, company, subject…')} aria-label={t('Search')} className={input + ' w-full pl-9'} />
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value as InternshipStatus | '')} className={input} aria-label={t('Status')}>
          <option value="">{t('All statuses')}</option>
          {INTERNSHIP_STATUSES.map((s) => <option key={s} value={s}>{statusText(t, s)}</option>)}
        </select>
        <select value={typeId} onChange={(e) => setTypeId(e.target.value)} className={input} aria-label={t('Internship type')}>
          <option value="">{t('All types')}</option>
          {types.map((ty) => <option key={ty.id} value={ty.id}>{ty.label}</option>)}
        </select>
        <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} className={input} aria-label={t('Academic supervisor')}>
          <option value="">{t('All supervisors')}</option>
          {teachers.map((tc) => <option key={tc.id} value={String(tc.id)}>{tc.name}</option>)}
        </select>
      </div>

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
      </div>

      {pickedRows.length > 0 && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm dark:border-brand-500/30 dark:bg-brand-500/10">
          <span className="font-medium">{t('{count} selected', { count: pickedRows.length })}</span>
          <button type="button" disabled={bulkBusy} onClick={() => void bulk('under_review')} className="rounded-lg border border-surface-300 bg-white px-2.5 py-1 text-xs font-semibold hover:bg-surface-50 dark:border-surface-700 dark:bg-surface-800">{t('Start review')}</button>
          <button type="button" disabled={bulkBusy} onClick={() => void bulk('approved')} className="rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-700">{bulkBusy ? <Loader2 size={12} className="animate-spin" /> : t('Approve')}</button>
          <button type="button" onClick={() => setPicked(new Set())} className="ml-auto text-xs text-surface-500 hover:underline">{t('Clear selection')}</button>
        </div>
      )}

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {loading ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : filtered.length === 0 ? (
          <EmptyState icon={<Briefcase size={26} />} title={rows.length === 0 ? t('No internships yet') : t('No internship matches these filters')} action={rows.length === 0 ? <button type="button" onClick={() => setCreating(true)} className="btn-primary">{t('New internship')}</button> : undefined} />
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
                            {flags.slice(0, 3).map((f) => <Badge key={f} tone={FLAG_TONE[f]}>{t(FLAG_LABEL[f])}</Badge>)}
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

      {open && <InternshipDetail internshipId={open} viewer="staff" isAdmin={isAdmin} onClose={() => setOpen(null)} onChanged={() => void load()} />}
      {creating && <InternshipModal internship={null} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); void load(); }} />}
    </div>
  );
}
