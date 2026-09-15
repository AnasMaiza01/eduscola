import { useEffect, useState, FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Users, Loader2, RefreshCw, ExternalLink, CheckCircle2, Clock3, XCircle, UserPlus, X, Wand2, Link2, UserMinus, ShieldOff, ShieldCheck, KeyRound, Eye, EyeOff, UserCog } from 'lucide-react';
import {
  apiListUsers, apiListRoles, apiCreateUser, apiAddExistingUser, apiRemoveUserFromSchool,
  apiRetryTeamsProvisioning, apiSyncAllTeams, apiSuspendUser, apiUnsuspendUser, apiAdminResetPassword, apiAssignUserRole, Role, UserAccount,
} from '../api';
import { generatePassword } from '../utils/generatePassword';
import { useToast } from '../toast';
import { useAuth } from '../auth';
import { Modal, modalHost } from '../components/ui/Modal';
import { SelectField } from '../components/ui/Field';

/**
 * Users (Admin) — the tenant's user accounts with their Microsoft Teams
 * provisioning status. When the platform Teams integration is configured, an
 * admin can retry a failed provisioning, bulk-sync everyone, and jump into
 * Teams for active accounts. When it is NOT configured the page stays fully
 * usable and the Teams column shows "Not configured".
 */
/** Rows per page. The full list is fetched; only a slice is rendered (mirrors ParentsPage). */
const PAGE_SIZE = 25;

/** `embedded` drops the page heading + outer width when rendered inside Administration → Utilisateurs & Rôles ("Utilisateurs") (same contract as ClassesPage / StudentRequestsPage). */
export function UsersPage({ embedded = false }: { embedded?: boolean } = {}) {
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [teamsConfigured, setTeamsConfigured] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [roles, setRoles] = useState<Role[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ fullName: '', email: '', password: '', roleId: '' });
  // "Add an existing account" — enrolling someone who already has an account
  // (possibly at another school) rather than creating a new identity.
  const [showAdd, setShowAdd] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addForm, setAddForm] = useState({ email: '', roleId: '' });

  useEffect(() => {
    if (!showCreate && !showAdd) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [showCreate, showAdd]);
  const [removing, setRemoving] = useState<string | null>(null);
  const [suspending, setSuspending] = useState<string | null>(null);
  const [resetting, setResetting] = useState<UserAccount | null>(null);
  // Role change: the user being edited, and the role picked in the dialog.
  const [changingRole, setChangingRole] = useState<UserAccount | null>(null);
  const [nextRoleId, setNextRoleId] = useState('');
  const [savingRole, setSavingRole] = useState(false);
  const toast = useToast();
  const { user: me } = useAuth();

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

  function openAdd() {
    setAddForm({ email: '', roleId: roles.find((r) => r.name === 'Teacher')?.id ?? roles[0]?.id ?? '' });
    setShowAdd(true);
  }

  /** Enrol an existing account here. Nothing about the person is created or changed. */
  async function onAdd() {
    if (!addForm.email.trim() || !addForm.roleId) {
      toast('Email and role are required.', 'error');
      return;
    }
    setAdding(true);
    try {
      const { user, alreadyMember } = await apiAddExistingUser(addForm.email.trim(), addForm.roleId);
      setShowAdd(false);
      toast(
        alreadyMember
          ? `${user?.email ?? addForm.email.trim()} was already a member — role updated.`
          : `${user?.email ?? addForm.email.trim()} was added to your school.`,
        'success',
      );
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setAdding(false);
    }
  }

  /**
   * Un-enrol someone from THIS school. Deliberately worded as removing access
   * here, not deleting the person: their account and any other school they
   * belong to are untouched.
   */
  async function onRemoveFromSchool(u: UserAccount) {
    const ok = window.confirm(
      `Remove ${u.email} from this school?\n\nTheir account is not deleted — they keep their password and any other school they belong to. They simply lose access here.`,
    );
    if (!ok) return;
    setRemoving(u.id);
    try {
      await apiRemoveUserFromSchool(u.id);
      toast(`${u.email} no longer has access to this school.`, 'success');
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setRemoving(null);
    }
  }

  /**
   * Suspend a user of THIS school. Home-tenant-only server-side (a guest whose
   * account lives at another school cannot be suspended from here — is_suspended
   * is one global flag, so this would lock them out of their home school too).
   */
  function openRoleChange(u: UserAccount) {
    setChangingRole(u);
    setNextRoleId(roles.find((r) => r.name === u.role)?.id ?? '');
  }

  async function onSaveRole(e: FormEvent) {
    e.preventDefault();
    if (!changingRole) return;
    setSavingRole(true);
    try {
      await apiAssignUserRole(changingRole.id, nextRoleId || null);
      const label = roles.find((r) => r.id === nextRoleId)?.name ?? 'no role';
      toast(`${changingRole.email} is now ${label}.`, 'success');
      setChangingRole(null);
      await reload();
    } catch (e) {
      // The server refuses a change that would leave the school with no Admin;
      // surface that message rather than a generic failure.
      toast((e as Error).message, 'error');
    } finally {
      setSavingRole(false);
    }
  }

  async function onSuspend(u: UserAccount) {
    const reason = window.prompt(`Suspend ${u.email}? They will be signed out immediately.\n\nOptional reason:`);
    if (reason === null) return;
    setSuspending(u.id);
    try {
      await apiSuspendUser(u.id, reason.trim() || undefined);
      toast(`${u.email} has been suspended.`, 'success');
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSuspending(null);
    }
  }

  async function onUnsuspend(u: UserAccount) {
    setSuspending(u.id);
    try {
      await apiUnsuspendUser(u.id);
      toast(`${u.email} can sign in again.`, 'success');
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSuspending(null);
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
   * flag the admins who have NOT yet clicked the emailed link. Only the
   * exception is shown: an "Active" badge under Admins alone read as if every
   * other user were inactive.
   */
  function activationBadge(u: UserAccount) {
    if (u.emailVerified) return null;
    return (
      <span
        className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300"
        title="This admin has not verified their email yet and cannot sign in until they do."
      >
        <Clock3 size={11} /> Pending Activation
      </span>
    );
  }

  /** Only rendered when Teams is configured — otherwise the column is hidden and the banner says why. */
  function teamsBadge(u: UserAccount) {
    switch (u.teamsStatus) {
      case 'active':
        return (
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
            <CheckCircle2 size={11} /> Active
          </span>
        );
      case 'failed':
        return (
          <span
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-500/10 dark:text-red-300"
            title={u.teamsError ?? undefined}
          >
            <XCircle size={11} /> Failed
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
            <Clock3 size={11} /> Pending
          </span>
        );
    }
  }

  const q = search.trim().toLowerCase();
  const visible = q
    ? users.filter(
        (u) => u.email.toLowerCase().includes(q)
          || (u.fullName ?? '').toLowerCase().includes(q)
          || (u.role ?? '').toLowerCase().includes(q),
      )
    : users;

  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  // Clamp rather than store a corrected page: filtering can shrink the list
  // below the current page, and a stale `page` would render an empty table.
  const safePage = Math.min(page, totalPages);
  const pageItems = visible.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const rangeStart = visible.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * PAGE_SIZE, visible.length);

  return (
    <div className={embedded ? 'space-y-6' : 'mx-auto max-w-5xl space-y-6'}>
      <div className="space-y-3">
        {embedded ? (
          // AdministrationPage already carries the h1; a second one would read as two pages.
          <p className="text-surface-500">
            Create and manage every account — admins, managers, teachers, students and parents — assign roles, and (when
            configured) provision Microsoft Teams.
          </p>
        ) : (
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Users</h1>
            <p className="mt-1 text-surface-500">
              Create and manage every account — admins, managers, teachers, students and parents — assign roles, and (when
              configured) provision Microsoft Teams.
            </p>
          </div>
        )}
        {/* A dedicated row rather than sharing a line with the description: next
            to the tab rail the content column is narrow enough that the two
            buttons used to be squeezed into their own leftover sliver and
            stack awkwardly. Full-width, they wrap left-to-right like any
            normal toolbar, right-aligned. */}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {teamsConfigured && (
            <button className="btn-secondary whitespace-nowrap" onClick={onSyncAll} disabled={syncing}>
              {syncing ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <RefreshCw size={16} className="mr-1.5" />}
              Sync All Users to Teams
            </button>
          )}
          <button className="btn-secondary whitespace-nowrap" onClick={openAdd} disabled={loading || roles.length === 0}>
            <Link2 size={16} className="mr-1.5" /> Add an existing account
          </button>
          <button className="btn-primary whitespace-nowrap" onClick={openCreate} disabled={loading || roles.length === 0}>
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

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      {/* A failed load shows the error alone — the empty card below used to
          add "No users yet." underneath it, which reads as a real answer. */}
      {!(error && !loading && users.length === 0) && (
      <div className="card p-0 overflow-hidden">
        {!loading && users.length > 0 && (
          <div className="border-b border-surface-200 p-3 dark:border-surface-800">
            <input
              className="field"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="Search users by email, name or role…"
              aria-label="Search users by email, name or role"
            />
          </div>
        )}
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
            {/* min-w: below it the table scrolls sideways instead of squeezing
                every cell until labels break mid-word. */}
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="whitespace-nowrap border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-4 py-3 font-medium">Role</th>
                  {teamsConfigured && <th className="px-4 py-3 font-medium">Teams Account</th>}
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((u) => (
                  <tr key={u.id} className="border-b border-surface-100 transition-colors last:border-0 hover:bg-surface-50 dark:border-surface-800/60 dark:hover:bg-surface-800/40">
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link to={`/dashboard/profile/${u.id}`} className="font-medium hover:underline">{u.fullName ?? u.email}</Link>
                        {/* Their account lives at another school — say so, because
                            "Remove" here un-enrols rather than deletes, and their
                            name and password are not this school's to edit. */}
                        {u.isGuest && (
                          <span
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-surface-100 px-2 py-0.5 text-xs font-medium text-surface-600 dark:bg-surface-800 dark:text-surface-300"
                            title="This account belongs to another school and was added here"
                          >
                            <Link2 size={11} /> Added account
                          </span>
                        )}
                        {u.isSuspended && (
                          <span
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-500/10 dark:text-red-300"
                            title={u.suspendedReason ?? undefined}
                          >
                            <ShieldOff size={11} /> Suspended
                          </span>
                        )}
                      </div>
                      {u.fullName && <div className="text-xs text-surface-500">{u.email}</div>}
                    </td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                      <div className="flex flex-col items-start gap-1">
                        <div className="flex items-center gap-1">
                          <span className="whitespace-nowrap">{u.role ?? <span className="text-surface-400">—</span>}</span>
                          {/* The role a member holds is per-school (Phase 28
                              memberships), so this is safe for guests too: it
                              changes what they may do HERE and nowhere else. */}
                          <button
                            className="btn-icon h-6 w-6"
                            onClick={() => openRoleChange(u)}
                            disabled={roles.length === 0}
                            title="Change role"
                            aria-label={`Change role for ${u.email}`}
                          >
                            <UserCog size={13} />
                          </button>
                        </div>
                        {u.role === 'Admin' && activationBadge(u)}
                      </div>
                    </td>
                    {teamsConfigured && <td className="px-4 py-3">{teamsBadge(u)}</td>}
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center justify-end gap-1 [&>*]:whitespace-nowrap">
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
                        {/* Offered only for added accounts: for a school's own
                            members this endpoint would move their home school,
                            which is a different (and rarer) decision. */}
                        {u.isGuest && (
                          <button
                            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:text-red-300 dark:hover:bg-red-500/10"
                            onClick={() => onRemoveFromSchool(u)}
                            disabled={removing === u.id}
                            title="Remove from this school (the account is not deleted)"
                          >
                            {removing === u.id ? <Loader2 size={13} className="animate-spin" /> : <UserMinus size={13} />}
                            Remove from school
                          </button>
                        )}
                        {/* Home-school-only, like Suspend/Unsuspend: an added
                            (guest) account's password belongs to its home
                            school, and self-service password changes go
                            through the normal "change my password" flow, not
                            this admin action. */}
                        {!u.isGuest && u.id !== me?.userId && (
                          <button
                            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800"
                            onClick={() => setResetting(u)}
                            title="Reset password"
                          >
                            <KeyRound size={13} /> Reset password
                          </button>
                        )}
                        {!u.isGuest && u.id !== me?.userId && (
                          u.isSuspended ? (
                            <button
                              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-emerald-600 hover:bg-emerald-50 disabled:opacity-50 dark:text-emerald-300 dark:hover:bg-emerald-500/10"
                              onClick={() => onUnsuspend(u)}
                              disabled={suspending === u.id}
                              title="Unsuspend"
                            >
                              {suspending === u.id ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
                              Unsuspend
                            </button>
                          ) : (
                            <button
                              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:text-red-300 dark:hover:bg-red-500/10"
                              onClick={() => onSuspend(u)}
                              disabled={suspending === u.id}
                              title="Suspend"
                            >
                              {suspending === u.id ? <Loader2 size={13} className="animate-spin" /> : <ShieldOff size={13} />}
                              Suspend
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!loading && visible.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-200 px-4 py-3 text-sm dark:border-surface-800">
            <span className="text-surface-500">
              {rangeStart}–{rangeEnd} of {visible.length}
              {q && ` (filtered from ${users.length})`}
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
      )}

      {changingRole && (
        <Modal
          onClose={() => setChangingRole(null)}
          onSubmit={onSaveRole}
          title="Change role"
          description={changingRole.fullName ? `${changingRole.fullName} · ${changingRole.email}` : changingRole.email}
          size="sm"
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setChangingRole(null)} disabled={savingRole}>
                Cancel
              </button>
              <button
                type="submit"
                className="btn-primary"
                disabled={savingRole || (roles.find((r) => r.name === changingRole.role)?.id ?? '') === nextRoleId}
              >
                {savingRole && <Loader2 size={16} className="animate-spin" />}
                {savingRole ? 'Saving…' : 'Save role'}
              </button>
            </>
          }
        >
          <div className="space-y-4">
            <SelectField
              label="Role"
              value={nextRoleId}
              onChange={(e) => setNextRoleId(e.target.value)}
              hint="Decides which modules this person can open, and what they may change, in this school."
            >
              <option value="">No role — signs in but reaches nothing</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </SelectField>
            {roles.find((r) => r.id === nextRoleId)?.name === 'Admin' && changingRole.role !== 'Admin' && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                An Admin can manage users, roles, settings and the subscription of this school.
              </p>
            )}
            {changingRole.id === me?.userId && changingRole.role === 'Admin' && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                This is your own account — changing your role away from Admin will remove your own access to this page.
              </p>
            )}
          </div>
        </Modal>
      )}

      {resetting && (
        <ResetPasswordModal
          user={resetting}
          onClose={() => setResetting(null)}
          onDone={() => setResetting(null)}
        />
      )}

      {showAdd && createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-auto bg-black/60 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget && !adding) setShowAdd(false);
          }}
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
            <div className="mb-4 flex items-start justify-between">
              <div>
                <h2 className="text-xl font-bold tracking-tight">Add an existing account</h2>
                <p className="text-sm text-surface-500">
                  Give someone who already has an EduScola account access to your school. They keep their own password —
                  nothing about their account changes.
                </p>
              </div>
              <button onClick={() => setShowAdd(false)} disabled={adding} className="text-surface-400 hover:text-surface-600">
                <X size={18} />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-sm font-medium text-surface-600 dark:text-surface-300">Email</label>
                <input
                  className="field"
                  type="email"
                  autoComplete="off"
                  placeholder="their.address@example.com"
                  value={addForm.email}
                  onChange={(e) => setAddForm((f) => ({ ...f, email: e.target.value }))}
                />
                <p className="mt-1.5 text-xs text-surface-500">
                  No account with this address yet? Use <span className="font-medium">New User</span> instead.
                </p>
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-surface-600 dark:text-surface-300">
                  Role in your school
                </label>
                <select
                  className="field"
                  value={addForm.roleId}
                  onChange={(e) => setAddForm((f) => ({ ...f, roleId: e.target.value }))}
                >
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
                <p className="mt-1.5 text-xs text-surface-500">
                  This role applies here only — it does not change what they can do at any other school.
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setShowAdd(false)} disabled={adding}>
                Cancel
              </button>
              <button className="btn-primary" onClick={onAdd} disabled={adding}>
                {adding ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Link2 size={16} className="mr-1.5" />}
                Add to my school
              </button>
            </div>
          </div>
        </div>,
        modalHost(),
      )}

      {showCreate && createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-auto bg-black/60 p-4 backdrop-blur-sm"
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
        </div>,
        modalHost(),
      )}
    </div>
  );
}

/**
 * Reset an existing account's password from the Users list itself, instead of
 * sending the admin to Settings → "Reset a user's password" and having them
 * retype the email by hand. Reuses the same admin/reset-password endpoint that
 * page already calls — this account is known to already have a login (it's in
 * this list), so there is nothing to "create", unlike SetPasswordModal's
 * create-or-reset flow for bulk-imported students/teachers/parents.
 */
export function ResetPasswordModal({
  user,
  onClose,
  onDone,
}: {
  user: UserAccount;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ emailed: boolean } | null>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  function generate() {
    const pw = generatePassword();
    setPassword(pw);
    setConfirm(pw);
    setReveal(true);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    try {
      const result = await apiAdminResetPassword(user.email, password);
      setDone(result);
      toast(`Password reset for ${user.email}`, 'success');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-auto bg-black/60 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) (done ? onDone() : onClose());
      }}
    >
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight">
              <KeyRound size={18} /> Reset password
            </h2>
            <p className="text-sm text-surface-500">
              {user.fullName || user.email}
              {user.fullName && <span className="block text-xs text-surface-400">{user.email}</span>}
            </p>
          </div>
          <button onClick={() => (done ? onDone() : onClose())} className="text-surface-400 hover:text-surface-600">
            <X size={18} />
          </button>
        </div>

        {done ? (
          <div className="space-y-3">
            <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
              Password updated.{done.emailed ? ' The new password was emailed to them.' : ' (Email was not sent — check the mail settings.)'}
            </p>
            <button className="btn-primary w-full justify-center" onClick={onDone}>
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="block text-sm font-medium text-surface-700 dark:text-surface-300">New password</label>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setReveal((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-surface-500 hover:text-surface-700 dark:hover:text-surface-300"
                  >
                    {reveal ? <EyeOff size={12} /> : <Eye size={12} />} {reveal ? 'Hide' : 'Show'}
                  </button>
                  <button
                    type="button"
                    onClick={generate}
                    className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline dark:text-brand-300"
                  >
                    <Wand2 size={12} /> Generate
                  </button>
                </div>
              </div>
              <input
                className="field font-mono"
                type={reveal ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                required
                minLength={8}
                placeholder="At least 8 characters, with letters and numbers"
                autoFocus
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Confirm password</label>
              <input
                className="field font-mono"
                type={reveal ? 'text' : 'password'}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
                required
                minLength={8}
              />
            </div>
            {error && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
            )}
            <p className="text-xs text-surface-400">Any existing sessions for this account are signed out immediately.</p>
            <button type="submit" className="btn-primary w-full justify-center" disabled={busy}>
              {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <KeyRound size={16} className="mr-1.5" />}
              {busy ? 'Saving…' : 'Reset password'}
            </button>
          </form>
        )}
      </div>
    </div>,
    modalHost(),
  );
}
