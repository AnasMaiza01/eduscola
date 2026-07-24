import { ReactNode, Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from './auth';
import { BrandingProvider } from './branding';
import { SubscriptionProvider, FeatureGate, withClasses } from './subscription';
import { ProtectedRoute } from './components/ProtectedRoute';
import { I18nProvider } from './i18n';
import { AcademicYearProvider } from './academic-year';
import { ChildProvider } from './child-context';
import { ModuleGuard } from './components/navigation/ModuleGuard';
import { ToastProvider } from './toast';
import { getTenantCode } from './api';

/**
 * Route map. Two bundles, split via React.lazy():
 *   PUBLIC MARKETING (no auth): / (home), /programs(+/:code), /blog(+/:slug),
 *     /contact, /about, /apply, /login, /register.
 *   ADMIN DASHBOARD (protected, under /dashboard/*): the authenticated app inside
 *     the AppShell. Lazy-loading keeps the heavy admin JS out of the public site.
 */

// --- public marketing chunk -------------------------------------------------
const LandingPage = lazy(() => import('./pages/LandingPage').then((m) => ({ default: m.LandingPage })));
const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import('./pages/RegisterPage').then((m) => ({ default: m.RegisterPage })));
const VerifyPage = lazy(() => import('./pages/VerifyPage').then((m) => ({ default: m.VerifyPage })));
const ApplyPage = lazy(() => import('./pages/ApplyPage').then((m) => ({ default: m.ApplyPage })));
const ProgramsPublicPage = lazy(() => import('./pages/public/ProgramsPublicPage').then((m) => ({ default: m.ProgramsPublicPage })));
const ProgramDetailPage = lazy(() => import('./pages/public/ProgramDetailPage').then((m) => ({ default: m.ProgramDetailPage })));
const BlogListPage = lazy(() => import('./pages/public/BlogListPage').then((m) => ({ default: m.BlogListPage })));
const BlogPostPage = lazy(() => import('./pages/public/BlogPostPage').then((m) => ({ default: m.BlogPostPage })));
const ContactPage = lazy(() => import('./pages/public/ContactPage').then((m) => ({ default: m.ContactPage })));

// --- admin dashboard chunk --------------------------------------------------
const AppShell = lazy(() => import('./shell/AppShell').then((m) => ({ default: m.AppShell })));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const StudentsPage = lazy(() => import('./pages/StudentsPage').then((m) => ({ default: m.StudentsPage })));
const StudentDetailPage = lazy(() => import('./pages/StudentDetailPage').then((m) => ({ default: m.StudentDetailPage })));
const TeachersPage = lazy(() => import('./pages/TeachersPage').then((m) => ({ default: m.TeachersPage })));
const TeacherDetailPage = lazy(() => import('./pages/TeacherDetailPage').then((m) => ({ default: m.TeacherDetailPage })));
const CoursesPage = lazy(() => import('./pages/CoursesPage').then((m) => ({ default: m.CoursesPage })));
const ClassesPage = lazy(() => import('./pages/ClassesPage').then((m) => ({ default: m.ClassesPage })));
const GradesPage = lazy(() => import('./pages/GradesPage').then((m) => ({ default: m.GradesPage })));
const TranscriptsPage = lazy(() => import('./pages/TranscriptsPage').then((m) => ({ default: m.TranscriptsPage })));
const AttendancePage = lazy(() => import('./pages/AttendancePage').then((m) => ({ default: m.AttendancePage })));
const ExamsPage = lazy(() => import('./pages/ExamsPage').then((m) => ({ default: m.ExamsPage })));
const ProgramsPage = lazy(() => import('./pages/ProgramsPage').then((m) => ({ default: m.ProgramsPage })));
const ModulesPage = lazy(() => import('./pages/ModulesPage').then((m) => ({ default: m.ModulesPage })));
const RolesPage = lazy(() => import('./pages/RolesPage').then((m) => ({ default: m.RolesPage })));
const UsersPage = lazy(() => import('./pages/UsersPage').then((m) => ({ default: m.UsersPage })));
const ProfilePage = lazy(() => import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const PaymentsPage = lazy(() => import('./pages/PaymentsPage').then((m) => ({ default: m.PaymentsPage })));
const TeacherPaymentsPage = lazy(() => import('./pages/TeacherPaymentsPage').then((m) => ({ default: m.TeacherPaymentsPage })));
const ApplicantsPage = lazy(() => import('./pages/ApplicantsPage').then((m) => ({ default: m.ApplicantsPage })));
const RoomsPage = lazy(() => import('./pages/RoomsPage').then((m) => ({ default: m.RoomsPage })));
const CalendarPage = lazy(() => import('./pages/CalendarPage').then((m) => ({ default: m.CalendarPage })));
const TimetablePage = lazy(() => import('./pages/TimetablePage').then((m) => ({ default: m.TimetablePage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const SubscriptionPage = lazy(() => import('./pages/SubscriptionPage').then((m) => ({ default: m.SubscriptionPage })));
const ParentsPage = lazy(() => import('./pages/ParentsPage').then((m) => ({ default: m.ParentsPage })));
const ParentDetailPage = lazy(() => import('./pages/ParentDetailPage').then((m) => ({ default: m.ParentDetailPage })));
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })));
const IsoPage = lazy(() => import('./pages/IsoPage').then((m) => ({ default: m.IsoPage })));
const CompetenciesPage = lazy(() => import('./pages/CompetenciesPage').then((m) => ({ default: m.CompetenciesPage })));
const BlogAdminPage = lazy(() => import('./pages/BlogAdminPage').then((m) => ({ default: m.BlogAdminPage })));
const ContactInboxPage = lazy(() => import('./pages/ContactInboxPage').then((m) => ({ default: m.ContactInboxPage })));
const FeedbackAdminPage = lazy(() => import('./pages/FeedbackAdminPage').then((m) => ({ default: m.FeedbackAdminPage })));
const MessagesPage = lazy(() => import('./pages/MessagesPage').then((m) => ({ default: m.MessagesPage })));
const InternshipsPage = lazy(() => import('./pages/InternshipsPage').then((m) => ({ default: m.InternshipsPage })));
const DocumentsPage = lazy(() => import('./pages/DocumentsPage').then((m) => ({ default: m.DocumentsPage })));
const TeacherSessionsPage = lazy(() => import('./pages/TeacherSessionsPage').then((m) => ({ default: m.TeacherSessionsPage })));
const DeliberationPage = lazy(() => import('./pages/DeliberationPage').then((m) => ({ default: m.DeliberationPage })));
const AuditLogsPage = lazy(() => import('./pages/AuditLogsPage').then((m) => ({ default: m.AuditLogsPage })));
const ImportPage = lazy(() => import('./pages/ImportPage').then((m) => ({ default: m.ImportPage })));
const DailyPlanningPage = lazy(() => import('./pages/DailyPlanningPage').then((m) => ({ default: m.DailyPlanningPage })));
const LmsPage = lazy(() => import('./pages/LmsPage').then((m) => ({ default: m.LmsPage })));

/** Route gate: only Admins may enter; everyone else bounces to the dashboard. */
function AdminOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return user?.role === 'Admin' ? <>{children}</> : <Navigate to="/dashboard" replace />;
}

/**
 * Route gate for institution-management pages (Rooms, Calendar): Admin and
 * Manager only. Mirrors the gateway's @Roles('Admin', 'Manager') split — these
 * pages are not feature-gated, so without this a Student could reach them by
 * typing the URL even once the nav item is hidden.
 */
function StaffOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const staff = user?.role === 'Admin' || user?.role === 'Manager';
  return staff ? <>{children}</> : <Navigate to="/dashboard" replace />;
}

/**
 * Root route ("/"). On the APEX it is the public EduScola marketing site. On a
 * TENANT SUBDOMAIN ({code}.<domain>) there is no marketing to show — that host
 * IS the tenant's ERP — so land the visitor straight on the branded sign-in page.
 * getTenantCode() returns null on the apex (and for reserved labels), so this is
 * additive: apex behaviour is unchanged. LoginPage bounces an already-signed-in
 * user on to /dashboard, so a logged-in visitor is not stranded here.
 */
function RootRoute() {
  return getTenantCode() ? <Navigate to="/login" replace /> : <LandingPage />;
}

/**
 * Register route ("/register"). Registration CREATES A NEW ORGANISATION — an
 * apex-only action. A tenant's branded auth pages ({code}.<domain>) are for its
 * own members to SIGN IN, never for a visitor to spin up a new org, so on a
 * tenant subdomain /register redirects to that tenant's sign-in page. Signup
 * lives on the apex, where getTenantCode() is null. (The gateway also refuses a
 * register request that arrives with a tenant context — defence in depth.)
 */
function RegisterRoute() {
  return getTenantCode() ? <Navigate to="/login" replace /> : <RegisterPage />;
}

/**
 * Login route ("/login"). eduscola (the platform) has NO sign-in of its own —
 * authentication belongs to a tenant. On a tenant subdomain this is that
 * institution's white-labelled sign-in page; on the real APEX there is no
 * eduscola login, so /login redirects to the marketing home (members reach their
 * sign-in at their own {code}.<domain>).
 *
 * The redirect only fires on a REAL multi-tenant deployment — one where
 * VITE_PUBLIC_DOMAIN is configured and this host is its apex (getTenantCode() is
 * null). On plain localhost / a single-host dev or CI build (no VITE_PUBLIC_DOMAIN)
 * there is no "apex vs tenant" split, so /login renders normally — which is what
 * the dev flow and the e2e/Playwright suites rely on.
 */
function LoginRoute() {
  const publicDomain = (import.meta.env.VITE_PUBLIC_DOMAIN as string | undefined)?.trim();
  const onRealApex = !!publicDomain && getTenantCode() === null;
  return onRealApex ? <Navigate to="/" replace /> : <LoginPage />;
}

/** Full-screen fallback shown while a lazy route chunk loads. */
function PageLoader() {
  return (
    <div className="grid h-full min-h-screen place-items-center text-surface-400">
      <Loader2 size={24} className="animate-spin" />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      {/* BrandingProvider wraps the WHOLE app, not just /dashboard: the sign-in
          page is white-labelled per tenant and resolves its branding from the
          subdomain with no token. It sits inside AuthProvider because it reloads
          when the session changes. */}
      <BrandingProvider>
      <I18nProvider>
      <ToastProvider>
      <BrowserRouter>
        <Suspense fallback={<PageLoader />}>
          <Routes>
            {/* Public marketing site — no auth */}
            <Route path="/" element={<RootRoute />} />
            <Route path="/login" element={<LoginRoute />} />
            <Route path="/register" element={<RegisterRoute />} />
            <Route path="/verify" element={<VerifyPage />} />
            <Route path="/apply" element={<ApplyPage />} />
            <Route path="/programs" element={<ProgramsPublicPage />} />
            <Route path="/programs/:code" element={<ProgramDetailPage />} />
            <Route path="/blog" element={<BlogListPage />} />
            <Route path="/blog/:slug" element={<BlogPostPage />} />
            <Route path="/contact" element={<ContactPage />} />
            {/* The About story now lives on the one-page site. Keep the URL alive
              (inbound links, and website.e2e.ts asserts /about serves the shell)
              by sending it to the section instead of 404-ing. */}
          <Route path="/about" element={<Navigate to="/#about" replace />} />

            {/* Protected admin dashboard — everything under /dashboard/* */}
            <Route element={<ProtectedRoute />}>
              <Route path="/dashboard" element={<SubscriptionProvider><AcademicYearProvider><ChildProvider><AppShell /></ChildProvider></AcademicYearProvider></SubscriptionProvider>}>
                <Route index element={<DashboardPage />} />
                <Route path="students" element={<ModuleGuard module="students"><StudentsPage /></ModuleGuard>} />
                {/* Full record incl. ID documents, address, parent contacts and
                    fees — staff only, mirroring GET /students/:id. */}
                <Route path="students/:id" element={<StaffOnly><StudentDetailPage /></StaffOnly>} />
                <Route path="teachers" element={<ModuleGuard module="teachers"><TeachersPage /></ModuleGuard>} />
                {/* NOT StaffOnly, unlike students/:id — GET /teachers/:id is
                    scoped with assertTeacher, so a Teacher may open their OWN
                    record here and this doubles as their profile page. */}
                <Route path="teachers/:id" element={<ModuleGuard module="teachers"><TeacherDetailPage /></ModuleGuard>} />
                <Route path="courses" element={<ModuleGuard module="courses"><CoursesPage /></ModuleGuard>} />
                <Route path="classes" element={<ModuleGuard module="classes"><ClassesPage /></ModuleGuard>} />
                <Route path="grades" element={<FeatureGate feature={withClasses('grades')} title="Grades"><GradesPage /></FeatureGate>} />
                <Route path="transcripts" element={<FeatureGate feature={['transcripts', 'students']} title="Transcripts"><TranscriptsPage /></FeatureGate>} />
                <Route path="attendance" element={<FeatureGate feature={withClasses('attendance')} title="Attendance"><AttendancePage /></FeatureGate>} />
                <Route path="exams" element={<FeatureGate feature={withClasses('exams')} title="Exams"><ExamsPage /></FeatureGate>} />
                <Route path="payments" element={<FeatureGate feature="student-payments" title="Student Payments"><PaymentsPage /></FeatureGate>} />
                <Route path="teacher-payments" element={<FeatureGate feature="teacher-payments" title="Teacher Payments"><TeacherPaymentsPage /></FeatureGate>} />
                <Route path="rooms" element={<StaffOnly><RoomsPage /></StaffOnly>} />
                <Route path="calendar" element={<StaffOnly><CalendarPage /></StaffOnly>} />
                <Route path="timetable" element={<FeatureGate feature={withClasses('timetabling')} title="Timetable"><TimetablePage /></FeatureGate>} />
                <Route path="daily-planning" element={<StaffOnly><FeatureGate feature={withClasses('timetabling')} title="Daily Planning"><DailyPlanningPage /></FeatureGate></StaffOnly>} />
                <Route path="programs" element={<FeatureGate feature="programs" title="Programs"><ProgramsPage /></FeatureGate>} />
                <Route path="modules" element={<FeatureGate feature="modules" title="Modules"><ModulesPage /></FeatureGate>} />
                {/*
                  The portals are gone from the UI. There is no "Teacher Portal"
                  page any more — a teacher uses the Courses/Classes/Grades
                  modules like everyone else, seeing their own data under a "My …"
                  label (see utils/moduleLabels.ts).

                  These three routes are kept as REDIRECTS rather than deleted:
                  users have bookmarks, the SPA's own history holds them, and
                  emails link to them. Removing them outright would answer a live
                  link with a blank screen. The portal API endpoints are
                  untouched — this is a UI change only.
                */}
                <Route path="teacher" element={<Navigate to="/dashboard" replace />} />
                <Route path="student" element={<Navigate to="/dashboard" replace />} />
                <Route path="parent" element={<Navigate to="/dashboard" replace />} />
                <Route path="parents" element={<AdminOnly><FeatureGate feature="parent-portal" title="Parents"><ParentsPage /></FeatureGate></AdminOnly>} />
                <Route path="parents/:id" element={<AdminOnly><FeatureGate feature="parent-portal" title="Parents"><ParentDetailPage /></FeatureGate></AdminOnly>} />
                <Route path="blog" element={<AdminOnly><FeatureGate feature="blog" title="Blog"><BlogAdminPage /></FeatureGate></AdminOnly>} />
                <Route path="contact" element={<AdminOnly><FeatureGate feature="contact" title="Contact"><ContactInboxPage /></FeatureGate></AdminOnly>} />
                <Route path="feedback" element={<AdminOnly><FeedbackAdminPage /></AdminOnly>} />
                <Route path="roles" element={<AdminOnly><RolesPage /></AdminOnly>} />
                <Route path="users" element={<AdminOnly><UsersPage /></AdminOnly>} />
                <Route path="profile" element={<ProfilePage />} />
                <Route path="applicants" element={<AdminOnly><FeatureGate feature="admissions" title="Admissions"><ApplicantsPage /></FeatureGate></AdminOnly>} />
                <Route path="messages" element={<MessagesPage />} />
                <Route path="internships" element={<FeatureGate feature="internships" title="Internships"><InternshipsPage /></FeatureGate>} />
                <Route path="documents" element={<FeatureGate feature="documents" title="Documents"><DocumentsPage /></FeatureGate>} />
                <Route path="teacher-sessions" element={<FeatureGate feature="teacher-portal" title="Teacher Sessions"><TeacherSessionsPage /></FeatureGate>} />
                <Route path="deliberation" element={<AdminOnly><FeatureGate feature="grades" title="Deliberation"><DeliberationPage /></FeatureGate></AdminOnly>} />
                <Route path="audit" element={<AdminOnly><AuditLogsPage /></AdminOnly>} />
                <Route path="import" element={<AdminOnly><ImportPage /></AdminOnly>} />
                <Route path="lms" element={<AdminOnly><LmsPage /></AdminOnly>} />
                <Route path="settings" element={<AdminOnly><SettingsPage /></AdminOnly>} />
                <Route path="analytics" element={<FeatureGate feature="ai" title="Analytics"><AnalyticsPage /></FeatureGate>} />
                <Route path="iso" element={<AdminOnly><FeatureGate feature="iso" title="ISO 21001"><IsoPage /></FeatureGate></AdminOnly>} />
                {/* Competencies is a shared module: a teacher assesses, a student and
                    parent look. It moved off AdminOnly + @Feature('iso') onto the
                    `competency` key so opening it no longer implies ISO admin —
                    the ISO route below is unchanged and stays staff-only. */}
                <Route path="competencies" element={<ModuleGuard module="competencies"><FeatureGate feature="competency" title="Competencies"><CompetenciesPage /></FeatureGate></ModuleGuard>} />
                <Route path="subscription" element={<AdminOnly><SubscriptionPage /></AdminOnly>} />
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
      </ToastProvider>
      </I18nProvider>
      </BrandingProvider>
    </AuthProvider>
  );
}
