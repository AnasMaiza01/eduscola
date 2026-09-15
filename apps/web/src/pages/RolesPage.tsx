import { useEffect, useMemo, useState, FormEvent } from 'react';
import { ShieldCheck, Plus, Loader2, Pencil, Trash2, Search, X, Users, Lock } from 'lucide-react';
import { apiListRoles, apiCreateRole, apiUpdateRole, apiDeleteRole, MANAGEABLE_FEATURES, Role, RoleInput } from '../api';
import { useToast } from '../toast';
import { Overlay } from '../components/ui/Modal';

/**
 * Roles (RBAC) — Admin-only. Lists the tenant's roles with their user counts,
 * and lets an admin create/edit/delete custom roles and set, per role, which
 * features it may VIEW and which it may EDIT. The default system roles (Admin /
 * Manager / Teacher / Parent / Student) are badged and cannot be deleted
 * (enforced server-side; the delete button is hidden for them).
 */
/** `embedded` drops the page heading + outer width when rendered inside Administration → Utilisateurs & Rôles ("Rôles") (same contract as ClassesPage / StudentRequestsPage). */
export function RolesPage({ embedded = false }: { embedded?: boolean } = {}) {
  const [roles, setRoles] = useState<Role[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ role: Role | null } | null>(null);
  const [deleting, setDeleting] = useState<Role | null>(null);
  const toast = useToast();

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setRoles(await apiListRoles(search.trim() || undefined));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const t = setTimeout(reload, 200);
    return () => clearTimeout(t);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteRole(deleting.id);
      toast(`Role “${deleting.name}” deleted`);
      setDeleting(null);
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
      setError((e as Error).message);
      setDeleting(null);
    }
  }

  return (
    <div className={embedded ? 'space-y-6' : 'mx-auto max-w-4xl space-y-6'}>
      <div className="flex items-center justify-between">
        {embedded ? (
          // AdministrationPage already carries the h1; a second one would read as two pages.
          <p className="text-surface-500">Control who can do what. Manage roles for your school.</p>
        ) : (
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Roles</h1>
            <p className="mt-1 text-surface-500">Control who can do what. Manage roles for your school.</p>
          </div>
        )}
        <button className="btn-primary" onClick={() => setEditing({ role: null })}>
          <Plus size={16} className="mr-1.5" /> Add Role
        </button>
      </div>

      <div className="card flex items-center gap-2">
        <Search size={16} className="text-surface-400" />
        <input
          className="field border-0 bg-transparent p-0 focus:ring-0"
          placeholder="Search roles by name…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      {/* A failed load shows the error alone, not "No roles yet." beneath it. */}
      {!(error && !loading && roles.length === 0) && (
      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> Loading…
          </div>
        ) : roles.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <ShieldCheck size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{search ? 'No roles match your search.' : 'No roles yet.'}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="whitespace-nowrap border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">Description</th>
                  <th className="px-4 py-3 font-medium">Users</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {roles.map((r) => (
                  <tr key={r.id} className="border-b border-surface-100 transition-colors last:border-0 hover:bg-surface-50 dark:border-surface-800/60 dark:hover:bg-surface-800/40">
                    <td className="px-4 py-3">
                      <span className="inline-flex flex-wrap items-center gap-2 font-medium [&>span]:whitespace-nowrap">
                        {r.name}
                        {r.isDefault && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                            <Lock size={11} /> system
                          </span>
                        )}
                        {r.name === 'Admin' || r.permissions === null ? (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">Full access</span>
                        ) : (
                          <span className="rounded-full bg-surface-100 px-2 py-0.5 text-xs font-medium text-surface-600 dark:bg-surface-800 dark:text-surface-300">
                            {r.permissions.view.length} view · {r.permissions.write.length} write
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                      {r.description ?? <span className="text-surface-400">—</span>}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1 text-surface-600 dark:text-surface-300">
                        <Users size={13} className="text-surface-400" /> {r.userCount}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                          title="Edit"
                          onClick={() => setEditing({ role: r })}
                        >
                          <Pencil size={15} />
                        </button>
                        {!r.isDefault && (
                          <button
                            className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                            title="Delete"
                            onClick={() => setDeleting(r)}
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}

      {editing && (
        <RoleModal
          role={editing.role}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await reload();
          }}
        />
      )}

      {deleting && <ConfirmDelete role={deleting} onCancel={() => setDeleting(null)} onConfirm={onDeleteConfirmed} />}
    </div>
  );
}

function RoleModal({ role, onClose, onSaved }: { role: Role | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const isAdmin = role?.name === 'Admin';
  const toast = useToast();
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  // restricted = the role has an explicit access list; otherwise it's unrestricted (full access).
  const [restricted, setRestricted] = useState<boolean>(role?.permissions != null);
  const [view, setView] = useState<Set<string>>(new Set(role?.permissions?.view ?? []));
  const [write, setWrite] = useState<Set<string>>(new Set(role?.permissions?.write ?? []));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const groups = useMemo(() => [...new Set(MANAGEABLE_FEATURES.map((f) => f.group))], []);

  // Toggling "view" off also drops "write" (can't edit what you can't see);
  // toggling "write" on also grants "view".
  const toggleView = (key: string) => {
    setView((s) => {
      const n = new Set(s);
      if (n.has(key)) {
        n.delete(key);
        setWrite((w) => {
          const nw = new Set(w);
          nw.delete(key);
          return nw;
        });
      } else n.add(key);
      return n;
    });
  };
  const toggleWrite = (key: string) => {
    setWrite((w) => {
      const n = new Set(w);
      if (n.has(key)) n.delete(key);
      else {
        n.add(key);
        setView((v) => new Set(v).add(key));
      }
      return n;
    });
  };
  const grantAll = () => {
    setView(new Set(MANAGEABLE_FEATURES.map((f) => f.key)));
    setWrite(new Set(MANAGEABLE_FEATURES.map((f) => f.key)));
  };
  const clearAll = () => {
    setView(new Set());
    setWrite(new Set());
  };

  // Only existing, non-Admin roles expose the feature-access editor.
  const showAccess = !!role && !isAdmin;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload: RoleInput = { name: name.trim(), description: description.trim() || null };
      if (showAccess) payload.permissions = restricted ? { view: [...view], write: [...write] } : null;
      if (role) await apiUpdateRole(role.id, payload);
      else await apiCreateRole({ ...payload, description: payload.description ?? undefined });
      toast(role ? `Role “${name.trim()}” updated` : `Role “${name.trim()}” created`);
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-xl bg-white shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between border-b border-surface-200 p-5 dark:border-surface-800">
          <h2 className="text-lg font-semibold">{role ? `Edit role — ${role.name}` : 'Add role'}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-auto p-5">
          {role?.isDefault && (
            <p className="rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
              This is a default system role. You can rename it, but it cannot be deleted.
            </p>
          )}
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Name</label>
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
              Description <span className="text-surface-400">(optional)</span>
            </label>
            <textarea className="field min-h-[56px]" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>

          {/* Feature access */}
          {isAdmin ? (
            <p className="flex items-center gap-2 rounded-lg bg-surface-50 px-3 py-2 text-xs text-surface-500 dark:bg-surface-800">
              <ShieldCheck size={14} /> The Admin role always has full access to every feature and can’t be restricted.
            </p>
          ) : showAccess ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-surface-700 dark:text-surface-300">Feature access</span>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-surface-500">
                  <input type="checkbox" className="rounded border-surface-300" checked={!restricted} onChange={(e) => setRestricted(!e.target.checked)} />
                  Full access (view &amp; edit everything)
                </label>
              </div>
              {restricted && (
                <div className="space-y-3 rounded-lg border border-surface-200 p-3 dark:border-surface-700">
                  <div className="flex items-center gap-2 text-xs">
                    <button type="button" className="rounded-md bg-surface-100 px-2 py-1 font-medium text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300" onClick={grantAll}>Grant all</button>
                    <button type="button" className="rounded-md bg-surface-100 px-2 py-1 font-medium text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300" onClick={clearAll}>Clear</button>
                    <span className="ml-auto text-surface-400">{view.size} view · {write.size} write</span>
                  </div>
                  {/* Column headers for the view/write matrix */}
                  <div className="flex items-center gap-3 border-b border-surface-100 pb-1 text-[11px] font-semibold uppercase tracking-wider text-surface-400 dark:border-surface-800">
                    <span className="flex-1">Feature</span>
                    <span className="w-10 text-center">View</span>
                    <span className="w-10 text-center">Edit</span>
                  </div>
                  {groups.map((g) => (
                    <div key={g}>
                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-surface-400">{g}</p>
                      <div className="space-y-0.5">
                        {MANAGEABLE_FEATURES.filter((f) => f.group === g).map((f) => (
                          <div key={f.key} className="flex items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-surface-50 dark:hover:bg-surface-800/60">
                            <span className="flex-1 truncate">{f.label}</span>
                            <label className="grid w-10 place-items-center" title={`Allow viewing ${f.label}`}>
                              <input type="checkbox" className="rounded border-surface-300" checked={view.has(f.key)} onChange={() => toggleView(f.key)} />
                            </label>
                            <label className="grid w-10 place-items-center" title={`Allow editing ${f.label}`}>
                              <input type="checkbox" className="rounded border-surface-300" checked={write.has(f.key)} onChange={() => toggleWrite(f.key)} />
                            </label>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <p className="text-xs text-surface-400">
                <b>View</b> lets the role open and read a feature; <b>Edit</b> also lets it create, change and delete.
                Checking Edit grants View automatically. Access is limited further by your subscription plan.
              </p>
            </div>
          ) : (
            <p className="text-xs text-surface-400">Create the role first, then edit it to set which features it can access.</p>
          )}

          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-surface-200 p-4 dark:border-surface-800">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? 'Saving…' : role ? 'Save changes' : 'Create role'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

function ConfirmDelete({ role, onCancel, onConfirm }: { role: Role; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">Delete role?</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          This permanently removes <span className="font-medium">{role.name}</span>.
          {role.userCount > 0 && (
            <> It currently has <span className="font-medium">{role.userCount}</span> user(s); reassign them first.</>
          )}
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onCancel} disabled={busy}>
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

