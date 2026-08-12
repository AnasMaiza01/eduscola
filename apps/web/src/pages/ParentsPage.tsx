import { useEffect, useMemo, useState, FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Heart, Plus, Loader2, Pencil, Trash2, X, Link2, Users, KeyRound, Download } from 'lucide-react';
import { downloadCsv } from '../utils/exportCsv';
import {
  apiListParents, apiCreateParent, apiAdminSetPassword, apiUpdateParent, apiDeleteParent, apiParentChildren, apiLinkParentStudent, apiUnlinkParentStudent, apiListStudents,
  Parent, ParentChild, Student,
} from '../api';
import { SetPasswordModal } from '../components/SetPasswordModal';

/**
 * Parents administration (Admin, Enterprise). Manage parent records and link them
 * to students so the linked parent can see their children in the Parent Portal.
 */
/** Rows per page. The full list is fetched; only a slice is rendered. */
const PAGE_SIZE = 25;

export function ParentsPage() {
  const navigate = useNavigate();
  const [parents, setParents] = useState<Parent[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ parent: Parent | null } | null>(null);
  const [pwTarget, setPwTarget] = useState<Parent | null>(null);
  const [managing, setManaging] = useState<Parent | null>(null);
  const [deleting, setDeleting] = useState<Parent | null>(null);
  /**
   * Client-side search + pagination, mirroring StudentsPage: GET /parents
   * returns the whole list (no limit/offset in the plugin contract), and one
   * parent per student means this list grows with the school. Server-side
   * paging would be the better fix but it changes the plugin op, controller and
   * client — this keeps the blast radius to one page.
   */
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);

  /**
   * Export every parent to CSV (parity with Students/Teachers). GET /parents
   * already returns the full record, so this re-fetches fresh rather than
   * dumping the in-memory page and downloads the lot.
   */
  async function exportCsv() {
    setExporting(true);
    setError(null);
    try {
      const rows: Parent[] = await apiListParents();
      downloadCsv('parents', rows, [
        { header: 'ID', value: (r) => r.id },
        { header: 'Name', value: (r) => r.name },
        { header: 'Email', value: (r) => r.email },
        { header: 'Phone', value: (r) => r.phone },
        { header: 'Linked students', value: (r) => r.studentCount },
        { header: 'Created', value: (r) => r.createdAt.slice(0, 10) },
      ]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setParents(await apiListParents());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); apiListStudents().then(setStudents).catch(() => setStudents([])); }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return parents;
    return parents.filter(
      (p) => (p.name ?? '').toLowerCase().includes(q)
        || (p.email ?? '').toLowerCase().includes(q)
        || (p.phone ?? '').toLowerCase().includes(q),
    );
  }, [parents, query]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  // Clamp rather than store a corrected page: filtering can shrink the list
  // below the current page, and a stale `page` would render an empty table.
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const rangeStart = filtered.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * PAGE_SIZE, filtered.length);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Parents</h1>
          <p className="mt-1 text-surface-500">Manage parents/guardians and link them to their children.</p>
        </div>
        <div className="flex items-center gap-2">
          <button className="btn-secondary" onClick={exportCsv} disabled={exporting || loading}>
            {exporting ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Download size={16} className="mr-1.5" />}
            Export
          </button>
          <button className="btn-primary" onClick={() => setEditing({ parent: null })}><Plus size={16} className="mr-1.5" /> Add Parent</button>
        </div>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card p-0 overflow-hidden">
        {!loading && parents.length > 0 && (
          <div className="border-b border-surface-200 p-3 dark:border-surface-800">
            <input
              className="field"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(1); }}
              placeholder="Search parents by name, email or phone…"
              aria-label="Search parents by name, email or phone"
            />
          </div>
        )}
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
        ) : parents.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center"><Heart size={26} className="text-surface-400" /><p className="text-sm text-surface-500">No parents yet.</p></div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Heart size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">No parents match “{query.trim()}”.</p>
            <button className="text-sm font-medium text-brand-600 hover:underline" onClick={() => setQuery('')}>Clear search</button>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">Parent</th>
                <th className="px-4 py-3 font-medium">Email</th>
                <th className="px-4 py-3 font-medium">Children</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.map((p) => (
                <tr
                  key={p.id}
                  // Click the row for the full record + children. The Actions
                  // cell stops propagation so its buttons don't also navigate.
                  tabIndex={0}
                  onClick={() => navigate(`/dashboard/parents/${p.id}`)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      navigate(`/dashboard/parents/${p.id}`);
                    }
                  }}
                  className="cursor-pointer border-b border-surface-100 last:border-0 hover:bg-surface-50 focus:bg-surface-50 focus:outline-none dark:border-surface-800/60 dark:hover:bg-surface-800/40 dark:focus:bg-surface-800/40"
                >
                  <td className="px-4 py-3 font-medium">{p.name}{p.phone && <span className="block text-xs font-normal text-surface-400">{p.phone}</span>}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{p.email}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                    {/* A childless parent predates the "at least one student"
                        rule (creation now enforces it) or lost its last link by
                        unlinking. Either way the account can see nothing, so it
                        is called out rather than shown as a quiet 0. */}
                    {p.studentCount === 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:bg-amber-500/10 dark:text-amber-300" title="This parent is linked to no student and will see an empty portal">
                        <Users size={13} /> no children linked
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1"><Users size={14} className="text-surface-400" />{p.studentCount}</span>
                    )}
                  </td>
                  <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-1">
                      <button className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10" onClick={() => setManaging(p)}><Link2 size={13} /> Children</button>
                      <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800" title={p.email ? 'Set or reset password' : 'No email on this record'} onClick={() => setPwTarget(p)} disabled={!p.email}><KeyRound size={15} /></button>
                      <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" title="Edit" onClick={() => setEditing({ parent: p })}><Pencil size={15} /></button>
                      <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" title="Delete" onClick={() => setDeleting(p)}><Trash2 size={15} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {!loading && filtered.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-200 px-4 py-3 text-sm dark:border-surface-800">
            <span className="text-surface-500">
              {rangeStart}–{rangeEnd} of {filtered.length}
              {query.trim() && ` (filtered from ${parents.length})`}
            </span>
            <div className="flex items-center gap-2">
              <button
                className="rounded-lg border border-surface-200 px-3 py-1.5 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((x) => Math.max(1, x - 1))}
                disabled={safePage <= 1}
              >
                Previous
              </button>
              <span className="text-surface-500">Page {safePage} of {totalPages}</span>
              <button
                className="rounded-lg border border-surface-200 px-3 py-1.5 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((x) => Math.min(totalPages, x + 1))}
                disabled={safePage >= totalPages}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {pwTarget && <SetPasswordModal person={pwTarget} role="Parent" onClose={() => setPwTarget(null)} />}
      {editing && <ParentModal parent={editing.parent} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />}
      {managing && <ChildrenModal parent={managing} students={students} onClose={() => setManaging(null)} onChanged={reload} />}
      {deleting && (
        <Overlay onClose={() => setDeleting(null)}>
          <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
            <h2 className="text-lg font-semibold">Delete parent?</h2>
            <p className="text-sm text-surface-600 dark:text-surface-300">This removes <span className="font-medium">{deleting.name}</span> and their links.</p>
            <div className="flex justify-end gap-2 pt-2">
              <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setDeleting(null)}>Cancel</button>
              <button className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700" onClick={async () => { await apiDeleteParent(deleting.id).catch(() => undefined); setDeleting(null); await reload(); }}><Trash2 size={16} className="mr-1.5" /> Delete</button>
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
}

function ParentModal({ parent, onClose, onSaved }: { parent: Parent | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [form, setForm] = useState({ name: parent?.name ?? '', email: parent?.email ?? '', phone: parent?.phone ?? '' });
  // Create-only; editing keeps the row's Password action for credential changes.
  const [password, setPassword] = useState('');
  /**
   * The first child, chosen while creating. A parent account exists to see a
   * child: without a link it can sign in and every screen is empty, so the
   * server now rejects a childless create and the form asks for one up front.
   * More children are added afterwards from the row's Children action.
   */
  const [students, setStudents] = useState<Student[]>([]);
  const [firstChildId, setFirstChildId] = useState('');
  const [studentQuery, setStudentQuery] = useState('');
  useEffect(() => {
    if (!parent) apiListStudents().then(setStudents).catch(() => setStudents([]));
  }, [parent]);
  const childOptions = useMemo(() => {
    const q = studentQuery.trim().toLowerCase();
    const base = q ? students.filter((x) => (x.name ?? '').toLowerCase().includes(q) || (x.email ?? '').toLowerCase().includes(q)) : students;
    return base.slice(0, 50); // a 2k-row <select> is unusable; search narrows it
  }, [students, studentQuery]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = { name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim() || undefined };
      if (parent) await apiUpdateParent(parent.id, { ...payload, phone: form.phone.trim() || null });
      else {
        await apiCreateParent({ ...payload, studentIds: [firstChildId] });
        // Second call by design: the parents plugin may not touch the control
        // plane. The Parent role is created on demand server-side (tenants are
        // provisioned without one).
        try {
          await apiAdminSetPassword(payload.email, password, 'Parent', payload.name);
        } catch (pwErr) {
          setError(`Parent created, but the login could not be set: ${(pwErr as Error).message}`);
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
          <h2 className="text-lg font-semibold">{parent ? 'Edit parent' : 'Add parent'}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600"><X size={18} /></button>
        </div>
        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Name</label>
            <input className="field" value={form.name} onChange={(e) => set('name', e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Email <span className="text-surface-400">(matches their login)</span></label>
            <input className="field" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Phone <span className="text-surface-400">(optional)</span></label>
            <input className="field" value={form.phone} onChange={(e) => set('phone', e.target.value)} />
          </div>
        </div>
        {!parent && (
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Child</label>
            <input
              className="field mb-2"
              value={studentQuery}
              onChange={(e) => setStudentQuery(e.target.value)}
              placeholder="Search students by name or email…"
              aria-label="Search students by name or email"
            />
            <select className="field" value={firstChildId} onChange={(e) => setFirstChildId(e.target.value)} required>
              <option value="">Select a student…</option>
              {childOptions.map((x) => (<option key={x.id} value={x.id}>{x.name} · {x.email}</option>))}
            </select>
            <p className="mt-1 text-xs text-surface-400">
              A parent must be linked to at least one student. Add more later with the row's Children action.
            </p>
          </div>
        )}
        {!parent && (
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
            <p className="mt-1 text-xs text-surface-400">Creates the parent's portal login and emails it to them.</p>
          </div>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{saving ? 'Saving…' : parent ? 'Save' : 'Add parent'}</button>
        </div>
      </form>
    </Overlay>
  );
}

function ChildrenModal({ parent, students, onClose, onChanged }: { parent: Parent; students: Student[]; onClose: () => void; onChanged: () => void | Promise<void> }) {
  const [children, setChildren] = useState<ParentChild[] | null>(null);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() { setChildren(await apiParentChildren(parent.id).catch(() => [])); }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function link() {
    if (!pick) return;
    setBusy(true);
    setError(null);
    try { await apiLinkParentStudent(parent.id, pick); setPick(''); await load(); await onChanged(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  async function unlink(studentId: string) {
    setBusy(true);
    try { await apiUnlinkParentStudent(parent.id, studentId); await load(); await onChanged(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  const linkedIds = new Set((children ?? []).map((c) => String(c.id)));
  const available = students.filter((s) => !linkedIds.has(String(s.id)));

  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Children — {parent.name}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600"><X size={18} /></button>
        </div>
        {children === null ? (
          <div className="flex items-center gap-2 py-4 text-surface-500"><Loader2 size={16} className="animate-spin" /> Loading…</div>
        ) : children.length === 0 ? (
          <p className="text-sm text-surface-400">No children linked yet.</p>
        ) : (
          <ul className="divide-y divide-surface-100 dark:divide-surface-800">
            {children.map((c) => (
              <li key={c.id} className="flex items-center justify-between py-2 text-sm">
                <span className="font-medium">{c.name ?? `#${c.id}`}<span className="ml-1 text-xs font-normal text-surface-400">{c.email}</span></span>
                <button className="rounded-lg px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-40 dark:hover:bg-red-500/10" disabled={busy} onClick={() => unlink(c.id)}>Unlink</button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-2 border-t border-surface-100 pt-3 dark:border-surface-800">
          <select className="field" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Link a student…</option>
            {available.map((s) => (<option key={s.id} value={s.id}>{s.name} · {s.email}</option>))}
          </select>
          <button className="btn-primary shrink-0" disabled={!pick || busy} onClick={link}><Link2 size={15} className="mr-1.5" /> Link</button>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    </Overlay>
  );
}

function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/40 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {children}
    </div>
  );
}
