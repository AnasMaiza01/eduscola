import { Outlet, NavLink } from 'react-router-dom';
import { LayoutDashboard, Users, GraduationCap, BookOpen, BookMarked, CalendarDays, ClipboardList, FileText, CalendarCheck, FileSpreadsheet, Wallet, Banknote, UserPlus, DoorOpen, CalendarRange, Layers, Boxes, ShieldCheck, Settings, LogOut, Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth } from '../auth';
import { useBranding } from '../branding';
import { apiAuthMe, apiPaymentSummary, apiTeacherPaymentSummary, AuthMeResponse } from '../api';

/**
 * The shell: a static left sidebar + a top bar, with the current page rendered
 * in the middle via <Outlet/>. In Step 4 the sidebar is hardcoded; later it will
 * be built from the tenant's enabled plugins.
 */
export function AppShell() {
  const { user, logout } = useAuth();
  const { branding } = useBranding();
  const [dark, setDark] = useState(false);
  // Identity straight from the verified JWT (server-confirmed), shown in the header.
  // A 401 here auto-clears the session and redirects to /login (see api.ts).
  const [me, setMe] = useState<AuthMeResponse | null>(null);
  // Overdue-payments badge on the Payments nav item, pending badge on Teacher Payments.
  const [overdue, setOverdue] = useState(0);
  const [pendingTeacher, setPendingTeacher] = useState(0);
  useEffect(() => {
    apiAuthMe().then(setMe).catch(() => undefined);
    apiPaymentSummary().then((s) => setOverdue(s.overdueCount)).catch(() => undefined);
    apiTeacherPaymentSummary().then((s) => setPendingTeacher(s.pendingCount)).catch(() => undefined);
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
            <LayoutDashboard size={18} /> Dashboard
          </NavLink>
          <NavLink to="/programs" className={navClass}>
            <Layers size={18} /> Programs
          </NavLink>
          <NavLink to="/modules" className={navClass}>
            <Boxes size={18} /> Modules
          </NavLink>
          <NavLink to="/students" className={navClass}>
            <Users size={18} /> Students
          </NavLink>
          <NavLink to="/teachers" className={navClass}>
            <BookOpen size={18} /> Teachers
          </NavLink>
          <NavLink to="/courses" className={navClass}>
            <BookMarked size={18} /> Courses
          </NavLink>
          <NavLink to="/classes" className={navClass}>
            <CalendarDays size={18} /> Classes
          </NavLink>
          <NavLink to="/grades" className={navClass}>
            <ClipboardList size={18} /> Grades
          </NavLink>
          <NavLink to="/transcripts" className={navClass}>
            <FileText size={18} /> Transcripts
          </NavLink>
          <NavLink to="/attendance" className={navClass}>
            <CalendarCheck size={18} /> Attendance
          </NavLink>
          <NavLink to="/exams" className={navClass}>
            <FileSpreadsheet size={18} /> Exams
          </NavLink>
          <NavLink to="/rooms" className={navClass}>
            <DoorOpen size={18} /> Rooms
          </NavLink>
          <NavLink to="/calendar" className={navClass}>
            <CalendarRange size={18} /> Calendar
          </NavLink>
          <NavLink to="/payments" className={navClass}>
            <Wallet size={18} /> <span className="flex-1">Payments</span>
            {overdue > 0 && (
              <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-500/15 dark:text-red-300" title={`${overdue} overdue`}>
                {overdue}
              </span>
            )}
          </NavLink>
          <NavLink to="/teacher-payments" className={navClass}>
            <Banknote size={18} /> <span className="flex-1">Teacher Pay</span>
            {pendingTeacher > 0 && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300" title={`${pendingTeacher} pending`}>
                {pendingTeacher}
              </span>
            )}
          </NavLink>
          {/* Admin-only: RBAC role management. Hidden from non-admins. */}
          {(me?.role ?? user?.role) === 'Admin' && (
            <NavLink to="/applicants" className={navClass}>
              <UserPlus size={18} /> Admissions
            </NavLink>
          )}
          {(me?.role ?? user?.role) === 'Admin' && (
            <NavLink to="/roles" className={navClass}>
              <ShieldCheck size={18} /> Roles
            </NavLink>
          )}
          {(me?.role ?? user?.role) === 'Admin' && (
            <NavLink to="/settings" className={navClass}>
              <Settings size={18} /> Settings
            </NavLink>
          )}
        </nav>
      </aside>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="flex h-16 items-center justify-between border-b border-surface-200 bg-white px-6 dark:border-surface-800 dark:bg-surface-900">
          <div className="flex items-center gap-2">
            <span className="text-sm text-surface-500">School</span>
            <span className="rounded-md bg-accent-50 px-2 py-0.5 text-sm font-semibold text-accent-700 dark:bg-accent-500/10 dark:text-accent-300">
              {user?.school ?? '—'}
            </span>
            <span className="rounded-md bg-surface-100 px-2 py-0.5 font-mono text-xs text-surface-500 dark:bg-surface-800 dark:text-surface-400">
              {me?.tenantId ?? user?.tenantId ?? '—'}
            </span>
          </div>
          <div className="flex items-center gap-3">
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

        {/* Page content */}
        <main className="flex-1 overflow-auto p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
