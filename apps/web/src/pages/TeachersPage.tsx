import { useEffect, useMemo, useState, FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { GraduationCap, Plus, Loader2, Pencil, Trash2, ChevronLeft, ChevronRight, X, KeyRound, Download } from 'lucide-react';
import {
  apiListTeachers,
  apiCreateTeacher,
  apiAdminSetPassword,
  apiUpdateTeacher,
  apiDeleteTeacher,
  apiExportTeachers,
  Teacher,
  TeacherDetail,
  TeacherListQuery,
} from '../api';
import { SetPasswordModal } from '../components/SetPasswordModal';
import { downloadCsv } from '../utils/exportCsv';
import { useSubscription } from '../subscription';

const PAGE_SIZE = 5;
const TEACHER_TYPES = ['permanent', 'vacataire', 'contractuel'] as const;

/**
 * Teachers management: paginated list + a create/edit modal + a delete
 * confirmation. Talks ONLY to the gateway (/teachers), which forwards to the
 * Teachers plugin over the bus. Every call carries the real JWT (via api.ts).
 */
export function TeachersPage() {
  const navigate = useNavigate();
  // Whether the caller's role may create/edit teachers (else the page is read-only).
  const { canWrite } = useSubscription();
  const mayWrite = canWrite('teachers');
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [exporting, setExporting] = useState(false);
  // Server-side filters (type/specialization/isActive) — sent to GET /teachers,
  // unlike the free-text `query` which filters the fetched list client-side.
  const [filters, setFilters] = useState<TeacherListQuery>({});

  // Modal: null = closed; {teacher:null} = create; {teacher} = edit.
  const [editing, setEditing] = useState<{ teacher: Teacher | null } | null>(null);
  const [pwTarget, setPwTarget] = useState<Teacher | null>(null);
  const [deleting, setDeleting] = useState<Teacher | null>(null);

  async function reload(f?: TeacherListQuery) {
    const active = f ?? filters;
    setLoading(true);
    setError(null);
    try {
      setTeachers(await apiListTeachers(active));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  // A changed server-side filter refetches (and resets to page 1). Also runs
  // once on mount with empty filters — the initial full fetch.
  useEffect(() => {
    setPage(1);
    reload(filters);
  }, [filters.type, filters.specialization, filters.isActive]); // eslint-disable-line react-hooks/exhaustive-deps

  const hasFilters = !!(filters.type || filters.specialization || filters.isActive !== undefined);

  function clearFilters() {
    setFilters({});
    setQuery('');
    setPage(1);
  }

  /**
   * Exports the FULL record (all columns), not the 4 the table shows — an admin
   * exporting teachers wants the file they'd otherwise assemble by hand. Parity
   * with the Students export: a separate /teachers/export round-trip rather than
   * dumping the narrow list already in memory. Photo (a data URI) is omitted.
   */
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

  /**
   * Search feeds the EXISTING pagination rather than replacing it: 129 teachers
   * at 5 per page is 26 pages to click through, which is what made finding one
   * impractical. Client-side, like Students and Parents — GET /teachers returns
   * the whole list and the plugin contract has no limit/offset.
   */
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return teachers;
    return teachers.filter(
      (t) => (t.name ?? '').toLowerCase().includes(q)
        || (t.email ?? '').toLowerCase().includes(q)
        || (t.subject ?? '').toLowerCase().includes(q),
    );
  }, [teachers, query]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = useMemo(
    () => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [filtered, page],
  );
  // Keep the page in range as the list shrinks (e.g. after a delete).
  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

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
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Teachers</h1>
          <p className="mt-1 text-surface-500">Manage your school's teaching staff.</p>
        </div>
        {mayWrite && (
          <div className="flex items-center gap-2">
            <button className="btn-secondary" onClick={exportCsv} disabled={exporting || loading}>
              {exporting ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Download size={16} className="mr-1.5" />}
              Export
            </button>
            <button className="btn-primary" onClick={() => setEditing({ teacher: null })}>
              <Plus size={16} className="mr-1.5" /> Add Teacher
            </button>
          </div>
        )}
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
          {error}
        </p>
      )}

      <div className="card p-0 overflow-hidden">
        {!loading && (teachers.length > 0 || hasFilters) && (
          <div className="space-y-3 border-b border-surface-200 p-3 dark:border-surface-800">
            <input
              className="field"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(1); }}
              placeholder="Search teachers by name, email or subject…"
              aria-label="Search teachers by name, email or subject"
            />
            {/* Server-side filters: the roster can be large, so these narrow the
                query itself rather than filtering already-fetched rows. */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                className="field w-auto min-w-0 flex-1 sm:flex-none"
                value={filters.type ?? ''}
                onChange={(e) => setFilters((p) => ({ ...p, type: e.target.value || undefined }))}
                aria-label="Filter by contract type"
              >
                <option value="">All contract types</option>
                {TEACHER_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
              <input
                className="field w-auto min-w-0 flex-1 sm:flex-none"
                value={filters.specialization ?? ''}
                onChange={(e) => setFilters((p) => ({ ...p, specialization: e.target.value || undefined }))}
                placeholder="Specialization…"
                aria-label="Filter by specialization"
              />
              <select
                className="field w-auto min-w-0 flex-1 sm:flex-none"
                value={filters.isActive === undefined ? '' : String(filters.isActive)}
                onChange={(e) =>
                  setFilters((p) => ({ ...p, isActive: e.target.value === '' ? undefined : e.target.value === 'true' }))
                }
                aria-label="Filter by active status"
              >
                <option value="">All statuses</option>
                <option value="true">Active</option>
                <option value="false">Inactive</option>
              </select>
              {hasFilters && (
                <button
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-500/10"
                  onClick={clearFilters}
                >
                  <X size={13} /> Clear filters
                </button>
              )}
            </div>
          </div>
        )}
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> Loading…
          </div>
        ) : teachers.length === 0 && hasFilters ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <GraduationCap size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">No teachers match these filters.</p>
            <button className="text-sm font-medium text-brand-600 hover:underline" onClick={clearFilters}>Clear filters</button>
          </div>
        ) : teachers.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <GraduationCap size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">No teachers yet. Click “Add Teacher”.</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <GraduationCap size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">No teachers match “{query.trim()}”.</p>
            <button className="text-sm font-medium text-brand-600 hover:underline" onClick={() => setQuery('')}>Clear search</button>
          </div>
        ) : (
          <>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">#</th>
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">Email</th>
                  <th className="px-4 py-3 font-medium">Subject</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {current.map((t) => (
                  <tr
                    key={t.id}
                    // Click anywhere on the row to open the full record. The
                    // Actions cell stops propagation so its buttons don't also
                    // navigate; Enter/Space give keyboard users the same route.
                    tabIndex={0}
                    onClick={() => navigate(`/dashboard/teachers/${t.id}`)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate(`/dashboard/teachers/${t.id}`);
                      }
                    }}
                    className="cursor-pointer border-b border-surface-100 last:border-0 hover:bg-surface-50 focus:bg-surface-50 focus:outline-none dark:border-surface-800/60 dark:hover:bg-surface-800/40 dark:focus:bg-surface-800/40"
                  >
                    <td className="px-4 py-3 text-surface-400">{t.id}</td>
                    <td className="px-4 py-3 font-medium">{t.name}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{t.email}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{t.subject ?? '—'}</td>
                    <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        {mayWrite ? (
                          <>
                            <button
                              className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800"
                              title={t.email ? 'Set or reset password' : 'No email on this record'}
                              onClick={() => setPwTarget(t)}
                              disabled={!t.email}
                            >
                              <KeyRound size={15} />
                            </button>
                            <button
                              className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                              title="Edit"
                              onClick={() => setEditing({ teacher: t })}
                            >
                              <Pencil size={15} />
                            </button>
                            <button
                              className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                              title="Delete"
                              onClick={() => setDeleting(t)}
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

            <div className="flex items-center justify-between border-t border-surface-200 px-4 py-3 text-sm text-surface-500 dark:border-surface-800">
              <span>
                {filtered.length} teacher{filtered.length === 1 ? '' : 's'}
                {query.trim() && ` (filtered from ${teachers.length})`} · page {page} of {pageCount}
              </span>
              <div className="flex items-center gap-1">
                <button
                  className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800"
                  disabled={page >= pageCount}
                  onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                >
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
          onSaved={async () => {
            setEditing(null);
            await reload();
          }}
        />
      )}

      {deleting && (
        <ConfirmDelete
          teacher={deleting}
          onCancel={() => setDeleting(null)}
          onConfirm={onDeleteConfirmed}
        />
      )}
    </div>
  );
}

/** Create (teacher=null) or edit (teacher set) modal. */
function TeacherModal({
  teacher,
  onClose,
  onSaved,
}: {
  teacher: Teacher | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [name, setName] = useState(teacher?.name ?? '');
  const [email, setEmail] = useState(teacher?.email ?? '');
  const [subject, setSubject] = useState(teacher?.subject ?? '');
  // Only used when CREATING — editing an existing teacher keeps the Password
  // action on the row for changing credentials.
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (teacher) {
        await apiUpdateTeacher(teacher.id, {
          name: name.trim(),
          email: email.trim(),
          subject: subject.trim() || null,
        });
      } else {
        await apiCreateTeacher(name.trim(), email.trim(), subject.trim());
        // Second call by design: the teachers plugin may not touch the control
        // plane, so the login is created through the auth endpoint. A failure
        // here must not discard the teacher record that already saved.
        try {
          await apiAdminSetPassword(email.trim(), password, 'Teacher', name.trim());
        } catch (pwErr) {
          setError(`Teacher created, but the login could not be set: ${(pwErr as Error).message}`);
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
          <h2 className="text-lg font-semibold">{teacher ? 'Edit teacher' : 'Add teacher'}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600">
            <X size={18} />
          </button>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Name</label>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Email</label>
          <input className="field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            Subject <span className="text-surface-400">(optional)</span>
          </label>
          <input className="field" value={subject} onChange={(e) => setSubject(e.target.value)} />
        </div>
        {!teacher && (
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Password</label>
            <input
              className="field"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              minLength={8}
              required
              placeholder="At least 8 characters, with letters and numbers"
            />
            <p className="mt-1 text-xs text-surface-400">Creates the teacher's login and emails it to them.</p>
          </div>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
            onClick={onClose}
          >
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? 'Saving…' : teacher ? 'Save changes' : 'Create teacher'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

function ConfirmDelete({
  teacher,
  onCancel,
  onConfirm,
}: {
  teacher: Teacher;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">Delete teacher?</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          This permanently removes <span className="font-medium">{teacher.name}</span> ({teacher.email}). This
          cannot be undone.
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button
            className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
            onClick={async () => {
              setBusy(true);
              await onConfirm();
            }}
            disabled={busy}
          >
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Trash2 size={16} className="mr-1.5" />}
            Delete
          </button>
        </div>
      </div>
    </Overlay>
  );
}

/** Shared dark backdrop + centered content; click outside closes. */
function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>
  );
}
