import { useEffect, useMemo, useState, FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { modalHost } from '../components/ui/Modal';
import { useNavigate } from 'react-router-dom';
import { Users, Plus, Loader2, KeyRound, Pencil, ChevronRight, Download, Trash2, AlertTriangle } from 'lucide-react';
import {
  apiListStudents, apiCreateStudent, apiAdminSetPassword, apiListPrograms, apiListCohorts,
  Student, Program, Cohort, StudentDetail,
  apiExportStudents, apiDeleteStudent,
} from '../api';
import { SetPasswordModal } from '../components/SetPasswordModal';
import { StudentAvatar } from '../components/StudentAvatar';
import { useStudentPhotos } from '../hooks/useStudentPhotos';
import { usePersistedState } from '../hooks/usePersistedState';
import { downloadCsv } from '../utils/exportCsv';
import { useSubscription } from '../subscription';
import { useAuth } from '../auth';
import { useAcademicYear } from '../academic-year';
import { TeacherStudentsView } from '../components/TeacherStudentsView';
import { useI18n } from '../i18n';
import { nationalityWithFlag } from '../utils/nationalities';

/**
 * Real Students page: lists this tenant's students in a table and lets you add
 * one. It talks ONLY to the gateway (apiListStudents / apiCreateStudent), which
 * forwards to the Students plugin. Data is tenant-scoped and survives refresh.
 * The table is searchable and paginated client-side (see `filtered`/`pageItems`).
 */

/** Rows per page. The full list is fetched, only a slice is rendered. */
const PAGE_SIZE = 25;
/**
 * A TEACHER gets their students grouped by the classes they teach
 * (TeacherStudentsView); everyone else the staff list below. The branch sits in
 * this wrapper, BEFORE the staff page's effects run, so a teacher never fires
 * the staff-only calls (cohorts, export) on mount.
 */
export function StudentsPage() {
  const { user } = useAuth();
  return user?.role === 'Teacher' ? <TeacherStudentsView /> : <StaffStudentsPage />;
}

function StaffStudentsPage() {
  const { t, rich } = useI18n();
  // Whether the caller's role may create/edit students (else the page is read-only).
  const { canWrite } = useSubscription();
  const mayWrite = canWrite('students');
  const navigate = useNavigate();
  // The whole list is scoped to the header's selected academic year (omitting it
  // would return EVERY year's students — the admin-friendly default).
  const { academicYearId } = useAcademicYear();
  // The detail record is Admin/Manager only (GET /students/:id is role-gated),
  // so only staff get clickable rows — a Teacher clicking through would 403.
  const { user } = useAuth();
  const isStaff = user?.role === 'Admin' || user?.role === 'Manager';
  const [cohorts, setCohorts] = useState<Cohort[]>([]);
  const [exporting, setExporting] = useState(false);

  /**
   * Exports the FULL record (44 columns), not the 9 the table shows — an admin
   * exporting students wants the file they would otherwise assemble by hand.
   * That means a separate round-trip to /students/export rather than dumping
   * what is already in memory.
   */
  async function exportCsv() {
    setExporting(true);
    setError(null);
    try {
      const rows: StudentDetail[] = await apiExportStudents();
      const cohortName = new Map(cohorts.map((c) => [String(c.id), c.name]));
      const programName = new Map(programs.map((p) => [String(p.id), `${p.code} — ${p.name}`]));
      downloadCsv('students', rows, [
        { header: 'ID', value: (r) => r.id },
        { header: 'First name', value: (r) => r.first_name },
        { header: 'Last name', value: (r) => r.last_name },
        { header: 'Name', value: (r) => r.name },
        { header: 'Email', value: (r) => r.email },
        { header: 'Gender', value: (r) => r.gender },
        { header: 'Nationality', value: (r) => r.nationality },
        { header: 'Date of birth', value: (r) => r.date_of_birth },
        { header: 'Place of birth', value: (r) => r.place_of_birth },
        { header: 'CIN', value: (r) => r.cin },
        { header: 'Passport', value: (r) => r.passport },
        // ids resolved to names — an export full of raw ids is not usable in Excel
        { header: 'Class', value: (r) => (r.class_id ? cohortName.get(String(r.class_id)) ?? `#${r.class_id}` : '') },
        { header: 'Program', value: (r) => (r.program_id ? programName.get(String(r.program_id)) ?? `#${r.program_id}` : '') },
        { header: 'Academic year', value: (r) => r.year },
        { header: 'Phone', value: (r) => r.phone1 },
        { header: 'Phone (alt)', value: (r) => r.phone2 },
        { header: 'Address', value: (r) => r.address },
        { header: 'Professional email', value: (r) => r.email_pro },
        { header: 'Father', value: (r) => r.father_name },
        { header: 'Mother', value: (r) => r.mother_name },
        { header: 'Parent phone', value: (r) => r.parent_phone },
        { header: 'Parent email', value: (r) => r.parent_email },
        { header: 'Bac type', value: (r) => r.bac_type },
        { header: 'Bac year', value: (r) => r.bac_year },
        { header: 'Bac mention', value: (r) => r.bac_mention },
        { header: 'Previous school', value: (r) => r.previous_school },
        { header: 'Previous program', value: (r) => r.previous_program },
        { header: 'Previous level', value: (r) => r.previous_level },
        { header: 'Total due', value: (r) => r.total_due },
        { header: 'Total paid', value: (r) => r.total_paid },
        { header: 'Scholarship', value: (r) => (r.is_scholarship ? 'yes' : 'no') },
        { header: 'Repeating', value: (r) => (r.is_redoublant ? 'yes' : 'no') },
        { header: 'Definitive', value: (r) => (r.is_definitive ? 'yes' : 'no') },
        { header: 'File complete', value: (r) => (r.is_complete ? 'yes' : 'no') },
        { header: 'Cancelled', value: (r) => (r.is_cancelled ? 'yes' : 'no') },
        { header: 'Arrival date', value: (r) => r.arrival_date },
        { header: 'Pre-registration date', value: (r) => r.pre_registration_date },
      ]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [gender, setGender] = useState('');
  const [programId, setProgramId] = useState('');
  const [programs, setPrograms] = useState<Program[]>([]);
  const [saving, setSaving] = useState(false);
  // Search, filters and page outlive a visit to a student's record (feedback #564); one set per
  // school and account.
  const listKey = `eduscola.students.${user?.tenantId ?? ''}.${user?.userId ?? ''}`;
  const [query, setQuery] = usePersistedState<string>(`${listKey}.q`, '');
  const [password, setPassword] = useState('');
  const [emailLogin, setEmailLogin] = useState(false);
  const [pwTarget, setPwTarget] = useState<Student | null>(null);
  const [deleting, setDeleting] = useState<Student | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  useEffect(() => {
    if (!deleting) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [deleting]);
  const [page, setPage] = usePersistedState<number>(`${listKey}.page`, 1);
  // Server-side list filters (the gateway forwards them to the plugin).
  const [classFilter, setClassFilter] = usePersistedState<string>(`${listKey}.class`, '');
  const [nationalityFilter, setNationalityFilter] = usePersistedState<string>(`${listKey}.nationality`, '');

  /**
   * Search + pagination are CLIENT-side: the gateway's GET /students returns the
   * whole list (no limit/offset in the plugin contract), and rendering every row
   * is what made this page unusable — iTeam University has ~2k students.
   * Server-side paging would be the better fix, but it means changing the
   * students plugin op + controller + client, so this keeps the blast radius to
   * one page.
   */
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) => (s.name ?? '').toLowerCase().includes(q) || (s.email ?? '').toLowerCase().includes(q),
    );
  }, [students, query]);

  // Nationality dropdown options come from the records themselves (there is no
  // country master in the students plugin).
  const nationalities = useMemo(() => {
    const set = new Set<string>();
    for (const s of students) if (s.nationality) set.add(s.nationality);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [students]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  // Clamp rather than store a corrected page: filtering can shrink the list
  // below the current page, and a stale `page` would render an empty table.
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const rangeStart = filtered.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * PAGE_SIZE, filtered.length);
  // Faces for the CURRENT page only, and only for rows the list says have one.
  // The list itself carries no image bytes — see `has_photo` in api.ts.
  const photos = useStudentPhotos(pageItems.filter((s) => s.has_photo).map((s) => String(s.id)));

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setStudents(
        await apiListStudents({
          ...(academicYearId ? { academicYearId } : {}),
          ...(classFilter ? { classId: classFilter } : {}),
          ...(nationalityFilter ? { nationality: nationalityFilter } : {}),
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteStudent(deleting.id);
      setDeleting(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    }
  }

  useEffect(() => {
    reload();
    apiListPrograms(undefined, academicYearId)
      .then(setPrograms)
      .catch(() => setPrograms([]));
    // Staff-only endpoint; for anyone else it 403s and the Class column simply
    // stays blank rather than showing a raw id.
    if (isStaff) apiListCohorts(academicYearId).then(setCohorts).catch(() => setCohorts([]));
    // Reload when a filter changes (the class/nationality filters are SERVER-side).
  }, [isStaff, academicYearId, classFilter, nationalityFilter]);

  const cohortName = useMemo(() => {
    const m = new Map(cohorts.map((c) => [String(c.id), c.name]));
    return (id: unknown) => (id == null || id === '' ? '' : m.get(String(id)) ?? `#${id}`);
  }, [cohorts]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const fields = { name: name.trim(), email: email.trim(), gender, ...(programId ? { programId } : {}), ...(academicYearId ? { academicYearId } : {}) };
      if (emailLogin) {
        // Welcome email path: the gateway provisions the Student login (creating
        // it if needed) and emails the credentials. The student row is created
        // FIRST; if the login/mail fails the record still exists and the admin
        // can use the row's Password button rather than losing the record.
        await apiCreateStudent(fields, { sendEmail: true });
      } else {
        await apiCreateStudent(fields);
        if (password.trim()) {
          try {
            await apiAdminSetPassword(fields.email, password.trim(), 'Student', fields.name);
          } catch (pwErr) {
            setError(t('Student created, but the login could not be set: {error}', { error: (pwErr as Error).message }));
          }
        }
      }
      setName('');
      setEmail('');
      setGender('');
      setProgramId('');
      setPassword('');
      setEmailLogin(false);
      setShowForm(false);
      await reload(); // show it instantly
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('Students')}</h1>
          <p className="mt-1 text-surface-500">{t("Manage your school's students.")}</p>
        </div>
        <div className="flex items-center gap-2">
          {isStaff && (
            <button
              className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
              onClick={exportCsv}
              disabled={exporting}
              title={t('Download every student with all their details')}
            >
              {exporting ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Download size={16} className="mr-1.5" />}
              {t('Export')}
            </button>
          )}
          {mayWrite && (
            <button className="btn-primary" onClick={() => setShowForm((s) => !s)}>
              <Plus size={16} className="mr-1.5" /> {t('Add Student')}
            </button>
          )}
        </div>
      </div>

      {mayWrite && showForm && (
        <form onSubmit={onSubmit} className="card space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
                {t('Name')}
              </label>
              <input className="field" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
                {t('Email')}
              </label>
              <input
                className="field"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
                {t('Gender')}
              </label>
              <select className="field" value={gender} onChange={(e) => setGender(e.target.value)} required>
                <option value="">—</option>
                <option value="M">{t('Male')}</option>
                <option value="F">{t('Female')}</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
                {rich('Password <hint>(optional)</hint>', { hint: (c) => <span className="text-surface-400">{c}</span> })}
              </label>
              <input
                className="field"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                minLength={8}
                placeholder={t('At least 8 characters, with letters and numbers')}
              />
              <p className="mt-1 text-xs text-surface-400">{t("Sets the student's login and emails it to them.")}</p>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
                {rich('Program <hint>(optional)</hint>', { hint: (c) => <span className="text-surface-400">{c}</span> })}
              </label>
              <select className="field" value={programId} onChange={(e) => setProgramId(e.target.value)}>
                <option value="">{t('None')}</option>
                {programs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-surface-600 dark:text-surface-300">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-surface-300 accent-brand-600"
              checked={emailLogin}
              onChange={(e) => setEmailLogin(e.target.checked)}
            />
            {t('Email the student their login (a temporary password is generated if you leave the field above empty)')}
          </label>
          <div className="flex gap-2">
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
              {saving ? t('Saving…') : t('Save student')}
            </button>
            <button
              type="button"
              className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
              onClick={() => setShowForm(false)}
            >
              {t('Cancel')}
            </button>
          </div>
        </form>
      )}

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
          {error}
        </p>
      )}

      <div className="card p-0 overflow-hidden">
        {!loading && students.length > 0 && (
          <div className="space-y-2 border-b border-surface-200 p-3 dark:border-surface-800">
            <input
              className="field"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1); // a new search must start at the first page
              }}
              placeholder={t('Search students by name or email…')}
              aria-label={t('Search students by name or email')}
            />
            {isStaff && (
              <div className="flex flex-wrap gap-2">
                <select
                  className="field w-auto"
                  value={classFilter}
                  onChange={(e) => { setClassFilter(e.target.value); setPage(1); }}
                  aria-label={t('Filter by class')}
                >
                  <option value="">{t('All classes')}</option>
                  {cohorts.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <select
                  className="field w-auto"
                  value={nationalityFilter}
                  onChange={(e) => { setNationalityFilter(e.target.value); setPage(1); }}
                  aria-label={t('Filter by nationality')}
                >
                  <option value="">{t('All nationalities')}</option>
                  {nationalities.map((n) => (
                    <option key={n} value={n}>{nationalityWithFlag(n)}</option>
                  ))}
                </select>
                {(classFilter || nationalityFilter) && (
                  <button
                    className="rounded-lg px-3 py-2 text-xs font-semibold text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                    onClick={() => { setClassFilter(''); setNationalityFilter(''); }}
                  >
                    {t('Clear filters')}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
          </div>
        ) : students.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Users size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('No students yet. Click “Add Student”.')}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Users size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('No students match “{query}”.', { query: query.trim() })}</p>
            <button className="text-sm font-medium text-brand-600 hover:underline" onClick={() => setQuery('')}>
              {t('Clear search')}
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">#</th>
                  <th className="px-4 py-3 font-medium">{t('Name')}</th>
                  <th className="px-4 py-3 font-medium">{t('Email')}</th>
                  {isStaff && <th className="px-4 py-3 font-medium">{t('Class')}</th>}
                  {isStaff && <th className="px-4 py-3 font-medium">{t('Year')}</th>}
                  <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((s) => (
                  <tr
                    key={s.id}
                    // Staff open the full record by clicking anywhere on the row.
                    // Keyboard users get the same via the row being focusable —
                    // the Actions buttons stopPropagation so they don't navigate.
                    onClick={isStaff ? () => navigate(`/dashboard/students/${s.id}`) : undefined}
                    onKeyDown={
                      isStaff
                        ? (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              navigate(`/dashboard/students/${s.id}`);
                            }
                          }
                        : undefined
                    }
                    tabIndex={isStaff ? 0 : undefined}
                    role={isStaff ? 'link' : undefined}
                    aria-label={isStaff ? t('Open {name}', { name: s.name }) : undefined}
                    className={
                      'border-b border-surface-100 last:border-0 dark:border-surface-800/60' +
                      (isStaff
                        ? ' cursor-pointer transition hover:bg-surface-50 focus:outline-none focus-visible:bg-surface-50 dark:hover:bg-surface-800/50 dark:focus-visible:bg-surface-800/50'
                        : '')
                    }
                  >
                    <td className="px-4 py-3 text-surface-400">{s.id}</td>
                    <td className="px-4 py-3 font-medium">
                      <span className="inline-flex items-center gap-2">
                        <StudentAvatar name={s.name} photo={photos[String(s.id)]} size="sm" />
                        {s.name}
                        {s.is_redoublant && (
                          <span className="rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                            {t('Repeating')}
                          </span>
                        )}
                        {s.is_scholarship && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                            {t('Scholarship')}
                          </span>
                        )}
                        {s.is_cancelled && (
                          <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-700 dark:bg-red-500/15 dark:text-red-300">
                            {t('Cancelled')}
                          </span>
                        )}
                        {isStaff && <ChevronRight size={13} className="text-surface-300 dark:text-surface-600" />}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{s.email}</td>
                    {isStaff && (
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                        {cohortName(s.class_id) || <span className="text-surface-300 dark:text-surface-600">—</span>}
                      </td>
                    )}
                    {isStaff && (
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                        {s.year || <span className="text-surface-300 dark:text-surface-600">—</span>}
                      </td>
                    )}
                    <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        {isStaff && mayWrite ? (
                          <>
                            <button
                              className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800"
                              title={s.email ? t('Set or reset this student’s password') : t('No email on this record')}
                              onClick={() => setPwTarget(s)}
                              disabled={!s.email}
                            >
                              <KeyRound size={15} />
                            </button>
                            <button
                              className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                              title={t('Edit')}
                              onClick={() => navigate(`/dashboard/students/${s.id}`)}
                            >
                              <Pencil size={15} />
                            </button>
                            <button
                              className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                              title={t('Delete')}
                              onClick={() => setDeleting(s)}
                            >
                              <Trash2 size={15} />
                            </button>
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
        )}

        {!loading && filtered.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-200 px-4 py-3 text-sm dark:border-surface-800">
            <span className="text-surface-500">
              {query.trim()
                ? t('{start}–{end} of {total} (filtered from {all})', { start: rangeStart, end: rangeEnd, total: filtered.length, all: students.length })
                : t('{start}–{end} of {total}', { start: rangeStart, end: rangeEnd, total: filtered.length })}
            </span>
            <div className="flex items-center gap-2">
              <button
                className="rounded-lg border border-surface-200 px-3 py-1.5 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
              >
                {t('Previous')}
              </button>
              <span className="text-surface-500">
                {t('Page {page} of {pages}', { page: safePage, pages: totalPages })}
              </span>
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

      {pwTarget && (
        <SetPasswordModal person={pwTarget} role="Student" onClose={() => setPwTarget(null)} />
      )}

      {deleting && createPortal(
        <div
          className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDeleting(null);
          }}
        >
          <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <AlertTriangle size={18} className="text-red-500" /> {t('Delete student?')}
            </h2>
            <p className="text-sm text-surface-600 dark:text-surface-300">
              {rich('This permanently removes {name} and every record linked to them. This cannot be undone.', {
                name: (
                  <>
                    <span className="font-medium">{deleting.name}</span>
                    {deleting.email ? <> ({deleting.email})</> : null}
                  </>
                ),
              })}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
                onClick={() => setDeleting(null)}
                disabled={deletingBusy}
              >
                {t('Cancel')}
              </button>
              <button
                className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                onClick={async () => {
                  setDeletingBusy(true);
                  await onDeleteConfirmed();
                  setDeletingBusy(false);
                }}
                disabled={deletingBusy}
              >
                {deletingBusy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Trash2 size={16} className="mr-1.5" />}
                {deletingBusy ? t('Deleting…') : t('Delete')}
              </button>
            </div>
          </div>
        </div>,
        modalHost(),
      )}
    </div>
  );
}
