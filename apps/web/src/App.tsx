import { ReactNode, Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from './auth';
import { BrandingProvider } from './branding';
import { SubscriptionProvider, FeatureGate } from './subscription';
import { ProtectedRoute } from './components/ProtectedRoute';
import { I18nProvider } from './i18n';
import { AcademicYearProvider } from './academic-year';
import { ToastProvider } from './toast';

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
const AboutPage = lazy(() => import('./pages/public/AboutPage').then((m) => ({ default: m.AboutPage })));

// --- admin dashboard chunk --------------------------------------------------
const AppShell = lazy(() => import('./shell/AppShell').then((m) => ({ default: m.AppShell })));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const StudentsPage = lazy(() => import('./pages/StudentsPage').then((m) => ({ default: m.StudentsPage })));
const TeachersPage = lazy(() => import('./pages/TeachersPage').then((m) => ({ default: m.TeachersPage })));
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
const TeacherPortalPage = lazy(() => import('./pages/TeacherPortalPage').then((m) => ({ default: m.TeacherPortalPage })));
const StudentPortalPage = lazy(() => import('./pages/StudentPortalPage').then((m) => ({ default: m.StudentPortalPage })));
const ParentPortalPage = lazy(() => import('./pages/ParentPortalPage').then((m) => ({ default: m.ParentPortalPage })));
const ParentsPage = lazy(() => import('./pages/ParentsPage').then((m) => ({ default: m.ParentsPage })));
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
      <I18nProvider>
      <ToastProvider>
      <BrowserRouter>
        <Suspense fallback={<PageLoader />}>
          <Routes>
            {/* Public marketing site — no auth */}
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/verify" element={<VerifyPage />} />
            <Route path="/apply" element={<ApplyPage />} />
            <Route path="/programs" element={<ProgramsPublicPage />} />
            <Route path="/programs/:code" element={<ProgramDetailPage />} />
            <Route path="/blog" element={<BlogListPage />} />
            <Route path="/blog/:slug" element={<BlogPostPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/about" element={<AboutPage />} />

            {/* Protected admin dashboard — everything under /dashboard/* */}
            <Route element={<ProtectedRoute />}>
              <Route path="/dashboard" element={<BrandingProvider><SubscriptionProvider><AcademicYearProvider><AppShell /></AcademicYearProvider></SubscriptionProvider></BrandingProvider>}>
                <Route index element={<DashboardPage />} />
                <Route path="students" element={<StudentsPage />} />
                <Route path="teachers" element={<TeachersPage />} />
                <Route path="courses" element={<CoursesPage />} />
                <Route path="classes" element={<ClassesPage />} />
                <Route path="grades" element={<FeatureGate feature="grades" title="Grades"><GradesPage /></FeatureGate>} />
                <Route path="transcripts" element={<FeatureGate feature="transcripts" title="Transcripts"><TranscriptsPage /></FeatureGate>} />
                <Route path="attendance" element={<FeatureGate feature="attendance" title="Attendance"><AttendancePage /></FeatureGate>} />
                <Route path="exams" element={<FeatureGate feature="exams" title="Exams"><ExamsPage /></FeatureGate>} />
                <Route path="payments" element={<FeatureGate feature="student-payments" title="Student Payments"><PaymentsPage /></FeatureGate>} />
                <Route path="teacher-payments" element={<FeatureGate feature="teacher-payments" title="Teacher Payments"><TeacherPaymentsPage /></FeatureGate>} />
                <Route path="rooms" element={<RoomsPage />} />
                <Route path="calendar" element={<CalendarPage />} />
                <Route path="timetable" element={<FeatureGate feature="timetabling" title="Timetable"><TimetablePage /></FeatureGate>} />
                <Route path="daily-planning" element={<FeatureGate feature="timetabling" title="Daily Planning"><DailyPlanningPage /></FeatureGate>} />
                <Route path="programs" element={<FeatureGate feature="programs" title="Programs"><ProgramsPage /></FeatureGate>} />
                <Route path="modules" element={<FeatureGate feature="modules" title="Modules"><ModulesPage /></FeatureGate>} />
                <Route path="teacher" element={<FeatureGate feature="teacher-portal" title="Teacher Portal"><TeacherPortalPage /></FeatureGate>} />
                <Route path="student" element={<FeatureGate feature="student-portal" title="Student Portal"><StudentPortalPage /></FeatureGate>} />
                <Route path="parent" element={<FeatureGate feature="parent-portal" title="Parent Portal"><ParentPortalPage /></FeatureGate>} />
                <Route path="parents" element={<AdminOnly><FeatureGate feature="parent-portal" title="Parents"><ParentsPage /></FeatureGate></AdminOnly>} />
                <Route path="blog" element={<AdminOnly><FeatureGate feature="blog" title="Blog"><BlogAdminPage /></FeatureGate></AdminOnly>} />
                <Route path="contact" element={<AdminOnly><FeatureGate feature="contact" title="Contact"><ContactInboxPage /></FeatureGate></AdminOnly>} />
                <Route path="feedback" element={<AdminOnly><FeedbackAdminPage /></AdminOnly>} />
                <Route path="roles" element={<AdminOnly><RolesPage /></AdminOnly>} />
                <Route path="users" element={<AdminOnly><UsersPage /></AdminOnly>} />
                <Route path="profile" element={<ProfilePage />} />
                <Route path="applicants" element={<AdminOnly><FeatureGate feature="admissions" title="Admissions"><ApplicantsPage /></FeatureGate></AdminOnly>} />
                <Route path="messages" element={<MessagesPage />} />
                <Route path="internships" element={<InternshipsPage />} />
                <Route path="documents" element={<DocumentsPage />} />
                <Route path="teacher-sessions" element={<TeacherSessionsPage />} />
                <Route path="deliberation" element={<AdminOnly><FeatureGate feature="grades" title="Deliberation"><DeliberationPage /></FeatureGate></AdminOnly>} />
                <Route path="audit" element={<AdminOnly><AuditLogsPage /></AdminOnly>} />
                <Route path="import" element={<AdminOnly><ImportPage /></AdminOnly>} />
                <Route path="lms" element={<LmsPage />} />
                <Route path="settings" element={<AdminOnly><SettingsPage /></AdminOnly>} />
                <Route path="analytics" element={<FeatureGate feature="ai" title="Analytics"><AnalyticsPage /></FeatureGate>} />
                <Route path="iso" element={<AdminOnly><FeatureGate feature="iso" title="ISO 21001"><IsoPage /></FeatureGate></AdminOnly>} />
                <Route path="competencies" element={<AdminOnly><FeatureGate feature="iso" title="Competencies"><CompetenciesPage /></FeatureGate></AdminOnly>} />
                <Route path="subscription" element={<AdminOnly><SubscriptionPage /></AdminOnly>} />
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
      </ToastProvider>
      </I18nProvider>
    </AuthProvider>
  );
}
