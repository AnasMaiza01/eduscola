import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  UserRound, Loader2, ArrowLeft, ExternalLink, CheckCircle2, Clock3, XCircle, CloudOff, ShieldCheck, ShieldOff,
  MailCheck, MailX, KeyRound, RefreshCw, Link2, UserMinus, CalendarDays, Mail, BadgeCheck, LogIn,
} from 'lucide-react';
import {
  apiGetUser, apiTeamsConfig, apiRetryTeamsProvisioning, apiSuspendUser, apiUnsuspendUser, apiRemoveUserFromSchool,
  apiImpersonateUser, startImpersonation, impersonatorSession,
  UserAccount,
} from '../api';
import { useToast } from '../toast';
import { useAuth } from '../auth';
import { ResetPasswordModal } from './UsersPage';
import { BUILTIN_ROLE_LABEL } from './RolesPage';
import { useI18n } from '../i18n';
import { HeaderFact, InfoSection, ProfileHeader, SectionTitle } from '../components/ProfileLayout';
import { AccountPhotoControls, CoverControl, RemoveAccountPhoto, useAccountAppearance } from '../components/AccountAppearance';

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
  const { t, rich, formatDate } = useI18n();
  /** Built-in role names translated; a school's own role shown as stored. */
  const roleLabel = (role: string | null | undefined) => (role ? (BUILTIN_ROLE_LABEL[role] ? t(BUILTIN_ROLE_LABEL[role]) : role) : '');

  const [user, setUser] = useState<UserAccount | null>(null);
  const [teamsConfigured, setTeamsConfigured] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [suspending, setSuspending] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [impersonating, setImpersonating] = useState(false);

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
        updated?.teamsStatus === 'active' ? t('Teams account provisioned') : t('Provisioning failed: {error}.', { error: updated?.teamsError ?? t('unknown error') }),
        updated?.teamsStatus === 'active' ? 'success' : 'error',
      );
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setRetrying(false);
    }
  }

  // Same door as the Users list row menu (feedback #456) — the server applies
  // the same refusals (Admin/Manager, suspended, self, no chaining).
  async function onImpersonate() {
    if (!user) return;
    setImpersonating(true);
    try {
      startImpersonation(await apiImpersonateUser({ userId: user.id }));
    } catch (e) {
      toast((e as Error).message, 'error');
      setImpersonating(false);
    }
  }

  async function onSuspend() {
    if (!user) return;
    const reason = window.prompt(`${t('Suspend {email}? They will be signed out immediately.', { email: user.email })}\n\n${t('Optional reason:')}`);
    if (reason === null) return;
    setSuspending(true);
    try {
      await apiSuspendUser(user.id, reason.trim() || undefined);
      toast(t('{email} has been suspended.', { email: user.email }), 'success');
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
      toast(t('{email} can sign in again.', { email: user.email }), 'success');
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
      `${t('Remove {email} from this school?', { email: user.email })}\n\n${t('Their account is not deleted — they keep their password and any other school they belong to.')} ${t('They simply lose access here.')}`,
    );
    if (!ok) return;
    setRemoving(true);
    try {
      await apiRemoveUserFromSchool(user.id);
      toast(t('{email} no longer has access to this school.', { email: user.email }), 'success');
      navigate('/dashboard/administration?tab=users');
    } catch (e) {
      toast((e as Error).message, 'error');
      setRemoving(false);
    }
  }

  const look = useAccountAppearance(id, null);
  const canEditPhoto = me?.role === 'Admin';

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
        <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
      </div>
    );
  }

  const isSelf = user.id === me?.userId;

  const teamsBadge = !teamsConfigured ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-surface-100 px-2.5 py-1 text-xs font-medium text-surface-500 dark:bg-surface-800 dark:text-surface-400">
      <CloudOff size={12} /> {t('Not configured')}
    </span>
  ) : user.teamsStatus === 'active' ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
      <CheckCircle2 size={12} /> {t('Active')}
    </span>
  ) : user.teamsStatus === 'failed' ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 dark:bg-red-500/10 dark:text-red-300">
      <XCircle size={12} /> {t('Failed')}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
      <Clock3 size={12} /> {t('Pending')}
    </span>
  );

  const memberSince = formatDate(user.createdAt);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <BackLink />

      {/* The same anatomy as every person record (ProfileLayout) — an Admin or
          Manager account looks like a student or teacher record. */}
      <ProfileHeader
        cover={look.appearance?.cover}
        coverAction={canEditPhoto ? <CoverControl userId={user.id} hasCover={!!look.appearance?.cover} onChanged={look.setAppearance} /> : undefined}
        avatar={<AccountPhotoControls userId={user.id} name={user.fullName ?? user.email} photo={look.photo} canEdit={canEditPhoto} onChanged={look.setAppearance} />}
        below={canEditPhoto ? <RemoveAccountPhoto show={!!look.appearance?.avatar} userId={user.id} onChanged={look.setAppearance} /> : undefined}
        title={user.fullName ?? user.email}
        badges={
          <>
            {user.role && (
              <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700 dark:bg-brand-500/15 dark:text-brand-200">{roleLabel(user.role)}</span>
            )}
            {user.isGuest && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-surface-100 px-2 py-0.5 text-xs font-semibold text-surface-600 dark:bg-surface-800 dark:text-surface-300"
                title={t('This account belongs to another school and was added here')}
              >
                <Link2 size={12} /> {t('Added account')}
              </span>
            )}
            {user.isSuspended && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-500/10 dark:text-red-300"
                title={user.suspendedReason ?? undefined}
              >
                <ShieldOff size={12} /> {t('Suspended')}
              </span>
            )}
          </>
        }
        contact={
          <>
            <a href={`mailto:${user.email}`} className="inline-flex items-center gap-1.5 hover:text-brand-600">
              <Mail size={14} /> {user.email}
            </a>
            <span className="inline-flex items-center gap-1.5"><CalendarDays size={14} /> {t('Member since {date}', { date: memberSince })}</span>
          </>
        }
        actions={
          <>
            {me?.role === 'Admin' && !isSelf && !user.isSuspended && user.role !== 'Admin' && user.role !== 'Manager' && !impersonatorSession() && (
              <button className="btn-secondary" onClick={() => void onImpersonate()} disabled={impersonating} title={t('Open the app as this person, without a password')}>
                {impersonating ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <LogIn size={16} className="mr-1.5" />} {t('Log in as')}
              </button>
            )}
            {!isSelf && (
              <button className="btn-secondary" onClick={() => setResetting(true)}>
                <KeyRound size={16} className="mr-1.5" /> {t('Reset password')}
              </button>
            )}
            {!user.isGuest && !isSelf && (
              user.isSuspended ? (
                <button className="inline-flex items-center rounded-lg border border-surface-200 px-4 py-2.5 text-sm font-medium text-emerald-600 hover:bg-emerald-50 disabled:opacity-50 dark:border-surface-700 dark:text-emerald-300 dark:hover:bg-emerald-500/10" onClick={onUnsuspend} disabled={suspending}>
                  {suspending ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <ShieldCheck size={16} className="mr-1.5" />} {t('Unsuspend')}
                </button>
              ) : (
                <button className="inline-flex items-center rounded-lg border border-surface-200 px-4 py-2.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-surface-700 dark:text-red-300 dark:hover:bg-red-500/10" onClick={onSuspend} disabled={suspending}>
                  {suspending ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <ShieldOff size={16} className="mr-1.5" />} {t('Suspend')}
                </button>
              )
            )}
            {user.isGuest && (
              <button className="inline-flex items-center rounded-lg border border-surface-200 px-4 py-2.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-surface-700 dark:text-red-300 dark:hover:bg-red-500/10" onClick={onRemoveFromSchool} disabled={removing}>
                {removing ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <UserMinus size={16} className="mr-1.5" />} {t('Remove from school')}
              </button>
            )}
          </>
        }
        facts={
          <>
            <HeaderFact icon={BadgeCheck} label={t('Role')} value={roleLabel(user.role)} raw={!(user.role && BUILTIN_ROLE_LABEL[user.role])} />
            <HeaderFact icon={user.emailVerified ? MailCheck : MailX} label={t('Email')} value={user.emailVerified ? t('Verified') : t('Unverified')} />
            <HeaderFact icon={ShieldCheck} label={t('Two-factor')} value={user.mfaEnabled ? t('mfa::Enabled') : t('mfa::Off')} />
            <HeaderFact icon={CalendarDays} label={t('Member since')} value={memberSince} />
          </>
        }
      />

      {isSelf && (
        <p className="text-xs text-surface-400">
          {rich('This is your own account — manage your password and two-factor settings from <link>My Profile</link> instead.', {
            link: (c) => <Link to="/dashboard/profile" className="font-medium text-brand-600 hover:underline dark:text-brand-300">{c}</Link>,
          })}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <InfoSection
          title={t('Account')}
          icon={UserRound}
          rows={[
            { label: t('Full name'), value: user.fullName ?? '' },
            { label: t('Email'), value: user.email },
            { label: t('Role in this school'), value: roleLabel(user.role) },
            { label: t('Suspension reason'), value: user.isSuspended ? user.suspendedReason ?? '' : '' },
          ]}
        />

        <section className="card space-y-4">
          <div className="flex items-center justify-between gap-3">
            <SectionTitle title={<span translate="no">Microsoft Teams</span>} icon={ExternalLink} />
            {teamsBadge}
          </div>
          {!teamsConfigured ? (
            <p className="text-sm text-surface-500">
              {t('Teams provisioning is not configured for this platform yet.')}
            </p>
          ) : user.teamsStatus === 'active' ? (
            <a href="https://teams.microsoft.com" target="_blank" rel="noreferrer" className="btn-primary inline-flex w-fit items-center">
              <ExternalLink size={15} className="mr-1.5" /> {t('Open Teams')}
            </a>
          ) : (
            <button className="btn-secondary" onClick={onRetry} disabled={retrying}>
              {retrying ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <RefreshCw size={16} className="mr-1.5" />}
              {user.teamsStatus === 'failed' ? t('Retry Teams Provisioning') : t('Provision now')}
            </button>
          )}
        </section>
      </div>

      {resetting && <ResetPasswordModal user={user} onClose={() => setResetting(false)} onDone={() => setResetting(false)} />}
    </div>
  );
}

function BackLink() {
  const { t } = useI18n();
  return (
    <Link to="/dashboard/administration?tab=users" className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-500 hover:text-surface-700 dark:hover:text-surface-300">
      <ArrowLeft size={15} /> {t('Back to Users')}
    </Link>
  );
}
