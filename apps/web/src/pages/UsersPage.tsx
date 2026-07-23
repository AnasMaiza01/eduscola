import { useEffect, useState } from 'react';
import { Users, Loader2, RefreshCw, ExternalLink, CheckCircle2, Clock3, XCircle, CloudOff, Search, UserPlus, X, Wand2 } from 'lucide-react';
import { apiListUsers, apiListRoles, apiCreateUser, apiRetryTeamsProvisioning, apiSyncAllTeams, Role, UserAccount } from '../api';
import { generatePassword } from '../utils/generatePassword';
import { useToast } from '../toast';

/**
 * Users (Admin) — the tenant's user accounts with their Microsoft Teams
 * provisioning status. When the platform Teams integration is configured, an
 * admin can retry a failed provisioning, bulk-sync everyone, and jump into
 * Teams for active accounts. When it is NOT configured the page stays fully
 * usable and the Teams column shows "Not configured".
 */
export function UsersPage() {
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [teamsConfigured, setTeamsConfigured] = useState(false);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [roles, setRoles] = useState<Role[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ fullName: '', email: '', password: '', roleId: '' });
  const toast = useToast();

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const [{ users, teamsConfigured }, roleList] = await Promise.all([apiListUsers(), apiListRoles()]);
      setUsers(users);
      setTeamsConfigured(teamsConfigured);
      setRoles(roleList);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  function openCreate() {
    setForm({ fullName: '', email: '', password: '', roleId: roles.find((r) => r.name === 'Teacher')?.id ?? roles[0]?.id ?? '' });
    setShowCreate(true);
  }

  async function onCreate() {
    if (!form.email.trim() || !form.password || !form.roleId) {
      toast('Email, password and role are required.', 'error');
      return;
    }
    setCreating(true);
    try {
      const { user, verificationSent } = await apiCreateUser({
        email: form.email.trim(),
        password: form.password,
        roleId: form.roleId,
        fullName: form.fullName.trim() || undefined,
      });
      setShowCreate(false);
      if (verificationSent) {
        toast('An activation email has been sent to the user. They must verify their email before logging in.', 'success');
      } else {
        toast(`Created ${user?.email ?? form.email.trim()}.`, 'success');
      }
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setCreating(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  async function onRetry(u: UserAccount) {
    setRetrying(u.id);
    try {
      const updated = await apiRetryTeamsProvisioning(u.id);
      if (updated) setUsers((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      toast(
        updated?.teamsStatus === 'active'
          ? `Teams account provisioned for ${u.email}`
          : `Provisioning failed: ${updated?.teamsError ?? 'unknown error'}`,
        updated?.teamsStatus === 'active' ? 'success' : 'error',
      );
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setRetrying(null);
    }
  }

  async function onSyncAll() {
    setSyncing(true);
    try {
      const s = await apiSyncAllTeams();
      toast(
        s.total === 0
          ? 'All users already have a Teams account'
          : `Teams sync finished: ${s.active} provisioned, ${s.failed} failed (of ${s.total})`,
        s.failed > 0 ? 'error' : 'success',
      );
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSyncing(false);
    }
  }

  /**
   * Email-activation status for Admin accounts. Admins must verify their email
   * before they can sign in (when ADMIN_EMAIL_VERIFICATION_ENFORCED is on), so
   * surface whether each admin has activated: "Active" once verified, "Pending
   * Activation" until they click the emailed link.
   */
  function activationBadge(u: UserAccount) {
    return u.emailVerified ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
        <CheckCircle2 size={11} /> Active
      </span>
    ) : (
      <span
        className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300"
        title="This admin has not verified their email yet and cannot sign in until they do."
      >
        <Clock3 size={11} /> Pending Activation
      </span>
    );
  }

  function teamsBadge(u: UserAccount) {
    if (!teamsConfigured) {
      return (
        <span
          className="inline-flex items-center gap-1 rounded-full bg-surface-100 px-2 py-0.5 text-xs font-medium text-surface-500 dark:bg-surface-800 dark:text-surface-400"
          title="Microsoft Teams provisioning is not configured for this platform"
        >
          <CloudOff size={11} /> Not configured
        </span>
      );
    }
    switch (u.teamsStatus) {
      case 'active':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
            <CheckCircle2 size={11} /> Active
          </span>
        );
      case 'failed':
        return (
          <span
            className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-500/10 dark:text-red-300"
            title={u.teamsError ?? undefined}
          >
            <XCircle size={11} /> Failed
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
            <Clock3 size={11} /> Pending
          </span>
        );
    }
  }

  const q = search.trim().toLowerCase();
  const visible = q
    ? users.filter((u) => u.email.toLowerCase().includes(q) || (u.fullName ?? '').toLowerCase().includes(q))
    : users;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Users</h1>
          <p className="mt-1 text-surface-500">
            Create and manage every account — admins, managers, teachers, students and parents — assign roles, and (when
            configured) provision Microsoft Teams.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {teamsConfigured && (
            <button className="btn-secondary" onClick={onSyncAll} disabled={syncing}>
              {syncing ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <RefreshCw size={16} className="mr-1.5" />}
              Sync All Users to Teams
            </button>
          )}
          <button className="btn-primary" onClick={openCreate} disabled={loading || roles.length === 0}>
            <UserPlus size={16} className="mr-1.5" /> New User
          </button>
        </div>
      </div>

      {!teamsConfigured && !loading && (
        <p className="rounded-lg bg-surface-100 px-3 py-2 text-sm text-surface-600 dark:bg-surface-800 dark:text-surface-300">
          Microsoft Teams provisioning is not configured. Accounts work normally; once an operator sets the TEAMS_*
          credentials, new users get a Teams account automatically and you can sync existing ones from here.
        </p>
      )}

      <div className="card flex items-center gap-2">
        <Search size={16} className="text-surface-400" />
        <input
          className="field border-0 bg-transparent p-0 focus:ring-0"
          placeholder="Search users by email or name…"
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
        ) : visible.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Users size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{q ? 'No users match your search.' : 'No users yet.'}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-4 py-3 font-medium">Role</th>
                  <th className="px-4 py-3 font-medium">Teams Account</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((u) => (
                  <tr key={u.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="px-4 py-3">
                      <div className="font-medium">{u.fullName ?? u.email}</div>
                      {u.fullName && <div className="text-xs text-surface-500">{u.email}</div>}
                    </td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                      <div className="flex flex-col items-start gap-1">
                        <span>{u.role ?? <span className="text-surface-400">—</span>}</span>
                        {u.role === 'Admin' && activationBadge(u)}
                      </div>
                    </td>
                    <td className="px-4 py-3">{teamsBadge(u)}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        {teamsConfigured && u.teamsStatus === 'active' && (
                          <a
                            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
                            href="https://teams.microsoft.com"
                            target="_blank"
                            rel="noreferrer"
                            title="Open Microsoft Teams"
                          >
                            <ExternalLink size={13} /> Open Teams
                          </a>
                        )}
                        {teamsConfigured && u.teamsStatus !== 'active' && (
                          <button
                            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-surface-600 hover:bg-surface-100 disabled:opacity-50 dark:text-surface-300 dark:hover:bg-surface-800"
                            onClick={() => onRetry(u)}
                            disabled={retrying === u.id || syncing}
                            title="Retry Teams Provisioning"
                          >
                            {retrying === u.id ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <RefreshCw size={13} />
                            )}
                            {u.teamsStatus === 'failed' ? 'Retry Teams Provisioning' : 'Provision now'}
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

      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !creating) setShowCreate(false);
          }}
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
            <div className="mb-4 flex items-start justify-between">
              <div>
                <h2 className="text-xl font-bold tracking-tight">New user</h2>
                <p className="text-sm text-surface-500">Create an account in your school and give it a role.</p>
              </div>
              <button onClick={() => setShowCreate(false)} disabled={creating} className="text-surface-400 hover:text-surface-600">
                <X size={18} />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-sm font-medium text-surface-600 dark:text-surface-300">Full name</label>
                <input
                  className="field"
                  placeholder="Optional"
                  value={form.fullName}
                  onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-surface-600 dark:text-surface-300">Email</label>
                <input
                  className="field"
                  type="email"
                  autoComplete="off"
                  value={form.email}
                  onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="block text-sm font-medium text-surface-600 dark:text-surface-300">Temporary password</label>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline dark:text-brand-300"
                    onClick={() => setForm((f) => ({ ...f, password: generatePassword() }))}
                  >
                    <Wand2 size={12} /> Generate
                  </button>
                </div>
                <input
                  className="field font-mono"
                  type="text"
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-surface-600 dark:text-surface-300">Role</label>
                <select
                  className="field"
                  value={form.roleId}
                  onChange={(e) => setForm((f) => ({ ...f, roleId: e.target.value }))}
                >
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
                {roles.find((r) => r.id === form.roleId)?.name === 'Admin' && (
                  <p className="mt-1.5 text-xs text-amber-600 dark:text-amber-400">
                    Admins must verify their email before signing in — an activation link is emailed on creation.
                  </p>
                )}
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setShowCreate(false)} disabled={creating}>
                Cancel
              </button>
              <button className="btn-primary" onClick={onCreate} disabled={creating}>
                {creating ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <UserPlus size={16} className="mr-1.5" />}
                Create user
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
