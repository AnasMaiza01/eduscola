import { useEffect, useMemo, useState, FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  GraduationCap, UserPlus, CalendarClock, Search, X, Loader2, Download, Trash2, ChevronRight, ChevronLeft, RefreshCw, Briefcase, KeyRound, Pencil, AlertTriangle, UserMinus, Archive, ArchiveRestore, } from 'lucide-react';
import {
  apiAdminSetPassword,
  apiListClasses, ClassItem, apiListTeachers, apiCreateTeacher, apiGetTeacher, apiUpdateTeacher, apiDeleteTeacher, apiExportTeachers,
  apiEnrollTeachersInYear, apiUnenrollTeacherFromYear,
  Teacher, TeacherDetail, TeacherListQuery, apiUpdateClass, apiUpdateCourse, apiListCourses, Course,
  apiTeacherHoursSummary, } from '../api';
import { downloadCsv } from '../utils/exportCsv';
import { useI18n, msg, type TranslationKey } from '../i18n';
import { useToast } from '../toast';
import { useSubscription } from '../subscription';
import { useAcademicYear } from '../academic-year';
import { SetPasswordModal } from './SetPasswordModal';
import { Overlay } from './ui/Modal';

/**
 * Teacher management — Pédagogiques → Enseignants (moved from Scolarité at the
 * product owner's request: teachers are managed with the teaching operations,
 * students with Scolarité). Per-year membership rules are unchanged: see
 * CLAUDE.md "Teachers are on file PER ACADEMIC YEAR".
 */
/** ============================== Enseignants ============================== */

const TEACHERS_PAGE_SIZE = 5;
const TEACHER_TYPES = ['permanent', 'vacataire', 'contractuel'] as const;
const TYPE_LABEL: Record<(typeof TEACHER_TYPES)[number], TranslationKey> = {
  permanent: msg('Permanent'), vacataire: msg('Part-time (vacataire)'), contractuel: msg('Fixed-term'),
};

/**
 * Merged from the old standalone /dashboard/teachers page (TeachersPage.tsx,
 * now removed — the route redirects here). Same feature set: search, server-
 * side type/specialization/active filters, pagination, CSV export, create
 * (with an optional login), edit, password set/reset, delete — plus this
 * tab's own Workload and Assign (class/course) actions, which the standalone
 * page never had. Row click opens the full record at /dashboard/teachers/:id
 * (TeacherDetailPage), unchanged.
 */
export function TeachersTab() {
  const { t, plural, rich } = useI18n();
  const navigate = useNavigate();
  const mayWrite = useSubscription().canWrite('teachers');
  // Teachers are on file PER YEAR (membership, not a copy of the record): the
  // list follows the header year like every other Scolarité tab, and a new
  // year starts empty until teachers are carried over — the same shape as
  // student re-enrolment.
  const { academicYearId, selected: selectedYear, years } = useAcademicYear();

  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [exporting, setExporting] = useState(false);
  const [filters, setFilters] = useState<TeacherListQuery>({});

  const [editing, setEditing] = useState<{ teacher: Teacher | null } | null>(null);
  const [pwTarget, setPwTarget] = useState<Teacher | null>(null);
  const [deleting, setDeleting] = useState<Teacher | null>(null);
  const [removingFromYear, setRemovingFromYear] = useState<Teacher | null>(null);
  const [carryingOver, setCarryingOver] = useState(false);
  const [assigning, setAssigning] = useState<Teacher | null>(null);
  const [workloadFor, setWorkloadFor] = useState<Teacher | null>(null);

  // The list is deliberately narrow (no is_active column), so the archived teachers are asked for
  // separately: an archived teacher can be restored or deleted for good, an active one only archived.
  const [archivedIds, setArchivedIds] = useState<Set<string>>(new Set());
  async function reload(f?: TeacherListQuery) {
    setLoading(true);
    setError(null);
    try {
      setTeachers(await apiListTeachers({ ...(f ?? filters), academicYearId }));
      apiListTeachers({ isActive: false }).then((rows) => setArchivedIds(new Set(rows.map((r) => String(r.id))))).catch(() => undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    setPage(1);
    reload(filters);
  }, [filters.type, filters.specialization, filters.isActive, academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  const canCarryOver = mayWrite && !!academicYearId && years.length > 1;

  async function onRemoveFromYearConfirmed() {
    if (!removingFromYear || !academicYearId) return;
    try {
      await apiUnenrollTeacherFromYear(removingFromYear.id, academicYearId);
      setRemovingFromYear(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setRemovingFromYear(null);
    }
  }

  const hasFilters = !!(filters.type || filters.specialization || filters.isActive !== undefined);
  function clearFilters() {
    setFilters({});
    setQuery('');
    setPage(1);
  }

  async function exportCsv() {
    setExporting(true);
    setError(null);
    try {
      const rows: TeacherDetail[] = await apiExportTeachers();
      downloadCsv('teachers', rows, [
        { header: 'ID', value: (r) => r.id },
        { header: 'Name', value: (r) => r.name },
        { header: 'First name', value: (r) => r.first_name },
        { header: 'Last name', value: (r) => r.last_name },
        { header: 'Email', value: (r) => r.email },
        { header: 'Pro email', value: (r) => r.email_pro },
        { header: 'Phone', value: (r) => r.phone },
        { header: 'Subject', value: (r) => r.subject },
        { header: 'Specialization', value: (r) => r.specialization },
        { header: 'Qualification', value: (r) => r.qualification },
        { header: 'Title', value: (r) => r.title },
        { header: 'Type', value: (r) => r.type },
        { header: 'Program ID', value: (r) => r.program_id },
        { header: 'Active', value: (r) => (r.is_active === null ? '' : r.is_active ? 'yes' : 'no') },
      ]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return teachers;
    return teachers.filter(
      (tc) => (tc.name ?? '').toLowerCase().includes(q) || (tc.email ?? '').toLowerCase().includes(q),
    );
  }, [teachers, query]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / TEACHERS_PAGE_SIZE));
  const current = useMemo(() => filtered.slice((page - 1) * TEACHERS_PAGE_SIZE, page * TEACHERS_PAGE_SIZE), [filtered, page]);
  useEffect(() => { if (page > pageCount) setPage(pageCount); }, [page, pageCount]);

  /** Feedback #630: archive = inactive (reversible). The teacher stays in every record that points at them. */
  async function setArchived(tch: Teacher, archived: boolean) {
    setError(null);
    try {
      await apiUpdateTeacher(tch.id, { is_active: !archived });
      await reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteTeacher(deleting.id);
      setDeleting(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[12rem] flex-1">
            <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-surface-400" />
            <input className="field w-full py-1.5 pl-8" placeholder={t('Search teachers by name or email…')} value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} />
          </div>
          <select className="field w-auto py-1.5" value={filters.type ?? ''} onChange={(e) => setFilters((p) => ({ ...p, type: (e.target.value || undefined) as TeacherListQuery['type'] }))}>
            <option value="">{t('All contract types')}</option>
            {TEACHER_TYPES.map((tp) => (<option key={tp} value={tp}>{t(TYPE_LABEL[tp])}</option>))}
          </select>
          <input className="field w-auto py-1.5" value={filters.specialization ?? ''} onChange={(e) => setFilters((p) => ({ ...p, specialization: e.target.value || undefined }))} placeholder={t('Specialization…')} />
          <select className="field w-auto py-1.5" value={filters.isActive === undefined ? '' : String(filters.isActive)} onChange={(e) => setFilters((p) => ({ ...p, isActive: e.target.value === '' ? undefined : e.target.value === 'true' }))}>
            <option value="">{t('All statuses')}</option>
            <option value="true">{t('Active')}</option>
            <option value="false">{t('Inactive')}</option>
          </select>
          {hasFilters && (
            <button className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-500/10" onClick={clearFilters}>
              <X size={13} /> {t('Clear filters')}
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800" onClick={exportCsv} disabled={exporting || loading}>
            {exporting ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Download size={16} className="mr-1.5" />} {t('Export')}
          </button>
          {canCarryOver && (
            <button className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800" onClick={() => setCarryingOver(true)} title={t('Carry teachers over from another academic year')}>
              <RefreshCw size={16} className="mr-1.5" /> {t('Carry over')}
            </button>
          )}
          {mayWrite && (
            <button className="btn-primary" onClick={() => setEditing({ teacher: null })}>
              <UserPlus size={16} className="mr-1.5" /> {t('New teacher')}
            </button>
          )}
        </div>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card overflow-hidden p-0">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : teachers.length === 0 && hasFilters ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <GraduationCap size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('No teachers match these filters.')}</p>
            <button className="text-sm font-medium text-brand-600 hover:underline" onClick={clearFilters}>{t('Clear filters')}</button>
          </div>
        ) : teachers.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <GraduationCap size={26} className="text-surface-400" />
            {selectedYear ? (
              <>
                <p className="text-sm text-surface-500">{t('No teachers on file for {year}.', { year: selectedYear.name })}</p>
                {canCarryOver && (
                  <button className="inline-flex items-center text-sm font-medium text-brand-600 hover:underline" onClick={() => setCarryingOver(true)}>
                    <RefreshCw size={14} className="mr-1.5" /> {t('Carry teachers over from a previous year')}
                  </button>
                )}
              </>
            ) : (
              <p className="text-sm text-surface-500">{t('No teachers yet.')}</p>
            )}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <GraduationCap size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('No teachers match “{q}”.', { q: query.trim() })}</p>
            <button className="text-sm font-medium text-brand-600 hover:underline" onClick={() => setQuery('')}>{t('Clear search')}</button>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                    <th className="px-4 py-3 font-medium">{t('Name')}</th>
                    <th className="px-4 py-3 font-medium">{t('Email')}</th>
                    <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {current.map((tch) => (
                    <tr
                      key={tch.id}
                      onClick={() => navigate(`/dashboard/teachers/${tch.id}`)}
                      className="cursor-pointer border-b border-surface-100 last:border-0 hover:bg-surface-50 dark:border-surface-800/60 dark:hover:bg-surface-800/40"
                    >
                      <td className="px-4 py-3 font-medium">
                        <span className="inline-flex items-center gap-1.5">{tch.name} <ChevronRight size={13} className="text-surface-300 dark:text-surface-600" /></span>
                      </td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{tch.email}</td>
                      <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          <button onClick={() => setWorkloadFor(tch)} className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" title={t('Workload')}>
                            <CalendarClock size={15} />
                          </button>
                          {mayWrite ? (
                            <>
                              <button onClick={() => setAssigning(tch)} className="grid h-8 w-8 place-items-center rounded-lg text-brand-600 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10" title={t('Assign')}>
                                <Briefcase size={15} />
                              </button>
                              <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800" title={tch.email ? t('Set or reset password') : t('No email on this record')} onClick={() => setPwTarget(tch)} disabled={!tch.email}>
                                <KeyRound size={15} />
                              </button>
                              <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" title={t('Edit')} onClick={() => setEditing({ teacher: tch })}>
                                <Pencil size={15} />
                              </button>
                              {academicYearId && (
                                <button className="grid h-8 w-8 place-items-center rounded-lg text-amber-600 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-500/10" title={t('Remove from this academic year')} onClick={() => setRemovingFromYear(tch)}>
                                  <UserMinus size={15} />
                                </button>
                              )}
                              {/* Feedback #630: archive (inactive, reversible) first; a permanent delete only once archived. */}
                              {archivedIds.has(String(tch.id)) ? (
                                <>
                                  <button className="grid h-8 w-8 place-items-center rounded-lg text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-500/10" title={t('Restore this teacher to the active list')} onClick={() => void setArchived(tch, false)}>
                                    <ArchiveRestore size={15} />
                                  </button>
                                  <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" title={t('Delete permanently')} onClick={() => setDeleting(tch)}>
                                    <Trash2 size={15} />
                                  </button>
                                </>
                              ) : (
                                <button className="grid h-8 w-8 place-items-center rounded-lg text-amber-600 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-500/10" title={t('Archive this teacher')} onClick={() => void setArchived(tch, true)}>
                                  <Archive size={15} />
                                </button>
                              )}
                            </>
                          ) : (
                            <span className="text-xs text-surface-400">—</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between border-t border-surface-200 px-4 py-3 text-sm text-surface-500 dark:border-surface-800">
              <span>
                {plural(filtered.length, { one: '{count} teacher', other: '{count} teachers' })}
                {query.trim() && ` ${t('(filtered from {total})', { total: teachers.length })}`} · {t('page {page} of {pages}', { page, pages: pageCount })}
              </span>
              <div className="flex items-center gap-1">
                <button className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  <ChevronLeft size={16} />
                </button>
                <button className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800" disabled={page >= pageCount} onClick={() => setPage((p) => Math.min(pageCount, p + 1))}>
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {pwTarget && <SetPasswordModal person={pwTarget} role="Teacher" onClose={() => setPwTarget(null)} />}

      {editing && (
        <TeacherModal
          teacher={editing.teacher}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await reload(); }}
        />
      )}

      {deleting && (
        <Overlay onClose={() => setDeleting(null)}>
          <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
            <h2 className="flex items-center gap-2 text-lg font-semibold"><AlertTriangle size={18} className="text-red-500" /> {t('Delete teacher?')}</h2>
            <p className="text-sm text-surface-600 dark:text-surface-300">
              {rich('This permanently removes <b>{name}</b> ({email}).', { b: (c) => <span className="font-medium">{c}</span>, name: deleting.name, email: deleting.email })}{' '}
              {t('This cannot be undone.')}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setDeleting(null)}>{t('Cancel')}</button>
              <button className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700" onClick={onDeleteConfirmed}>
                <Trash2 size={16} className="mr-1.5" /> {t('Delete')}
              </button>
            </div>
          </div>
        </Overlay>
      )}

      {removingFromYear && selectedYear && (
        <Overlay onClose={() => setRemovingFromYear(null)}>
          <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
            <h2 className="flex items-center gap-2 text-lg font-semibold"><UserMinus size={18} className="text-amber-500" /> {t('Remove from this academic year?')}</h2>
            <p className="text-sm text-surface-600 dark:text-surface-300">
              {rich('<b>{name}</b> will no longer be on file for <b>{year}</b>.', { b: (c) => <span className="font-medium">{c}</span>, name: removingFromYear.name, year: selectedYear.name })}{' '}
              {t('The teacher record itself is kept, along with every other year.')}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setRemovingFromYear(null)}>{t('Cancel')}</button>
              <button className="inline-flex items-center rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700" onClick={onRemoveFromYearConfirmed}>
                <UserMinus size={16} className="mr-1.5" /> {t('Remove from year')}
              </button>
            </div>
          </div>
        </Overlay>
      )}

      {carryingOver && selectedYear && (
        <CarryOverTeachersModal
          target={selectedYear}
          onClose={() => setCarryingOver(false)}
          onDone={async () => { setCarryingOver(false); await reload(); }}
        />
      )}

      {assigning && <TeacherAssignmentModal teacher={assigning} onClose={() => setAssigning(null)} />}
      {workloadFor && <TeacherWorkloadModal teacher={workloadFor} onClose={() => setWorkloadFor(null)} />}
    </div>
  );
}

/**
 * Carry teachers into the header year from another one. Membership only —
 * the same teacher id keeps its courses, séances and payments, which is why
 * this is not a copy like student re-enrolment.
 */
function CarryOverTeachersModal({ target, onClose, onDone }: { target: { id: string | number; name: string }; onClose: () => void; onDone: () => void | Promise<void> }) {
  const { t } = useI18n();
  const toast = useToast();
  const { years } = useAcademicYear();
  const sources = useMemo(() => years.filter((y) => String(y.id) !== String(target.id)), [years, target.id]);
  const [sourceYearId, setSourceYearId] = useState(() => {
    // Default to the most recent year BEFORE the target (the usual rollover).
    const earlier = sources.filter((y) => y.startDate < ((years.find((x) => String(x.id) === String(target.id))?.startDate) ?? ''));
    return String((earlier[0] ?? sources[0])?.id ?? '');
  });
  const [teachers, setTeachers] = useState<Teacher[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sourceYearId) { setTeachers([]); return; }
    setTeachers(null);
    apiListTeachers({ academicYearId: sourceYearId })
      .then((list) => {
        setTeachers(list);
        // Everyone not yet on file for the target is pre-selected.
        setSelected(new Set(list.filter((tc) => !(tc.academic_year_ids ?? []).includes(String(target.id))).map((tc) => String(tc.id))));
      })
      .catch((e) => { setTeachers([]); setError((e as Error).message); });
  }, [sourceYearId, target.id]);

  const alreadyOnFile = (tc: Teacher) => (tc.academic_year_ids ?? []).includes(String(target.id));
  const eligible = (teachers ?? []).filter((tc) => !alreadyOnFile(tc));
  function toggle(id: string) { setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }
  function toggleAll() { setSelected((s) => (s.size === eligible.length ? new Set() : new Set(eligible.map((tc) => String(tc.id))))); }

  async function onConfirm() {
    if (selected.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiEnrollTeachersInYear({ teacherIds: [...selected], academicYearId: String(target.id) });
      toast(t('{n} teacher(s) carried over to {year}', { n: res.enrolled, year: target.name }), 'success');
      await onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <div className="flex w-full max-w-lg flex-col rounded-xl bg-white shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-surface-200 px-6 py-4 dark:border-surface-800">
          <h2 className="text-lg font-semibold">{t('Carry teachers over to {year}', { year: target.name })}</h2>
          <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose} aria-label={t('Close')}><X size={16} /></button>
        </div>
        <div className="space-y-4 px-6 py-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium">{t('From academic year')}</label>
            <select className="field w-full" value={sourceYearId} onChange={(e) => setSourceYearId(e.target.value)}>
              {sources.map((y) => (<option key={y.id} value={String(y.id)}>{y.name}</option>))}
            </select>
          </div>
          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
          <div className="overflow-hidden rounded-lg border border-surface-200 dark:border-surface-800">
            <div className="flex items-center justify-between border-b border-surface-200 bg-surface-50 px-3 py-2 text-sm dark:border-surface-800 dark:bg-surface-800/40">
              <label className="flex items-center gap-2 font-medium">
                <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={eligible.length > 0 && selected.size === eligible.length} onChange={toggleAll} disabled={eligible.length === 0} />
                {t('{selected} / {total} selected', { selected: selected.size, total: eligible.length })}
              </label>
              {teachers && teachers.length - eligible.length > 0 && (
                <span className="text-xs text-surface-500">{t('{n} already on file', { n: teachers.length - eligible.length })}</span>
              )}
            </div>
            <div className="max-h-72 overflow-y-auto">
              {teachers === null ? (
                <p className="px-3 py-8 text-center text-sm text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></p>
              ) : teachers.length === 0 ? (
                <p className="px-3 py-8 text-center text-sm text-surface-400">{t('No teachers on file for that year.')}</p>
              ) : teachers.map((tc) => {
                const done = alreadyOnFile(tc);
                return (
                  <label key={tc.id} className={`flex items-center gap-2 border-b border-surface-100 px-3 py-2 text-sm last:border-0 dark:border-surface-800/60 ${done ? 'opacity-60' : 'cursor-pointer hover:bg-surface-50 dark:hover:bg-surface-800/40'}`}>
                    <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={done || selected.has(String(tc.id))} disabled={done} onChange={() => toggle(String(tc.id))} />
                    <span className="min-w-0 flex-1 truncate">{tc.name} <span className="text-xs text-surface-400">{tc.email}</span></span>
                    {done && <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">{t('Already on file')}</span>}
                  </label>
                );
              })}
            </div>
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-surface-200 px-6 py-4 dark:border-surface-800">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
          <button className="btn-primary" onClick={onConfirm} disabled={busy || selected.size === 0}>
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <RefreshCw size={16} className="mr-1.5" />} {t('Carry over selected')}
          </button>
        </div>
      </div>
    </Overlay>
  );
}

/** Create (teacher=null) or edit (teacher set) modal — full parity with the old standalone page. */
function TeacherModal({ teacher, onClose, onSaved }: { teacher: Teacher | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { t } = useI18n();
  const { academicYearId } = useAcademicYear();
  const [name, setName] = useState(teacher?.name ?? '');
  const [email, setEmail] = useState(teacher?.email ?? '');
  // Statut. The list rows are deliberately narrow (no `type`), so on EDIT the
  // stored value comes from the full record; until it has loaded the select is
  // disabled and the type is NOT sent, so a slow load can never overwrite it.
  const [type, setType] = useState('permanent');
  const [typeLoaded, setTypeLoaded] = useState(!teacher);
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!teacher) return;
    let live = true;
    apiGetTeacher(teacher.id)
      .then((d) => { if (live) { setType((d.type ?? '').toString().trim().toLowerCase() || ''); setTypeLoaded(true); } })
      .catch(() => undefined);
    return () => { live = false; };
  }, [teacher]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (teacher) {
        await apiUpdateTeacher(teacher.id, { name: name.trim(), email: email.trim(), ...(typeLoaded && type ? { type } : {}) });
      } else {
        await apiCreateTeacher(name.trim(), email.trim(), '', academicYearId, type);
        try {
          await apiAdminSetPassword(email.trim(), password, 'Teacher', name.trim());
        } catch (pwErr) {
          setError(t('Teacher created, but the login could not be set: {error}', { error: (pwErr as Error).message }));
        }
      }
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
          <h2 className="text-lg font-semibold">{teacher ? t('Edit teacher') : t('Add teacher')}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Name')}</label>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Email')}</label>
          <input className="field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Status')}</label>
          <select className="field" value={type} onChange={(e) => setType(e.target.value)} disabled={!typeLoaded}>
            {!typeLoaded || type === '' ? <option value="">{typeLoaded ? t('Not set') : t('Loading…')}</option> : null}
            <option value="permanent">{t(TYPE_LABEL.permanent)}</option>
            <option value="vacataire">{t(TYPE_LABEL.vacataire)}</option>
            {type === 'contractuel' && <option value="contractuel">{t(TYPE_LABEL.contractuel)}</option>}
          </select>
        </div>
        {!teacher && (
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Password')}</label>
            <input className="field" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} required placeholder={t('At least 8 characters, with letters and numbers')} />
            <p className="mt-1 text-xs text-surface-400">{t("Creates the teacher's login and emails it to them.")}</p>
          </div>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? t('Saving…') : teacher ? t('Save changes') : t('Create teacher')}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

function TeacherAssignmentModal({ teacher, onClose }: { teacher: Teacher; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  // Defaults to the matière: on a cohort-based tenant assigning a teacher to a
  // "class" cannot work at all — see canAssignToClass below (feedback #430).
  const [kind, setKind] = useState<'class' | 'course'>('course');
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  /*
   * `apiListClasses` falls back to COHORTS when classes__class is empty (0
   * classes / 104 cohorts on iteam_university), but `apiUpdateClass` only ever
   * targets classes__class and a cohort has no teacher column — so "assign
   * teacher → class" throws "class not found" for every group there. A cohort
   * returns an empty course_id (cohortToResponse), so a non-empty one marks a
   * real class. Same guard as Pédagogiques → Affectation.
   */
  const canAssignToClass = classes.some((c) => String(c.course_id ?? '') !== '');
  const [targetId, setTargetId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => undefined); apiListCourses({ academicYearId }).then(setCourses).catch(() => undefined); }, [academicYearId]);

  async function onAssign() {
    if (!targetId) return;
    setSaving(true);
    setError(null);
    try {
      if (canAssignToClass && kind === 'class') await apiUpdateClass(targetId, { teacherId: teacher.id });
      else {
        // A course has a SET of teachers: ADD this one, never replace the rest.
        const target = courses.find((c) => String(c.id) === String(targetId));
        const already = (target?.teachers ?? []).map((x) => x.id);
        await apiUpdateCourse(targetId, { teacherIds: [...already, String(teacher.id)] });
      }
      toast(t('Assigned'), 'success');
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t('Assign {name}', { name: teacher.name })}</h2>
          <button onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <div className="space-y-4">
          {/* Only one possible target ⇒ no toggle at all (feedback #431). */}
          {canAssignToClass && (
            <div className="flex gap-2">
              <button type="button" onClick={() => { setKind('class'); setTargetId(''); }} className={'flex-1 rounded-lg border px-3 py-2 text-sm font-medium ' + (kind === 'class' ? 'border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-500/40 dark:bg-brand-500/10 dark:text-brand-300' : 'border-surface-200 text-surface-600 dark:border-surface-700 dark:text-surface-300')}>{t('Class')}</button>
              <button type="button" onClick={() => { setKind('course'); setTargetId(''); }} className={'flex-1 rounded-lg border px-3 py-2 text-sm font-medium ' + (kind === 'course' ? 'border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-500/40 dark:bg-brand-500/10 dark:text-brand-300' : 'border-surface-200 text-surface-600 dark:border-surface-700 dark:text-surface-300')}>{t('Course')}</button>
            </div>
          )}
          <select className="field w-full" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
            <option value="">{t('Select')}</option>
            {(canAssignToClass && kind === 'class' ? classes : courses).map((x) => (<option key={x.id} value={x.id}>{x.name}</option>))}
          </select>
          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button onClick={onClose} className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800">{t('Cancel')}</button>
            <button onClick={onAssign} className="btn-primary" disabled={!targetId || saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Assign')}</button>
          </div>
        </div>
      </div>
    </Overlay>
  );
}

function TeacherWorkloadModal({ teacher, onClose }: { teacher: Teacher; onClose: () => void }) {
  const { t } = useI18n();
  const today = new Date();
  const monthAgo = new Date(today); monthAgo.setDate(monthAgo.getDate() - 30);
  const [from, setFrom] = useState(monthAgo.toISOString().slice(0, 10));
  const [to, setTo] = useState(today.toISOString().slice(0, 10));
  const [summary, setSummary] = useState<{ totalHours: number; sessionCount: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function reload() {
    try { setSummary(await apiTeacherHoursSummary(teacher.id, from, to)); } catch (e) { setError((e as Error).message); }
  }
  useEffect(() => { reload(); }, [from, to]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t('Workload — {name}', { name: teacher.name })}</h2>
          <button onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div><label className="mb-1 block text-xs text-surface-500">{t('From')}</label><input type="date" className="field w-full" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className="mb-1 block text-xs text-surface-500">{t('To')}</label><input type="date" className="field w-full" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        {summary && (
          <div className="grid grid-cols-2 gap-3 text-center">
            <div className="rounded-lg bg-surface-50 p-4 dark:bg-surface-800/50"><p className="text-2xl font-bold">{summary.totalHours}</p><p className="text-xs text-surface-500">{t('Hours')}</p></div>
            <div className="rounded-lg bg-surface-50 p-4 dark:bg-surface-800/50"><p className="text-2xl font-bold">{summary.sessionCount}</p><p className="text-xs text-surface-500">{t('Sessions')}</p></div>
          </div>
        )}
      </div>
    </Overlay>
  );
}
