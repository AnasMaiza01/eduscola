import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  UserRound, Loader2, ArrowLeft, ExternalLink, CheckCircle2, Clock3, XCircle, CloudOff, ShieldCheck, ShieldOff,
  MailCheck, MailX, KeyRound, RefreshCw, Link2, UserMinus, CalendarDays,
} from 'lucide-react';
import {
  apiGetUser, apiTeamsConfig, apiRetryTeamsProvisioning, apiSuspendUser, apiUnsuspendUser, apiRemoveUserFromSchool,
  UserAccount,
} from '../api';
import { useToast } from '../toast';
import { useAuth } from '../auth';
import { ResetPasswordModal } from './UsersPage';

/**
 * One account's full detail — reached from the Users list (every row links
 * here, replacing the old per-role /dashboard/students|teachers|parents/:id
 * split for THIS entry point: Admin/Manager accounts had no detail view at
 * all, so this is one consistent target regardless of role instead of three
 * separate routes plus a gap). Admin-only, mirroring UsersController's guard.
 * Consolidates the row actions from the Users list (reset password,
 * suspend/unsuspend, Teams retry, remove-from-school) into one page instead
 * of a crowded actions column.
 */
export function UserProfilePage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const { user: me } = useAuth();

  const [user, setUser] = useState<UserAccount | null>(null);
  const [teamsConfigured, setTeamsConfigured] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [suspending, setSuspending] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [resetting, setResetting] = useState(false);

  async function reload() {
    if (!id) return;
    try {
      const [u, configured] = await Promise.all([apiGetUser(id), apiTeamsConfig()]);
      setUser(u);
      setTeamsConfigured(configured);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function onRetry() {
    if (!user) return;
    setRetrying(true);
    try {
      const updated = await apiRetryTeamsProvisioning(user.id);
      if (updated) setUser(updated);
      toast(
        updated?.teamsStatus === 'active' ? 'Teams account provisioned' : `Provisioning failed: ${updated?.teamsError ?? 'unknown error'}`,
        updated?.teamsStatus === 'active' ? 'success' : 'error',
      );
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setRetrying(false);
    }
  }

  async function onSuspend() {
    if (!user) return;
    const reason = window.prompt(`Suspend ${user.email}? They will be signed out immediately.\n\nOptional reason:`);
    if (reason === null) return;
    setSuspending(true);
    try {
      await apiSuspendUser(user.id, reason.trim() || undefined);
      toast(`${user.email} has been suspended.`, 'success');
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSuspending(false);
    }
  }

  async function onUnsuspend() {
    if (!user) return;
    setSuspending(true);
    try {
      await apiUnsuspendUser(user.id);
      toast(`${user.email} can sign in again.`, 'success');
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSuspending(false);
    }
  }

  async function onRemoveFromSchool() {
    if (!user) return;
    const ok = window.confirm(
      `Remove ${user.email} from this school?\n\nTheir account is not deleted — they keep their password and any other school they belong to. They simply lose access here.`,
    );
    if (!ok) return;
    setRemoving(true);
    try {
      await apiRemoveUserFromSchool(user.id);
      toast(`${user.email} no longer has access to this school.`, 'success');
      navigate('/dashboard/administration?tab=users');
    } catch (e) {
      toast((e as Error).message, 'error');
      setRemoving(false);
    }
  }

  if (error) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <BackLink />
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      </div>
    );
  }
  if (!user) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
        <Loader2 size={18} className="animate-spin" /> Loading…
      </div>
    );
  }

  const isSelf = user.id === me?.userId;

  const teamsBadge = !teamsConfigured ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-surface-100 px-2.5 py-1 text-xs font-medium text-surface-500 dark:bg-surface-800 dark:text-surface-400">
      <CloudOff size={12} /> Not configured
    </span>
  ) : user.teamsStatus === 'active' ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
      <CheckCircle2 size={12} /> Active
    </span>
  ) : user.teamsStatus === 'failed' ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 dark:bg-red-500/10 dark:text-red-300">
      <XCircle size={12} /> Failed
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
      <Clock3 size={12} /> Pending
    </span>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <BackLink />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{user.fullName ?? user.email}</h1>
          <p className="mt-1 text-surface-500">{user.email}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {user.isGuest && (
            <span
              className="inline-flex items-center gap-1 rounded-full bg-surface-100 px-2.5 py-1 text-xs font-medium text-surface-600 dark:bg-surface-800 dark:text-surface-300"
              title="This account belongs to another school and was added here"
            >
              <Link2 size={12} /> Added account
            </span>
          )}
          {user.isSuspended && (
            <span
              className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 dark:bg-red-500/10 dark:text-red-300"
              title={user.suspendedReason ?? undefined}
            >
              <ShieldOff size={12} /> Suspended
            </span>
          )}
        </div>
      </div>

      <section className="card space-y-4">
        <div className="flex items-center gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-full bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
            <UserRound size={22} />
          </div>
          <div>
            <div className="font-semibold">{user.fullName ?? user.email}</div>
            <div className="text-sm text-surface-500">{user.role ?? '—'}</div>
          </div>
        </div>
        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-surface-500">Role in this school</dt>
            <dd className="mt-0.5 font-medium">{user.role ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-surface-500">Email</dt>
            <dd className="mt-0.5 inline-flex items-center gap-1 font-medium">
              {user.emailVerified ? (
                <>
                  <MailCheck size={14} className="text-emerald-500" /> Verified
                </>
              ) : (
                <>
                  <MailX size={14} className="text-amber-500" /> Unverified
                </>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-surface-500">Two-factor</dt>
            <dd className="mt-0.5 inline-flex items-center gap-1 font-medium">
              <ShieldCheck size={14} className={user.mfaEnabled ? 'text-emerald-500' : 'text-surface-400'} />
              {user.mfaEnabled ? 'Enabled' : 'Off'}
            </dd>
          </div>
          <div>
            <dt className="text-surface-500">Member since</dt>
            <dd className="mt-0.5 inline-flex items-center gap-1 font-medium">
              <CalendarDays size={14} className="text-surface-400" /> {new Date(user.createdAt).toLocaleDateString()}
            </dd>
          </div>
        </dl>
      </section>

      <section className="card space-y-3">
        <h2 className="text-lg font-semibold">Account actions</h2>
        <div className="flex flex-wrap gap-2">
          {!user.isGuest && !isSelf && (
            <button className="btn-secondary" onClick={() => setResetting(true)}>
              <KeyRound size={16} className="mr-1.5" /> Reset password
            </button>
          )}
          {!user.isGuest && !isSelf && (
            user.isSuspended ? (
              <button className="inline-flex items-center rounded-lg border border-surface-200 px-4 py-2.5 text-sm font-medium text-emerald-600 hover:bg-emerald-50 disabled:opacity-50 dark:border-surface-700 dark:text-emerald-300 dark:hover:bg-emerald-500/10" onClick={onUnsuspend} disabled={suspending}>
                {suspending ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <ShieldCheck size={16} className="mr-1.5" />} Unsuspend
              </button>
            ) : (
              <button className="inline-flex items-center rounded-lg border border-surface-200 px-4 py-2.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-surface-700 dark:text-red-300 dark:hover:bg-red-500/10" onClick={onSuspend} disabled={suspending}>
                {suspending ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <ShieldOff size={16} className="mr-1.5" />} Suspend
              </button>
            )
          )}
          {user.isGuest && (
            <button className="inline-flex items-center rounded-lg border border-surface-200 px-4 py-2.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-surface-700 dark:text-red-300 dark:hover:bg-red-500/10" onClick={onRemoveFromSchool} disabled={removing}>
              {removing ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <UserMinus size={16} className="mr-1.5" />} Remove from school
            </button>
          )}
        </div>
        {isSelf && (
          <p className="text-xs text-surface-400">
            This is your own account — manage your password and two-factor settings from{' '}
            <Link to="/dashboard/settings" className="font-medium text-brand-600 hover:underline dark:text-brand-300">Settings</Link> instead.
          </p>
        )}
      </section>

      <section className="card space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Microsoft Teams</h2>
            <p className="text-sm text-surface-500">Teams account, provisioned automatically.</p>
          </div>
          {teamsBadge}
        </div>
        {!teamsConfigured ? (
          <p className="text-sm text-surface-500">
            Teams provisioning is not configured for this platform yet.
          </p>
        ) : user.teamsStatus === 'active' ? (
          <a href="https://teams.microsoft.com" target="_blank" rel="noreferrer" className="btn-primary inline-flex w-fit items-center">
            <ExternalLink size={15} className="mr-1.5" /> Open Teams
          </a>
        ) : (
          <button className="btn-secondary" onClick={onRetry} disabled={retrying}>
            {retrying ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <RefreshCw size={16} className="mr-1.5" />}
            {user.teamsStatus === 'failed' ? 'Retry Teams Provisioning' : 'Provision now'}
          </button>
        )}
      </section>

      {resetting && <ResetPasswordModal user={user} onClose={() => setResetting(false)} onDone={() => setResetting(false)} />}
    </div>
  );
}

function BackLink() {
  return (
    <Link to="/dashboard/administration?tab=users" className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-500 hover:text-surface-700 dark:hover:text-surface-300">
      <ArrowLeft size={15} /> Back to Users
    </Link>
  );
}
