import { useEffect, useState } from 'react';
import { UserRound, Loader2, ExternalLink, CheckCircle2, Clock3, XCircle, CloudOff, ShieldCheck, MailCheck, MailX } from 'lucide-react';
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

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">My Profile</h1>
        <p className="mt-1 text-surface-500">Your account and connected services.</p>
      </div>

      <section className="card space-y-4">
        <div className="flex items-center gap-3">
          {photo ? (
            <StudentAvatar name={profile.fullName ?? profile.email} photo={photo} size="lg" />
          ) : (
            <div className="grid h-12 w-12 place-items-center rounded-full bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
              <UserRound size={22} />
            </div>
          )}
          <div>
            <div className="font-semibold">{profile.fullName ?? profile.email}</div>
            <div className="text-sm text-surface-500">{profile.email}</div>
          </div>
        </div>
        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-surface-500">Role</dt>
            <dd className="mt-0.5 font-medium">{profile.role ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-surface-500">Email</dt>
            <dd className="mt-0.5 inline-flex items-center gap-1 font-medium">
              {profile.emailVerified ? (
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
              <ShieldCheck size={14} className={profile.mfaEnabled ? 'text-emerald-500' : 'text-surface-400'} />
              {profile.mfaEnabled ? 'Enabled' : 'Off'}
            </dd>
          </div>
        </dl>
      </section>

      <section className="card space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Microsoft Teams</h2>
            <p className="text-sm text-surface-500">Your school Teams account, provisioned automatically.</p>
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
