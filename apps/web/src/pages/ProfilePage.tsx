import { useEffect, useState } from 'react';
import { UserRound, Loader2, ExternalLink, CheckCircle2, Clock3, XCircle, CloudOff, ShieldCheck, MailCheck, MailX, BadgeCheck, Users } from 'lucide-react';
import { apiProfile, apiStudentMe, apiGetStudentPhoto, MyProfile } from '../api';
import { useAuth } from '../auth';
import { StudentAvatar } from '../components/StudentAvatar';

/**
 * My Profile — every authenticated role. Shows the account identity plus the
 * Microsoft Teams provisioning state: an Active/Pending/Failed badge and, for
 * active accounts, an "Open Teams" button. When the platform integration is
 * not configured the Teams card degrades to a "Not configured" note.
 */
export function ProfilePage() {
  const { user } = useAuth();
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);

  useEffect(() => {
    apiProfile()
      .then(setProfile)
      .catch((e) => setError((e as Error).message));
  }, []);

  // A Student's own face. This is an ACCOUNT page, and an account has no photo
  // — the student RECORD does, so it takes the same two hops the portals use:
  // resolve the record from the JWT email, then read its photo. Entirely
  // best-effort: /portal/student/me is enterprise-gated and the account may not
  // match a student row at all, and neither case is worth an error here.
  useEffect(() => {
    if (user?.role !== 'Student') return;
    let live = true;
    apiStudentMe()
      .then(({ student }) => apiGetStudentPhoto(String(student.id)))
      .then((p) => { if (live) setPhoto(p.photo); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [user?.role]);

  if (error) {
    return (
      <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
    );
  }
  if (!profile) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
        <Loader2 size={18} className="animate-spin" /> Loading…
      </div>
    );
  }

  const teams = profile.teams;
  const teamsBadge = !teams.configured ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-surface-100 px-2.5 py-1 text-xs font-medium text-surface-500 dark:bg-surface-800 dark:text-surface-400">
      <CloudOff size={12} /> Not configured
    </span>
  ) : teams.status === 'active' ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
      <CheckCircle2 size={12} /> Active
    </span>
  ) : teams.status === 'failed' ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 dark:bg-red-500/10 dark:text-red-300">
      <XCircle size={12} /> Failed
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
      <Clock3 size={12} /> Pending
    </span>
  );

  const displayName = profile.fullName ?? profile.email;
  const initials = displayName
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  const tile = 'flex items-start gap-3 rounded-xl border border-surface-200 bg-white p-4 shadow-sm transition-shadow hover:shadow-md dark:border-surface-700 dark:bg-surface-800/60';
  const iconBox = 'grid h-10 w-10 shrink-0 place-items-center rounded-lg';
  const label = 'text-xs font-medium uppercase tracking-wide text-surface-500';

  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">My Profile</h1>
        <p className="mt-1 text-surface-500">Your account and connected services.</p>
      </div>

      <section className="overflow-hidden rounded-2xl border border-surface-200 bg-white shadow-sm dark:border-surface-700 dark:bg-surface-900">
        <div className="relative h-28 bg-gradient-to-br from-brand-600 via-brand-500 to-accent-500">
          <div className="absolute -right-10 -top-12 h-40 w-40 rounded-full bg-white/10" />
          <div className="absolute right-24 top-10 h-24 w-24 rounded-full bg-white/10" />
        </div>
        <div className="px-6 pb-6">
          <div className="-mt-12 flex flex-wrap items-end gap-4">
            {photo ? (
              <div className="rounded-full shadow-md ring-4 ring-white dark:ring-surface-900">
                <StudentAvatar name={displayName} photo={photo} size="lg" />
              </div>
            ) : (
              <div className="grid h-24 w-24 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-500 to-accent-500 text-3xl font-semibold text-white shadow-md ring-4 ring-white dark:ring-surface-900">
                {initials || <UserRound size={38} />}
              </div>
            )}
            <div className="min-w-0 flex-1 pb-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-xl font-semibold leading-tight">{displayName}</h2>
                {profile.role && (
                  <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/20 dark:text-brand-200">
                    {profile.role}
                  </span>
                )}
              </div>
              <div className="mt-0.5 truncate text-sm leading-normal text-surface-500">{profile.email}</div>
            </div>
          </div>
          <dl className="mt-6 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
            <div className={tile}>
              <span className={`${iconBox} bg-brand-50 text-brand-600 dark:bg-brand-500/20 dark:text-brand-200`}>
                <BadgeCheck size={20} />
              </span>
              <div className="min-w-0">
                <dt className={label}>Role</dt>
                <dd className="mt-1 truncate font-semibold">{profile.role ?? '—'}</dd>
              </div>
            </div>
            <div className={tile}>
              <span className={`${iconBox} ${profile.emailVerified ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-300'}`}>
                {profile.emailVerified ? <MailCheck size={20} /> : <MailX size={20} />}
              </span>
              <div className="min-w-0">
                <dt className={label}>Email</dt>
                <dd className="mt-1 font-semibold">{profile.emailVerified ? 'Verified' : 'Unverified'}</dd>
              </div>
            </div>
            <div className={tile}>
              <span className={`${iconBox} ${profile.mfaEnabled ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-surface-100 text-surface-500 dark:bg-surface-700 dark:text-surface-300'}`}>
                <ShieldCheck size={20} />
              </span>
              <div className="min-w-0">
                <dt className={label}>Two-factor</dt>
                <dd className="mt-1 font-semibold">{profile.mfaEnabled ? 'Enabled' : 'Off'}</dd>
              </div>
            </div>
          </dl>
        </div>
      </section>

      <section className="space-y-4 rounded-2xl border border-surface-200 bg-white p-6 shadow-sm dark:border-surface-700 dark:bg-surface-900">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className={`${iconBox} bg-brand-50 text-brand-600 dark:bg-brand-500/20 dark:text-brand-200`}>
              <Users size={20} />
            </span>
            <div>
              <h2 className="text-lg font-semibold leading-tight">Microsoft Teams</h2>
              <p className="text-sm text-surface-500">Your school Teams account, provisioned automatically.</p>
            </div>
          </div>
          {teamsBadge}
        </div>
        {!teams.configured ? (
          <p className="text-sm text-surface-500">
            Teams provisioning is not configured for this platform yet. Once it is, your account will be connected
            automatically.
          </p>
        ) : teams.status === 'active' ? (
          <a
            href="https://teams.microsoft.com"
            target="_blank"
            rel="noreferrer"
            className="btn-primary inline-flex w-fit items-center"
          >
            <ExternalLink size={15} className="mr-1.5" /> Open Teams
          </a>
        ) : teams.status === 'failed' ? (
          <p className="text-sm text-red-600 dark:text-red-300">
            Provisioning failed{teams.error ? `: ${teams.error}` : ''}. Your administrator can retry it from the Users
            page.
          </p>
        ) : (
          <p className="text-sm text-surface-500">
            Your Teams account is being set up. Check back shortly — or ask your administrator to trigger it from the
            Users page.
          </p>
        )}
      </section>
    </div>
  );
}
