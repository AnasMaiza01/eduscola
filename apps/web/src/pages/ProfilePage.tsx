import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  UserRound, Loader2, ExternalLink, CheckCircle2, Clock3, XCircle, CloudOff, ShieldCheck, MailCheck, MailX, BadgeCheck,
  Users, KeyRound, Building2, Home, ArrowRightLeft, CalendarDays, Settings, Lock, Info, Mail, GraduationCap, Briefcase,
  LucideIcon, Smartphone,
} from 'lucide-react';
import {
  apiProfile, apiStudentMe, apiTeacherMe, apiParentMe, apiGetStudentPhoto, apiListMyMemberships, apiSwitchSchool, landAfterSchoolSwitch,
  MyProfile, SchoolMembership,
} from '../api';
import { useAuth } from '../auth';
import { ChangePasswordModal } from '../components/ChangePasswordModal';
import { MfaCard } from '../components/MfaCard';
import { AppInstallCard } from '../components/AppInstallCard';
import { Badge, BadgeTone } from '../components/ui/Badge';
import { ErrorState } from '../components/ui/States';
import { Skeleton } from '../components/Skeleton';
import { useI18n, msg, type TranslationKey } from '../i18n';
import { BUILTIN_ROLE_LABEL } from './RolesPage';
import {
  HeaderFact, InfoSection, ProfileHeader, ProfileTab, ProfileTabs, SectionTitle,
} from '../components/ProfileLayout';
import { AccountPhotoControls, CoverControl, RemoveAccountPhoto, useAccountAppearance } from '../components/AccountAppearance';

type ProfileTabId = 'info' | 'security' | 'app';
/** The person RECORD behind the account (student/teacher/parent), best-effort. */
type LinkedRecord = { title: TranslationKey; icon: LucideIcon; rows: Array<{ label: TranslationKey; value: string }> };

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
/** A date in the interface language ("13 juillet 2026" in French), '—' when missing or invalid. */
function useLocalDate() {
  const { formatDate } = useI18n();
  return (value: unknown): string => {
    if (value == null || value === '') return '—';
    return formatDate(String(value), { day: 'numeric', month: 'long', year: 'numeric' }) || '—';
  };
}

/** A role name for display: the built-in ones translated, a school's own role as stored. */
function useRoleLabel() {
  const { t } = useI18n();
  return (role: string | null | undefined): string => (role ? (BUILTIN_ROLE_LABEL[role] ? t(BUILTIN_ROLE_LABEL[role]) : role) : '');
}

export function ProfilePage() {
  const { user } = useAuth();
  const { t } = useI18n();
  const formatDate = useLocalDate();
  const roleLabel = useRoleLabel();
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [changingPassword, setChangingPassword] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  // `?tab=app` is how the shell's install suggestion lands on the right tab.
  const [tab, setTab] = useState<ProfileTabId>(() => {
    const asked = new URLSearchParams(window.location.search).get('tab');
    return asked === 'app' || asked === 'security' ? asked : 'info';
  });
  const [record, setRecord] = useState<LinkedRecord | null>(null);

  useEffect(() => {
    setError(null);
    apiProfile()
      .then(setProfile)
      .catch((e) => setError((e as Error).message));
  }, [reloadKey]);

  // A Student's record photo is only the fallback. The account itself now has a
  // photo and a cover (feedback #737), which win when they are set.
  // The record still takes the same two hops the portals use:
  // resolve the record from the JWT email, then read its photo. Entirely
  // best-effort: /portal/student/me is enterprise-gated and the account may not
  // match a student row at all, and neither case is worth an error here.
  useEffect(() => {
    let live = true;
    const role = user?.role;
    if (role === 'Student') {
      apiStudentMe()
        .then(({ student }) => {
          if (!live) return;
          setRecord({
            title: msg('Student record'),
            icon: GraduationCap,
            rows: [
              { label: msg('First name'), value: student.first_name ?? '' },
              { label: msg('Last name'), value: student.last_name ?? '' },
              { label: msg('Gender'), value: student.gender ?? '' },
              { label: msg('Nationality'), value: student.nationality ?? '' },
              { label: msg('Specialization'), value: student.specialization ?? '' },
            ],
          });
          return apiGetStudentPhoto(String(student.id)).then((p) => { if (live) setPhoto(p.photo); });
        })
        .catch(() => undefined);
    } else if (role === 'Teacher') {
      apiTeacherMe()
        .then(({ teacher }) => live && setRecord({
          title: msg('Teacher record'),
          icon: Briefcase,
          rows: [{ label: msg('Name'), value: teacher.name }, { label: msg('Email'), value: teacher.email }, { label: msg('Subjects'), value: teacher.subject ?? '' }],
        }))
        .catch(() => undefined);
    } else if (role === 'Parent') {
      apiParentMe()
        .then(({ parent }) => live && setRecord({
          title: msg('Parent record'),
          icon: Users,
          rows: [{ label: msg('Name'), value: parent.name }, { label: msg('Email'), value: parent.email }, { label: msg('Phone'), value: parent.phone ?? '' }],
        }))
        .catch(() => undefined);
    }
    return () => { live = false; };
  }, [user?.role]);

  const look = useAccountAppearance(undefined, photo);

  if (error) {
    return (
      <div className="mx-auto max-w-4xl">
        <ErrorState
          title={t('Could not load your profile')}
          description={error}
          action={<button type="button" className="btn-secondary" onClick={() => setReloadKey((k) => k + 1)}>{t('Try again')}</button>}
        />
      </div>
    );
  }

  const displayName = profile ? (profile.fullName?.trim() || profile.email) : '';

  const tabs: ProfileTab<ProfileTabId>[] = [
    { id: 'info', label: t('Information'), icon: Info },
    { id: 'security', label: t('Security'), icon: Lock },
    { id: 'app', label: t('Application'), icon: Smartphone },
  ];
  const facts = [
    { icon: BadgeCheck, label: t('Role'), value: roleLabel(profile?.role), raw: !(profile?.role && BUILTIN_ROLE_LABEL[profile.role]) },
    { icon: Building2, label: t('School'), value: user?.school ?? '', raw: true },
    { icon: profile?.emailVerified ? MailCheck : MailX, label: t('Email'), value: profile ? (profile.emailVerified ? t('Verified') : t('Unverified')) : '' },
    { icon: ShieldCheck, label: t('Two-factor'), value: profile ? (profile.mfaEnabled ? t('mfa::Enabled') : t('mfa::Off')) : '' },
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-8">
      {/* The same anatomy as every person record (ProfileLayout): whoever is
          signed in — student, teacher, parent, manager or admin — sees their
          own profile laid out like the student record page. */}
      <ProfileHeader
        cover={look.appearance?.cover}
        coverAction={profile ? <CoverControl hasCover={!!look.appearance?.cover} onChanged={look.setAppearance} /> : undefined}
        avatar={
          !profile ? (
            <Skeleton className="h-20 w-20 rounded-full" />
          ) : (
            <AccountPhotoControls name={displayName} photo={look.photo} canEdit onChanged={look.setAppearance} />
          )
        }
        title={profile ? displayName : <Skeleton className="h-7 w-48" />}
        badges={profile?.role ? <Badge tone={ROLE_TONES[profile.role] ?? 'neutral'}>{roleLabel(profile.role)}</Badge> : null}
        contact={
          profile ? (
            <>
              <span className="inline-flex items-center gap-1.5"><Mail size={14} /> {profile.email}</span>
              <span className="inline-flex items-center gap-1.5"><CalendarDays size={14} /> {t('Member since {date}', { date: formatDate(profile.createdAt) })}</span>
            </>
          ) : null
        }
        below={profile ? <RemoveAccountPhoto show={!!look.appearance?.avatar} onChanged={look.setAppearance} /> : undefined}
        actions={
          <>
            <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => setChangingPassword(true)}>
              <KeyRound size={16} /> {t('Change password')}
            </button>
            {user?.role === 'Admin' && (
              <Link to="/dashboard/administration?tab=users" className="btn-secondary whitespace-nowrap">
                <Users size={16} /> {t('Manage users')}
              </Link>
            )}
          </>
        }
        facts={facts.map((f) => <HeaderFact key={f.label} icon={f.icon} label={f.label} value={f.value} raw={f.raw} />)}
      />

      <ProfileTabs tabs={tabs} active={tab} onChange={setTab} />

      {tab === 'info' ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <InfoSection
            title={t('Account')}
            icon={UserRound}
            rows={[
              { label: t('Full name'), value: profile?.fullName ?? '' },
              { label: t('Email'), value: profile?.email ?? '' },
              { label: t('Role'), value: roleLabel(profile?.role) },
              { label: t('School'), value: user?.school ?? '' },
              { label: t('Member since'), value: profile ? formatDate(profile.createdAt) : '' },
            ]}
          />
          {record && record.rows.some((r) => r.value) && (
            <InfoSection title={t(record.title)} icon={record.icon} rows={record.rows.map((r) => ({ label: t(r.label), value: r.value }))} />
          )}
          <MySchoolsCard currentTenantId={user?.tenantId ?? null} />
          <TeamsCard profile={profile} />
        </div>
      ) : tab === 'app' ? (
        <AppInstallCard />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="card space-y-4">
            <SectionTitle title={t('Password')} icon={Lock} />
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-surface-200 bg-surface-50 px-4 py-3 dark:border-surface-700 dark:bg-surface-800/60">
              <div className="min-w-0 text-sm">
                <div className="font-medium">{t('Sign-in password')}</div>
                <div className="text-xs text-surface-500">{t('Every other session on this account is signed out when it changes.')}</div>
              </div>
              <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => setChangingPassword(true)}>
                <KeyRound size={16} /> {t('Change password')}
              </button>
            </div>
          </section>
          <MfaCard onChange={(enabled) => setProfile((p) => (p ? { ...p, mfaEnabled: enabled } : p))} />
        </div>
      )}

      {changingPassword && <ChangePasswordModal onClose={() => setChangingPassword(false)} />}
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
  const { t } = useI18n();
  const roleLabel = useRoleLabel();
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
          <h2 className="text-lg font-semibold leading-tight">{t('My schools')}</h2>
          <p className="text-sm text-surface-500">{t('One account, and the role you hold in each school.')}</p>
        </div>
      </div>

      {memberships === null ? (
        <div className="space-y-2">
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
        </div>
      ) : memberships.length === 0 ? (
        <p className="text-sm text-surface-500">{t('Your memberships could not be listed right now.')}</p>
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
                    <span className="truncate text-sm font-medium" translate="no">{m.name}</span>
                    {isCurrent && <Badge tone="info">{t('school::Current')}</Badge>}
                    {m.isHome && (
                      <Badge tone="neutral">
                        <span title={t('Where a sign-in on the main site lands')} className="inline-flex items-center gap-1"><Home size={11} /> {t('school::Home')}</span>
                      </Badge>
                    )}
                    {!m.available && <Badge tone="danger">{t('Unavailable')}</Badge>}
                  </div>
                  <div className="text-xs text-surface-500">{m.role ? roleLabel(m.role) : t('No role')}</div>
                </div>
                {!isCurrent && m.available && (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 disabled:opacity-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
                    onClick={() => switchTo(m)}
                    disabled={switching !== null}
                  >
                    {switching === m.tenantId ? <Loader2 size={13} className="animate-spin" /> : <ArrowRightLeft size={13} />} {t('Switch')}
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
    <Badge tone="neutral"><CloudOff size={12} /> {t('Not configured')}</Badge>
  ) : teams!.status === 'active' ? (
    <Badge tone="success"><CheckCircle2 size={12} /> {t('Active')}</Badge>
  ) : teams!.status === 'failed' ? (
    <Badge tone="danger"><XCircle size={12} /> {t('Failed')}</Badge>
  ) : (
    <Badge tone="warning"><Clock3 size={12} /> {t('Pending')}</Badge>
  );

  return (
    <section className="card space-y-4">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/20 dark:text-brand-200">
          <Users size={20} />
        </span>
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold leading-tight"><span translate="no">Microsoft Teams</span> {badge}</h2>
          <p className="text-sm text-surface-500">{t('Your school Teams account, provisioned automatically.')}</p>
        </div>
      </div>
      {!profile || !teams ? (
        <Skeleton className="h-4 w-3/4" />
      ) : !teams.configured ? (
        <p className="text-sm text-surface-500">
          {t('Teams provisioning is not configured for this platform yet.')} {t('Once it is, your account will be connected automatically.')}
        </p>
      ) : teams.status === 'active' ? (
        <div className="space-y-2">
          {teams.provisionedAt && (
            <p className="text-xs text-surface-400">{t('Connected on {date}', { date: formatDate(teams.provisionedAt) })}</p>
          )}
          <a href="https://teams.microsoft.com" target="_blank" rel="noreferrer" className="btn-primary inline-flex w-fit items-center">
            <ExternalLink size={15} /> {t('Open Teams')}
          </a>
        </div>
      ) : teams.status === 'failed' ? (
        <p className="text-sm text-red-600 dark:text-red-300">
          {teams.error ? t('Provisioning failed: {error}.', { error: teams.error }) : t('Provisioning failed.')}{' '}
          {t('Your administrator can retry it from the Users page.')}
        </p>
      ) : (
        <p className="text-sm text-surface-500">
          {t('Your Teams account is being set up.')} {t('Check back shortly — or ask your administrator to trigger it from the Users page.')}
        </p>
      )}
      {profile?.role === 'Admin' && (
        <Link to="/dashboard/settings" className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">
          <Settings size={12} /> {t('School settings')}
        </Link>
      )}
    </section>
  );
}
