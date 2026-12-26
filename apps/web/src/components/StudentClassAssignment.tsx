import { useEffect, useMemo, useState } from 'react';
import { Search, X, Loader2 } from 'lucide-react';
import { apiListClasses, ClassItem, apiListStudents, Student, apiAssignStudentsBatch } from '../api';
import { useI18n } from '../i18n';
import { useToast } from '../toast';
import { useAcademicYear } from '../academic-year';

/**
 * Batch "students → class" assignment — Scolarité → Affectation aux classes.
 *
 * Putting a student in a class is enrolment work, which is why this lives in
 * Scolarité and not under Pédagogiques (product-owner instruction, 2026-09-22,
 * reversing the 2026-09-18 placement). It is safe for the invariant "class
 * membership has ONE write path": it writes through `apiAssignStudentsBatch`
 * → `POST /students/assign-batch` → `classes.setStudentClass`, the SAME path
 * the student record's "Changer de classe" and the class roster use, so both
 * membership stores stay in step and capacity/duplicate refusals reach the
 * user. A door writing `students__student.class_id` directly is what must
 * never come back.
 */
export function StudentClassAssignment() {
  const { t } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [allClasses, setAllClasses] = useState<ClassItem[]>([]);
  const [targetClassId, setTargetClassId] = useState('');
  const [students, setStudents] = useState<Student[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ succeeded: number; failed: number } | null>(null);

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // Both lists follow the header year (feedback #370): under 2025/2026 this
  // picker offered all 2 043 students the school has ever had, 889 of whom
  // are 2024/2025 enrolments. The bulk-assign therefore also only ever
  // targets classes of the year being looked at.
  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => undefined); }, [academicYearId]);
  // A student's CURRENT class may belong to another year (or a year-less
  // cohort), so names are resolved against the unscoped list (feedback #448).
  useEffect(() => { apiListClasses().then(setAllClasses).catch(() => undefined); }, []);
  useEffect(() => { apiListStudents({ academicYearId }).then(setStudents).catch(() => setStudents([])); }, [academicYearId]);
  const classNameById = useMemo(() => new Map([...allClasses, ...classes].map((c) => [String(c.id), c.name])), [allClasses, classes]);

  function toggle(id: string) { setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }

  /*
   * Paginate the picker (feedback #427: "I want to apply pagination here").
   * This list is every student in the school — 2048 on iteam_university — and
   * all of them were rendered into one 320px-tall scroll box, so choosing
   * anyone meant dragging through a couple of thousand rows inside a window
   * eight rows high.
   *
   * Two things this must not break, both because the list is a MULTI-SELECT
   * feeding a bulk assign:
   *  - `selected` holds ids, not indices, so a selection SURVIVES paging and
   *    searching. Assigning after picking people on three different pages
   *    sends all of them.
   *  - the counter therefore stays "<selected> / <all matching>", not
   *    "/ this page" — the number a user needs before pressing Assign is how
   *    many they have picked in total, including the ones now off-screen.
   * A "clear" control is offered whenever anything is selected, since those
   * off-page picks are otherwise invisible and impossible to undo.
   *
   * PAGE_SIZE is 12 rather than the 25 used by the course/student tables:
   * this is a picker sitting inside a card next to other controls, so a page
   * short enough to render WITHOUT a nested scrollbar is worth more than
   * matching the other lists — nesting a scroll region inside a paginated
   * list is exactly the fiddliness being reported.
   */
  const searchNorm = search.trim().toLowerCase();
  // Students already in the chosen class are not offered again (feedback #776).
  const candidates = targetClassId ? students.filter((s) => String(s.class_id ?? '') !== targetClassId) : students;
  const matching = candidates.filter(
    (s) => !searchNorm || (s.name ?? '').toLowerCase().includes(searchNorm) || (s.email ?? '').toLowerCase().includes(searchNorm),
  );
  const PICKER_PAGE_SIZE = 12;
  const totalPages = Math.max(1, Math.ceil(matching.length / PICKER_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStudents = matching.slice((safePage - 1) * PICKER_PAGE_SIZE, safePage * PICKER_PAGE_SIZE);
  const rangeStart = matching.length === 0 ? 0 : (safePage - 1) * PICKER_PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * PICKER_PAGE_SIZE, matching.length);
  // Narrowing the list invalidates the current page — go back to the first.
  useEffect(() => { setPage(1); }, [searchNorm, academicYearId, targetClassId]);

  // A hidden student must not stay selected: they would be assigned without being seen.
  function chooseClass(classId: string) {
    setTargetClassId(classId);
    setResult(null);
    const already = new Set(students.filter((s) => String(s.class_id ?? '') === classId).map((s) => String(s.id)));
    setSelected((prev) => new Set([...prev].filter((id) => !already.has(id))));
  }

  async function onAssign() {
    if (!targetClassId || selected.size === 0) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await apiAssignStudentsBatch({ studentIds: [...selected], classId: targetClassId });
      setResult({ succeeded: res.succeeded, failed: res.failed });
      toast(t('Assigned {n} student(s)', { n: res.succeeded }), 'success');
      setSelected(new Set());
      // Reflect the new class without a full reload: only the students actually moved.
      const moved = new Set(res.results.filter((r) => r.ok).map((r) => String(r.id)));
      setStudents((list) => list.map((s) => (moved.has(String(s.id)) ? { ...s, class_id: targetClassId } : s)));
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/*
        Only the DESTINATION is chosen here (feedback #448): the student's
        current class is shown on their row instead of being asked for.
      */}
      <div className="card">
        <label className="mb-1.5 block text-sm font-medium">{t('Assign to class')}</label>
        <select className="field w-full sm:max-w-md" value={targetClassId} onChange={(e) => chooseClass(e.target.value)}>
          <option value="">{t('Select a class')}</option>
          {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
        </select>
        <p className="mt-1.5 text-xs text-surface-400">{targetClassId ? t('Students already in this class are hidden.') : t('Each student’s current class is shown in the list below.')}</p>
      </div>
      {result && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">{result.failed > 0 ? t('Done: {succeeded} succeeded, {failed} failed.', { succeeded: result.succeeded, failed: result.failed }) : t('Done: {succeeded} succeeded.', { succeeded: result.succeeded })}</p>}
      <div className="card overflow-hidden p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-200 px-4 py-2.5 dark:border-surface-800">
          <span className="text-sm font-medium">
            {t('{selected} / {total} selected', { selected: selected.size, total: matching.length })}
            {selected.size > 0 && (
              <button
                type="button"
                onClick={() => setSelected(new Set())}
                className="ml-2 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300"
              >
                {t('Clear')}
              </button>
            )}
          </span>
          <button className="btn-primary py-1.5 text-xs" onClick={onAssign} disabled={busy || selected.size === 0 || !targetClassId}>{busy ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : null}{t('Assign selected')}</button>
        </div>

        <div className="border-b border-surface-200 px-4 py-2.5 dark:border-surface-800">
          <div className="relative">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
            <input
              className="field w-full pl-9 pr-9"
              placeholder={t('Search students by name or email…')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded text-surface-400 hover:text-surface-700 dark:hover:text-surface-200"
                title={t('Clear')}
                aria-label={t('Clear')}
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {pageStudents.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-surface-400">{t('No students found.')}</p>
        ) : pageStudents.map((s) => (
          <label key={s.id} className="flex cursor-pointer items-center gap-2 border-b border-surface-100 px-4 py-2 text-sm last:border-0 hover:bg-surface-50 dark:border-surface-800/60 dark:hover:bg-surface-800/40">
            <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={selected.has(String(s.id))} onChange={() => toggle(String(s.id))} />
            <span className="min-w-0 flex-1 truncate">{s.name} <span className="text-xs text-surface-400">{s.email}</span></span>
            {s.class_id ? (
              <span className="shrink-0 rounded-full bg-surface-100 px-2 py-0.5 text-xs font-medium text-surface-600 dark:bg-surface-800 dark:text-surface-300" title={t('Current class')}>
                {classNameById.get(String(s.class_id)) ?? `#${s.class_id}`}
              </span>
            ) : (
              <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300" title={t('Current class')}>{t('No class')}</span>
            )}
          </label>
        ))}

        {matching.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-200 px-4 py-2.5 text-sm dark:border-surface-800">
            <span className="text-surface-500">
              {searchNorm
                ? t('{start}–{end} of {total} (filtered from {all})', { start: rangeStart, end: rangeEnd, total: matching.length, all: candidates.length })
                : t('{start}–{end} of {total}', { start: rangeStart, end: rangeEnd, total: matching.length })}
            </span>
            <div className="flex items-center gap-2">
              <button
                className="rounded-lg border border-surface-200 px-3 py-1.5 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
              >
                {t('Previous')}
              </button>
              <span className="text-surface-500">{t('Page {page} of {pages}', { page: safePage, pages: totalPages })}</span>
              <button
                className="rounded-lg border border-surface-200 px-3 py-1.5 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
              >
                {t('Next')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
