import { Outlet, NavLink } from 'react-router-dom';
import { LayoutDashboard, Users, GraduationCap, BookOpen, BookMarked, Briefcase, CalendarDays, ClipboardList, Gavel, FileText, FileUp, CalendarCheck, FileSignature, FileSpreadsheet, Wallet, Banknote, UserPlus, DoorOpen, CalendarRange, CalendarClock, Layers, Boxes, ScrollText, ShieldCheck, Settings, Timer, CreditCard, Heart, BarChart3, BadgeCheck, Target, Newspaper, Inbox, Mail, MessagesSquare, MonitorPlay, LogOut, Moon, Sun, KeyRound, Menu, X, UserRound } from 'lucide-react';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth';
import { useBranding } from '../branding';
import { useSubscription } from '../subscription';
import { GlobalSearch } from '../components/GlobalSearch';
import { AiAssistant } from '../components/AiAssistant';
import { FeedbackWidget } from '../components/FeedbackWidget';
import { NotificationsMenu } from '../components/NotificationsMenu';
import { ChangePasswordModal } from '../components/ChangePasswordModal';
import { LogoutConfirmModal } from '../components/LogoutConfirmModal';
import { PageSkeleton } from '../components/Skeleton';
import { startAutoTranslate } from '../autotranslate';
import { useI18n, LanguageSwitcher } from '../i18n';
import { AcademicYearSelector } from '../academic-year';
import { apiAuthMe, apiPaymentSummary, apiTeacherPaymentSummary, apiUnreadCount, AuthMeResponse } from '../api';

/**
 * The shell: a static left sidebar + a top bar, with the current page rendered
 * in the middle via <Outlet/>. In Step 4 the sidebar is hardcoded; later it will
 * be built from the tenant's enabled plugins.
 */
export function AppShell() {
  const { user, logout } = useAuth();
  const { branding } = useBranding();
  const { hasFeature } = useSubscription();
  const { t, lang } = useI18n();
  const mainRef = useRef<HTMLElement>(null);
  const [dark, setDark] = useState(false);
  // Identity straight from the verified JWT (server-confirmed), shown in the header.
  // A 401 here auto-clears the session and redirects to /login (see api.ts).
  const [me, setMe] = useState<AuthMeResponse | null>(null);
  // Overdue-payments badge on the Payments nav item, pending badge on Teacher Payments.
  const [overdue, setOverdue] = useState(0);
  const [pendingTeacher, setPendingTeacher] = useState(0);
  // Unread internal messages badge; refreshed when the Messages page signals a change.
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [showChangePw, setShowChangePw] = useState(false);
  const [showLogout, setShowLogout] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false); // slide-in drawer on mobile
  useEffect(() => {
    apiAuthMe().then(setMe).catch(() => undefined);
    apiPaymentSummary().then((s) => setOverdue(s.overdueCount)).catch(() => undefined);
    apiTeacherPaymentSummary().then((s) => setPendingTeacher(s.pendingCount)).catch(() => undefined);
    const refreshUnread = () => apiUnreadCount().then(setUnreadMessages).catch(() => undefined);
    refreshUnread();
    window.addEventListener('messages:changed', refreshUnread);
    return () => window.removeEventListener('messages:changed', refreshUnread);
  }, []);

  // Whole-page auto-translation of the content area when the language isn't
  // English (the shell nav/header is handled instantly by t()).
  useEffect(() => startAutoTranslate(mainRef.current, lang), [lang]);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
  }

  const role = me?.role ?? user?.role;
  const isAdmin = role === 'Admin';

  /**
   * Grouped sidebar. `show` gates by subscription feature and/or role; a
   * section with no visible items disappears entirely. Badges surface counts
   * (unread messages, overdue payments, pending honoraria).
   */
  interface NavItem {
    to: string;
    icon: typeof LayoutDashboard;
    label: string;
    show?: boolean;
    end?: boolean;
    badge?: number;
    badgeCls?: string;
  }
  const sections: Array<{ label?: string; items: NavItem[] }> = [
    {
      items: [{ to: '/dashboard', icon: LayoutDashboard, label: 'Dashboard', end: true }],
    },
    {
      label: 'Academics',
      items: [
        { to: '/dashboard/programs', icon: Layers, label: 'Programs', show: hasFeature('programs') },
        { to: '/dashboard/modules', icon: Boxes, label: 'Modules', show: hasFeature('modules') },
        { to: '/dashboard/courses', icon: BookMarked, label: 'Courses', show: hasFeature('courses') },
        { to: '/dashboard/classes', icon: CalendarDays, label: 'Classes', show: hasFeature('classes') },
        { to: '/dashboard/grades', icon: ClipboardList, label: 'Grades', show: hasFeature('grades') },
        { to: '/dashboard/deliberation', icon: Gavel, label: 'Deliberation', show: isAdmin && hasFeature('grades') },
        { to: '/dashboard/transcripts', icon: FileText, label: 'Transcripts', show: hasFeature('transcripts') },
        { to: '/dashboard/exams', icon: FileSpreadsheet, label: 'Exams', show: hasFeature('exams') },
        { to: '/dashboard/attendance', icon: CalendarCheck, label: 'Attendance', show: hasFeature('attendance') },
      ],
    },
    {
      label: 'People',
      items: [
        { to: '/dashboard/students', icon: Users, label: 'Students', show: hasFeature('students') },
        { to: '/dashboard/teachers', icon: BookOpen, label: 'Teachers', show: hasFeature('teachers') },
        { to: '/dashboard/parents', icon: Heart, label: 'Parents', show: isAdmin && hasFeature('parent-portal') },
        { to: '/dashboard/applicants', icon: UserPlus, label: 'Admissions', show: isAdmin && hasFeature('admissions') },
        { to: '/dashboard/internships', icon: Briefcase, label: 'Internships' },
      ],
    },
    {
      label: 'Planning',
      items: [
        { to: '/dashboard/rooms', icon: DoorOpen, label: 'Rooms' },
        { to: '/dashboard/calendar', icon: CalendarRange, label: 'Calendar' },
        { to: '/dashboard/timetable', icon: CalendarClock, label: 'Timetable', show: hasFeature('timetabling') },
        { to: '/dashboard/daily-planning', icon: CalendarDays, label: 'Daily Planning', show: hasFeature('timetabling') },
        { to: '/dashboard/teacher-sessions', icon: Timer, label: 'Teacher Sessions' },
      ],
    },
    {
      label: 'Finance',
      items: [
        {
          to: '/dashboard/payments', icon: Wallet, label: 'Payments', show: hasFeature('student-payments'),
          badge: overdue, badgeCls: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
        },
        {
          to: '/dashboard/teacher-payments', icon: Banknote, label: 'Teacher Pay', show: hasFeature('teacher-payments'),
          badge: pendingTeacher, badgeCls: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
        },
      ],
    },
    {
      label: 'Communication',
      items: [
        {
          to: '/dashboard/messages', icon: Mail, label: 'Messages',
          badge: unreadMessages, badgeCls: 'bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300',
        },
        { to: '/dashboard/documents', icon: FileSignature, label: 'Documents' },
        { to: '/dashboard/lms', icon: MonitorPlay, label: 'E-Learning' },
      ],
    },
    {
      label: 'Insights',
      items: [
        { to: '/dashboard/analytics', icon: BarChart3, label: 'Analytics', show: hasFeature('ai') },
        { to: '/dashboard/iso', icon: BadgeCheck, label: 'ISO 21001', show: isAdmin && hasFeature('iso') },
        { to: '/dashboard/competencies', icon: Target, label: 'Competencies', show: isAdmin && hasFeature('iso') },
      ],
    },
    {
      label: 'Portals',
      items: [
        { to: '/dashboard/teacher', icon: GraduationCap, label: 'Teacher Portal', show: hasFeature('teacher-portal') },
        { to: '/dashboard/student', icon: BookOpen, label: 'Student Portal', show: hasFeature('student-portal') },
        { to: '/dashboard/parent', icon: Heart, label: 'Parent Portal', show: hasFeature('parent-portal') },
      ],
    },
    {
      label: 'Website',
      items: [
        { to: '/dashboard/blog', icon: Newspaper, label: 'Blog', show: isAdmin && hasFeature('blog') },
        { to: '/dashboard/contact', icon: Inbox, label: 'Contact Inbox', show: isAdmin && hasFeature('contact') },
        { to: '/dashboard/feedback', icon: MessagesSquare, label: 'Feedback', show: isAdmin },
      ],
    },
    {
      label: 'Administration',
      items: [
        { to: '/dashboard/import', icon: FileUp, label: 'Data Import', show: isAdmin },
        { to: '/dashboard/audit', icon: ScrollText, label: 'Audit & Errors', show: isAdmin },
        { to: '/dashboard/users', icon: Users, label: 'Users', show: isAdmin },
        { to: '/dashboard/roles', icon: ShieldCheck, label: 'Roles', show: isAdmin },
        { to: '/dashboard/subscription', icon: CreditCard, label: 'Subscription', show: isAdmin },
        { to: '/dashboard/settings', icon: Settings, label: 'Settings', show: isAdmin },
      ],
    },
  ];

  const navClass = ({ isActive }: { isActive: boolean }) =>
    'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ' +
    (isActive
      ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300'
      : 'text-surface-600 hover:bg-surface-100 hover:text-surface-900 dark:text-surface-400 dark:hover:bg-surface-800');

  return (
    <div className="flex h-full">
      {/* Mobile/tablet nav backdrop */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={() => setMobileNavOpen(false)} aria-hidden="true" />
      )}
      {/* Sidebar — a static column on ≥lg, a slide-in drawer below (mobile + tablet) */}
      <aside
        className={
          'fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col overflow-hidden border-r border-surface-200 bg-white p-4 transition-transform duration-200 dark:border-surface-800 dark:bg-surface-900 ' +
          'lg:static lg:z-auto lg:w-60 lg:translate-x-0 ' +
          (mobileNavOpen ? 'translate-x-0 shadow-elevated' : '-translate-x-full')
        }
      >
        <div className="mb-6 flex h-9 items-center justify-between gap-2 px-2">
          <div className="flex min-w-0 items-center gap-2">
            {branding?.logoUrl ? (
              // The org's uploaded logo (Admin → Settings) replaces the default lockup.
              <img
                src={branding.logoUrl}
                alt={branding.name}
                className="h-9 w-auto max-w-[11rem] object-contain object-left"
                draggable={false}
              />
            ) : (
              <>
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-600 text-white">
                  <GraduationCap size={20} />
                </div>
                <span className="truncate text-lg font-bold tracking-tight">{branding?.name ?? 'eduscola'}</span>
              </>
            )}
          </div>
          <button
            onClick={() => setMobileNavOpen(false)}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800 lg:hidden"
            aria-label="Close menu"
          >
            <X size={18} />
          </button>
        </div>
        {/* Mobile/tablet-only: controls that live in the header on desktop (≥lg) */}
        <div className="mb-4 flex items-center gap-2 lg:hidden">
          <LanguageSwitcher />
          <AcademicYearSelector />
        </div>
        <nav className="-mr-2 min-h-0 flex-1 space-y-4 overflow-y-auto pb-4 pr-2">
          {sections.map((section, i) => {
            const items = section.items.filter((item) => item.show !== false);
            if (!items.length) return null;
            return (
              <div key={section.label ?? i}>
                {section.label && (
                  <p className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-surface-400">{t(section.label)}</p>
                )}
                <div className="flex flex-col gap-0.5">
                  {items.map((item) => (
                    <NavLink key={item.to} to={item.to} end={item.end} onClick={() => setMobileNavOpen(false)} className={navClass}>
                      <item.icon size={18} className="shrink-0" />
                      <span className="flex-1 truncate">{t(item.label)}</span>
                      {item.badge !== undefined && item.badge > 0 && (
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${item.badgeCls}`} title={`${item.badge}`}>
                          {item.badge}
                        </span>
                      )}
                    </NavLink>
                  ))}
                </div>
              </div>
            );
          })}
        </nav>
      </aside>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="flex h-16 items-center justify-between gap-2 border-b border-surface-200 bg-white px-4 dark:border-surface-800 dark:bg-surface-900 sm:px-6">
          <div className="flex min-w-0 items-center gap-2 lg:shrink-0">
            {/* Hamburger — opens the nav drawer on mobile + tablet (below lg) */}
            <button
              onClick={() => setMobileNavOpen(true)}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800 lg:hidden"
              aria-label="Open menu"
            >
              <Menu size={20} />
            </button>
            <span className="hidden text-sm text-surface-500 lg:inline">{t('School')}</span>
            <span className="truncate rounded-md bg-accent-50 px-2 py-0.5 text-sm font-semibold text-accent-700 dark:bg-accent-500/10 dark:text-accent-300">
              {user?.school ?? '—'}
            </span>
            <span className="hidden rounded-md bg-surface-100 px-2 py-0.5 font-mono text-xs text-surface-500 dark:bg-surface-800 dark:text-surface-400 2xl:inline">
              {me?.tenantId ?? user?.tenantId ?? '—'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 lg:gap-3">
            {/* Below lg these live in the nav drawer instead. */}
            <div className="hidden lg:block"><AcademicYearSelector /></div>
            <div className="hidden lg:block"><LanguageSwitcher /></div>
            {hasFeature('ai') && <div className="hidden xl:block"><GlobalSearch /></div>}
            {/* Notification bell — unread internal messages. */}
            <NotificationsMenu
              unreadCount={unreadMessages}
              overdue={overdue}
              pendingTeacher={pendingTeacher}
              showPayments={hasFeature('student-payments')}
              showTeacherPay={hasFeature('teacher-payments')}
            />
            <button
              onClick={toggleTheme}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
              title="Toggle theme"
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <NavLink
              to="/dashboard/profile"
              title="My profile"
              className="hidden items-center gap-2 rounded-lg px-2 py-1 text-sm text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800 2xl:inline-flex"
            >
              {(me?.role ?? user?.role) && (
                <span className="rounded-md bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                  {me?.role ?? user?.role}
                </span>
              )}
              {me?.email ?? user?.userId ?? ''}
            </NavLink>
            <NavLink
              to="/dashboard/profile"
              title="My profile"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800 2xl:hidden"
            >
              <UserRound size={18} />
            </NavLink>
            <button
              onClick={() => setShowChangePw(true)}
              className="hidden h-9 w-9 shrink-0 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800 xl:grid"
              title="Change password"
            >
              <KeyRound size={18} />
            </button>
            <button
              onClick={() => setShowLogout(true)}
              className="flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800 sm:px-3"
              title={t('Logout')}
            >
              <LogOut size={16} /> <span className="hidden sm:inline">{t('Logout')}</span>
            </button>
          </div>
        </header>
        {showChangePw && <ChangePasswordModal onClose={() => setShowChangePw(false)} />}
        {showLogout && <LogoutConfirmModal onCancel={() => setShowLogout(false)} onConfirm={logout} />}

        {/* Page content. The Suspense boundary HERE (not only at the app root)
            is what keeps navigation inside the shell: lazy page chunks suspend
            just this main area, so the sidebar/header stay mounted instead of
            the whole window being replaced by the root fallback. */}
        <main ref={mainRef} className="flex-1 overflow-auto p-4 sm:p-6">
          <MfaReminderBanner isAdmin={user?.role === 'Admin'} />
          <Suspense fallback={<PageSkeleton />}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      {/* Floating AI assistant (Enterprise). */}
      {hasFeature('ai') && <AiAssistant />}
      {/* Floating feedback widget (all tiers, all users) — feeds the AI Fixer
          pipeline. It stacks above the assistant, so it must know whether the
          assistant is actually there: without this, tiers that don't get the
          assistant show the button floating above an empty slot. */}
      <FeedbackWidget assistantPresent={hasFeature('ai')} />
    </div>
  );
}

/**
 * Gentle nudge to enable MFA (Phase 2). Shown once per session to any account
 * without MFA; Admins get a direct link to the setup card in Settings. Dismissed
 * state lives in sessionStorage so it doesn't nag on every navigation.
 */
function MfaReminderBanner({ isAdmin }: { isAdmin: boolean }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (sessionStorage.getItem('eduscola.mfaDismiss') === '1') return;
    apiAuthMe()
      .then((m) => setShow(m.mfaEnabled === false))
      .catch(() => undefined);
  }, []);
  if (!show) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
      <ShieldCheck size={16} />
      <span className="flex-1">Protect your account — enable two-factor authentication.</span>
      {isAdmin && (
        <NavLink to="/dashboard/settings" className="font-medium underline">
          Set up MFA
        </NavLink>
      )}
      <button
        onClick={() => {
          sessionStorage.setItem('eduscola.mfaDismiss', '1');
          setShow(false);
        }}
        className="text-amber-700/70 hover:text-amber-900 dark:hover:text-amber-200"
      >
        Dismiss
      </button>
    </div>
  );
}
