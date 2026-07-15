import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users, BookOpen, CalendarDays, Mail, ClipboardList, CalendarClock, DoorOpen,
  BookMarked, FileSignature, Wallet, CalendarRange, ChevronLeft, ChevronRight,
} from 'lucide-react';
import { apiAuthMe, apiUnreadCount, AuthMeResponse } from '../api';
import { useAuth } from '../auth';
import { useSubscription } from '../subscription';
import { useI18n } from '../i18n';
import { Skeleton } from '../components/Skeleton';

/** BCP-47 locale for date/time formatting, following the app language. */
const localeFor = (lang: string) => (lang === 'fr' ? 'fr-FR' : 'en-US');

/**
 * The dashboard: an at-a-glance home. A greeting + live clock, quick-stat tiles
 * (students / teachers / classes / unread messages), a mini month calendar, and
 * quick-action shortcuts to the most-used pages. All data comes from sources
 * available on every subscription tier (the subscription usage snapshot + the
 * unread-messages count), so it works for Starter tenants too.
 */

function greetingKey(hour: number): string {
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

/** Live greeting + clock — updates every second, purely client-side. */
function GreetingClock({ name, school }: { name: string | null; school: string | undefined }) {
  const { t, lang } = useI18n();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  const locale = localeFor(lang);
  const time = now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const date = now.toLocaleDateString(locale, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  return (
    <div className="card flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          {t(greetingKey(now.getHours()))}{name ? `, ${name}` : ''} 👋
        </h1>
        <p className="mt-1 text-sm text-surface-500">
          {t('You are signed in to')} <span className="font-medium text-surface-700 dark:text-surface-300">{school ?? '—'}</span>.
        </p>
      </div>
      <div className="text-left sm:text-right">
        <p className="font-mono text-3xl font-bold tabular-nums tracking-tight text-brand-700 dark:text-brand-300">{time}</p>
        <p className="text-xs text-surface-500">{date}</p>
      </div>
    </div>
  );
}

function StatTile({ icon, label, value, tone, onClick, loading }: { icon: React.ReactNode; label: string; value: string | number; tone: string; onClick?: () => void; loading?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={!onClick}
      className="card flex items-center gap-4 text-left transition enabled:hover:-translate-y-0.5 enabled:hover:border-brand-300 enabled:hover:shadow-sm disabled:cursor-default dark:enabled:hover:border-brand-500/40"
    >
      <div className={`grid h-11 w-11 shrink-0 place-items-center rounded-lg ${tone}`}>{icon}</div>
      <div className="min-w-0">
        <p className="truncate text-sm text-surface-500">{label}</p>
        {loading ? <Skeleton className="mt-1 h-7 w-12" /> : <p className="text-2xl font-bold tabular-nums">{value}</p>}
      </div>
    </button>
  );
}

/** Read-only month grid with today highlighted; navigable, with a link to the full calendar. */
function MiniCalendar() {
  const navigate = useNavigate();
  const { t, lang } = useI18n();
  const today = useMemo(() => new Date(), []);
  const [view, setView] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));

  const year = view.getFullYear();
  const month = view.getMonth();
  const monthLabel = view.toLocaleDateString(localeFor(lang), { month: 'long', year: 'numeric' });
  const weekdays = lang === 'fr' ? ['Lu', 'Ma', 'Me', 'Je', 'Ve', 'Sa', 'Di'] : ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  // Monday-first weekday index of the 1st, and the number of days in the month.
  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<number | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  const isToday = (d: number) => d === today.getDate() && month === today.getMonth() && year === today.getFullYear();

  return (
    // self-start: hug the content height instead of stretching to the taller
    // left column (Quick actions + Plan usage), which left a big empty gap.
    <div className="card self-start">
      <div className="mb-3 flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-sm font-medium text-surface-700 dark:text-surface-300">
          <CalendarRange size={16} /> {monthLabel}
        </p>
        <div className="flex items-center gap-1">
          <button onClick={() => setView(new Date(year, month - 1, 1))} className="grid h-7 w-7 place-items-center rounded-md text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Previous month')}>
            <ChevronLeft size={15} />
          </button>
          <button onClick={() => setView(new Date(year, month + 1, 1))} className="grid h-7 w-7 place-items-center rounded-md text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Next month')}>
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs">
        {weekdays.map((d) => (
          <div key={d} className="py-1 font-medium text-surface-400">{d}</div>
        ))}
        {cells.map((d, i) => (
          <div key={i} className="py-0.5">
            {d !== null && (
              <span className={
                'grid h-7 w-7 mx-auto place-items-center rounded-full ' +
                (isToday(d)
                  ? 'bg-brand-600 font-bold text-white'
                  : 'text-surface-600 dark:text-surface-300')
              }>
                {d}
              </span>
            )}
          </div>
        ))}
      </div>
      <button onClick={() => navigate('/dashboard/calendar')} className="mt-3 w-full rounded-lg border border-surface-200 py-1.5 text-xs font-medium text-surface-600 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800">
        {t('View full calendar')}
      </button>
    </div>
  );
}

function UsageWidget() {
  const { t } = useI18n();
  const { subscription, usage } = useSubscription();
  if (!subscription || !usage) return null;
  const rows: Array<{ label: string; used: number; max: number | null }> = [
    { label: 'Students', used: usage.studentCount, max: usage.maxStudents },
    { label: 'Teachers', used: usage.teacherCount, max: usage.maxTeachers },
    { label: 'Classes', used: usage.classCount, max: usage.maxClasses },
  ];
  return (
    <div className="card">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-medium text-surface-700 dark:text-surface-300">{t('Plan usage')}</p>
        <span className="rounded-md bg-brand-50 px-2 py-0.5 text-xs font-semibold capitalize text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{subscription.tier}</span>
      </div>
      <div className="space-y-3">
        {rows.map((r) => {
          const unlimited = r.max === null;
          const pct = r.max === null || r.max === 0 ? 0 : Math.min(100, Math.round((r.used / r.max) * 100));
          const tone = pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-brand-500';
          return (
            <div key={r.label}>
              <div className="mb-1 flex items-baseline justify-between text-sm">
                <span className="text-surface-600 dark:text-surface-300">{t(r.label)}</span>
                <span className="text-surface-500">{r.used}{unlimited ? '' : ` / ${r.max}`}</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
                <div className={`h-full rounded-full ${unlimited ? 'bg-emerald-400' : tone}`} style={{ width: unlimited ? '100%' : `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Shortcut buttons to the most-used pages; feature-gated links are hidden when locked. */
function QuickActions() {
  const navigate = useNavigate();
  const { t } = useI18n();
  const { hasFeature } = useSubscription();
  const actions: Array<{ label: string; icon: React.ReactNode; to: string; show?: boolean }> = [
    { label: 'Students', icon: <Users size={18} />, to: '/dashboard/students' },
    { label: 'Teachers', icon: <BookOpen size={18} />, to: '/dashboard/teachers' },
    { label: 'Courses', icon: <BookMarked size={18} />, to: '/dashboard/courses' },
    { label: 'Classes', icon: <CalendarDays size={18} />, to: '/dashboard/classes' },
    { label: 'Grades', icon: <ClipboardList size={18} />, to: '/dashboard/grades', show: hasFeature('grades') },
    { label: 'Timetable', icon: <CalendarClock size={18} />, to: '/dashboard/timetable', show: hasFeature('timetabling') },
    { label: 'Rooms', icon: <DoorOpen size={18} />, to: '/dashboard/rooms' },
    { label: 'Documents', icon: <FileSignature size={18} />, to: '/dashboard/documents' },
    { label: 'Payments', icon: <Wallet size={18} />, to: '/dashboard/payments', show: hasFeature('student-payments') },
    { label: 'Messages', icon: <Mail size={18} />, to: '/dashboard/messages' },
  ].filter((a) => a.show !== false);

  return (
    <div className="card">
      <p className="mb-3 text-sm font-medium text-surface-700 dark:text-surface-300">{t('Quick actions')}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {actions.map((a) => (
          <button
            key={a.to}
            onClick={() => navigate(a.to)}
            className="flex items-center gap-2 rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-medium text-surface-700 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 dark:border-surface-700 dark:text-surface-300 dark:hover:border-brand-500/40 dark:hover:bg-brand-500/10 dark:hover:text-brand-300"
          >
            <span className="text-brand-600 dark:text-brand-400">{a.icon}</span>
            <span className="truncate">{t(a.label)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function DashboardPage() {
  const { user } = useAuth();
  const { t } = useI18n();
  const { usage } = useSubscription();
  const navigate = useNavigate();
  const [identity, setIdentity] = useState<AuthMeResponse | null>(null);
  const [unread, setUnread] = useState<number | null>(null);

  useEffect(() => {
    apiAuthMe().then(setIdentity).catch(() => undefined);
    apiUnreadCount().then(setUnread).catch(() => undefined);
  }, []);

  // A friendly display name from the email local-part (no separate profile source).
  const displayName = useMemo(() => {
    const email = identity?.email;
    if (!email) return null;
    return email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }, [identity]);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <GreetingClock name={displayName} school={user?.school} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile icon={<Users size={22} />} label={t('Students')} value={usage?.studentCount ?? '—'} loading={!usage} tone="bg-brand-50 text-brand-600 dark:bg-brand-500/10" onClick={() => navigate('/dashboard/students')} />
        <StatTile icon={<BookOpen size={22} />} label={t('Teachers')} value={usage?.teacherCount ?? '—'} loading={!usage} tone="bg-accent-50 text-accent-600 dark:bg-accent-500/10" onClick={() => navigate('/dashboard/teachers')} />
        <StatTile icon={<CalendarDays size={22} />} label={t('Classes')} value={usage?.classCount ?? '—'} loading={!usage} tone="bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10" onClick={() => navigate('/dashboard/classes')} />
        <StatTile icon={<Mail size={22} />} label={t('Unread messages')} value={unread ?? '—'} loading={unread === null} tone="bg-amber-50 text-amber-600 dark:bg-amber-500/10" onClick={() => navigate('/dashboard/messages')} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <QuickActions />
          <UsageWidget />
        </div>
        <MiniCalendar />
      </div>
    </div>
  );
}
