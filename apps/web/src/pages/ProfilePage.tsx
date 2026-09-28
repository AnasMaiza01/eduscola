import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  UserRound, Loader2, ExternalLink, CheckCircle2, Clock3, XCircle, CloudOff, ShieldCheck, MailCheck, MailX, BadgeCheck,
  Users, KeyRound, Building2, Home, ArrowRightLeft, CalendarDays, Settings, Lock,
} from 'lucide-react';
import {
  apiProfile, apiStudentMe, apiGetStudentPhoto, apiListMyMemberships, apiSwitchSchool, landAfterSchoolSwitch,
  MyProfile, SchoolMembership,
} from '../api';
import { useAuth } from '../auth';
import { StudentAvatar } from '../components/StudentAvatar';
import { ChangePasswordModal } from '../components/ChangePasswordModal';
import { MfaCard } from '../components/MfaCard';
import { Badge, BadgeTone } from '../components/ui/Badge';
import { ErrorState } from '../components/ui/States';
import { Skeleton } from '../components/Skeleton';
import { useI18n } from '../i18n';
import { initialsOf } from '../utils/studentPhoto';

const ROLE_TONES: Record<string, BadgeTone> = {
  Admin: 'accent',
  Manager: 'info',
  Teacher: 'success',
};

/**
 * My Profile — every authenticated role. The account's identity, its security
 * (password + two-factor, which used to live on the Admin-only Settings page,
 * leaving every other role with no way to enrol 2FA), the schools this account
 * belongs to, and the Microsoft Teams provisioning state. When the platform
 * integration is not configured the Teams card degrades to a "Not configured"
 * note.
 */
/** A date in the interface language ("13 juil. 2026" in French — the shared
 *  formatDate is English-only, which printed "13 Jul 2026" in a French sentence). */
function useLocalDate() {
  const { lang } = useI18n();
  return (value: unknown): string => {
    if (value == null || value === '') return '—';
    const d = new Date(String(value));
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  };
}

export function ProfilePage() {
  const { user } = useAuth();
  const { t } = useI18n();
  const formatDate = useLocalDate();
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [changingPassword, setChangingPassword] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    setError(null);
    apiProfile()
      .then(setProfile)
      .catch((e) => setError((e as Error).message));
  }, [reloadKey]);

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
      <div className="mx-auto max-w-4xl">
        <ErrorState
          title="Could not load your profile"
          description={error}
          action={<button type="button" className="btn-secondary" onClick={() => setReloadKey((k) => k + 1)}>Try again</button>}
        />
      </div>
    );
  }

  const displayName = profile ? (profile.fullName?.trim() || profile.email) : '';
  const initials = initialsOf(profile?.fullName) || (profile ? profile.email[0]!.toUpperCase() : '');

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">My Profile</h1>
          <p className="mt-1 text-surface-500">Your account, its security and the services connected to it.</p>
        </div>
        {user?.role === 'Admin' && (
          <Link to="/dashboard/administration?tab=users" className="btn-secondary whitespace-nowrap">
            <Users size={16} /> Manage users
          </Link>
        )}
      </div>

      {/* Identity hero. */}
      <section className="overflow-hidden rounded-2xl border border-surface-200 bg-white shadow-card dark:border-surface-800 dark:bg-surface-900">
        {/* overflow-hidden: the decorative circles spilled out of the banner and
            painted a stray disc over the identity row (feedback #462). */}
        <div className="relative h-28 overflow-hidden bg-gradient-to-br from-brand-600 via-brand-500 to-accent-500">
          <div className="absolute -right-10 -top-12 h-40 w-40 rounded-full bg-white/10" aria-hidden="true" />
          <div className="absolute right-24 top-10 h-24 w-24 rounded-full bg-white/10" aria-hidden="true" />
        </div>
        {/* `relative`: the hero above is positioned (for its decorative circles), so
            without this the avatar's negative-margin overlap paints BEHIND it. */}
        <div className="relative px-6 pb-6">
          {/* Only the AVATAR overlaps the banner; the name sits below it on white
              (it used to be pulled up too and ran over the banner's edge). */}
          <div className="flex flex-wrap items-start gap-4">
            {!profile ? (
              <Skeleton className="-mt-12 h-24 w-24 rounded-full ring-4 ring-white dark:ring-surface-900" />
            ) : photo ? (
              <div className="-mt-12 rounded-full shadow-md ring-4 ring-white dark:ring-surface-900">
                <StudentAvatar name={displayName} photo={photo} size="lg" />
              </div>
            ) : (
              <div className="-mt-12 grid h-24 w-24 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-500 to-accent-500 text-3xl font-semibold text-white shadow-md ring-4 ring-white dark:ring-surface-900">
                {initials || <UserRound size={38} />}
              </div>
            )}
            <div className="min-w-0 flex-1 pt-3">
              {!profile ? (
                <div className="space-y-2"><Skeleton className="h-6 w-48" /><Skeleton className="h-4 w-64" /></div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-xl font-semibold leading-tight">{displayName}</h2>
                    {profile.role && <Badge tone={ROLE_TONES[profile.role] ?? 'neutral'}>{profile.role}</Badge>}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-surface-500">
                    <span className="truncate">{profile.email}</span>
                    {user?.school && (
                      <span className="inline-flex items-center gap-1"><Building2 size={13} /> {user.school}</span>
                    )}
                    <span className="inline-flex items-center gap-1"><CalendarDays size={13} /> {t('Member since')} {formatDate(profile.createdAt)}</span>
                  </div>
                </>
              )}
            </div>
          </div>

          <dl className="mt-6 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
            <FactTile
              icon={<BadgeCheck size={20} />}
              tone="brand"
              label="Role"
              value={profile ? (profile.role ?? '—') : null}
              hint={profile?.role ? 'in this school' : 'no role assigned yet'}
            />
            <FactTile
              icon={profile?.emailVerified ? <MailCheck size={20} /> : <MailX size={20} />}
              tone={!profile ? 'neutral' : profile.emailVerified ? 'success' : 'warning'}
              label="Email"
              value={profile ? (profile.emailVerified ? 'Verified' : 'Unverified') : null}
              hint={profile?.emailVerified ? 'address confirmed' : 'activation link in your inbox'}
            />
            <FactTile
              icon={<ShieldCheck size={20} />}
              tone={!profile ? 'neutral' : profile.mfaEnabled ? 'success' : 'neutral'}
              label="Two-factor"
              value={profile ? (profile.mfaEnabled ? 'Enabled' : 'Off') : null}
              hint={profile?.mfaEnabled ? 'app code at sign-in' : 'set it up below'}
            />
          </dl>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-5">
        {/* Security column. */}
        <div className="space-y-6 lg:col-span-3">
          <section className="card space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/20 dark:text-brand-200">
                  <Lock size={20} />
                </span>
                <div>
                  <h2 className="text-lg font-semibold leading-tight">Password</h2>
                  <p className="text-sm text-surface-500">Choose a new password for this account. Your current one is required.</p>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-surface-200 bg-surface-50 px-4 py-3 dark:border-surface-700 dark:bg-surface-800/60">
              <div className="min-w-0 text-sm">
                <div className="font-medium">Sign-in password</div>
                <div className="text-xs text-surface-500">Every other session on this account is signed out when it changes.</div>
              </div>
              <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => setChangingPassword(true)}>
                <KeyRound size={16} /> Change password
              </button>
            </div>
          </section>

          <MfaCard onChange={(enabled) => setProfile((p) => (p ? { ...p, mfaEnabled: enabled } : p))} />
        </div>

        {/* Memberships + connected services column. */}
        <div className="space-y-6 lg:col-span-2">
          <MySchoolsCard currentTenantId={user?.tenantId ?? null} />
          <TeamsCard profile={profile} />
        </div>
      </div>

      {changingPassword && <ChangePasswordModal onClose={() => setChangingPassword(false)} />}
    </div>
  );
}

const FACT_TONES = {
  neutral: 'bg-surface-100 text-surface-500 dark:bg-surface-700 dark:text-surface-300',
  brand: 'bg-brand-50 text-brand-600 dark:bg-brand-500/20 dark:text-brand-200',
  success: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300',
  warning: 'bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-300',
} as const;

function FactTile({
  icon, tone, label, value, hint,
}: {
  icon: React.ReactNode; tone: keyof typeof FACT_TONES; label: string; value: string | null; hint?: string;
}) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-surface-200 bg-white p-4 shadow-sm transition-shadow hover:shadow-md dark:border-surface-700 dark:bg-surface-800/60">
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${FACT_TONES[tone]}`} aria-hidden="true">{icon}</span>
      <div className="min-w-0">
        <dt className="text-xs font-medium uppercase tracking-wide text-surface-500">{label}</dt>
        {value === null ? (
          <Skeleton className="mt-1.5 h-5 w-20" />
        ) : (
          <dd className="mt-1 truncate font-semibold">{value}</dd>
        )}
        {hint && value !== null && <dd className="mt-0.5 truncate text-xs text-surface-400">{hint}</dd>}
      </div>
    </div>
  );
}

/**
 * The schools this account belongs to (one account, several schools). The
 * header already has a switcher, but it is a bare <select> that only appears
 * with 2+ schools; here each school is spelled out with the role held THERE,
 * which differs from school to school.
 */
function MySchoolsCard({ currentTenantId }: { currentTenantId: string | null }) {
  const [memberships, setMemberships] = useState<SchoolMembership[] | null>(null);
  const [current, setCurrent] = useState<string>(currentTenantId ?? '');
  const [switching, setSwitching] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    apiListMyMemberships()
      .then(({ current, memberships }) => { if (live) { setMemberships(memberships); if (current) setCurrent(current); } })
      .catch(() => { if (live) setMemberships([]); });
    return () => { live = false; };
  }, []);

  async function switchTo(m: SchoolMembership) {
    if (switching || m.tenantId === current || !m.available) return;
    setSwitching(m.tenantId);
    setError(null);
    try {
      // The new session is already stored, so the handoff picks it up. This MUST
      // change host when we are on a school's subdomain — the new token would be
      // refused by the old one's guard.
      landAfterSchoolSwitch(await apiSwitchSchool(m.tenantId), '/dashboard/profile');
    } catch (e) {
      setError((e as Error).message);
      setSwitching(null);
    }
  }

  return (
    <section className="card space-y-4">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/20 dark:text-brand-200">
          <Building2 size={20} />
        </span>
        <div>
          <h2 className="text-lg font-semibold leading-tight">My schools</h2>
          <p className="text-sm text-surface-500">One account, and the role you hold in each school.</p>
        </div>
      </div>

      {memberships === null ? (
        <div className="space-y-2">
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
        </div>
      ) : memberships.length === 0 ? (
        <p className="text-sm text-surface-500">Your memberships could not be listed right now.</p>
      ) : (
        <ul className="space-y-2">
          {memberships.map((m) => {
            const isCurrent = m.tenantId === current;
            return (
              <li
                key={m.tenantId}
                className={
                  'flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 '
                  + (isCurrent
                    ? 'border-brand-300 bg-brand-50/60 dark:border-brand-500/40 dark:bg-brand-500/10'
                    : 'border-surface-200 dark:border-surface-700')
                }
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{m.name}</span>
                    {isCurrent && <Badge tone="info">Current</Badge>}
                    {m.isHome && (
                      <Badge tone="neutral">
                        <span title="Where a sign-in on the main site lands" className="inline-flex items-center gap-1"><Home size={11} /> Home</span>
                      </Badge>
                    )}
                    {!m.available && <Badge tone="danger">Unavailable</Badge>}
                  </div>
                  <div className="text-xs text-surface-500">{m.role ?? 'No role'}</div>
                </div>
                {!isCurrent && m.available && (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 disabled:opacity-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
                    onClick={() => switchTo(m)}
                    disabled={switching !== null}
                  >
                    {switching === m.tenantId ? <Loader2 size={13} className="animate-spin" /> : <ArrowRightLeft size={13} />} Switch
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
    </section>
  );
}

function TeamsCard({ profile }: { profile: MyProfile | null }) {
  const formatDate = useLocalDate();
  const { t } = useI18n();
  const teams = profile?.teams;
  const badge = !profile ? (
    <Skeleton className="h-6 w-20 rounded-full" />
  ) : !teams!.configured ? (
    <Badge tone="neutral"><CloudOff size={12} /> Not configured</Badge>
  ) : teams!.status === 'active' ? (
    <Badge tone="success"><CheckCircle2 size={12} /> Active</Badge>
  ) : teams!.status === 'failed' ? (
    <Badge tone="danger"><XCircle size={12} /> Failed</Badge>
  ) : (
    <Badge tone="warning"><Clock3 size={12} /> Pending</Badge>
  );

  return (
    <section className="card space-y-4">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/20 dark:text-brand-200">
          <Users size={20} />
        </span>
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold leading-tight">Microsoft Teams {badge}</h2>
          <p className="text-sm text-surface-500">Your school Teams account, provisioned automatically.</p>
        </div>
      </div>
      {!profile || !teams ? (
        <Skeleton className="h-4 w-3/4" />
      ) : !teams.configured ? (
        <p className="text-sm text-surface-500">
          Teams provisioning is not configured for this platform yet. Once it is, your account will be connected
          automatically.
        </p>
      ) : teams.status === 'active' ? (
        <div className="space-y-2">
          {teams.provisionedAt && (
            <p className="text-xs text-surface-400">{t('Connected on')} {formatDate(teams.provisionedAt)}</p>
          )}
          <a href="https://teams.microsoft.com" target="_blank" rel="noreferrer" className="btn-primary inline-flex w-fit items-center">
            <ExternalLink size={15} /> Open Teams
          </a>
        </div>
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
      {profile?.role === 'Admin' && (
        <Link to="/dashboard/settings" className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">
          <Settings size={12} /> School settings
        </Link>
      )}
    </section>
  );
}
