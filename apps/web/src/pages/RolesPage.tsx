import { useEffect, useState, FormEvent } from 'react';
import { ShieldCheck, Plus, Loader2, Pencil, Trash2, Search, X, Users, Lock } from 'lucide-react';
import { apiListRoles, apiCreateRole, apiUpdateRole, apiDeleteRole, Role, RoleInput } from '../api';

/**
 * Roles (RBAC) — Admin-only. Lists the tenant's roles with their user counts,
 * and lets an admin create/edit/delete custom roles. The four default system
 * roles are badged and cannot be deleted (enforced server-side; the delete
 * button is hidden for them).
 */
export function RolesPage() {
  const [roles, setRoles] = useState<Role[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ role: Role | null } | null>(null);
  const [deleting, setDeleting] = useState<Role | null>(null);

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
      setDeleting(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Roles</h1>
          <p className="mt-1 text-surface-500">Control who can do what. Manage roles for your school.</p>
        </div>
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
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Description</th>
                <th className="px-4 py-3 font-medium">Users</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {roles.map((r) => (
                <tr key={r.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-2 font-medium">
                      {r.name}
                      {r.isDefault && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                          <Lock size={11} /> system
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
        )}
      </div>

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
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload: RoleInput = { name: name.trim(), description: description.trim() || null };
      if (role) await apiUpdateRole(role.id, payload);
      else await apiCreateRole({ ...payload, description: payload.description ?? undefined });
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
          <h2 className="text-lg font-semibold">{role ? 'Edit role' : 'Add role'}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600">
            <X size={18} />
          </button>
        </div>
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
          <textarea className="field min-h-[64px]" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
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

function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>
  );
}
