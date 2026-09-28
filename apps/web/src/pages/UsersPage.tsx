import { useEffect, useMemo, useRef, useState, CSSProperties, FormEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import {
  Users, Loader2, RefreshCw, ExternalLink, CheckCircle2, Clock3, XCircle, UserPlus, Wand2, Link2, UserMinus,
  ShieldOff, ShieldCheck, KeyRound, Eye, EyeOff, UserCog, Search, X, MoreHorizontal, ChevronLeft, ChevronRight,
  ShieldAlert, Crown, Info, ArrowUpDown, LogIn,
} from 'lucide-react';
import {
  apiListUsers, apiListRoles, apiCreateUser, apiAddExistingUser, apiRemoveUserFromSchool,
  apiRetryTeamsProvisioning, apiSyncAllTeams, apiSuspendUser, apiUnsuspendUser, apiAdminResetPassword, apiAssignUserRole, Role, UserAccount,
  apiImpersonateUser, startImpersonation, impersonatorSession,
} from '../api';
import { generatePassword } from '../utils/generatePassword';
import { formatDate } from '../utils/format';
import { initialsOf } from '../utils/studentPhoto';
import { useToast } from '../toast';
import { useAuth } from '../auth';
import { Modal, modalHost } from '../components/ui/Modal';
import { Field, InputField, SelectField } from '../components/ui/Field';
import { Badge, BadgeTone } from '../components/ui/Badge';
import { StatCard, StatGrid } from '../components/ui/StatCard';
import { TableShell, TH_ROW, TH_CELL, TD_CELL, TR_BODY } from '../components/ui/Table';
import { Skeleton } from '../components/Skeleton';

/**
 * Users (Admin) — the tenant's user accounts with their Microsoft Teams
 * provisioning status. When the platform Teams integration is configured, an
 * admin can retry a failed provisioning, bulk-sync everyone, and jump into
 * Teams for active accounts. When it is NOT configured the page stays fully
 * usable and the Teams column is simply absent.
 */
/** Rows per page. The full list is fetched; only a slice is rendered (mirrors ParentsPage). */
const PAGE_SIZE = 25;

type StatusFilter = 'all' | 'active' | 'suspended' | 'pending' | 'guest';
type SortKey = 'name' | 'newest' | 'oldest';

/** Every dialog the page can show, as one value: two cannot be open at once. */
type Dialog =
  | { kind: 'create' }
  | { kind: 'add' }
  | { kind: 'role'; user: UserAccount }
  | { kind: 'reset'; user: UserAccount }
  | { kind: 'suspend'; user: UserAccount }
  | { kind: 'remove'; user: UserAccount };

const ROLE_TONES: Record<string, BadgeTone> = {
  Admin: 'accent',
  Manager: 'info',
  Teacher: 'success',
};

/** Colour a person's initials from a stable hash of their email — every row looks the same otherwise. */
const AVATAR_TONES = [
  'bg-brand-100 text-brand-700 dark:bg-brand-500/20 dark:text-brand-200',
  'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-200',
  'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200',
  'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200',
  'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200',
  'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-200',
];
function avatarTone(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length];
}

/** Admins must verify their email before they can sign in (when enforced); flag the ones who have not. */
function isPendingActivation(u: UserAccount): boolean {
  return u.role === 'Admin' && !u.emailVerified;
}

function displayName(u: UserAccount): string {
  return u.fullName?.trim() || u.email;
}

/** `embedded` drops the page heading + outer width when rendered inside Administration → Utilisateurs & Rôles ("Utilisateurs") (same contract as ClassesPage / StudentRequestsPage). */
export function UsersPage({ embedded = false }: { embedded?: boolean } = {}) {
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [teamsConfigured, setTeamsConfigured] = useState(false);
  const [roles, setRoles] = useState<Role[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sort, setSort] = useState<SortKey>('name');
  const [page, setPage] = useState(1);

  const [dialog, setDialog] = useState<Dialog | null>(null);
  /** The row whose action is in flight (retry / suspend / remove) — one at a time. */
  const [busyId, setBusyId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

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

  useEffect(() => {
    void reload();
  }, []);

  /**
   * Un-enrol someone from THIS school. Deliberately worded as removing access
   * here, not deleting the person: their account and any other school they
   * belong to are untouched.
   */
  async function onRemoveFromSchool(u: UserAccount) {
    setBusyId(u.id);
    try {
      await apiRemoveUserFromSchool(u.id);
      toast(`${u.email} no longer has access to this school.`, 'success');
      setDialog(null);
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  }

  /**
   * Suspend a user of THIS school. Home-tenant-only server-side (a guest whose
   * account lives at another school cannot be suspended from here — is_suspended
   * is one global flag, so this would lock them out of their home school too).
   */
  async function onSuspend(u: UserAccount, reason: string) {
    setBusyId(u.id);
    try {
      await apiSuspendUser(u.id, reason.trim() || undefined);
      toast(`${u.email} has been suspended.`, 'success');
      setDialog(null);
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function onUnsuspend(u: UserAccount) {
    setBusyId(u.id);
    try {
      await apiUnsuspendUser(u.id);
      toast(`${u.email} can sign in again.`, 'success');
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function onImpersonate(u: UserAccount) {
    setBusyId(u.id);
    try {
      startImpersonation(await apiImpersonateUser({ userId: u.id }));
    } catch (e) {
      toast((e as Error).message, 'error');
      setBusyId(null);
    }
  }

  async function onRetry(u: UserAccount) {
    setBusyId(u.id);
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
      setBusyId(null);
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

  // ---- Derived figures + filtering -------------------------------------------

  const stats = useMemo(() => ({
    total: users.length,
    admins: users.filter((u) => u.role === 'Admin').length,
    suspended: users.filter((u) => u.isSuspended).length,
    pending: users.filter(isPendingActivation).length,
    guests: users.filter((u) => u.isGuest).length,
    teamsActive: users.filter((u) => u.teamsStatus === 'active').length,
    teamsFailed: users.filter((u) => u.teamsStatus === 'failed').length,
  }), [users]);

  const hasUnassigned = useMemo(() => users.some((u) => !u.role), [users]);

  const q = search.trim().toLowerCase();
  const filtersActive = q !== '' || roleFilter !== 'all' || statusFilter !== 'all';

  const visible = useMemo(() => {
    const list = users.filter((u) => {
      if (roleFilter === 'none' ? u.role : roleFilter !== 'all' && u.role !== roleFilter) return false;
      switch (statusFilter) {
        case 'suspended': if (!u.isSuspended) return false; break;
        case 'pending': if (!isPendingActivation(u)) return false; break;
        case 'guest': if (!u.isGuest) return false; break;
        case 'active': if (u.isSuspended || isPendingActivation(u)) return false; break;
      }
      if (!q) return true;
      return u.email.toLowerCase().includes(q)
        || (u.fullName ?? '').toLowerCase().includes(q)
        || (u.role ?? '').toLowerCase().includes(q);
    });
    const byName = (a: UserAccount, b: UserAccount) => displayName(a).localeCompare(displayName(b), undefined, { sensitivity: 'base' });
    const byDate = (a: UserAccount, b: UserAccount) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    return [...list].sort(sort === 'name' ? byName : sort === 'newest' ? (a, b) => byDate(b, a) : byDate);
  }, [users, roleFilter, statusFilter, q, sort]);

  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  // Clamp rather than store a corrected page: filtering can shrink the list
  // below the current page, and a stale `page` would render an empty table.
  const safePage = Math.min(page, totalPages);
  const pageItems = visible.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const rangeStart = visible.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * PAGE_SIZE, visible.length);

  function resetFilters() {
    setSearch('');
    setRoleFilter('all');
    setStatusFilter('all');
    setPage(1);
  }
  /** Stat tiles double as one-click filters; clicking the active one clears it. */
  function toggleStatus(next: StatusFilter) {
    setStatusFilter((cur) => (cur === next ? 'all' : next));
    setPage(1);
  }

  // ---- Cells ------------------------------------------------------------------

  function statusBadges(u: UserAccount): ReactNode {
    return (
      <div className="flex flex-wrap items-center gap-1">
        {u.isSuspended ? (
          <Badge tone="danger" className={u.suspendedReason ? 'cursor-help' : ''} >
            <span title={u.suspendedReason ? `Reason: ${u.suspendedReason}` : undefined} className="inline-flex items-center gap-1">
              <ShieldOff size={11} /> Suspended
            </span>
          </Badge>
        ) : isPendingActivation(u) ? (
          <Badge tone="warning">
            <span title="This admin has not verified their email yet and cannot sign in until they do." className="inline-flex items-center gap-1">
              <Clock3 size={11} /> Pending activation
            </span>
          </Badge>
        ) : (
          <Badge tone="success"><CheckCircle2 size={11} /> Active</Badge>
        )}
        {u.mfaEnabled && (
          <Badge tone="neutral">
            <span title="Two-factor authentication is enabled" className="inline-flex items-center gap-1">
              <ShieldCheck size={11} /> 2FA
            </span>
          </Badge>
        )}
      </div>
    );
  }

  /** Only rendered when Teams is configured — otherwise the column is absent. */
  function teamsBadge(u: UserAccount): ReactNode {
    switch (u.teamsStatus) {
      case 'active':
        return <Badge tone="success"><CheckCircle2 size={11} /> Provisioned</Badge>;
      case 'failed':
        return (
          <Badge tone="danger">
            <span title={u.teamsError ?? undefined} className="inline-flex items-center gap-1"><XCircle size={11} /> Failed</span>
          </Badge>
        );
      default:
        return <Badge tone="warning"><Clock3 size={11} /> Pending</Badge>;
    }
  }

  function rowMenu(u: UserAccount): ReactNode {
    const isMe = u.id === me?.userId;
    const busy = busyId === u.id;
    const items: MenuItem[] = [
      { key: 'role', label: 'Change role', icon: <UserCog size={15} />, onSelect: () => setDialog({ kind: 'role', user: u }), disabled: roles.length === 0 },
    ];
    // "Log in as": students, teachers, parents (and custom roles) of this
    // school — never a peer Admin/Manager, a suspended account, or yourself;
    // the server enforces the same list. Hidden while already viewing as
    // someone, since that session cannot open another.
    if (!isMe && !u.isSuspended && u.role !== 'Admin' && u.role !== 'Manager' && !impersonatorSession()) {
      items.push({ key: 'impersonate', label: 'Log in as this user', icon: <LogIn size={15} />, onSelect: () => void onImpersonate(u), disabled: busy });
    }
    if (teamsConfigured) {
      items.push(
        u.teamsStatus === 'active'
          ? { key: 'teams', label: 'Open Microsoft Teams', icon: <ExternalLink size={15} />, href: 'https://teams.microsoft.com' }
          : { key: 'teams', label: u.teamsStatus === 'failed' ? 'Retry Teams provisioning' : 'Provision Teams account now', icon: <RefreshCw size={15} />, onSelect: () => onRetry(u), disabled: busy || syncing },
      );
    }
    // Home-school-only, like Suspend/Unsuspend: an added (guest) account's
    // password belongs to its home school, and self-service password changes
    // go through the normal "change my password" flow, not this admin action.
    if (!u.isGuest && !isMe) {
      items.push({ key: 'reset', label: 'Reset password', icon: <KeyRound size={15} />, onSelect: () => setDialog({ kind: 'reset', user: u }) });
      items.push(
        u.isSuspended
          ? { key: 'suspend', label: 'Lift suspension', icon: <ShieldCheck size={15} />, tone: 'success', onSelect: () => onUnsuspend(u), disabled: busy }
          : { key: 'suspend', label: 'Suspend account', icon: <ShieldOff size={15} />, tone: 'danger', onSelect: () => setDialog({ kind: 'suspend', user: u }), disabled: busy },
      );
    }
    // Offered only for added accounts: for a school's own members this
    // endpoint would move their home school, which is a different (and rarer)
    // decision.
    if (u.isGuest) {
      items.push({ key: 'remove', label: 'Remove from this school', icon: <UserMinus size={15} />, tone: 'danger', onSelect: () => setDialog({ kind: 'remove', user: u }), disabled: busy });
    }
    return <RowMenu label={`Actions for ${u.email}`} items={items} busy={busy} />;
  }

  const description = 'Create and manage every account — admins, managers, teachers, students and parents — assign roles, and (when configured) provision Microsoft Teams.';

  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      {teamsConfigured && (
        <button className="btn-secondary whitespace-nowrap" onClick={onSyncAll} disabled={syncing || loading}>
          {syncing ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
          Sync all to Teams
        </button>
      )}
      <button className="btn-secondary whitespace-nowrap" onClick={() => setDialog({ kind: 'add' })} disabled={loading || roles.length === 0}>
        <Link2 size={16} /> Add an existing account
      </button>
      <button className="btn-primary whitespace-nowrap" onClick={() => setDialog({ kind: 'create' })} disabled={loading || roles.length === 0}>
        <UserPlus size={16} /> New User
      </button>
    </div>
  );

  const teamsTile = teamsConfigured
    ? (
      <StatCard
        label="Teams accounts"
        value={stats.teamsActive}
        hint={stats.teamsFailed > 0 ? `${stats.teamsFailed} failed` : `of ${stats.total}`}
        icon={stats.teamsFailed > 0 ? <XCircle size={20} /> : <CheckCircle2 size={20} />}
        tone={stats.teamsFailed > 0 ? 'danger' : 'success'}
        loading={loading}
      />
    ) : (
      <StatCard
        label="Activation"
        value={stats.pending}
        hint={stats.pending > 0 ? 'admins awaiting email verification' : 'all admins verified'}
        icon={<Clock3 size={20} />}
        tone={stats.pending > 0 ? 'warning' : 'neutral'}
        onClick={() => toggleStatus('pending')}
        className={statusFilter === 'pending' ? 'border-brand-400 ring-2 ring-brand-500/20 dark:border-brand-500/60' : ''}
        loading={loading}
      />
    );

  return (
    <div className={embedded ? 'space-y-6' : 'mx-auto max-w-6xl space-y-6'}>
      {/* AdministrationPage already carries the h1; a second one would read as two pages. */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-2xl">
          {!embedded && <h1 className="text-2xl font-bold tracking-tight">Users</h1>}
          <p className={embedded ? 'text-surface-500' : 'mt-1 text-surface-500'}>{description}</p>
        </div>
        {actions}
      </div>

      <StatGrid>
        <StatCard
          label="Accounts"
          value={stats.total}
          hint={stats.guests > 0 ? `${stats.guests} from other schools` : 'in this school'}
          icon={<Users size={20} />}
          tone="brand"
          onClick={resetFilters}
          loading={loading}
        />
        <StatCard
          label="Administrators"
          value={stats.admins}
          hint="full access"
          icon={<Crown size={20} />}
          tone="info"
          onClick={() => { setRoleFilter((cur) => (cur === 'Admin' ? 'all' : 'Admin')); setPage(1); }}
          className={roleFilter === 'Admin' ? 'border-brand-400 ring-2 ring-brand-500/20 dark:border-brand-500/60' : ''}
          loading={loading}
        />
        <StatCard
          label="Suspended"
          value={stats.suspended}
          hint={stats.suspended > 0 ? 'cannot sign in' : 'none locked out'}
          icon={<ShieldAlert size={20} />}
          tone={stats.suspended > 0 ? 'danger' : 'neutral'}
          onClick={() => toggleStatus('suspended')}
          className={statusFilter === 'suspended' ? 'border-brand-400 ring-2 ring-brand-500/20 dark:border-brand-500/60' : ''}
          loading={loading}
        />
        {teamsTile}
      </StatGrid>

      <div className="space-y-3">
        {/* Toolbar: search + role chips + status/sort. Sits ABOVE the table card
            rather than inside it so the chips can wrap freely without
            fighting the table's horizontal scroll container. */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" aria-hidden="true" />
            <input
              className="field pl-9 pr-9"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="Search by name, email or role…"
              aria-label="Search users by email, name or role"
              disabled={loading}
            />
            {search && (
              <button
                type="button"
                onClick={() => { setSearch(''); setPage(1); }}
                className="btn-icon absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2"
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="users-status-filter">Status</label>
            <select
              id="users-status-filter"
              className="field w-auto py-2"
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value as StatusFilter); setPage(1); }}
              disabled={loading}
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="pending">Pending activation</option>
              {stats.guests > 0 && <option value="guest">Added from another school</option>}
            </select>
            <label className="sr-only" htmlFor="users-sort">Sort</label>
            <div className="relative">
              <ArrowUpDown size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-surface-400" aria-hidden="true" />
              <select
                id="users-sort"
                className="field w-auto py-2 pl-8"
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
                disabled={loading}
              >
                <option value="name">Name A–Z</option>
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
              </select>
            </div>
            <button type="button" className="btn-icon" onClick={() => void reload()} disabled={loading} title="Refresh" aria-label="Refresh the list">
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {(roles.length > 0 || hasUnassigned) && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by role">
            <RoleChip active={roleFilter === 'all'} onClick={() => { setRoleFilter('all'); setPage(1); }} count={stats.total}>
              All roles
            </RoleChip>
            {roles.map((r) => {
              const n = users.filter((u) => u.role === r.name).length;
              return (
                <RoleChip key={r.id} active={roleFilter === r.name} onClick={() => { setRoleFilter(r.name); setPage(1); }} count={n}>
                  {r.name}
                </RoleChip>
              );
            })}
            {hasUnassigned && (
              <RoleChip active={roleFilter === 'none'} onClick={() => { setRoleFilter('none'); setPage(1); }} count={users.filter((u) => !u.role).length}>
                No role
              </RoleChip>
            )}
            {filtersActive && (
              <button type="button" onClick={resetFilters} className="ml-1 inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">
                <X size={12} /> Clear filters
              </button>
            )}
          </div>
        )}

        <TableShell
          error={error}
          onRetry={() => void reload()}
          empty={!loading && visible.length === 0}
          emptyIcon={<Users size={26} />}
          emptyTitle={filtersActive ? 'No users match these filters' : 'No users yet'}
          emptyDescription={filtersActive ? 'Try a different search, or clear the filters.' : 'Create the first account, or add someone who already has one.'}
          emptyAction={
            filtersActive ? (
              <button type="button" className="btn-secondary" onClick={resetFilters}>Clear filters</button>
            ) : (
              <button type="button" className="btn-primary" onClick={() => setDialog({ kind: 'create' })} disabled={roles.length === 0}>
                <UserPlus size={16} /> New User
              </button>
            )
          }
        >
          {/* min-w: below it the table scrolls sideways instead of squeezing
              every cell until labels break mid-word. */}
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className={`whitespace-nowrap ${TH_ROW}`}>
                <th className={TH_CELL}>User</th>
                <th className={TH_CELL}>Role</th>
                <th className={TH_CELL}>Status</th>
                {teamsConfigured && <th className={TH_CELL}>Teams</th>}
                <th className={TH_CELL}>Joined</th>
                <th className={`${TH_CELL} text-right`}><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {loading
                ? Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i} className={TR_BODY}>
                    <td className={TD_CELL}>
                      <div className="flex items-center gap-3">
                        <Skeleton className="h-9 w-9 rounded-full" />
                        <div className="space-y-1.5"><Skeleton className="h-3.5 w-36" /><Skeleton className="h-3 w-44" /></div>
                      </div>
                    </td>
                    <td className={TD_CELL}><Skeleton className="h-5 w-16 rounded-full" /></td>
                    <td className={TD_CELL}><Skeleton className="h-5 w-16 rounded-full" /></td>
                    {teamsConfigured && <td className={TD_CELL}><Skeleton className="h-5 w-20 rounded-full" /></td>}
                    <td className={TD_CELL}><Skeleton className="h-3.5 w-20" /></td>
                    <td className={TD_CELL}><Skeleton className="ml-auto h-8 w-8 rounded-lg" /></td>
                  </tr>
                ))
                : pageItems.map((u) => {
                  const isMe = u.id === me?.userId;
                  return (
                    <tr key={u.id} className={TR_BODY}>
                      <td className={TD_CELL}>
                        <div className="flex items-center gap-3">
                          <div
                            className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold ${avatarTone(u.email)}`}
                            aria-hidden="true"
                          >
                            {initialsOf(displayName(u)) || <Users size={14} />}
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Link to={`/dashboard/profile/${u.id}`} className="truncate font-medium text-surface-900 hover:text-brand-600 hover:underline dark:text-surface-100 dark:hover:text-brand-300">
                                {displayName(u)}
                              </Link>
                              {isMe && <Badge tone="info">You</Badge>}
                              {/* Their account lives at another school — say so, because
                                  "Remove" here un-enrols rather than deletes, and their
                                  name and password are not this school's to edit. */}
                              {u.isGuest && (
                                <Badge tone="neutral">
                                  <span title="This account belongs to another school and was added here" className="inline-flex items-center gap-1">
                                    <Link2 size={11} /> Added account
                                  </span>
                                </Badge>
                              )}
                            </div>
                            {u.fullName && <div className="truncate text-xs text-surface-500">{u.email}</div>}
                          </div>
                        </div>
                      </td>
                      <td className={TD_CELL}>
                        <div className="flex items-center gap-1">
                          {u.role ? (
                            <Badge tone={ROLE_TONES[u.role] ?? 'neutral'}>{u.role}</Badge>
                          ) : (
                            <Badge tone="neutral" className="text-surface-400">No role</Badge>
                          )}
                          {/* The role a member holds is per-school (Phase 28
                              memberships), so this is safe for guests too: it
                              changes what they may do HERE and nowhere else. */}
                          <button
                            className="btn-icon h-7 w-7"
                            onClick={() => setDialog({ kind: 'role', user: u })}
                            disabled={roles.length === 0}
                            title="Change role"
                            aria-label={`Change role for ${u.email}`}
                          >
                            <UserCog size={14} />
                          </button>
                        </div>
                      </td>
                      <td className={TD_CELL}>{statusBadges(u)}</td>
                      {teamsConfigured && <td className={TD_CELL}>{teamsBadge(u)}</td>}
                      <td className={`${TD_CELL} whitespace-nowrap text-surface-500`}>{formatDate(u.createdAt)}</td>
                      <td className={`${TD_CELL} text-right`}>{rowMenu(u)}</td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
          {!loading && visible.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-200 px-4 py-3 text-sm dark:border-surface-800">
              <span className="text-surface-500">
                Showing <span className="font-medium text-surface-700 dark:text-surface-200">{rangeStart}–{rangeEnd}</span> of {visible.length}
                {filtersActive && visible.length !== users.length && ` (filtered from ${users.length})`}
              </span>
              {totalPages > 1 && (
                <div className="flex items-center gap-1">
                  <button
                    className="btn-icon"
                    onClick={() => setPage((x) => Math.max(1, x - 1))}
                    disabled={safePage <= 1}
                    aria-label="Previous page"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <span className="px-2 tabular-nums text-surface-500">Page {safePage} / {totalPages}</span>
                  <button
                    className="btn-icon"
                    onClick={() => setPage((x) => Math.min(totalPages, x + 1))}
                    disabled={safePage >= totalPages}
                    aria-label="Next page"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              )}
            </div>
          )}
        </TableShell>

        {!teamsConfigured && !loading && !error && (
          <p className="flex items-start gap-2 px-1 text-xs text-surface-400">
            <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              Microsoft Teams provisioning is not configured. Accounts work normally; once an operator sets the TEAMS_*
              credentials, new users get a Teams account automatically and you can sync existing ones from here.
            </span>
          </p>
        )}
      </div>

      {dialog?.kind === 'role' && (
        <ChangeRoleModal
          user={dialog.user}
          roles={roles}
          isSelf={dialog.user.id === me?.userId}
          onClose={() => setDialog(null)}
          onSaved={async () => { setDialog(null); await reload(); }}
        />
      )}

      {dialog?.kind === 'reset' && (
        <ResetPasswordModal user={dialog.user} onClose={() => setDialog(null)} onDone={() => setDialog(null)} />
      )}

      {dialog?.kind === 'suspend' && (
        <SuspendModal
          user={dialog.user}
          busy={busyId === dialog.user.id}
          onClose={() => setDialog(null)}
          onConfirm={(reason) => onSuspend(dialog.user, reason)}
        />
      )}

      {dialog?.kind === 'remove' && (
        <Modal
          onClose={() => setDialog(null)}
          title="Remove from this school"
          description={displayName(dialog.user) !== dialog.user.email ? `${displayName(dialog.user)} · ${dialog.user.email}` : dialog.user.email}
          size="sm"
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setDialog(null)} disabled={busyId === dialog.user.id}>Cancel</button>
              <button type="button" className="btn-danger" onClick={() => onRemoveFromSchool(dialog.user)} disabled={busyId === dialog.user.id}>
                {busyId === dialog.user.id ? <Loader2 size={16} className="animate-spin" /> : <UserMinus size={16} />}
                Remove from school
              </button>
            </>
          }
        >
          <p className="text-sm text-surface-600 dark:text-surface-300">
            They lose access to this school only. Their account is <span className="font-medium">not deleted</span> — they keep
            their password and any other school they belong to.
          </p>
        </Modal>
      )}

      {dialog?.kind === 'add' && (
        <AddExistingModal roles={roles} onClose={() => setDialog(null)} onAdded={async () => { setDialog(null); await reload(); }} />
      )}

      {dialog?.kind === 'create' && (
        <CreateUserModal roles={roles} onClose={() => setDialog(null)} onCreated={async () => { setDialog(null); await reload(); }} />
      )}
    </div>
  );
}

// ---- Toolbar pieces -------------------------------------------------------------

function RoleChip({ active, count, onClick, children }: { active: boolean; count: number; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50 '
        + (active
          ? 'border-brand-600 bg-brand-600 text-white shadow-sm dark:border-brand-500 dark:bg-brand-500'
          : 'border-surface-200 bg-white text-surface-600 hover:border-surface-300 hover:bg-surface-50 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-300 dark:hover:bg-surface-800')
      }
    >
      {children}
      <span className={'rounded-full px-1.5 text-[10px] tabular-nums ' + (active ? 'bg-white/20' : 'bg-surface-100 text-surface-500 dark:bg-surface-800 dark:text-surface-400')}>
        {count}
      </span>
    </button>
  );
}

// ---- Row action menu ------------------------------------------------------------

interface MenuItem {
  key: string;
  label: string;
  icon: ReactNode;
  onSelect?: () => void;
  /** External link instead of an action (Open Teams). */
  href?: string;
  tone?: 'default' | 'danger' | 'success';
  disabled?: boolean;
}

/**
 * The "⋯" menu at the end of each row. Rendered through a portal with FIXED
 * coordinates rather than `absolute` under the button: the table lives inside
 * TableShell's `overflow-x-auto` container, which clips anything hanging below
 * the last rows. Closes on outside click, Escape, resize, or ANY scroll (a
 * fixed menu would otherwise drift away from its row).
 */
function RowMenu({ label, items, busy }: { label: string; items: MenuItem[]; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties>({});
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  function toggle() {
    if (open) { setOpen(false); return; }
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const estimatedHeight = 8 + items.length * 40;
    const right = Math.max(8, window.innerWidth - r.right);
    setStyle(
      r.bottom + 4 + estimatedHeight > window.innerHeight
        ? { position: 'fixed', bottom: window.innerHeight - r.top + 4, right }
        : { position: 'fixed', top: r.bottom + 4, right },
    );
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); btnRef.current?.focus(); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const focusable = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? []);
      if (focusable.length === 0) return;
      e.preventDefault();
      const i = focusable.indexOf(document.activeElement as HTMLElement);
      const next = e.key === 'ArrowDown' ? (i + 1) % focusable.length : (i - 1 + focusable.length) % focusable.length;
      focusable[next].focus();
    };
    const close = () => setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    // capture: the scroll that matters is the table's own container, not the window.
    document.addEventListener('scroll', close, true);
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      document.removeEventListener('scroll', close, true);
    };
  }, [open]);

  const toneCls: Record<NonNullable<MenuItem['tone']>, string> = {
    default: 'text-surface-700 hover:bg-surface-100 dark:text-surface-200 dark:hover:bg-surface-800',
    danger: 'text-red-600 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-500/10',
    success: 'text-emerald-600 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-500/10',
  };
  const itemCls = 'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition focus-visible:outline-none focus-visible:bg-surface-100 disabled:cursor-not-allowed disabled:opacity-50 dark:focus-visible:bg-surface-800 ';

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="btn-icon"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title="Actions"
      >
        {busy ? <Loader2 size={16} className="animate-spin" /> : <MoreHorizontal size={16} />}
      </button>
      {open && createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          style={style}
          className="z-[60] w-60 rounded-xl border border-surface-200 bg-white p-1 shadow-elevated dark:border-surface-700 dark:bg-surface-900"
        >
          {items.map((it) => (
            it.href ? (
              <a
                key={it.key}
                role="menuitem"
                href={it.href}
                target="_blank"
                rel="noreferrer"
                onClick={() => setOpen(false)}
                className={itemCls + toneCls[it.tone ?? 'default']}
              >
                {it.icon} {it.label}
              </a>
            ) : (
              <button
                key={it.key}
                role="menuitem"
                type="button"
                disabled={it.disabled}
                onClick={() => { setOpen(false); it.onSelect?.(); }}
                className={itemCls + toneCls[it.tone ?? 'default']}
              >
                {it.icon} {it.label}
              </button>
            )
          ))}
        </div>,
        modalHost(),
      )}
    </>
  );
}

// ---- Dialogs --------------------------------------------------------------------

/**
 * Password input with the show/hide toggle INSIDE the field and "Generate" in
 * the hint line. The controls used to sit inside the <label>, which is invalid
 * HTML (a button is itself labelable) and made a click on "Show" also focus
 * the input through label activation.
 */
function PasswordField({
  label, value, onChange, reveal, onToggleReveal, onGenerate, hint, placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  reveal: boolean;
  onToggleReveal: () => void;
  onGenerate: () => void;
  hint?: ReactNode;
  placeholder?: string;
}) {
  return (
    <Field
      label={label}
      required
      hint={
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span>{hint ?? 'At least 8 characters, with letters and numbers.'}</span>
          <button
            type="button"
            onClick={onGenerate}
            className="inline-flex items-center gap-1 font-medium text-brand-600 hover:underline dark:text-brand-300"
          >
            <Wand2 size={12} /> Generate a strong password
          </button>
        </span>
      }
    >
      {(a11y) => (
        <div className="relative">
          <input
            {...a11y}
            className="field pr-11 font-mono"
            type={reveal ? 'text' : 'password'}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            autoComplete="new-password"
            required
            minLength={8}
            placeholder={placeholder}
          />
          <button
            type="button"
            onClick={onToggleReveal}
            className="btn-icon absolute right-1.5 top-1/2 h-8 w-8 -translate-y-1/2"
            aria-label={reveal ? 'Hide password' : 'Show password'}
            title={reveal ? 'Hide' : 'Show'}
          >
            {reveal ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
      )}
    </Field>
  );
}

function ChangeRoleModal({
  user, roles, isSelf, onClose, onSaved,
}: {
  user: UserAccount; roles: Role[]; isSelf: boolean; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const toast = useToast();
  const currentId = roles.find((r) => r.name === user.role)?.id ?? '';
  const [nextRoleId, setNextRoleId] = useState(currentId);
  const [saving, setSaving] = useState(false);
  const nextName = roles.find((r) => r.id === nextRoleId)?.name;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiAssignUserRole(user.id, nextRoleId || null);
      toast(`${user.email} is now ${nextName ?? 'without a role'}.`, 'success');
      await onSaved();
    } catch (err) {
      // The server refuses a change that would leave the school with no Admin;
      // surface that message rather than a generic failure.
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={onSubmit}
      title="Change role"
      description={user.fullName ? `${user.fullName} · ${user.email}` : user.email}
      size="sm"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving || currentId === nextRoleId}>
            {saving && <Loader2 size={16} className="animate-spin" />}
            {saving ? 'Saving…' : 'Save role'}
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
        {nextName === 'Admin' && user.role !== 'Admin' && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
            An Admin can manage users, roles, settings and the subscription of this school.
          </p>
        )}
        {isSelf && user.role === 'Admin' && nextName !== 'Admin' && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
            This is your own account — changing your role away from Admin will remove your own access to this page.
          </p>
        )}
      </div>
    </Modal>
  );
}

function SuspendModal({
  user, busy, onClose, onConfirm,
}: {
  user: UserAccount; busy: boolean; onClose: () => void; onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <Modal
      onClose={onClose}
      onSubmit={(e) => { e.preventDefault(); onConfirm(reason); }}
      title="Suspend account"
      description={user.fullName ? `${user.fullName} · ${user.email}` : user.email}
      size="sm"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn-danger" disabled={busy}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <ShieldOff size={16} />}
            Suspend
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-surface-600 dark:text-surface-300">
          They are signed out immediately and cannot sign in again until the suspension is lifted from this page.
        </p>
        <Field label="Reason" hint="Optional — shown to admins on this page, not to the person.">
          {(a11y) => (
            <textarea
              {...a11y}
              className="field min-h-[5rem] resize-y"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Left the institution at the end of the semester"
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}

/** Enrol an existing account here. Nothing about the person is created or changed. */
function AddExistingModal({ roles, onClose, onAdded }: { roles: Role[]; onClose: () => void; onAdded: () => Promise<void> }) {
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState(roles.find((r) => r.name === 'Teacher')?.id ?? roles[0]?.id ?? '');
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!email.trim() || !roleId) {
      toast('Email and role are required.', 'error');
      return;
    }
    setBusy(true);
    try {
      const { user, alreadyMember } = await apiAddExistingUser(email.trim(), roleId);
      toast(
        alreadyMember
          ? `${user?.email ?? email.trim()} was already a member — role updated.`
          : `${user?.email ?? email.trim()} was added to your school.`,
        'success',
      );
      await onAdded();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={onSubmit}
      title="Add an existing account"
      description="Give someone who already has an EduScola account access to your school. They keep their own password — nothing about their account changes."
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Link2 size={16} />}
            Add to my school
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <InputField
          label="Email"
          type="email"
          autoComplete="off"
          placeholder="their.address@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          hint={<>No account with this address yet? Use <span className="font-medium">New User</span> instead.</>}
        />
        <SelectField
          label="Role in your school"
          value={roleId}
          onChange={(e) => setRoleId(e.target.value)}
          hint="This role applies here only — it does not change what they can do at any other school."
          required
        >
          {roles.map((r) => (
            <option key={r.id} value={r.id}>{r.name}</option>
          ))}
        </SelectField>
      </div>
    </Modal>
  );
}

function CreateUserModal({ roles, onClose, onCreated }: { roles: Role[]; onClose: () => void; onCreated: () => Promise<void> }) {
  const toast = useToast();
  const [form, setForm] = useState({ fullName: '', email: '', password: '', roleId: roles.find((r) => r.name === 'Teacher')?.id ?? roles[0]?.id ?? '' });
  const [reveal, setReveal] = useState(true);
  const [busy, setBusy] = useState(false);
  const roleName = roles.find((r) => r.id === form.roleId)?.name;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!form.email.trim() || !form.password || !form.roleId) {
      toast('Email, password and role are required.', 'error');
      return;
    }
    setBusy(true);
    try {
      const { user, verificationSent } = await apiCreateUser({
        email: form.email.trim(),
        password: form.password,
        roleId: form.roleId,
        fullName: form.fullName.trim() || undefined,
      });
      if (verificationSent) {
        toast('An activation email has been sent to the user. They must verify their email before logging in.', 'success');
      } else {
        toast(`Created ${user?.email ?? form.email.trim()}.`, 'success');
      }
      await onCreated();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={onSubmit}
      title="New user"
      description="Create an account in your school and give it a role."
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <UserPlus size={16} />}
            Create user
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <InputField
          label="Full name"
          placeholder="Optional"
          autoComplete="off"
          value={form.fullName}
          onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
        />
        <InputField
          label="Email"
          type="email"
          autoComplete="off"
          value={form.email}
          onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
          required
        />
        <PasswordField
          label="Temporary password"
          value={form.password}
          onChange={(v) => setForm((f) => ({ ...f, password: v }))}
          reveal={reveal}
          onToggleReveal={() => setReveal((v) => !v)}
          onGenerate={() => { setForm((f) => ({ ...f, password: generatePassword() })); setReveal(true); }}
          hint="Share it with them securely — they can change it once signed in."
        />
        <SelectField
          label="Role"
          value={form.roleId}
          onChange={(e) => setForm((f) => ({ ...f, roleId: e.target.value }))}
          required
          hint={roleName === 'Admin' ? 'Admins must verify their email before signing in — an activation link is emailed on creation.' : undefined}
        >
          {roles.map((r) => (
            <option key={r.id} value={r.id}>{r.name}</option>
          ))}
        </SelectField>
      </div>
    </Modal>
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

  const close = done ? onDone : onClose;

  return (
    <Modal
      onClose={close}
      onSubmit={done ? undefined : onSubmit}
      title={<span className="inline-flex items-center gap-2"><KeyRound size={18} /> Reset password</span>}
      description={user.fullName ? `${user.fullName} · ${user.email}` : user.email}
      size="sm"
      footer={
        done ? (
          <button type="button" className="btn-primary" onClick={onDone}>Done</button>
        ) : (
          <>
            <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />}
              {busy ? 'Saving…' : 'Reset password'}
            </button>
          </>
        )
      }
    >
      {done ? (
        <p className="flex items-start gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
          <span>Password updated.{done.emailed ? ' The new password was emailed to them.' : ' (Email was not sent — check the mail settings.)'}</span>
        </p>
      ) : (
        <div className="space-y-4">
          <PasswordField
            label="New password"
            value={password}
            onChange={setPassword}
            reveal={reveal}
            onToggleReveal={() => setReveal((v) => !v)}
            onGenerate={generate}
            placeholder="At least 8 characters, with letters and numbers"
          />
          <Field label="Confirm password" required error={error}>
            {(a11y) => (
              <input
                {...a11y}
                className="field font-mono"
                type={reveal ? 'text' : 'password'}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
                required
                minLength={8}
              />
            )}
          </Field>
          <p className="text-xs text-surface-400">Any existing sessions for this account are signed out immediately.</p>
        </div>
      )}
    </Modal>
  );
}
