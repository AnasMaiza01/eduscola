import { ComponentType, ReactNode, Suspense, lazy, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from './auth';
import { BrandingProvider } from './branding';
import { SubscriptionProvider, FeatureGate, useSubscription, withClasses } from './subscription';
import { ProtectedRoute } from './components/ProtectedRoute';
import { I18nProvider, msg } from './i18n';
import { AcademicYearProvider } from './academic-year';
import { ChildProvider } from './child-context';
import { StagesAccessProvider, useStagesAccess } from './components/internships/stages-access';
import { ModuleGuard } from './components/navigation/ModuleGuard';
import { ToastProvider } from './toast';
import { CookieBanner } from './components/CookieBanner';
import { AnalyticsRouteTracker } from './components/AnalyticsRouteTracker';

// DEV ONLY. `import.meta.env.DEV` is a compile-time constant, so in a
// production build the ternary folds to `null`, the dynamic import is
// unreachable and the whole Dev Editor (html2canvas call included) is
// tree-shaken out — verified by grepping the dist for it. See src/dev/.
const DevEditor = import.meta.env.DEV ? lazy(() => import('./dev/DevEditor')) : null;
// Same arrangement: the developer's Q&A panel (src/dev/DevChat.tsx, Claude Haiku 5.5).
const DevChat = import.meta.env.DEV ? lazy(() => import('./dev/DevChat')) : null;
import { MarketingLocaleProvider } from './i18n/MarketingLocaleProvider';
import { BUNDLES_FOR, requireBundles } from './i18n/runtime';
import { getTenantCode } from './api';

/**
 * Route map. Two bundles, split via React.lazy():
 *   PUBLIC MARKETING (no auth): / (home), /programs(+/:code), /blog(+/:slug),
 *     /contact, /about, /apply, /login, /register.
 *   ADMIN DASHBOARD (protected, under /dashboard/*): the authenticated app inside
 *     the AppShell. Lazy-loading keeps the heavy admin JS out of the public site.
 */

// Every non-dashboard page waits for the public site's catalogues (i18n/runtime.ts, `marketing`
// bundle), which load on demand: both requests start together, and the page renders already
// translated. A failed catalogue load still renders the page (in English) rather than erroring.
function publicPage<T>(load: () => Promise<T>): () => Promise<T> {
  return () => Promise.all([load(), requireBundles(BUNDLES_FOR.site).catch(() => undefined)]).then(([page]) => page);
}
// Same for the dashboard: its shell waits for the `app` bundle, so it never paints English first.
function appPage<T>(load: () => Promise<T>): () => Promise<T> {
  return () => Promise.all([load(), requireBundles(BUNDLES_FOR.app).catch(() => undefined)]).then(([page]) => page);
}

/**
 * A PRERENDERED public page (scripts/prerender.mjs writes its HTML at build time).
 *
 * `createRoot().render()` does not hydrate: its first commit REPLACES the prerendered
 * markup. With a plain React.lazy that first commit was the Suspense spinner — the
 * visitor's already-painted page vanished, then came back a moment later, which cost a
 * second full layout, pushed LCP to the re-paint and made the H1 disappear for a frame.
 * main.tsx now awaits `preloadPublicRoute()` before rendering, and a page whose module
 * has already arrived renders synchronously, so the first commit is the page itself.
 * Navigations inside the SPA still go through lazy() and the Suspense fallback as before.
 */
const SITE_PAGES = new Map<string, () => Promise<unknown>>();
/**
 * Prerendered pages main.tsx may HYDRATE. A page whose first render is a loading
 * state (it fetches its content on mount: the blog, the programmes, the resources'
 * article list) can never match its capture, which shows the settled page, so it
 * opts out with `hydrate: false` and is rendered from scratch, as before.
 */
const HYDRATABLE = new Set<string>();
// Pages are rendered without props; a few declare optional ones, hence `any`.
type AnyPage = ComponentType<any>;
function sitePage(path: string, load: () => Promise<{ default: AnyPage }>, { hydrate = true }: { hydrate?: boolean } = {}) {
  if (hydrate) HYDRATABLE.add(path);
  let ready: AnyPage | null = null;
  let pending: Promise<{ default: AnyPage }> | null = null;
  const start = () =>
    (pending ??= publicPage(load)().then((m) => {
      ready = m.default;
      return m;
    }));
  const Lazy = lazy(start);
  SITE_PAGES.set(path, start);
  return function SitePage() {
    // Chosen ONCE per mount: switching from <Lazy> to <Page> on a later render is a different
    // element type, so React would remount the page and lose its state (a half-filled demo
    // form) the first time it re-rendered after the module arrived.
    const [Page] = useState(() => ready);
    return Page ? <Page /> : <Lazy />;
  };
}

/** Whether `path` (normalised, no trailing slash) is a prerendered page whose first render matches its capture. */
export function isHydratableRoute(path: string): boolean {
  return HYDRATABLE.has(path);
}

/** Load the page module for `pathname` when it is a prerendered public page (else a no-op). */
export function preloadPublicRoute(pathname: string): Promise<unknown> {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  // On a school's own host "/" is its sign-in, not the landing page (RootRoute).
  if (path === '/' && getTenantCode()) return Promise.resolve();
  return SITE_PAGES.get(path)?.().catch(() => undefined) ?? Promise.resolve();
}

// --- public marketing chunk -------------------------------------------------
const LandingPage = sitePage('/', () => import('./pages/LandingPage').then((m) => ({ default: m.LandingPage })));
const LoginPage = lazy(publicPage(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage }))));
const RegisterPage = lazy(publicPage(() => import('./pages/RegisterPage').then((m) => ({ default: m.RegisterPage }))));
const VerifyPage = lazy(publicPage(() => import('./pages/VerifyPage').then((m) => ({ default: m.VerifyPage }))));
const ForgotPasswordPage = lazy(publicPage(() => import('./pages/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage }))));
const ResetPasswordPage = lazy(publicPage(() => import('./pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage }))));
const ApplyPage = lazy(publicPage(() => import('./pages/ApplyPage').then((m) => ({ default: m.ApplyPage }))));
const HealthEvaluationExternalPage = lazy(publicPage(() => import('./pages/HealthEvaluationExternalPage').then((m) => ({ default: m.HealthEvaluationExternalPage }))));
const ExternalSupervisorPage = lazy(publicPage(() => import('./pages/ExternalSupervisorPage').then((m) => ({ default: m.ExternalSupervisorPage }))));
const PreEnrollPage = lazy(publicPage(() => import('./pages/PreEnrollPage').then((m) => ({ default: m.PreEnrollPage }))));
const ProgramsPublicPage = sitePage('/programs', () => import('./pages/public/ProgramsPublicPage').then((m) => ({ default: m.ProgramsPublicPage })), { hydrate: false });
const ProgramDetailPage = lazy(publicPage(() => import('./pages/public/ProgramDetailPage').then((m) => ({ default: m.ProgramDetailPage }))));
const BlogListPage = sitePage('/blog', () => import('./pages/public/BlogListPage').then((m) => ({ default: m.BlogListPage })), { hydrate: false });
const BlogPostPage = lazy(publicPage(() => import('./pages/public/BlogPostPage').then((m) => ({ default: m.BlogPostPage }))));
const ContactPage = sitePage('/contact', () => import('./pages/public/ContactPage').then((m) => ({ default: m.ContactPage })));
const DemoPage = sitePage('/demo', () => import('./pages/public/DemoPage').then((m) => ({ default: m.DemoPage })));
const AccessPage = lazy(publicPage(() => import('./pages/public/AccessPage').then((m) => ({ default: m.AccessPage }))));
const LegalNoticePage = sitePage('/mentions-legales', () => import('./pages/public/LegalNoticePage').then((m) => ({ default: m.LegalNoticePage })));
const PrivacyPolicyPage = sitePage('/confidentialite', () => import('./pages/public/PrivacyPolicyPage').then((m) => ({ default: m.PrivacyPolicyPage })));
const TermsPage = sitePage('/conditions-generales', () => import('./pages/public/TermsPage').then((m) => ({ default: m.TermsPage })));
const CookiePolicyPage = sitePage('/politique-cookies', () => import('./pages/public/CookiePolicyPage').then((m) => ({ default: m.CookiePolicyPage })));
const ExplorePage = sitePage('/explorer', () => import('./pages/public/ExplorePage').then((m) => ({ default: m.ExplorePage })));
// The eight content pages required by CDC §6/§7.
const SolutionPage = sitePage('/solution', () => import('./pages/public/SolutionPage').then((m) => ({ default: m.SolutionPage })));
const ModulesMarketingPage = sitePage('/modules', () => import('./pages/public/ModulesMarketingPage').then((m) => ({ default: m.ModulesMarketingPage })));
const IntelligencePage = sitePage('/intelligence-qualite-competences', () => import('./pages/public/IntelligencePage').then((m) => ({ default: m.IntelligencePage })));
const MigrationPage = sitePage('/migration', () => import('./pages/public/MigrationPage').then((m) => ({ default: m.MigrationPage })));
const PartnersPage = sitePage('/partenaires', () => import('./pages/public/PartnersPage').then((m) => ({ default: m.PartnersPage })));
const OffersPage = sitePage('/offres', () => import('./pages/public/OffersPage').then((m) => ({ default: m.OffersPage })));
const ResourcesPage = sitePage('/ressources', () => import('./pages/public/ResourcesPage').then((m) => ({ default: m.ResourcesPage })), { hydrate: false });
const AboutNeivosPage = sitePage('/a-propos', () => import('./pages/public/AboutPage').then((m) => ({ default: m.AboutPage })));

// --- admin dashboard chunk --------------------------------------------------
const AppShell = lazy(appPage(() => import('./shell/AppShell').then((m) => ({ default: m.AppShell }))));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const StudentsPage = lazy(() => import('./pages/StudentsPage').then((m) => ({ default: m.StudentsPage })));
const StudentDetailPage = lazy(() => import('./pages/StudentDetailPage').then((m) => ({ default: m.StudentDetailPage })));
const StudentRequestsPage = lazy(() => import('./pages/StudentRequestsPage').then((m) => ({ default: m.StudentRequestsPage })));
const TeacherDetailPage = lazy(() => import('./pages/TeacherDetailPage').then((m) => ({ default: m.TeacherDetailPage })));
const CoursesPage = lazy(() => import('./pages/CoursesPage').then((m) => ({ default: m.CoursesPage })));
const CourseDetailPage = lazy(() => import('./pages/CourseDetailPage').then((m) => ({ default: m.CourseDetailPage })));
const ClassesPage = lazy(() => import('./pages/ClassesPage').then((m) => ({ default: m.ClassesPage })));
const ClassDetailPage = lazy(() => import('./pages/ClassDetailPage').then((m) => ({ default: m.ClassDetailPage })));
const ClassCoursePage = lazy(() => import('./pages/ClassCoursePage').then((m) => ({ default: m.ClassCoursePage })));
const GradesPage = lazy(() => import('./pages/GradesPage').then((m) => ({ default: m.GradesPage })));
const TranscriptsPage = lazy(() => import('./pages/TranscriptsPage').then((m) => ({ default: m.TranscriptsPage })));
const AttendancePage = lazy(() => import('./pages/AttendancePage').then((m) => ({ default: m.AttendancePage })));
const RollCallPage = lazy(() => import('./pages/RollCallPage').then((m) => ({ default: m.RollCallPage })));
const ExamsPage = lazy(() => import('./pages/ExamsPage').then((m) => ({ default: m.ExamsPage })));
const ProgramsPage = lazy(() => import('./pages/ProgramsPage').then((m) => ({ default: m.ProgramsPage })));
const AcademicsPage = lazy(() => import('./pages/AcademicsPage').then((m) => ({ default: m.AcademicsPage })));
const ScolaritePage = lazy(() => import('./pages/ScolaritePage').then((m) => ({ default: m.ScolaritePage })));
const PedagogiquesPage = lazy(() => import('./pages/PedagogiquesPage').then((m) => ({ default: m.PedagogiquesPage })));
const DashboardProgramDetailPage = lazy(() => import('./pages/ProgramDetailPage').then((m) => ({ default: m.ProgramDetailPage })));
const ModulesPage = lazy(() => import('./pages/ModulesPage').then((m) => ({ default: m.ModulesPage })));
const ModuleDetailPage = lazy(() => import('./pages/ModuleDetailPage').then((m) => ({ default: m.ModuleDetailPage })));
const ProfilePage = lazy(() => import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const UserProfilePage = lazy(() => import('./pages/UserProfilePage').then((m) => ({ default: m.UserProfilePage })));
const PaymentsPage = lazy(() => import('./pages/PaymentsPage').then((m) => ({ default: m.PaymentsPage })));
const TeacherPaymentsPage = lazy(() => import('./pages/TeacherPaymentsPage').then((m) => ({ default: m.TeacherPaymentsPage })));
const ExpensesPage = lazy(() => import('./pages/dashboard/caisse/ExpensesPage').then((m) => ({ default: m.ExpensesPage })));
const CashRegisterPage = lazy(() => import('./pages/dashboard/caisse/RegisterPage').then((m) => ({ default: m.RegisterPage })));
const InstallmentsPage = lazy(() => import('./pages/dashboard/caisse/InstallmentsPage').then((m) => ({ default: m.InstallmentsPage })));
const FinancesPage = lazy(() => import('./pages/FinancesPage').then((m) => ({ default: m.FinancesPage })));
const ApplicantsPage = lazy(() => import('./pages/ApplicantsPage').then((m) => ({ default: m.ApplicantsPage })));
const TimetablePage = lazy(() => import('./pages/TimetablePage').then((m) => ({ default: m.TimetablePage })));
const PlanningPage = lazy(() => import('./pages/PlanningPage').then((m) => ({ default: m.PlanningPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const SubscriptionPage = lazy(() => import('./pages/SubscriptionPage').then((m) => ({ default: m.SubscriptionPage })));
const ParentDetailPage = lazy(() => import('./pages/ParentDetailPage').then((m) => ({ default: m.ParentDetailPage })));
const IsoPage = lazy(() => import('./pages/IsoPage').then((m) => ({ default: m.IsoPage })));
const StatisticsPage = lazy(() => import('./pages/StatisticsPage').then((m) => ({ default: m.StatisticsPage })));
const CompetenciesPage = lazy(() => import('./pages/CompetenciesPage').then((m) => ({ default: m.CompetenciesPage })));
const BlogAdminPage = lazy(() => import('./pages/BlogAdminPage').then((m) => ({ default: m.BlogAdminPage })));
const ContactInboxPage = lazy(() => import('./pages/ContactInboxPage').then((m) => ({ default: m.ContactInboxPage })));
const FeedbackAdminPage = lazy(() => import('./pages/FeedbackAdminPage').then((m) => ({ default: m.FeedbackAdminPage })));
const MessagesPage = lazy(() => import('./pages/MessagesPage').then((m) => ({ default: m.MessagesPage })));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage })));
const AnnouncementsPage = lazy(() => import('./pages/NotificationsPage').then((m) => ({ default: m.AnnouncementsPage })));
const MyChildPage = lazy(() => import('./pages/MyChildPage').then((m) => ({ default: m.MyChildPage })));
const InternshipsPage = lazy(() => import('./pages/InternshipsPage').then((m) => ({ default: m.InternshipsPage })));
const DocumentsPage = lazy(() => import('./pages/DocumentsPage').then((m) => ({ default: m.DocumentsPage })));
const TeacherSessionsPage = lazy(() => import('./pages/TeacherSessionsPage').then((m) => ({ default: m.TeacherSessionsPage })));
const EvaluationsPage = lazy(() => import('./pages/EvaluationsPage').then((m) => ({ default: m.EvaluationsPage })));
const AuditLogsPage = lazy(() => import('./pages/AuditLogsPage').then((m) => ({ default: m.AuditLogsPage })));
const ImportPage = lazy(() => import('./pages/ImportPage').then((m) => ({ default: m.ImportPage })));
const ElearningPage = lazy(() => import('./pages/ElearningPage').then((m) => ({ default: m.ElearningPage })));
const AdministrationPage = lazy(() => import('./pages/AdministrationPage').then((m) => ({ default: m.AdministrationPage })));
const HealthHospitalsPage = lazy(appPage(() => import('./pages/health/HealthHospitalsPage').then((m) => ({ default: m.HealthHospitalsPage }))));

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

function HealthHospitalsAccess({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { loading, isPluginEnabled } = useSubscription();
  if (loading) return null;
  const allowedRole = user?.role === 'Admin' || user?.role === 'Manager' || user?.role === 'Student';
  const allowed = allowedRole && isPluginEnabled('health-internships');
  return allowed ? <>{children}</> : <Navigate to="/dashboard" replace />;
}

function InternshipsPluginAccess({ children }: { children: ReactNode }) {
  const { loading, isPluginEnabled } = useSubscription();
  if (loading) return null;
  return isPluginEnabled('internships') ? <>{children}</> : <Navigate to="/dashboard" replace />;
}


/**
 * A finance route that Finances absorbed.
 *
 * For STAFF it redirects into the matching Finances tab, so the six old
 * bookmarks all land in the one merged page instead of on a duplicate copy of
 * the same screen. For everyone else it renders the standalone page as before
 * — /dashboard/payments is the only finance surface a Student or Parent has,
 * and /dashboard/finances is StaffOnly, so redirecting them would be a dead end.
 */
function MergedIntoFinances({ tab, children }: { tab: string; children: ReactNode }) {
  const { user } = useAuth();
  const staff = user?.role === 'Admin' || user?.role === 'Manager';
  return staff ? <Navigate to={`/dashboard/finances?tab=${tab}`} replace /> : <>{children}</>;
}

/**
 * Same rule for a route Scolarité absorbed: staff land in the tab, everyone
 * else keeps the standalone page — except a Teacher's classes LIST, which is the
 * "Mes classes" roster page now (see below). Scolarité is StaffOnly, so sending a
 * Parent there would be a dead end.
 */
function MergedIntoScolarite({ tab, children }: { tab: string; children: ReactNode }) {
  const { user } = useAuth();
  const staff = user?.role === 'Admin' || user?.role === 'Manager';
  // A Teacher's "Mes classes" is the roster page (feedback #533): the separate list is gone for
  // them, so an old link or bookmark to it lands there. Class DETAIL routes are untouched.
  if (user?.role === 'Teacher' && tab === 'classes') return <Navigate to="/dashboard/students" replace />;
  return staff ? <Navigate to={`/dashboard/scolarite?tab=${tab}`} replace /> : <>{children}</>;
}

/**
 * Route gate for Evaluations: Admin, Manager, and Teacher (permanent or
 * vacataire) — a teacher may evaluate their own students in their own
 * classes. EvaluationsPage itself only renders the teacher-safe tabs
 * (grade entry, class averages) for role === 'Teacher'; the
 * formulas/PV/retakes/publication/documents tabs stay Admin+Manager-only.
 */
function EvaluationsAccess({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const allowed = user?.role === 'Admin' || user?.role === 'Manager' || user?.role === 'Teacher';
  return allowed ? <>{children}</> : <Navigate to="/dashboard" replace />;
}

/**
 * The dashboard home has nothing for someone whose only capacity is following an
 * intern (company supervisor): their whole space is the internships module.
 * Decided by stages permissions, not by the role's name.
 */
function DashboardIndex() {
  const { loading, has, management } = useStagesAccess();
  if (loading) return null;
  const onlyIntern = has('stages.stagiaire.view') && !management && !has(['stages.dossier.own', 'stages.encadrement.manage', 'stages.pv.note']);
  return onlyIntern ? <Navigate to="/dashboard/internships/company" replace /> : <DashboardPage />;
}

function InternshipsRoute() {
  // Which screen opens is decided by the viewer's stages permissions (InternshipsPage), not by a role name.
  return <InternshipsPage />;
}

/**
 * /dashboard/exams content, branched by role: Admin now manages exams from
 * Pédagogiques → "Examens/DS" (same StaffExams component, just embedded as a
 * tab there), so an Admin visiting the old URL lands there instead. Manager
 * has no `exams` permission (outside its finance/HR remit) and never reached
 * this page. Teacher keeps managing exams here directly — Pédagogiques is
 * Admin/Manager-only (StaffOnly) and would lock a Teacher out — and
 * Student/Parent keep their own read-only view; ExamsPage's internal
 * learner/staff branch is unchanged for both.
 */
function ExamsRoute() {
  const { user } = useAuth();
  return user?.role === 'Admin' ? <Navigate to="/dashboard/pedagogiques?tab=exams" replace /> : <ExamsPage />;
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
      <I18nProvider>
      <ToastProvider>
      {/* Opt in to React Router v7 behaviour now (silences the dev warnings): state updates run in
          startTransition, and relative paths inside splat routes resolve the v7 way — the only splat
          route here redirects to an absolute "/", so nothing relative changes. */}
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        {/* BrandingProvider wraps the whole app (sign-in and dashboard are both
            white-labelled) but sits INSIDE the router so it can react to route
            changes: a tenant's theme applies only on the tenant's own surfaces
            (its subdomain + the /dashboard shell), never on the platform's
            public marketing site, even while a session is active. It sits inside
            AuthProvider because it reloads when the session changes. */}
        <BrandingProvider>
        {/* §12: the PUBLIC site's language. A validated catalogue, never runtime
            machine translation — see i18n/README.md. Wraps everything
            because the provider also sets <html lang>/<html dir>, and a visitor
            can land on any route. */}
        <MarketingLocaleProvider>
        <Suspense fallback={<PageLoader />}>
          {/* ONE element as the boundary's content, so scripts/prerender.mjs can put
              React's Suspense markers (<!--$--> … <!--/$-->) around it: a
              prerendered page is hydrated, and hydration needs them. `contents`
              keeps the wrapper out of layout. */}
          <div data-suspense-root className="contents">
          <Routes>
            {/* Public marketing site — no auth */}
            <Route path="/" element={<RootRoute />} />
            <Route path="/login" element={<LoginRoute />} />
            <Route path="/register" element={<RegisterRoute />} />
            <Route path="/verify" element={<VerifyPage />} />
            {/* Self-service password reset (CDC §8). Public on purpose: someone
                who cannot sign in obviously cannot authenticate to ask for help. */}
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/apply" element={<ApplyPage />} />
            {/* A company supervisor's one-purpose link (sign / review the logbook / evaluate). No sign-in:
                the link is the credential; the tenant comes from the subdomain like /apply. */}
            <Route path="/stage/external/:token" element={<ExternalSupervisorPage />} />
            <Route path="/stage-sante/evaluation/:token" element={<HealthEvaluationExternalPage />} />
            {/* Scolarité pre-enrollment — served ON the school's own subdomain
                (like /login), tenant resolved server-side from it. */}
            <Route path="/pre-enroll" element={<PreEnrollPage />} />
            <Route path="/programs" element={<ProgramsPublicPage />} />
            <Route path="/programs/:code" element={<ProgramDetailPage />} />
            <Route path="/blog" element={<BlogListPage />} />
            <Route path="/blog/:slug" element={<BlogPostPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/demo" element={<DemoPage />} />
            {/* /acceder is the portal entry point: EduScola has no sign-in of its
                own, so "Se connecter" lands here and routes to the institution's
                own branded {code}.<domain>/login. */}
            <Route path="/acceder" element={<AccessPage />} />
            {/* Legal pages (CDC §11). French paths on purpose — they are the
                addresses the cahier des charges names, and they are what the
                footer, the consent banner and the forms all link to. */}
            <Route path="/mentions-legales" element={<LegalNoticePage />} />
            <Route path="/confidentialite" element={<PrivacyPolicyPage />} />
            <Route path="/conditions-generales" element={<TermsPage />} />
            <Route path="/politique-cookies" element={<CookiePolicyPage />} />
            {/* The nine content pages of the CDC §6 main menu (Accueil is "/").
                French paths: they are the URLs the cahier des charges names, and
                they are what the header, the footer and the sitemap all use. */}
            <Route path="/solution" element={<SolutionPage />} />
            {/* The hero's secondary call: a guided tour of the real interface,
                built from the screenshots of the running product. */}
            <Route path="/explorer" element={<ExplorePage />} />
            <Route path="/modules" element={<ModulesMarketingPage />} />
            <Route path="/intelligence-qualite-competences" element={<IntelligencePage />} />
            <Route path="/migration" element={<MigrationPage />} />
            <Route path="/partenaires" element={<PartnersPage />} />
            <Route path="/offres" element={<OffersPage />} />
            <Route path="/ressources" element={<ResourcesPage />} />
            <Route path="/a-propos" element={<AboutNeivosPage />} />
            {/* The About story now lives on the one-page site. Keep the URL alive
              (inbound links, and website.e2e.ts asserts /about serves the shell)
              by sending it to the section instead of 404-ing. */}
          {/* /about predates the dedicated publisher page and is kept alive for
              inbound links (website.e2e.ts asserts it serves the shell). It now
              lands on the real "À propos de Neivos" page rather than a homepage
              anchor. */}
          <Route path="/about" element={<Navigate to="/a-propos" replace />} />

            {/* Protected admin dashboard — everything under /dashboard/* */}
            <Route element={<ProtectedRoute />}>
              <Route path="/admin/health-university-internships/stages" element={<Navigate to="/dashboard/health-plugin/hospitals" replace />} />
              <Route path="/student/health-university-internships/stages" element={<Navigate to="/dashboard/health-plugin/hospitals" replace />} />
              <Route path="/dashboard" element={<SubscriptionProvider><StagesAccessProvider><AcademicYearProvider><ChildProvider><AppShell /></ChildProvider></AcademicYearProvider></StagesAccessProvider></SubscriptionProvider>}>
                <Route index element={<DashboardIndex />} />
                <Route path="health-plugin/hospitals" element={<FeatureGate feature="internships" title={msg('Health internships')}><HealthHospitalsAccess><HealthHospitalsPage /></HealthHospitalsAccess></FeatureGate>} />
                {/* Dossier sanitaire, carnet d'évaluation and suivi were removed (feedback #38, #39): old links land on the hospitals. */}
                <Route path="health-plugin/health-file" element={<Navigate to="/dashboard/health-plugin/hospitals" replace />} />
                <Route path="health-plugin/evaluations" element={<Navigate to="/dashboard/health-plugin/hospitals" replace />} />
                <Route path="health-plugin/follow-up" element={<Navigate to="/dashboard/health-plugin/hospitals" replace />} />
                <Route path="students" element={<ModuleGuard module="students"><StudentsPage /></ModuleGuard>} />
                {/* The requests queue is Admin/Manager only (GET /students/requests
                    is role-gated on the gateway). It lives in Scolarité → Demandes
                    now; this route only keeps old links working (staff are sent
                    to the tab, anyone else still gets StaffOnly's bounce). */}
                <Route path="students/requests" element={<MergedIntoScolarite tab="requests"><StaffOnly><StudentRequestsPage /></StaffOnly></MergedIntoScolarite>} />
                {/* Full record incl. ID documents, address, parent contacts and
                    fees — staff only, mirroring GET /students/:id. */}
                <Route path="students/:id" element={<StaffOnly><StudentDetailPage /></StaffOnly>} />
                {/* Teacher management moved into Scolarité → Enseignants (a tab,
                    not a route param — see ScolaritePage's ?tab= handling); this
                    redirect keeps old links/bookmarks working. teachers/:id stays
                    a real route below, unchanged — it's still linked from the
                    merged tab's row click AND from CourseDetailPage. */}
                <Route path="teachers" element={<Navigate to="/dashboard/pedagogiques?tab=teachers" replace />} />
                {/* NOT StaffOnly, unlike students/:id — GET /teachers/:id is
                    scoped with assertTeacher, so a Teacher may open their OWN
                    record here and this doubles as their profile page. */}
                <Route path="teachers/:id" element={<ModuleGuard module="teachers"><TeacherDetailPage /></ModuleGuard>} />
                <Route path="courses" element={<ModuleGuard module="courses"><CoursesPage /></ModuleGuard>} />
                {/* Course detail (teacher-assignment surface). Like teachers/:id,
                    NOT StaffOnly — GET /courses/:id is scoped with assertCourse, so
                    a Teacher opens only the courses they teach and a Student/Parent
                    only their enrolled ones; the assignment control is gated on
                    canWrite('courses') in the page. */}
                <Route path="courses/:id" element={<ModuleGuard module="courses"><CourseDetailPage /></ModuleGuard>} />
                {/* Staff: the Classes tab of Scolarité. Teacher/Student/Parent: the
                    standalone "My Classes" page, unchanged. classes/:id and the
                    class-course page below stay real routes for everyone. */}
                <Route path="classes" element={<MergedIntoScolarite tab="classes"><ModuleGuard module="classes"><ClassesPage /></ModuleGuard></MergedIntoScolarite>} />
                <Route path="classes/:id" element={<ModuleGuard module="classes"><ClassDetailPage /></ModuleGuard>} />
                {/* One of a class's subjects, in the context of that class —
                    scoped to (class, course), so it needs both ids and can't
                    reuse courses/:id. Reached from the class's "Courses" tab
                    cards. */}
                <Route path="classes/:classId/courses/:courseId" element={<ModuleGuard module="classes"><ClassCoursePage /></ModuleGuard>} />
                <Route path="grades" element={<MergedIntoScolarite tab="grades"><FeatureGate feature={withClasses('grades')} title={msg('Grades')}><GradesPage /></FeatureGate></MergedIntoScolarite>} />
                <Route path="transcripts" element={<FeatureGate feature={['transcripts', 'students']} title={msg('Transcripts')}><TranscriptsPage /></FeatureGate>} />
                <Route path="attendance" element={<FeatureGate feature={withClasses('attendance')} title={msg('Attendance')}><AttendancePage /></FeatureGate>} />
                {/* Teacher roll call per séance ("Faire l'appel"): cards, all present by default. */}
                <Route path="roll-call" element={<FeatureGate feature={withClasses('attendance')} title={msg('Roll call')}><RollCallPage /></FeatureGate>} />
                <Route path="exams" element={<FeatureGate feature={withClasses('exams')} title={msg('Exams')}><ExamsRoute /></FeatureGate>} />
                <Route path="payments" element={<FeatureGate feature="student-payments" title={msg('Student Payments')}><MergedIntoFinances tab="payments"><PaymentsPage /></MergedIntoFinances></FeatureGate>} />
                <Route path="teacher-payments" element={<FeatureGate feature="teacher-payments" title={msg('Teacher Payments')}><MergedIntoFinances tab="payroll"><TeacherPaymentsPage /></MergedIntoFinances></FeatureGate>} />
                <Route path="caisse" element={<Navigate to="/dashboard/finances?tab=register" replace />} />
                <Route path="caisse/expenses" element={<FeatureGate feature="cash" title={msg('Cash')}><MergedIntoFinances tab="expenses"><ExpensesPage /></MergedIntoFinances></FeatureGate>} />
                <Route path="caisse/register" element={<FeatureGate feature="cash" title={msg('Cash')}><MergedIntoFinances tab="register"><CashRegisterPage /></MergedIntoFinances></FeatureGate>} />
                <Route path="caisse/installments" element={<FeatureGate feature="cash" title={msg('Cash')}><MergedIntoFinances tab="installments"><InstallmentsPage /></MergedIntoFinances></FeatureGate>} />
                {/* Unified Finances module: fee templates, payments, invoices/
                    receipts, scholarships, reports, payroll and expenses —
                    staff-only, Admin+Manager (Manager's finance/HR remit
                    covers this); students/parents/teachers keep using the
                    standalone /dashboard/payments route. */}
                <Route path="finances" element={<StaffOnly><FinancesPage /></StaffOnly>} />
                {/* Rooms/Calendar/Daily Planning had no audience besides
                    staff (same StaffOnly gate as Planning itself), so they're
                    folded entirely into the Planning tabs below rather than
                    kept as separate routes — these three just redirect. */}
                <Route path="rooms" element={<Navigate to="/dashboard/planning" replace />} />
                <Route path="calendar" element={<Navigate to="/dashboard/planning" replace />} />
                <Route path="daily-planning" element={<Navigate to="/dashboard/planning" replace />} />
                {/* Timetable stays a real route — Teacher/Student/Parent use
                    it directly for their own schedule, unrelated to the
                    staff Planning umbrella below (which also embeds it, for
                    staff, as one of its tabs). */}
                <Route path="timetable" element={<FeatureGate feature={withClasses('timetabling')} title={msg('Timetable')}><TimetablePage /></FeatureGate>} />
                {/* Unified Planning module: timetable, rooms, calendar, daily
                    planning, teacher sessions, exams and supervision —
                    staff-only, embeds the pages above (RoomsPage/CalendarPage/
                    DailyPlanningPage/TimetablePage/TeacherSessionsPage
                    directly, not reimplemented). */}
                <Route path="planning" element={<StaffOnly><FeatureGate feature={withClasses('timetabling')} title={msg('Planning')}><PlanningPage /></FeatureGate></StaffOnly>} />
                {/* The merged curriculum surface: Program → Semesters → Units → Modules → Courses.
                    The page gates its own sections by the caller's view/write permissions, so the
                    route is reachable by anyone who can read courses (the key every role holds);
                    the legacy /programs, /modules and /courses routes stay for bookmarks. */}
                <Route path="academics" element={<FeatureGate feature="courses" title={msg('Academics')}><AcademicsPage /></FeatureGate>} />
                {/* Scolarité: the unified student-lifecycle admin surface (pre-
                    enrollment through administrative printing). Staff-only,
                    matching the backend's Admin/Manager gate on every new route. */}
                <Route path="scolarite" element={<StaffOnly><FeatureGate feature="students" title={msg('Scolarité')}><ScolaritePage /></FeatureGate></StaffOnly>} />
                {/* Pédagogiques: curriculum structure, absences, assignments,
                    planning, exams and complaints — staff-only. */}
                <Route path="pedagogiques" element={<StaffOnly><FeatureGate feature="courses" title={msg('Pédagogiques')}><PedagogiquesPage /></FeatureGate></StaffOnly>} />
                {/* /dashboard/complaints (the teacher "Réclamations" review) was
                    DELETED on the product owner's instruction (feedback #445).
                    Staff still handle complaints in Pédagogiques; a stale link
                    falls through to the dashboard's catch-all. */}
                <Route path="programs" element={<FeatureGate feature="programs" title={msg('Programs')}><ProgramsPage /></FeatureGate>} />
                <Route path="programs/:id" element={<FeatureGate feature="programs" title={msg('Programs')}><DashboardProgramDetailPage /></FeatureGate>} />
                <Route path="modules" element={<FeatureGate feature="modules" title={msg('Modules')}><ModulesPage /></FeatureGate>} />
                <Route path="modules/:id" element={<FeatureGate feature="modules" title={msg('Modules')}><ModuleDetailPage /></FeatureGate>} />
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
                {/* The Parents list is now the "Parents" tab of Scolarité
                    (ScolaritePage.tsx, ?tab=parents) — same audience
                    (StaffOnly) as Scolarité itself, so nothing else needed
                    it as a standalone route. The detail page stays its own
                    route, same pattern as students/:id — linked from the
                    tab's rows. */}
                <Route path="parents" element={<Navigate to="/dashboard/scolarite?tab=parents" replace />} />
                <Route path="parents/:id" element={<StaffOnly><FeatureGate feature="parent-portal" title={msg('Parents')}><ParentDetailPage /></FeatureGate></StaffOnly>} />
                <Route path="blog" element={<AdminOnly><FeatureGate feature="blog" title={msg('Blog')}><BlogAdminPage /></FeatureGate></AdminOnly>} />
                <Route path="contact" element={<AdminOnly><FeatureGate feature="contact" title={msg('Contact')}><ContactInboxPage /></FeatureGate></AdminOnly>} />
                <Route path="feedback" element={<AdminOnly><FeedbackAdminPage /></AdminOnly>} />
                {/* Users and Roles are a tab of Administration, not a module of
                    their own. Both were Admin-only with no other audience, so a
                    plain redirect is enough (Administration is AdminOnly, which
                    still bounces anyone else). Kept for bookmarks and links. */}
                <Route path="users" element={<Navigate to="/dashboard/administration?tab=users" replace />} />
                <Route path="roles" element={<Navigate to="/dashboard/administration?tab=users&view=roles" replace />} />
                <Route path="profile" element={<ProfilePage />} />
                {/* Every Administration → Utilisateurs row links here — one detail view for any
                    account regardless of role, since Admin/Manager had none and
                    Teacher/Student/Parent each had their own separate route.
                    Admin-only, mirroring UsersController's guard. */}
                <Route path="profile/:id" element={<AdminOnly><UserProfilePage /></AdminOnly>} />
                <Route path="applicants" element={<StaffOnly><FeatureGate feature="admissions" title={msg('Admissions')}><ApplicantsPage /></FeatureGate></StaffOnly>} />
                <Route path="messages" element={<MessagesPage />} />
                <Route path="notifications" element={<NotificationsPage />} />
                <Route path="announcements" element={<AnnouncementsPage />} />
                {/* One route for everyone, branched INTERNALLY by role (same
                    pattern as the other merged modules — see moduleLabels.ts:
                    "Pages that differ by role branch internally... before
                    staff-only effects run"): Admin/Manager get StagesPage
                    (Overview/Documents/Encadrement/Offers/Dashboard tabs —
                    Overview renders the exact same InternshipsList as
                    everyone else, via InternshipsRoute below); Teacher/
                    Student/Parent get their own scoped InternshipsPage, same
                    as always. This used to be two routes (/dashboard/stages
                    for staff, /dashboard/internships for everyone else) with
                    two sidebar entries for staff — now there's one URL, one
                    sidebar entry per audience (AppShell.tsx). */}
                <Route path="internships" element={<InternshipsPluginAccess><FeatureGate feature="internships" title={msg('Internships')}><InternshipsRoute /></FeatureGate></InternshipsPluginAccess>} />
                {/* One interface per role space: /internships/:space/:section/:item (InternshipsPage). */}
                <Route path="internships/:space" element={<InternshipsPluginAccess><FeatureGate feature="internships" title={msg('Internships')}><InternshipsRoute /></FeatureGate></InternshipsPluginAccess>} />
                <Route path="internships/:space/:section" element={<InternshipsPluginAccess><FeatureGate feature="internships" title={msg('Internships')}><InternshipsRoute /></FeatureGate></InternshipsPluginAccess>} />
                <Route path="internships/:space/:section/:item" element={<InternshipsPluginAccess><FeatureGate feature="internships" title={msg('Internships')}><InternshipsRoute /></FeatureGate></InternshipsPluginAccess>} />
                {/* /dashboard/stages existed briefly under the old two-route
                    split and may already be bookmarked/linked — redirect
                    rather than 404. */}
                <Route path="stages" element={<Navigate to="/dashboard/internships" replace />} />
                <Route path="documents" element={<FeatureGate feature="documents" title={msg('Documents')}><DocumentsPage /></FeatureGate>} />
                {/* "Mon enfant" (Parent) — read-only child profile, built on the
                    already-scoped GET /students a Parent can already reach. */}
                <Route path="my-child" element={<MyChildPage />} />
                <Route path="teacher-sessions" element={<FeatureGate feature="teacher-portal" title={msg('Teacher Sessions')}><TeacherSessionsPage /></FeatureGate>} />
                <Route path="deliberation" element={<AdminOnly><Navigate to="/dashboard/evaluations?tab=pv" replace /></AdminOnly>} />
                {/* Unified Evaluations module: grade entry, formulas, averages/
                    ranking, PV workflow, retakes, publication and transcripts/
                    certificates. Admin/Manager get all five tabs; a Teacher
                    (permanent or vacataire) also reaches this route but
                    EvaluationsPage renders only its Grade entry/Averages
                    tab for them (see EvaluationsAccess above); the remaining
                    tabs embed or extend the Admin-only deliberation surface. */}
                <Route path="evaluations" element={<EvaluationsAccess><FeatureGate feature="grades" title={msg('Evaluations')}><EvaluationsPage /></FeatureGate></EvaluationsAccess>} />
                <Route path="audit" element={<AdminOnly><AuditLogsPage /></AdminOnly>} />
                <Route path="import" element={<AdminOnly><ImportPage /></AdminOnly>} />
                {/* E-Learning: the course-document library. Every role but
                    Parent, who is refused `course-materials` outright (see
                    DEFAULT_ROLE_PERMISSIONS + control-plane migration 0045) —
                    hence FeatureGate rather than a hardcoded role list. */}
                <Route path="elearning" element={<FeatureGate feature="course-materials" title={msg('E-Learning')}><ElearningPage /></FeatureGate>} />
                {/* Administration: read-only tenant-scoped DB status, user
                    suspension, document archive, backup status view, and the
                    import wizard — deliberately no SQL runner, no self-service
                    backup/restore, no migration run/rollback UI. */}
                <Route path="administration" element={<AdminOnly><AdministrationPage /></AdminOnly>} />
                <Route path="settings" element={<AdminOnly><SettingsPage /></AdminOnly>} />
                {/* The Analytics page is gone: its grade distribution, attendance by
                    class and new-students charts (plus CSV export) now sit on the
                    Admin dashboard, year-scoped and still `ai`-gated. Redirect, not
                    404, for bookmarks. */}
                <Route path="analytics" element={<Navigate to="/dashboard" replace />} />
                <Route path="iso" element={<AdminOnly><FeatureGate feature="iso" title={msg('ISO 21001')}><IsoPage /></FeatureGate></AdminOnly>} />
                {/* Admin/Manager only, like the gateway's @Roles; each section re-checks its own key server-side. */}
                <Route path="statistics" element={<StaffOnly><FeatureGate feature="statistics" title={msg('Statistics')}><StatisticsPage /></FeatureGate></StaffOnly>} />
                {/* Competencies is a shared module: a teacher assesses, a student and
                    parent look. It moved off AdminOnly + @Feature('iso') onto the
                    `competency` key so opening it no longer implies ISO admin —
                    the ISO route below is unchanged and stays staff-only. */}
                <Route path="competencies" element={<ModuleGuard module="competencies"><FeatureGate feature="competency" title={msg('Competencies')}><CompetenciesPage /></FeatureGate></ModuleGuard>} />
                <Route path="subscription" element={<AdminOnly><SubscriptionPage /></AdminOnly>} />
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          {/* Site-wide, and inside BrowserRouter because it links to the privacy
              policy. Renders nothing once a choice has been stored. */}
          <CookieBanner />
          {DevEditor && <DevEditor />}
          {DevChat && <DevChat />}
          {/* §16 page views. Inside the router (it reads the location) and a
              no-op until the visitor has accepted the cookie banner. */}
          <AnalyticsRouteTracker />
          </div>
        </Suspense>
        </MarketingLocaleProvider>
        </BrandingProvider>
      </BrowserRouter>
      </ToastProvider>
      </I18nProvider>
    </AuthProvider>
  );
}
