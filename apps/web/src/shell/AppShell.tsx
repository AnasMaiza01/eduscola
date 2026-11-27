import { Outlet, NavLink, useLocation } from 'react-router-dom';
import { AppStatus } from '../components/AppStatus';
import { LayoutDashboard, Users, GraduationCap, BookMarked, Briefcase, CalendarDays, ClipboardList, ClipboardCheck, FileText, FileUp, CalendarCheck, FileSpreadsheet, Wallet, UserPlus, CalendarClock, CalendarCog, Layers, ScrollText, ShieldCheck, Settings, Timer, CreditCard, BarChart3, BadgeCheck, Target, Mail, MessagesSquare, MonitorPlay, LogOut, Moon, Sun, KeyRound, Menu, X, UserRound, Database, Bell, Megaphone, ChevronRight, UserCheck, TrendingUp, Building2 } from 'lucide-react';
import { Suspense, useEffect, useState } from 'react';
import { useAuth } from '../auth';
import { useBranding } from '../branding';
import { useSubscription } from '../subscription';
import { GlobalSearch } from '../components/GlobalSearch';
import { useDockedWidgetOpen } from '../floatingWidgets';
import { AssistantSidebar } from '../components/AssistantSidebar';
import { FeedbackWidget } from '../components/FeedbackWidget';
import { NotificationsMenu } from '../components/NotificationsMenu';
import { NotificationBell } from '../components/NotificationBell';
import { ChangePasswordModal } from '../components/ChangePasswordModal';
import { LogoutConfirmModal } from '../components/LogoutConfirmModal';
import { PageSkeleton } from '../components/Skeleton';
import { COMPANY_SUPERVISOR_ROLE, ModuleId, moduleLabel, roleLabel } from '../utils/moduleLabels';
import { useVisibleModules } from '../hooks/useModuleLabel';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { ChildSelector } from '../child-context';
import { useI18n, LanguageSwitcher, msg, type TranslationKey } from '../i18n';
import { AcademicYearSelector } from '../academic-year';
import { SchoolSwitcher } from '../school-switcher';
import { ImpersonationBanner } from '../components/ImpersonationBanner';
import { PdfPreviewHost } from '../components/PdfPreviewHost';
import { useStagesAccess } from '../components/internships/stages-access';
import { apiAuthMe, apiPaymentSummary, apiTeacherPaymentSummary, apiUnreadCount, AuthMeResponse, tenantSlugFromCode } from '../api';
import { COOKIE_CONSENT_EVENT, CookieConsent, readCookieConsent } from '../cookie-consent';

/**
 * The shell: a static left sidebar + a top bar, with the current page rendered
 * in the middle via <Outlet/>. In Step 4 the sidebar is hardcoded; later it will
 * be built from the tenant's enabled plugins.
 */
/** Icons / labels of the Stages menu entries the plugin manifest declares (labels are msg() keys, never raw API text). */
export function AppShell() {
  const { user, logout } = useAuth();
  const { branding } = useBranding();
  const { hasFeature, canWrite, isPluginEnabled } = useSubscription();
  const { t } = useI18n();
  // Start in step with the tenant theme: BrandingProvider may already have added
  // the `dark` class (a dark theme). The header toggle is a per-session override
  // on top of that.
  const [dark, setDark] = useState(() => typeof document !== 'undefined' && document.documentElement.classList.contains('dark'));
  // Identity straight from the verified JWT (server-confirmed), shown in the header.
  // A 401 here auto-clears the session and redirects to /login (see api.ts).
  const [me, setMe] = useState<AuthMeResponse | null>(null);
  // Overdue-payments badge on the Payments nav item, pending badge on Teacher Payments.
  const [overdue, setOverdue] = useState(0);
  const [pendingTeacher, setPendingTeacher] = useState(0);
  // Unread internal messages badge; refreshed when the Messages page signals a change.
  const [unreadMessages, setUnreadMessages] = useState(0);
  // True once the three counts above hold real values rather than their
  // initial zeros — see the fetch effect below and NotificationsMenu.
  const [countsReady, setCountsReady] = useState(false);
  const [showChangePw, setShowChangePw] = useState(false);
  const [showLogout, setShowLogout] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false); // slide-in drawer on mobile
  // The AI assistant docked as a third column (≥lg) takes 400–440 px from the page:
  // below xl the header then has no room for the year and language (feedback #679).
  const assistantDocked = useDockedWidgetOpen();
  const headerScopeClass = assistantDocked ? 'hidden xl:block' : 'hidden md:block';
  // `lg` — the breakpoint at which the drawer becomes the static sidebar column.
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  // Whether the (fixed, full-width, bottom-of-viewport) CookieBanner is up —
  // it renders as a sibling outside the shell, so we track it via the same
  // consent-change event it dispatches, and reserve room for it below (see
  // the spacer comment near <main>'s end).
  const [cookieBannerUp, setCookieBannerUp] = useState(() => readCookieConsent() === null);
  useEffect(() => {
    const onChange = (e: Event) => setCookieBannerUp((e as CustomEvent<CookieConsent | null>).detail === null);
    window.addEventListener(COOKIE_CONSENT_EVENT, onChange);
    return () => window.removeEventListener(COOKIE_CONSENT_EVENT, onChange);
  }, []);
  useEffect(() => {
    apiAuthMe().then(setMe).catch(() => undefined);
    const refreshUnread = () => apiUnreadCount().then(setUnreadMessages).catch(() => undefined);
    /*
      All three header counts start at 0 and fill in asynchronously. The alerts
      bell keeps a "seen" watermark and lowers it whenever the real total drops
      (so a later arrival is never masked by a stale high peak) — but it cannot
      tell that opening 0 from a genuine "everything is cleared", and was
      therefore wiping its own watermark to 0 on EVERY page load, which is why
      the badge came back after a refresh. `countsReady` marks the point where
      the numbers are real; allSettled because one failing summary (a tier
      without that feature 403s) must not hold the flag back forever.
    */
    Promise.allSettled([
      apiPaymentSummary().then((s) => setOverdue(s.overdueCount)),
      apiTeacherPaymentSummary().then((s) => setPendingTeacher(s.pendingCount)),
      refreshUnread(),
    ]).finally(() => setCountsReady(true));
    window.addEventListener('messages:changed', refreshUnread);
    return () => window.removeEventListener('messages:changed', refreshUnread);
  }, []);

  /**
   * Mobile drawer behaviour. The drawer was the one overlay in the app with no
   * Escape handler (the notification menus and the public header all had one),
   * and the page behind it scrolled under the backdrop. It also stayed open
   * across a resize past `lg`, so widening then narrowing the window re-showed
   * it unprompted.
   */
  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false);
    };
    const mq = window.matchMedia('(min-width: 1024px)');
    const onResize = () => mq.matches && setMobileNavOpen(false);
    window.addEventListener('keydown', onKey);
    mq.addEventListener('change', onResize);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      mq.removeEventListener('change', onResize);
      document.body.style.overflow = prev;
    };
  }, [mobileNavOpen]);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
  }

  const role = me?.role ?? user?.role;
  const isAdmin = role === 'Admin';
  // A built-in role reads in the interface language; a school's own role name is shown as stored.
  const roleName = (name: string) => {
    const key = roleLabel(name);
    return key ? t(key) : name;
  };
  // The in-app notification bell only makes sense for the portal roles — the
  // notifications plugin addresses users by their teacher/student/parent
  // profile, and Admin/Manager accounts have no such identity.
  const portal = role === 'Teacher' ? 'teacher' : role === 'Student' ? 'student' : role === 'Parent' ? 'parent' : null;
  // A Manager is an INSTITUTIONAL admin: same modules as an Admin minus the
  // system-level ones (users/roles, subscription, tenant settings) — mirrors the
  // gateway's @Roles('Admin', 'Manager') split, which is what actually enforces it.
  const isStaffAdmin = isAdmin || role === 'Manager';
  const stages = useStagesAccess();
  const stagesOn = hasFeature('internships') && isPluginEnabled('internships');
  // Matrix modules the caller may see, resolved against the tenant's live
  // role permissions (not a hardcoded table) — see hooks/useModuleLabel.ts.
  const visibleModuleIds = new Set(useVisibleModules().map((m) => m.id));

  /**
   * Where the child-selector belongs: the modules whose data is per-student.
   * Courses/Classes/Timetable are shared across a parent's children, and
   * Messages/Profile/Settings have no student dimension at all, so the pills
   * would be a control that changes nothing.
   */
  const { pathname, search } = useLocation();
  const CHILD_SCOPED_PATHS = ['/dashboard/grades', '/dashboard/attendance', '/dashboard/exams', '/dashboard/payments', '/dashboard/documents', '/dashboard/competencies'];
  const showChildSelector = CHILD_SCOPED_PATHS.some((p) => pathname.startsWith(p));

  /**
   * Unified navigation (Tasks 3–4). The 16 matrix modules take their label and
   * their visibility from utils/moduleLabels.ts + the live permissions, so a
   * Teacher sees "My Courses", a Parent "My Children's Courses", and everyone
   * uses the SAME route. There is no longer a "Portals" section — a teacher
   * works in the modules, not in a separate portal.
   *
   * Modules outside the matrix (Programs, Deliberation, Rooms, Audit, …) keep
   * their existing hasFeature/isStaffAdmin gates: the matrix covers the 16
   * shared modules, not the whole admin surface.
   */
  // A catalogue key — translated where the item is rendered, like every other label.
  const mLabel = (id: ModuleId) => moduleLabel(id, role);
  const mShow = (id: ModuleId) => visibleModuleIds.has(id);

  /**
   * Consolidated, hierarchical sidebar (was 8 always-expanded flat sections —
   * 30+ top-level links). Every `to`/`show`/`badge` below is UNCHANGED from
   * the previous flat sections; this only re-groups them under fewer,
   * collapsible top-level entries. `show` still gates by subscription
   * feature and/or role, and a group with no visible children disappears
   * entirely, same as before. Two access-control changes ride along with the
   * reorganization: Evaluations is now also reachable by Teacher (see
   * EvaluationsAccess in App.tsx + the role-based tab split inside
   * EvaluationsPage.tsx), and Blog is intentionally dropped — it stays on the
   * public site, just not linked from here anymore.
   */
  interface NavItem {
    to: string;
    icon: typeof LayoutDashboard;
    label: TranslationKey;
    show?: boolean;
    end?: boolean;
    badge?: number;
    badgeCls?: string;
    /**
     * Extra path prefixes this item owns for highlight/breadcrumb purposes.
     * A dozen routes — `students/:id`, `teachers/:id`, `courses`, `parents/:id`,
     * `programs`, `modules` — are real destinations that were folded into a
     * merged page and so lost their sidebar anchor: landing on them highlighted
     * NOTHING and showed no breadcrumb, which reads as "you have left the app".
     * These claim them back without re-adding a duplicate nav row.
     */
    match?: string[];
    /**
     * For an UMBRELLA page whose sections live in a `?<tabParam>=` query
     * parameter (Scolarité, Finances, Planning…): the breadcrumb appends the
     * active tab as a third segment — "Académique / Scolarité / Classes" —
     * instead of stopping at the page, which reads as if every tab were the
     * same screen. `tabs` maps the param's values to labels; a value not in
     * the map (the default tab, an unknown one) adds nothing. Generic on
     * purpose: any entry may declare it, nothing here knows about Scolarité.
     */
    tabParam?: string;
    tabs?: Record<string, TranslationKey>;
  }
  interface NavGroup {
    id: string;
    label: TranslationKey;
    icon: typeof LayoutDashboard;
    items: NavItem[];
  }
  type NavEntry = { flat: NavItem[] } | { group: NavGroup };

  // A professional (company) supervisor holds the internships module only (feedback #523): one
  // entry, their space — which the API scopes to the interns naming their e-mail. No dashboard,
  // messages or year switch: the school's institution view is not theirs.
  const companySupervisor = role === COMPANY_SUPERVISOR_ROLE;
  const sections: NavEntry[] = companySupervisor ? [
    { flat: [{ to: '/dashboard/internships', icon: Briefcase, label: msg('Internships'), show: stagesOn }] },
  ] : [
    { flat: [{ to: '/dashboard', icon: LayoutDashboard, label: msg('Dashboard'), end: true }] },
    {
      group: {
        id: 'academique',
        label: msg('Academics'),
        icon: GraduationCap,
        items: [
          // The merged curriculum surface (Program → Semesters → Units → Modules → Courses)
          // replaces the standalone Programs/Modules/Courses links; the old routes still work.
          // A Student/Parent without the programs/modules features sees only their own
          // courses inside it, so the label mirrors their "My Courses" wording.
          {
            to: '/dashboard/academics', icon: Layers, label: role === 'Student' || role === 'Parent' ? mLabel('courses') : msg('Academics'), show: hasFeature('programs') || hasFeature('modules') || mShow('courses'),
            // The legacy standalone routes kept for bookmarks (App.tsx) —
            // Academics is the page that replaced them in the nav.
            match: ['/dashboard/courses', '/dashboard/programs', '/dashboard/modules'],
          },
          {
            // Bundles curriculum structure + absences/assignments/planning +
            // exams/complaints — exam/attendance-adjacent admin tooling that's
            // outside Manager's finance/HR remit, so this is Admin-only (not
            // isStaffAdmin): mShow('courses') alone wouldn't exclude Manager,
            // since courses stays granted to it (read-only) elsewhere. Its
            // "Examens/DS" tab is now Admin's only path to exam management —
            // see the exams entry below, hidden from Admin for the same reason.
            to: '/dashboard/pedagogiques', icon: BookMarked, label: msg('Pédagogiques'), show: isAdmin && mShow('courses'),
          },
          {
            to: '/dashboard/scolarite', icon: GraduationCap, label: msg('Scolarité'), show: isStaffAdmin && hasFeature('students'),
            // Scolarité absorbed the standalone Students/Teachers/Parents/Classes
            // lists, so it owns their detail routes' highlight too.
            match: ['/dashboard/students', '/dashboard/teachers', '/dashboard/parents', '/dashboard/classes'],
            // Same keys as ScolaritePage's TABS — the crumb only names the
            // tab, the page still decides what it renders.
            tabParam: 'tab',
            tabs: {
              students: msg('Students'), classes: msg('Classes'), 'pre-enrollments': msg('Pre-enrollments'),
              're-enrollments': msg('Re-enrollments'), teachers: msg('Teachers'), parents: msg('Parents'),
              documents: msg('Administrative documents'), requests: msg('Requests'),
            },
          },
          // "Profil de l'enfant" — Parent only; read-only, built on the already-
          // scoped GET /students a Parent can already reach (see MyChildPage.tsx).
          { to: '/dashboard/my-child', icon: UserRound, label: msg('My child'), show: role === 'Parent' },
          // Admin/Manager now manage students via Scolarité → Étudiants
          // (paginated, same page as before merged in) instead of this
          // standalone list — only Teacher still needs it, for their own
          // "My Classes" roster (already scoped to their own classes). The
          // route itself stays reachable (ModuleGuard, unchanged) for both.
          { to: '/dashboard/students', icon: Users, label: mLabel('students'), show: role === 'Teacher' && mShow('students') },
          // Teacher management moved into Scolarité → Enseignants (Admin/Manager
          // already reach it there; the sidebar no longer needs a second entry).
          // Parents management moved into Scolarité → Parents the same way.
          { to: '/dashboard/applicants', icon: UserPlus, label: mLabel('admissions'), show: mShow('admissions') },
          // Stages: ONE entry, whatever the viewer holds. /dashboard/internships lands on the
          // viewer's first declared home (GET /internships/ui, filtered on `can`); a viewer with
          // several capacities (staff who also supervise, a teacher on a jury…) switches between
          // them inside the page (InternshipsPage), never through extra menu lines.
          // A Student account with no student record (a duplicate account, QA L1) gets no space: no entry.
          { to: '/dashboard/internships', icon: Briefcase, label: msg('Internships'), show: stagesOn && !stages.loading && !(role === 'Student' && stages.spaces.length === 0) },
          { to: '/dashboard/health-plugin/hospitals', icon: Building2, label: msg('Health internships'), show: (isStaffAdmin || role === 'Student') && hasFeature('internships') && isPluginEnabled('health-internships') },
          // Staff manage classes from Scolarité → Classes (the route redirects
          // them there, see MergedIntoScolarite). A Teacher's "Mes classes" is the
          // roster page above (feedback #533), so the separate list has no entry for
          // them; Parent keeps this one.
          { to: '/dashboard/classes', icon: CalendarDays, label: mLabel('classes'), show: mShow('classes') && !isStaffAdmin && role !== 'Teacher' },
          { to: '/dashboard/grades', icon: ClipboardList, label: mLabel('grades'), show: mShow('grades') },
          // Unified control panel over the grading lifecycle (formulas, ranking,
          // PV workflow, retakes, publication, certificates). Admin/Manager get
          // every tab; a Teacher (permanent or vacataire) also lands here but
          // EvaluationsPage only renders their own Grade entry/Averages tabs —
          // "evaluate their own students in their own classes", not administer
          // the grading lifecycle tenant-wide.
          { to: '/dashboard/evaluations', icon: ClipboardCheck, label: msg('Evaluations'), show: (isStaffAdmin || role === 'Teacher') && hasFeature('grades') },
          { to: '/dashboard/transcripts', icon: FileText, label: msg('Transcripts'), show: hasFeature('transcripts') && hasFeature('students') },
          // Admin manages exams via the Pédagogiques → "Examens/DS" tab
          // instead (old /dashboard/exams now redirects Admin there, see
          // ExamsRoute in App.tsx); Teacher/Student/Parent keep this entry.
          { to: '/dashboard/exams', icon: FileSpreadsheet, label: mLabel('exams'), show: mShow('exams') && !isAdmin },
          { to: '/dashboard/attendance', icon: CalendarCheck, label: mLabel('attendance'), show: mShow('attendance') },
          { to: '/dashboard/roll-call', icon: UserCheck, label: msg('Roll call'), show: role === 'Teacher' && canWrite('attendance') },
          // Course documents. mShow() already excludes Parent (ROLE_MODULES)
          // and any role the tenant has not granted `course-materials`.
          { to: '/dashboard/elearning', icon: MonitorPlay, label: mLabel('elearning'), show: mShow('elearning') },
        ],
      },
    },
    {
      group: {
        id: 'planning',
        label: msg('Planning'),
        icon: CalendarDays,
        items: [
          // Unified staff view over timetable/rooms/calendar/daily planning/
          // teacher sessions/exams/supervision — ONE sidebar entry for staff
          // instead of six. Rooms/Calendar/Daily Planning have no other
          // audience (their standalone routes were Admin-only, same as this
          // page) so they were removed outright below; Timetable and Teacher
          // Sessions keep their own entries further down because Teacher/
          // Student/Parent use them directly, unrelated to this staff
          // umbrella — those two are just hidden from staff here, who reach
          // the same pages via this page's tabs instead.
          { to: '/dashboard/planning', icon: CalendarCog, label: msg('Planning'), show: isStaffAdmin && hasFeature('timetabling') },
          // The timetable, for EVERY role that may see it — staff included
          // (feedback #456, "from where can user access the timetable module
          // directly?!"). Staff used to be sent through a Planning tab that
          // was retired in #407/#412, which left them no way in but the URL.
          // Planning is where séances are EDITED; this is where a week is READ.
          { to: '/dashboard/timetable', icon: CalendarClock, label: mLabel('timetable'), show: mShow('timetable') },
          // Teachers clock their own sessions here — NOT isStaffAdmin, staff
          // reach Teacher Sessions via the Planning tab above instead.
          // 'teacher-portal' is Teacher + staff, never Student/Parent.
          // A teacher's own session clock (#461) — never a student's or parent's
          // menu (the gateway refuses them anyway).
          { to: '/dashboard/teacher-sessions', icon: Timer, label: msg('My teaching sessions'), show: role === 'Teacher' && hasFeature('teacher-portal') },
        ],
      },
    },
    {
      group: {
        id: 'finances',
        label: msg('Finances'),
        icon: Wallet,
        items: [
          /**
           * ONE entry for staff. This group used to list six — Finances,
           * Payments, Teacher Pay, Expenses, Register, Installments — over a
           * single subject, and three of them were already tabs INSIDE
           * Finances, so the same screen was reachable two different ways. The
           * standalone routes still resolve (bookmarks) and now redirect into
           * the matching tab; `match` makes this item own their highlight.
           *
           * The two badges are summed onto it: an Admin still needs to see
           * "money needs attention" from the collapsed nav, and the counts
           * come from two different modules that now live behind one link.
           */
          {
            // Was PiggyBank (feedback #421, iteam_university: "replace the
            // finances icon (the pig icon)"). Wallet instead — it's already
            // what this item's own group header uses, AND what the sibling
            // non-staff "Payments" link below uses for the same underlying
            // feature (mutually exclusive by role, so they never render
            // together, but they represent the same thing and should match).
            to: '/dashboard/finances', icon: Wallet, label: msg('Finances'),
            show: isStaffAdmin && (hasFeature('student-payments') || hasFeature('teacher-payments') || hasFeature('cash')),
            match: ['/dashboard/payments', '/dashboard/teacher-payments', '/dashboard/caisse'],
            badge: overdue + pendingTeacher,
            badgeCls: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
          },
          /**
           * Students and parents never reach /dashboard/finances (StaffOnly),
           * so their Payments link must survive the merge — this is the one
           * finance surface a non-staff role has.
           */
          {
            to: '/dashboard/payments', icon: Wallet, label: mLabel('payments'),
            show: !isStaffAdmin && mShow('payments'),
            badge: overdue, badgeCls: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
          },
        ],
      },
    },
    {
      // Communication: mail, documents, contact inbox, feedback, plus the
      // personal feeds (Notifications/Annonces/Réclamations). Was a flat,
      // ungrouped block — the only run of links with no heading and no way
      // to collapse it (feedback #387).
      group: {
        id: 'communication',
        label: msg('Communication'),
        icon: MessagesSquare,
        items: [
        {
          // Ungated (no feature key) for everyone else, but hidden for Manager:
          // its operational finance/HR remit doesn't include internal mail
          // triage. The underlying route/API stays reachable — internal mail
          // carries no academic/system data, so a hard lockout felt
          // disproportionate to what was asked for; this is a UI-only call.
          to: '/dashboard/messages', icon: Mail, label: mLabel('messages'), show: role !== 'Manager',
          // Was a plain white pill, sized to pop against the (formerly dark)
          // rail — on a light one it nearly vanished. A solid brand-coloured
          // pill contrasts against either.
          badge: unreadMessages, badgeCls: 'bg-brand-600 text-white dark:bg-brand-500',
        },
        // Staff document catalogue + request queue; a Student requests documents
        // from the "My Documents" tab of their portal instead.
        { to: '/dashboard/documents', icon: FileText, label: mLabel('documents'), show: mShow('documents') },
        { to: '/dashboard/contact', icon: Mail, label: msg('Contacts'), show: isStaffAdmin && hasFeature('contact') },
        // No feature key to gate on — Admin only (website/comms admin is
        // outside Manager's finance/HR remit).
        { to: '/dashboard/feedback', icon: MessagesSquare, label: msg('Feedback'), show: isAdmin },
        // Notifications/Alertes + Annonces générales — Student and Parent per
        // the role-dashboard spec (not Teacher/Admin/Manager, who reach the
        // system-wide broadcast composer some other way or have no portal feed).
        { to: '/dashboard/notifications', icon: Bell, label: msg('Notifications'), show: role === 'Student' || role === 'Parent' },
        { to: '/dashboard/announcements', icon: Megaphone, label: msg('Announcements'), show: role === 'Student' || role === 'Parent' },
        // Réclamations — permanent teachers only (vacataire don't get this per
        // spec); the backend doesn't restrict by type, this is purely which
        // teachers see it by default in their sidebar.
        ],
      },
    },
    {
      group: {
        id: 'insights',
        label: msg('Insights'),
        icon: BarChart3,
        items: [
          { to: '/dashboard/statistics', icon: TrendingUp, label: mLabel('statistics'), show: mShow('statistics') },
          { to: '/dashboard/iso', icon: BadgeCheck, label: mLabel('iso'), show: mShow('iso') },
          { to: '/dashboard/competencies', icon: Target, label: mLabel('competencies'), show: mShow('competencies') },
        ],
      },
    },
    {
      group: {
        id: 'administration',
        label: msg('Administration'),
        icon: Settings,
        items: [
          // Unified umbrella (DB status, users & roles, archive, backup status,
          // migration). Users & Roles are one of its tabs, deliberately with NO
          // sidebar entry of their own: /dashboard/users and /dashboard/roles
          // redirect here (App.tsx), and `match` keeps this entry highlighted
          // through that hop.
          {
            to: '/dashboard/administration', icon: Database, label: msg('Administration'), show: isAdmin,
            match: ['/dashboard/users', '/dashboard/roles'],
            // Same keys as AdministrationPage's TABS ('database' is the default, so absent).
            tabParam: 'tab',
            tabs: { users: msg('Users & Roles'), archive: msg('Archiving'), backups: msg('Backups'), migration: msg('Migration'), marketplace: msg('Marketplace') },
          },
          // No feature key on Import/Audit — Admin only (system administration
          // is outside Manager's finance/HR remit).
          { to: '/dashboard/import', icon: FileUp, label: msg('Data Import'), show: isAdmin },
          { to: '/dashboard/audit', icon: ScrollText, label: msg('Audit & Errors'), show: isAdmin },
          { to: '/dashboard/subscription', icon: CreditCard, label: msg('Subscription'), show: isAdmin },
          { to: '/dashboard/settings', icon: Settings, label: msg('Settings'), show: isAdmin },
        ],
      },
    },
  ];

  // Collapse state per group, persisted across sessions. Absent from storage
  // (first visit, or a group added since) = expanded, so nothing regresses
  // visually the first time a user sees the new structure.
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem('eduscola.sidebar.collapsed') ?? '{}');
    } catch {
      return {};
    }
  });
  useEffect(() => {
    localStorage.setItem('eduscola.sidebar.collapsed', JSON.stringify(collapsedGroups));
  }, [collapsedGroups]);
  function toggleGroup(id: string) {
    setCollapsedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  }
  // Landing on a route inside a collapsed group (deep link, browser
  // back/forward, a link from another page) reveals it — never hide where you
  // are. Done on NAVIGATION, not on every render: forcing the active group
  // open at render time made it impossible to collapse the group you are in
  // (feedback #386).
  useEffect(() => {
    const open = sections.filter(
      (sec) => 'group' in sec && sec.group.items.some((it) => it.show !== false && (it.end ? pathname === it.to : pathname.startsWith(it.to))),
    );
    if (!open.length) return;
    setCollapsedGroups((prev) => {
      if (!open.some((sec) => 'group' in sec && prev[sec.group.id])) return prev;
      const next = { ...prev };
      for (const sec of open) if ('group' in sec) delete next[sec.group.id];
      return next;
    });
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  // Breadcrumb: which group (if any) contains the current route, for the
  // "Group / Page" strip above the page content.
  //
  // Two fixes over the original: FLAT sections are considered too (Messages,
  // Documents, Notifications… previously got no crumb at all), and
  // matching is SEGMENT-aware — a raw `startsWith` would let `/dashboard/students`
  // claim `/dashboard/students-archive`, and it silently picked the first
  // registered prefix rather than the longest one.
  const activeCrumb = (() => {
    const hit = (it: NavItem) => {
      if (it.show === false) return false;
      if (it.end) return pathname === it.to;
      return pathname === it.to || pathname.startsWith(it.to + '/') || (it.match ?? []).some((m) => pathname === m || pathname.startsWith(m + '/'));
    };
    // Longest match wins, so a detail route under a nested item resolves to
    // that item rather than to its shorter ancestor.
    let best: { group: string | null; item: string; tab: string | null; len: number } | null = null;
    const query = new URLSearchParams(search);
    for (const section of sections) {
      const items = 'group' in section ? section.group.items : section.flat;
      const groupLabel = 'group' in section ? t(section.group.label) : null;
      for (const it of items) {
        if (!hit(it)) continue;
        const len = it.to.length;
        if (!best || len > best.len) {
          const tabKey = it.tabParam ? query.get(it.tabParam) : null;
          const tabLabel = tabKey && it.tabs?.[tabKey] ? t(it.tabs[tabKey]) : null;
          best = { group: groupLabel, item: t(it.label), tab: tabLabel, len };
        }
      }
    }
    return best;
  })();

  /**
   * Per-route document title. Every one of the ~50 dashboard screens shared a
   * single title (whatever branding.tsx last set — the tenant name), so browser
   * history, bookmarks and a wall of open tabs were indistinguishable.
   *
   * Driven by the same crumb lookup as the breadcrumb, so a page never has to
   * declare its own title, and it restores the tenant title on unmount rather
   * than leaving the last-visited page's name behind.
   */
  useEffect(() => {
    if (!activeCrumb) return;
    const previous = document.title;
    const tenant = branding?.name;
    const page = activeCrumb.tab ? `${activeCrumb.tab} · ${activeCrumb.item}` : activeCrumb.item;
    document.title = tenant ? `${page} — ${tenant}` : `${page} — EduScola`;
    return () => { document.title = previous; };
  }, [activeCrumb?.item, activeCrumb?.tab, branding?.name]);

  /**
   * The ONE nav entry that owns the current path — longest match wins, the
   * same rule `activeCrumb` above already uses.
   *
   * Highlighting used to be decided per item, each NavLink looking only at
   * itself, so two entries could light up at once: Scolarité CLAIMS
   * `/dashboard/students` (it absorbed the standalone lists), and Student
   * Requests lives at `/dashboard/students/requests` — a child of that claim.
   * Visiting it lit both. Resolving a single winner here fixes that for every
   * such overlap, not just this pair, and keeps the sidebar agreeing with the
   * breadcrumb, which had always picked the more specific entry.
   *
   * Ranked by the length of the prefix that actually matched — via `to` or via
   * `match` — so a claim can lose to a more specific real route.
   */
  const activeNavTo = (() => {
    const matchLen = (candidate: string) =>
      pathname === candidate || pathname.startsWith(candidate + '/') ? candidate.length : -1;
    let best: { to: string; len: number } | null = null;
    for (const section of sections) {
      const items = 'group' in section ? section.group.items : section.flat;
      for (const it of items) {
        if (it.show === false) continue;
        const own = it.end ? (pathname === it.to ? it.to.length : -1) : matchLen(it.to);
        const claimed = Math.max(-1, ...(it.match ?? []).map(matchLen));
        const len = Math.max(own, claimed);
        if (len < 0) continue;
        if (!best || len > best.len) best = { to: it.to, len };
      }
    }
    return best?.to ?? null;
  })();

  /**
   * `item` is passed so an entry can light up for the routes it CLAIMS (see
   * NavItem.match) — NavLink alone only knows about its own `to`. When we know
   * the item we defer entirely to `activeNavTo`, so exactly one entry is ever
   * highlighted; `isActive` is only the fallback for callers that pass none.
   */
  const navClass = (item?: NavItem) => ({ isActive }: { isActive: boolean }) => {
    const active = item ? item.to === activeNavTo : isActive;
    return (
      'group/nav flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400/50 ' +
      (active
        // The rail is LIGHT now (explicit request: "don't make the navbar
        // dark coloured"), so the active state is a brand-tinted pill —
        // `dark:` variants ARE needed here, unlike the old dark-always rail,
        // because the rail itself now follows light/dark mode like every
        // other surface in the app.
        //
        // The inset shadow is a "current page" accent bar in the tenant's
        // SECOND colour, hugging the pill's own rounded left edge (an inset
        // shadow clips to border-radius, a plain `border-l` wouldn't) —
        // layered with `shadow-sm`'s own value rather than stacked as two
        // separate shadow utilities, since box-shadow isn't additive across
        // classes (last one wins, it doesn't merge).
        ? 'bg-brand-50 text-brand-700 ring-1 ring-brand-100/80 shadow-[inset_3px_0_0_0_rgb(var(--accent-500)),0_1px_2px_0_rgb(0_0_0/0.05)] dark:bg-brand-500/15 dark:text-brand-300 dark:ring-brand-500/20 dark:shadow-[inset_3px_0_0_0_rgb(var(--accent-400)),0_1px_2px_0_rgb(0_0_0/0.05)]'
        : 'text-surface-600 hover:bg-surface-100 hover:text-surface-900 dark:text-surface-400 dark:hover:bg-surface-800 dark:hover:text-surface-100')
    );
  };

  /** Active items get the tenant's SECOND brand colour (accent) on the icon,
   *  while the active pill itself (background/ring/text) uses the FIRST
   *  (brand) — the one place in the nav both tenant colours show up together. */
  const navIconClass = (active: boolean) =>
    active
      ? 'shrink-0 text-accent-600 dark:text-accent-300'
      : 'shrink-0 text-surface-400 transition-colors duration-150 group-hover/nav:text-surface-700 dark:text-surface-500 dark:group-hover/nav:text-surface-200';

  return (
    <div className="flex h-full overflow-hidden">
      {/* Mobile/tablet nav backdrop */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={() => setMobileNavOpen(false)} aria-hidden="true" />
      )}
      {/* Sidebar — FULL HEIGHT, beside the header/content column rather than
          below a full-width top bar: the header must never sit spatially
          over the nav rail's own column (dev-editor request, 2026-09-16 —
          reported twice against the previous full-width-header layout). The
          tenant's logo lives at the TOP of this rail (see below) — it spent
          a while living in the header instead, moved back here on request.
          A static column on ≥lg, a slide-in drawer below (mobile + tablet). */}
      <aside
        aria-label={t('Main navigation')}
        /**
         * When the drawer is closed below `lg` it is only translated OFF-SCREEN,
         * not unmounted — so its ~40 links stayed in the tab order and a phone
         * keyboard or screen-reader user had to traverse the entire invisible
         * sidebar before reaching the page. `inert` removes it from the tab
         * order and the accessibility tree while it is hidden; it must NOT be
         * applied at `lg`+, where the same element is the visible static column.
         */
        {...(!mobileNavOpen && !isDesktop ? { inert: '' as never, 'aria-hidden': true } : {})}
        className={
          /*
           * LIGHT, not the tenant's dark chrome tint (explicit request:
           * "don't make the navbar dark coloured" — `bg-chrome`/`chromeTint`
           * in theme.ts is a fixed DARK lightness by design, so it's the
           * wrong tool here regardless of mode). Still carries the tenant's
           * colour, just as a soft WASH over white — the same
           * `from-brand-50/… via-white to-white` treatment the header
           * already uses (see below), so the two read as one surface split
           * only by the border between them, not two different ideas of
           * "branded". Dark mode keeps the same idea at dark-mode lightness:
           * a faint brand wash over the ordinary `surface-900` canvas every
           * other panel in the app already uses, not a colour-inverted rail.
           *
           * Below `lg` this is a drawer OVER the page, so it needs a solid
           * base colour under the wash (the wash starts at 70% opacity: the
           * page showed through the top of the drawer) and the full height
           * of the screen (it used to hang below the dimmed header, cut off
           * from it). At `lg`+ the column sits on the canvas, as before.
           */
          'fixed inset-y-0 left-0 z-50 flex w-64 max-w-[85vw] shrink-0 flex-col overflow-hidden border-r border-surface-200 bg-white bg-gradient-to-b dark:bg-surface-900 lg:bg-transparent lg:dark:bg-transparent from-brand-50/70 via-white to-white p-4 transition-transform duration-200 dark:border-surface-800 dark:from-brand-500/10 dark:via-surface-900 dark:to-surface-900 ' +
          'lg:static lg:inset-auto lg:z-auto lg:w-60 lg:translate-x-0 lg:shadow-[4px_0_24px_-8px_rgba(0,0,0,0.06)] ' +
          (mobileNavOpen ? 'translate-x-0 shadow-elevated' : '-translate-x-full')
        }
      >
        {/* Logo at the TOP of the sidebar (dev-editor request, 2026-09-16) —
            it used to live in the header instead, beside this rail; moved
            back here on request. Always shown (unlike the row it replaces,
            which used to be mobile-only): at lg+ this is the top of the
            static column, and on the mobile drawer it doubles as the
            drawer's own header, logo left / close button right. */}
        <div className="mb-6 flex items-center justify-between gap-2">
          <NavLink to="/dashboard" end className="min-w-0 rounded-lg transition-opacity duration-150 hover:opacity-80" aria-label={t('Go to dashboard')}>
            {branding?.logoUrl ? (
              /*
               * The org's uploaded logo (Admin → Settings), directly against
               * the rail — no surrounding card/chip (design feedback: the
               * badge container looked out of place; a container was tried
               * and removed once already, see git history around
               * 2026-09-16).
               *
               * `dark:drop-shadow` instead — a soft light HALO that follows
               * the PNG's own alpha channel (i.e. hugs the ink, not a
               * rectangle), so it reads as "lit from behind" rather than
               * "boxed". Load-bearing, not decorative: the logo asset has no
               * `dark:` variant of its own, the rail goes properly dark in
               * dark mode (see this aside's own background comment), and
               * every real upload here (a school crest) is dark ink on
               * transparent — verified un-glowed, the wordmark was close to
               * unreadable against a dark background (see AppShell.tsx
               * history, commit 1b9f0a7). Skipped in light mode (`dark:`
               * only) — the rail is light there and a dark mark already has
               * all the contrast it needs.
               */
              <img
                src={branding.logoUrl}
                alt={branding.name}
                className="h-9 w-auto max-w-[10rem] object-contain object-left dark:[filter:drop-shadow(0_0_1px_rgba(255,255,255,0.95))_drop-shadow(0_0_1px_rgba(255,255,255,0.95))_drop-shadow(0_0_4px_rgba(255,255,255,0.8))_drop-shadow(0_0_10px_rgba(255,255,255,0.55))]"
                draggable={false}
              />
            ) : (
              <div className="flex min-w-0 items-center gap-2">
                {/* No school logo uploaded: the EduScola mark stands in, beside the school's
                    name. Its left face is navy, so the dark rail takes the light drawing. */}
                <img src="/brand/eduscola-mark.webp" alt="" width={301} height={301} className="h-8 w-auto shrink-0 dark:hidden" draggable={false} />
                <img src="/brand/eduscola-mark-dark.webp" alt="" width={301} height={301} loading="lazy" className="hidden h-8 w-auto shrink-0 dark:block" draggable={false} />
                <span className="truncate text-lg font-bold tracking-tight text-surface-900 dark:text-surface-50">{branding?.name ?? 'eduscola'}</span>
              </div>
            )}
          </NavLink>
          <button
            onClick={() => setMobileNavOpen(false)}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 hover:text-surface-900 dark:text-surface-400 dark:hover:bg-surface-800 dark:hover:text-surface-100 lg:hidden"
            aria-label={t('Close menu')}
          >
            <X size={18} />
          </button>
        </div>
        {/* Phones only: the header has no room for them below md (feedback #674:
            from md up they live in the header, never in the menu). One exception:
            while the AI assistant is docked beside the page on a screen under xl,
            the header is only 384–639 px wide, so they come here (feedback #679). */}
        <div className={'mb-4 flex flex-wrap items-center gap-2 ' + (assistantDocked ? 'xl:hidden' : 'md:hidden')}>
          {!companySupervisor && <AcademicYearSelector />}
          <LanguageSwitcher />
        </div>
        <nav className="-mr-2 min-h-0 flex-1 space-y-4 overflow-y-auto pb-4 pr-2">
          {sections.map((section, i) => {
            if ('flat' in section) {
              const items = section.flat.filter((item) => item.show !== false);
              if (!items.length) return null;
              return (
                <div key={i} className="flex flex-col gap-1">
                  {items.map((item) => (
                    <NavLink key={item.to} to={item.to} end={item.end} onClick={() => setMobileNavOpen(false)} className={navClass(item)}>
                      <item.icon size={18} className={navIconClass(item.to === activeNavTo)} />
                      <span className="flex-1 truncate">{t(item.label)}</span>
                      {item.badge !== undefined && item.badge > 0 && (
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${item.badgeCls}`} title={`${item.badge}`}>
                          {item.badge}
                        </span>
                      )}
                    </NavLink>
                  ))}
                </div>
              );
            }
            const { group } = section;
            const items = group.items.filter((item) => item.show !== false);
            if (!items.length) return null;
            const hasActive = items.some((it) => (it.end ? pathname === it.to : pathname.startsWith(it.to)));
            // The active group is revealed on navigation (effect above), so
            // the user can still collapse it here.
            const expanded = !collapsedGroups[group.id];
            return (
              <div key={group.id}>
                <button
                  onClick={() => toggleGroup(group.id)}
                  // The group containing the current page reads slightly
                  // brighter (text + icon), a quiet "you are somewhere in
                  // here" cue even while collapsed — the same signal
                  // `navIconClass` gives an active leaf item, one level up.
                  className={
                    'flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide transition-colors duration-150 hover:bg-surface-100 hover:text-surface-900 dark:hover:bg-surface-800 dark:hover:text-surface-100 ' +
                    (hasActive ? 'text-surface-700 dark:text-surface-200' : 'text-surface-400 dark:text-surface-500')
                  }
                  aria-expanded={expanded}
                >
                  <group.icon size={14} className={hasActive ? 'shrink-0 text-accent-600 dark:text-accent-300' : 'shrink-0'} />
                  <span className="flex-1 truncate text-left">{t(group.label)}</span>
                  {/* One icon that ROTATES rather than swapping between two —
                      a snap-to-new-icon toggle reads as a state change, a
                      quarter-turn reads as a motion, which is what opening a
                      group actually is. */}
                  <ChevronRight size={14} className={`shrink-0 transition-transform duration-200 ${expanded ? 'rotate-90' : ''}`} />
                </button>
                {expanded && (
                  <div className="mt-1 flex flex-col gap-1">
                    {items.map((item) => (
                      <NavLink key={item.to} to={item.to} end={item.end} onClick={() => setMobileNavOpen(false)} className={navClass(item)}>
                        <item.icon size={18} className={navIconClass(item.to === activeNavTo)} />
                        <span className="flex-1 truncate">{t(item.label)}</span>
                        {item.badge !== undefined && item.badge > 0 && (
                          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${item.badgeCls}`} title={`${item.badge}`}>
                            {item.badge}
                          </span>
                        )}
                      </NavLink>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
        {/* Build version (stamped at build time, see vite.config.ts): tells which
            deploy a user is looking at. Not translated: it is an identifier. */}
        <p className="mt-2 shrink-0 text-center text-[11px] text-surface-400 dark:text-surface-500" title={__APP_COMMIT__ || undefined}>
          v{__APP_VERSION__}
        </p>
      </aside>

      {/* Header + main content, to the RIGHT of the sidebar at ≥lg (full width
          there since the sidebar is out-of-flow/`fixed` below `lg`, so this
          column already spans the whole viewport on mobile).
          `min-w-0` is load-bearing, not decoration: a `flex-1` child's default
          `min-width` is `auto`, i.e. "never shrink below my content's own
          width" — without this the header's own row of controls (which is
          WIDER than a phone screen) forced this whole column, and the row
          it's in, past the viewport edge, and the page grew a horizontal
          scrollbar on mobile (verified: 390px viewport, content cut off at
          the right edge). Same class of bug the header's controls cluster
          already warns about in its own comment below. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ImpersonationBanner />
      {/*
        Top bar — full-width WITHIN this column, i.e. beside the sidebar
        rather than above it (see the sidebar's own comment above). It stays
        ONE continuous surface, not a colour-split bar (that read as two
        unrelated bars glued together — see 26b6628) — but a flat neutral
        white ignored the tenant palette entirely (dev-editor request,
        2026-09-16: "the colour/theme should fit the logo"). It now carries a
        soft `brand`-tinted wash (`from-brand-50`, fading to the same
        `surface` base the sidebar sits beside) — the SAME wash the sidebar
        now carries too (neither is dark; see the sidebar's own comment),
        so header and rail read as one light, themed surface split only by
        the border between them. The bottom border and icon-button hover
        states pick up the same `brand` tint so the whole bar reads as one
        themed unit, not just its left edge.

        The tenant's logo lives at the TOP OF THE SIDEBAR now (dev-editor
        request, 2026-09-16: "the tenant's logo in the top of the navbar"),
        not here — see the sidebar's own comment near its mobile drawer's
        close button. This bar starts directly with the École/year/language/
        icon cluster below.
      */}
      {/*
        The header is a size CONTAINER (feedback #679): its controls compact on
        the header's OWN width, not the window's. With the AI assistant docked
        beside the page the column loses 400–440 px, so at 1440 px the header was
        ~800 px wide while the viewport breakpoints still laid it out for 1200 —
        "Déconnexion" ran under the assistant. Below 60rem the "École" label, the
        year's "Année" label and the logout text drop out and the gaps tighten;
        the school badge and the year select narrow. `!` because an arbitrary
        at-rule variant is not ordered after the responsive ones.
      */}
      <header className="flex h-16 shrink-0 items-center gap-3 [container-type:inline-size] border-b border-brand-100 bg-gradient-to-r from-brand-50/80 via-white to-white px-4 shadow-[0_1px_8px_-2px_rgba(0,0,0,0.08)] dark:border-brand-500/20 dark:from-brand-500/10 dark:via-surface-900 dark:to-surface-900 dark:shadow-none sm:px-6">
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 lg:shrink-0">
            {/* Hamburger — opens the nav drawer on mobile + tablet (below lg) */}
            <button
              onClick={() => setMobileNavOpen(true)}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-surface-500 transition-colors duration-150 hover:bg-brand-50 dark:hover:bg-brand-500/10 lg:hidden"
              aria-label={t('Open menu')}
            >
              <Menu size={20} />
            </button>
            <span className="hidden text-sm text-surface-500 lg:inline [@container_(max-width:60rem)]:!hidden">{t('School')}</span>
            {/* A plain badge for the usual single-school account; a switcher for
                anyone who belongs to more than one. */}
            <SchoolSwitcher school={user?.school ?? ''} />
            <span className="hidden rounded-md bg-surface-100 px-2 py-0.5 font-mono text-xs text-surface-500 dark:bg-surface-800 dark:text-surface-400 2xl:inline">
              {tenantSlugFromCode(me?.tenantId ?? user?.tenantId ?? '—')}
            </span>
          </div>
          {/*
            `min-w-0` so this cluster can actually shrink. Without it the header
            OVERFLOWED at 1280px — a very common laptop width, and precisely the
            `xl` breakpoint where the global search (208px) and the
            change-password key both switch on: measured 1072px of content in a
            1040px header, which pushed "Déconnexion" off the right edge and
            clipped it (feedback #423, "the header should be improved").
            The search and the key icon moved from `xl` to `2xl` for the same
            reason — they are the two most discretionary items here (the search
            is Enterprise-only garnish; changing a password is a rare action
            that also lives on the profile page), so they are the right things
            to hold back until there is genuinely room for them.
          */}
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2 lg:gap-3 [@container_(max-width:60rem)]:!gap-1.5">
            {/* Below md (phones) these live in the nav drawer instead — and below xl
                while the assistant is docked (see the drawer). */}
            {!companySupervisor && <div className={headerScopeClass}><AcademicYearSelector /></div>}
            <div className={headerScopeClass}><LanguageSwitcher /></div>
            {/* Groups the "what am I scoped to" controls (year, language) apart
                from the action icons that follow — the two clusters were
                previously packed edge-to-edge with nothing marking where one
                ends and the other begins. Gated to the same `md` breakpoint as
                its two neighbours above, so it never appears orphaned next to
                a hidden drawer-only control. */}
            <div className={'h-6 w-px shrink-0 bg-brand-200/70 dark:bg-brand-500/20 ' + headerScopeClass} aria-hidden="true" />
            {hasFeature('ai') && <div className="hidden 2xl:block"><GlobalSearch /></div>}
            {/* In-app notifications bell (portal roles only) — distinct from the
                internal-messages menu below, which every authenticated account has. */}
            {portal && <div className="hidden md:block"><NotificationBell portal={portal} /></div>}
            {/* Notification bell — unread internal messages. */}
            {!companySupervisor && <NotificationsMenu
              unreadCount={unreadMessages}
              overdue={overdue}
              pendingTeacher={pendingTeacher}
              countsReady={countsReady}
              showPayments={hasFeature('student-payments')}
              showTeacherPay={hasFeature('teacher-payments')}
            />}
            <button
              onClick={toggleTheme}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-surface-500 transition-colors duration-150 hover:bg-brand-50 dark:hover:bg-brand-500/10"
              title={t('Toggle theme')}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            {/* The e-mail had no width cap: a long address
                ("administrateur.principal@…") simply widened the header until
                something spilled off the edge. Cap + truncate it, and let the
                role badge keep its full width (it is 3 short words at most). */}
            <NavLink
              to="/dashboard/profile"
              title={me?.email ?? user?.userId ?? t('My profile')}
              className="hidden min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-sm text-surface-600 transition-colors duration-150 hover:bg-brand-50 dark:text-surface-300 dark:hover:bg-brand-500/10 2xl:inline-flex"
            >
              {(me?.role ?? user?.role) && (
                <span className="shrink-0 rounded-md bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                  {roleName(me?.role ?? user?.role ?? '')}
                </span>
              )}
              <span className="min-w-0 max-w-[14rem] truncate">{me?.email ?? user?.userId ?? ''}</span>
            </NavLink>
            <NavLink
              to="/dashboard/profile"
              title={t('My profile')}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-surface-500 transition-colors duration-150 hover:bg-brand-50 dark:hover:bg-brand-500/10 2xl:hidden"
            >
              <UserRound size={18} />
            </NavLink>
            <button
              onClick={() => setShowChangePw(true)}
              className="hidden h-9 w-9 shrink-0 place-items-center rounded-lg text-surface-500 transition-colors duration-150 hover:bg-brand-50 dark:hover:bg-brand-500/10 2xl:grid"
              title={t('Change password')}
            >
              <KeyRound size={18} />
            </button>
            <button
              onClick={() => setShowLogout(true)}
              className="flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-surface-600 transition-colors duration-150 hover:bg-brand-50 dark:text-surface-300 dark:hover:bg-brand-500/10 sm:px-3"
              title={t('Logout')}
            >
              <LogOut size={16} /> <span className="hidden sm:inline [@container_(max-width:60rem)]:!hidden">{t('Logout')}</span>
            </button>
          </div>
        </div>
      </header>
      {showChangePw && <ChangePasswordModal onClose={() => setShowChangePw(false)} />}
      {showLogout && <LogoutConfirmModal onCancel={() => setShowLogout(false)} onConfirm={logout} />}

      {/* Page content — the sidebar now lives BESIDE this whole column, full
          height; see the top of the return. The Suspense boundary HERE (not
          only at the app root) is what keeps navigation inside the shell:
          lazy page chunks suspend just this main area, so the sidebar/header
          stay mounted instead of the whole window being replaced by the root
          fallback. */}
      {/* `relative` makes <main>, the scroll region, the containing block of every absolutely
          positioned descendant (sr-only text, hidden file inputs). Without it they belong to the
          viewport: <main>'s overflow does not clip them, so on a long page they stretched the
          document's scroll height and left a blank band under the shell (feedback #513). */}
      <main className="relative min-h-0 flex-1 overflow-auto overscroll-x-none p-4 sm:p-6">
          <MfaReminderBanner isAdmin={user?.role === 'Admin'} />
          {/* "Académique / Pédagogiques"-style trail for the current page,
              derived from the same grouped nav tree above — reflects the new
              hierarchy without every page needing to know its own group. */}
          {activeCrumb && (
            <p className="mx-auto mb-4 flex max-w-6xl items-center gap-1.5 text-sm text-surface-500">
              <span>{activeCrumb.group}</span>
              <ChevronRight size={14} className="text-surface-300 dark:text-surface-600" />
              <span className={activeCrumb.tab ? '' : 'font-medium text-surface-700 dark:text-surface-300'}>{activeCrumb.item}</span>
              {activeCrumb.tab && (
                <>
                  <ChevronRight size={14} className="text-surface-300 dark:text-surface-600" />
                  <span className="font-medium text-surface-700 dark:text-surface-300">{activeCrumb.tab}</span>
                </>
              )}
            </p>
          )}
          {/*
            The Parent child-selector. It lives in the SHELL rather than being
            copied into each module for two reasons: the choice persists as a
            parent moves between Grades, Attendance and Payments (nine separate
            copies would each reset it), and a module page never has to know the
            caller is a parent. It renders null for every other role, and for a
            parent with a single child, so it costs nothing elsewhere.
            `useChildSelectorRoute` keeps it off pages where a child is
            meaningless (Messages, Profile, Settings).
          */}
          <AppStatus />
          {showChildSelector && (
            <div className="mx-auto mb-4 max-w-6xl">
              <ChildSelector />
            </div>
          )}
          <Suspense fallback={<PageSkeleton />}>
            <Outlet />
          </Suspense>
          <PdfPreviewHost />
          {/*
            Reserve room for the floating feedback / AI-assistant buttons
            (bottom-right, fixed) as a SPACER at the end of the scroll content —
            not a margin on <main> and not padding. A margin shrank <main>'s box,
            leaving a permanent full-width empty band even on short pages (the
            buttons occupy only the bottom-RIGHT corner, so a full-width dead band
            read as "empty space covering the page" — feedback #409,
            /dashboard/finances). Padding-bottom would be silently overridden by
            the `sm:p-6` shorthand above on desktop. A flow spacer keeps <main>
            full height (no band on short pages; the buttons just float in the
            corner) while still lifting the LAST content above the stack when a
            tall page is scrolled to the bottom. Sized to the buttons, no more:
            they sit in ONE row (bottom-6 + h-14 = 80px up), and <main>'s own
            sm:p-6 padding (24px) already counts, so 64px clears them with a
            small gap. It used to be h-40 for a vertical two-button stack — a
            third of a short laptop screen left blank under every page
            (feedback #34). If the buttons ever stack again, grow this with them.
          */}
          <div aria-hidden className="h-16" />
          {/* Same reasoning, for the CookieBanner (also fixed, full-width, at the
              viewport bottom, rendered outside the shell — see App.tsx). Its
              own layout stacks (icon+text, gap, buttons) below the `sm`
              breakpoint (measured ~169px there) and sits in one row at `sm:`
              and up (~73px) — taller than the h-24/h-40 spacer above already
              covers on mobile widths, where it would otherwise trap the last
              row's action icons on a short page with no more content to
              scroll into view past it. Unlike the buttons above, the banner
              fully disappears once answered, so this spacer is conditional,
              not permanent. */}
          {cookieBannerUp && <div aria-hidden className="h-44 sm:h-24" />}
        </main>
      </div>

      {/* AI assistant (Enterprise): a third column on ≥lg, a full-screen drawer
          below; closed, it is the bottom-right launcher the widgets stack on. */}
      {hasFeature('ai') && <AssistantSidebar bottomInset={cookieBannerUp} />}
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
  const { t } = useI18n();
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (sessionStorage.getItem('eduscola.mfaDismiss') === '1') return;
    if (localStorage.getItem('eduscola.mfaNeverShow') === '1') return;
    apiAuthMe()
      .then((m) => setShow(m.mfaEnabled === false))
      .catch(() => undefined);
  }, []);
  if (!show) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
      <ShieldCheck size={16} />
      <span className="flex-1">{t('Protect your account — enable two-factor authentication.')}</span>
      {isAdmin && (
        <NavLink to="/dashboard/settings" className="font-medium underline">
          {t('Set up MFA')}
        </NavLink>
      )}
      <button
        onClick={() => {
          sessionStorage.setItem('eduscola.mfaDismiss', '1');
          setShow(false);
        }}
        className="text-amber-700/70 hover:text-amber-900 dark:hover:text-amber-200"
      >
        {t('Dismiss')}
      </button>
      <button
        onClick={() => {
          localStorage.setItem('eduscola.mfaNeverShow', '1');
          setShow(false);
        }}
        className="text-amber-700/70 hover:text-amber-900 dark:hover:text-amber-200"
      >
        {t('Don’t show again')}
      </button>
    </div>
  );
}
