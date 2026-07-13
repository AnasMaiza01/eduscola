import { Outlet, NavLink } from 'react-router-dom';
import { Bell, LayoutDashboard, Users, GraduationCap, BookOpen, BookMarked, Briefcase, CalendarDays, ClipboardList, Gavel, FileText, FileUp, CalendarCheck, FileSignature, FileSpreadsheet, Wallet, Banknote, UserPlus, DoorOpen, CalendarRange, CalendarClock, Layers, Boxes, ScrollText, ShieldCheck, Settings, Timer, CreditCard, Heart, BarChart3, BadgeCheck, Target, Newspaper, Inbox, Mail, MessagesSquare, MonitorPlay, LogOut, Moon, Sun, Loader2 } from 'lucide-react';
import { Suspense, useEffect, useState } from 'react';
import { useAuth } from '../auth';
import { useBranding } from '../branding';
import { useSubscription } from '../subscription';
import { GlobalSearch } from '../components/GlobalSearch';
import { AiAssistant } from '../components/AiAssistant';
import { FeedbackWidget } from '../components/FeedbackWidget';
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
  const { t } = useI18n();
  const [dark, setDark] = useState(false);
  // Identity straight from the verified JWT (server-confirmed), shown in the header.
  // A 401 here auto-clears the session and redirects to /login (see api.ts).
  const [me, setMe] = useState<AuthMeResponse | null>(null);
  // Overdue-payments badge on the Payments nav item, pending badge on Teacher Payments.
  const [overdue, setOverdue] = useState(0);
  const [pendingTeacher, setPendingTeacher] = useState(0);
  // Unread internal messages badge; refreshed when the Messages page signals a change.
  const [unreadMessages, setUnreadMessages] = useState(0);
  useEffect(() => {
    apiAuthMe().then(setMe).catch(() => undefined);
    apiPaymentSummary().then((s) => setOverdue(s.overdueCount)).catch(() => undefined);
    apiTeacherPaymentSummary().then((s) => setPendingTeacher(s.pendingCount)).catch(() => undefined);
    const refreshUnread = () => apiUnreadCount().then(setUnreadMessages).catch(() => undefined);
    refreshUnread();
    window.addEventListener('messages:changed', refreshUnread);
    return () => window.removeEventListener('messages:changed', refreshUnread);
  }, []);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
  }

  const navClass = ({ isActive }: { isActive: boolean }) =>
    'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ' +
    (isActive
      ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300'
      : 'text-surface-600 hover:bg-surface-100 hover:text-surface-900 dark:text-surface-400 dark:hover:bg-surface-800');

  return (
    <div className="flex h-full">
      {/* Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900 sm:flex">
        <div className="mb-6 flex h-9 items-center gap-2 px-2">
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
              <div className="grid h-9 w-9 place-items-center rounded-lg bg-brand-600 text-white">
                <GraduationCap size={20} />
              </div>
              <span className="truncate text-lg font-bold tracking-tight">{branding?.name ?? 'eduscola'}</span>
            </>
          )}
        </div>
        <nav className="flex flex-col gap-1">
          <NavLink to="/dashboard" className={navClass}>
            <LayoutDashboard size={18} /> {t('Dashboard')}
          </NavLink>
          {hasFeature('programs') && (
            <NavLink to="/dashboard/programs" className={navClass}>
              <Layers size={18} /> {t('Programs')}
            </NavLink>
          )}
          {hasFeature('modules') && (
            <NavLink to="/dashboard/modules" className={navClass}>
              <Boxes size={18} /> {t('Modules')}
            </NavLink>
          )}
          <NavLink to="/dashboard/students" className={navClass}>
            <Users size={18} /> {t('Students')}
          </NavLink>
          <NavLink to="/dashboard/teachers" className={navClass}>
            <BookOpen size={18} /> {t('Teachers')}
          </NavLink>
          <NavLink to="/dashboard/courses" className={navClass}>
            <BookMarked size={18} /> {t('Courses')}
          </NavLink>
          <NavLink to="/dashboard/classes" className={navClass}>
            <CalendarDays size={18} /> {t('Classes')}
          </NavLink>
          {hasFeature('grades') && (
            <NavLink to="/dashboard/grades" className={navClass}>
              <ClipboardList size={18} /> {t('Grades')}
            </NavLink>
          )}
          {(me?.role ?? user?.role) === 'Admin' && hasFeature('grades') && (
            <NavLink to="/dashboard/deliberation" className={navClass}>
              <Gavel size={18} /> {t('Deliberation')}
            </NavLink>
          )}
          {hasFeature('transcripts') && (
            <NavLink to="/dashboard/transcripts" className={navClass}>
              <FileText size={18} /> {t('Transcripts')}
            </NavLink>
          )}
          {hasFeature('attendance') && (
            <NavLink to="/dashboard/attendance" className={navClass}>
              <CalendarCheck size={18} /> {t('Attendance')}
            </NavLink>
          )}
          {hasFeature('exams') && (
            <NavLink to="/dashboard/exams" className={navClass}>
              <FileSpreadsheet size={18} /> {t('Exams')}
            </NavLink>
          )}
          <NavLink to="/dashboard/rooms" className={navClass}>
            <DoorOpen size={18} /> {t('Rooms')}
          </NavLink>
          <NavLink to="/dashboard/calendar" className={navClass}>
            <CalendarRange size={18} /> {t('Calendar')}
          </NavLink>
          {hasFeature('timetabling') && (
            <NavLink to="/dashboard/timetable" className={navClass}>
              <CalendarClock size={18} /> {t('Timetable')}
            </NavLink>
          )}
          {hasFeature('timetabling') && (
            <NavLink to="/dashboard/daily-planning" className={navClass}>
              <CalendarDays size={18} /> {t('Daily Planning')}
            </NavLink>
          )}
          {hasFeature('ai') && (
            <NavLink to="/dashboard/analytics" className={navClass}>
              <BarChart3 size={18} /> {t('Analytics')}
            </NavLink>
          )}
          <NavLink to="/dashboard/internships" className={navClass}>
            <Briefcase size={18} /> {t('Internships')}
          </NavLink>
          <NavLink to="/dashboard/documents" className={navClass}>
            <FileSignature size={18} /> {t('Documents')}
          </NavLink>
          <NavLink to="/dashboard/teacher-sessions" className={navClass}>
            <Timer size={18} /> {t('Teacher Sessions')}
          </NavLink>
          <NavLink to="/dashboard/lms" className={navClass}>
            <MonitorPlay size={18} /> {t('E-Learning')}
          </NavLink>
          <NavLink to="/dashboard/messages" className={navClass}>
            <Mail size={18} /> <span className="flex-1">{t('Messages')}</span>
            {unreadMessages > 0 && (
              <span className="rounded-full bg-brand-100 px-2 py-0.5 text-xs font-semibold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300" title={`${unreadMessages} unread`}>
                {unreadMessages}
              </span>
            )}
          </NavLink>
          {hasFeature('student-payments') && (
            <NavLink to="/dashboard/payments" className={navClass}>
              <Wallet size={18} /> <span className="flex-1">{t('Payments')}</span>
              {overdue > 0 && (
                <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-500/15 dark:text-red-300" title={`${overdue} overdue`}>
                  {overdue}
                </span>
              )}
            </NavLink>
          )}
          {hasFeature('teacher-payments') && (
            <NavLink to="/dashboard/teacher-payments" className={navClass}>
              <Banknote size={18} /> <span className="flex-1">{t('Teacher Pay')}</span>
              {pendingTeacher > 0 && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300" title={`${pendingTeacher} pending`}>
                  {pendingTeacher}
                </span>
              )}
            </NavLink>
          )}
          {/* Role portals (Enterprise). Shown when the tier unlocks them; the API
              resolves the caller's identity by email. */}
          {(hasFeature('teacher-portal') || hasFeature('student-portal') || hasFeature('parent-portal')) && (
            <p className="mt-3 px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-surface-400">{t('Portals')}</p>
          )}
          {hasFeature('teacher-portal') && (
            <NavLink to="/dashboard/teacher" className={navClass}>
              <GraduationCap size={18} /> {t('Teacher Portal')}
            </NavLink>
          )}
          {hasFeature('student-portal') && (
            <NavLink to="/dashboard/student" className={navClass}>
              <BookOpen size={18} /> {t('Student Portal')}
            </NavLink>
          )}
          {hasFeature('parent-portal') && (
            <NavLink to="/dashboard/parent" className={navClass}>
              <Heart size={18} /> {t('Parent Portal')}
            </NavLink>
          )}

          {/* Admin-only. Admissions is additionally gated by the subscription tier. */}
          {(me?.role ?? user?.role) === 'Admin' && hasFeature('parent-portal') && (
            <NavLink to="/dashboard/parents" className={navClass}>
              <Users size={18} /> {t('Parents')}
            </NavLink>
          )}
          {(me?.role ?? user?.role) === 'Admin' && hasFeature('admissions') && (
            <NavLink to="/dashboard/applicants" className={navClass}>
              <UserPlus size={18} /> {t('Admissions')}
            </NavLink>
          )}
          {/* Public website management (Enterprise). Blog CMS + contact inbox. */}
          {(me?.role ?? user?.role) === 'Admin' && (hasFeature('blog') || hasFeature('contact')) && (
            <p className="mt-3 px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-surface-400">{t('Website')}</p>
          )}
          {(me?.role ?? user?.role) === 'Admin' && hasFeature('blog') && (
            <NavLink to="/dashboard/blog" className={navClass}>
              <Newspaper size={18} /> {t('Blog')}
            </NavLink>
          )}
          {(me?.role ?? user?.role) === 'Admin' && hasFeature('contact') && (
            <NavLink to="/dashboard/contact" className={navClass}>
              <Inbox size={18} /> {t('Contact Inbox')}
            </NavLink>
          )}
          {(me?.role ?? user?.role) === 'Admin' && hasFeature('ai-fixer') && (
            <NavLink to="/dashboard/feedback" className={navClass}>
              <MessagesSquare size={18} /> {t('Feedback')}
            </NavLink>
          )}
          {(me?.role ?? user?.role) === 'Admin' && (
            <NavLink to="/dashboard/audit" className={navClass}>
              <ScrollText size={18} /> {t('Audit & Errors')}
            </NavLink>
          )}
          {(me?.role ?? user?.role) === 'Admin' && (
            <NavLink to="/dashboard/import" className={navClass}>
              <FileUp size={18} /> {t('Data Import')}
            </NavLink>
          )}
          {(me?.role ?? user?.role) === 'Admin' && hasFeature('iso') && (
            <p className="mt-3 px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-surface-400">Quality</p>
          )}
          {(me?.role ?? user?.role) === 'Admin' && hasFeature('iso') && (
            <NavLink to="/dashboard/iso" className={navClass}>
              <BadgeCheck size={18} /> {t('ISO 21001')}
            </NavLink>
          )}
          {(me?.role ?? user?.role) === 'Admin' && hasFeature('iso') && (
            <NavLink to="/dashboard/competencies" className={navClass}>
              <Target size={18} /> {t('Competencies')}
            </NavLink>
          )}
          {(me?.role ?? user?.role) === 'Admin' && (
            <NavLink to="/dashboard/roles" className={navClass}>
              <ShieldCheck size={18} /> {t('Roles')}
            </NavLink>
          )}
          {(me?.role ?? user?.role) === 'Admin' && (
            <NavLink to="/dashboard/subscription" className={navClass}>
              <CreditCard size={18} /> {t('Subscription')}
            </NavLink>
          )}
          {(me?.role ?? user?.role) === 'Admin' && (
            <NavLink to="/dashboard/settings" className={navClass}>
              <Settings size={18} /> {t('Settings')}
            </NavLink>
          )}
        </nav>
      </aside>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="flex h-16 items-center justify-between border-b border-surface-200 bg-white px-6 dark:border-surface-800 dark:bg-surface-900">
          <div className="flex items-center gap-2">
            <span className="text-sm text-surface-500">{t('School')}</span>
            <span className="rounded-md bg-accent-50 px-2 py-0.5 text-sm font-semibold text-accent-700 dark:bg-accent-500/10 dark:text-accent-300">
              {user?.school ?? '—'}
            </span>
            <span className="rounded-md bg-surface-100 px-2 py-0.5 font-mono text-xs text-surface-500 dark:bg-surface-800 dark:text-surface-400">
              {me?.tenantId ?? user?.tenantId ?? '—'}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <AcademicYearSelector />
            <LanguageSwitcher />
            {hasFeature('ai') && <GlobalSearch />}
            {/* Notification bell — unread internal messages. */}
            <NavLink
              to="/dashboard/messages"
              className="relative grid h-9 w-9 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
              title={unreadMessages > 0 ? `${unreadMessages} unread message${unreadMessages === 1 ? '' : 's'}` : 'Messages'}
            >
              <Bell size={18} />
              {unreadMessages > 0 && (
                <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                  {unreadMessages > 9 ? '9+' : unreadMessages}
                </span>
              )}
            </NavLink>
            <button
              onClick={toggleTheme}
              className="grid h-9 w-9 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
              title="Toggle theme"
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <span className="hidden items-center gap-2 text-sm text-surface-600 dark:text-surface-300 sm:inline-flex">
              {(me?.role ?? user?.role) && (
                <span className="rounded-md bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                  {me?.role ?? user?.role}
                </span>
              )}
              {me?.email ?? user?.userId ?? ''}
            </span>
            <button
              onClick={logout}
              className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800"
            >
              <LogOut size={16} /> Logout
            </button>
          </div>
        </header>

        {/* Page content. The Suspense boundary HERE (not only at the app root)
            is what keeps navigation inside the shell: lazy page chunks suspend
            just this main area, so the sidebar/header stay mounted instead of
            the whole window being replaced by the root fallback. */}
        <main className="flex-1 overflow-auto p-6">
          <Suspense
            fallback={
              <div className="grid h-full place-items-center text-surface-400">
                <Loader2 size={24} className="animate-spin" />
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </main>
      </div>

      {/* Floating AI assistant (Enterprise). */}
      {hasFeature('ai') && <AiAssistant />}
      {/* Floating feedback widget (Enterprise) — feeds the AI Fixer pipeline. */}
      {hasFeature('ai-fixer') && <FeedbackWidget />}
    </div>
  );
}
