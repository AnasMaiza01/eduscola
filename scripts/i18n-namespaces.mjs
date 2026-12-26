/**
 * Which web source file translates from which catalogue namespace — shared by
 * `scripts/check-i18n.mjs` (the gate) and kept next to it so the two cannot drift.
 *
 * A namespace is one file per language under apps/web/src/i18n/locales/<lang>/<ns>.ts.
 * Namespaces are grouped into BUNDLES, the unit the runtime lazy-loads:
 *   common    — loaded everywhere (shell chrome, generic actions, errors, cookie banner);
 *   app       — the authenticated dashboard (/dashboard/*), merged in locales/fr/app.ts;
 *   marketing — the public site and the sign-in / sign-up pages.
 * A file may only use keys its surface loads: a dashboard file from common + app, a public
 * file from common + marketing. Rules are matched in order; the first hit wins.
 */

export const BUNDLE_OF = {
  common: 'common',
  navigation: 'app',
  shared: 'app',
  dashboard: 'app',
  statistics: 'app',
  students: 'app',
  teachers: 'app',
  academics: 'app',
  planning: 'app',
  grades: 'app',
  finance: 'app',
  communication: 'app',
  administration: 'app',
  // Client-side fallback messages of api.ts for dashboard endpoints (public endpoints' are in common).
  errors: 'app',
  marketing: 'marketing',
  auth: 'marketing',
  landing: 'marketing',
};

/** The aggregator file that merges each lazily loaded bundle's namespaces (locales/fr/<file>.ts). */
export const AGGREGATOR_OF = { app: 'app', marketing: 'site' };

/** Bundles each surface renders from (mirrors BUNDLES_FOR in apps/web/src/i18n/runtime.ts). */
export const SURFACE_BUNDLES = { app: ['common', 'app'], site: ['common', 'marketing'] };

/**
 * Files outside the gate: development-only tools (compiled out of production), the i18n
 * machinery itself, and the legal pages, which are FRENCH LITERALS on purpose (binding text is
 * published as validated, in French, in every interface language — see their headers).
 */
export const EXCLUDED = [
  /^dev\//,
  /^i18n\//,
  /^main\.tsx$/,
  /^vite-env\.d\.ts$/,
  /\.test\.tsx?$/,
  /^pages\/public\/(PrivacyPolicyPage|TermsPage|CookiePolicyPage|LegalNoticePage)\.tsx$/,
  // The cookie-consent banner is validated FRENCH consent wording, like the legal pages.
  /^components\/CookieBanner\.tsx$/,
];

const r = (ns, ...patterns) => patterns.map((p) => ({ ns, re: new RegExp(`^(${p})$`) }));

export const RULES = [
  // ---- public site (marketing bundle)
  ...r('marketing',
    'pages/public/.*', 'components/(MarketingLayout|ContactSection|Seo|StructuredData|NeivosLogo|ProgramCard)\\.tsx',
    'components/marketing/.*', 'components/three/.*', 'marketing/.*', 'legal-entity\\.ts'),
  ...r('auth',
    'pages/(Login|Register|RegisterVerify|RegisterComplete|Verify|ForgotPassword|ResetPassword|Apply|PreEnroll|CompanyLink|HealthEvaluationExternal)Page\\.tsx', 'components/(AuthShell|Logo|RegistrationPlanPicker)\\.tsx',
    'registration-options\\.ts'),
  ...r('landing', 'pages/LandingPage\\.tsx', 'pages/landing/.*'),
  // ---- shared by both surfaces (common bundle)
  ...r('common',
    'App\\.tsx', 'i18n\\.tsx', 'components/ui/.*', 'components/HealthEvaluationForm\\.tsx', 'toast\\.tsx', 'chunk-recovery\\.tsx', 'sentry\\.ts', 'auth\\.tsx', 'api\\.ts', 'gateway-url\\.ts', 'cookie-consent\\.ts',
    'components/(Skeleton|RecordDetail|EntityPicker|LogoutConfirmModal|CookieBanner|FormProtection|AnalyticsRouteTracker)\\.tsx',
    'utils/format\\.ts', 'utils/searchMatch\\.ts', 'analytics\\.ts', 'utm\\.ts', 'theme\\.ts', 'logoTheme\\.ts', 'floatingWidgets\\.ts'),
  // ---- dashboard (app bundle)
  ...r('navigation',
    'shell/.*', 'utils/moduleLabels\\.ts', 'hooks/useModuleLabel\\.ts', 'components/navigation/.*', 'school-switcher\\.tsx',
    'academic-year\\.tsx', 'child-context\\.tsx', 'components/(GlobalSearch|NotificationBell|NotificationsMenu|ImpersonationBanner|ImpersonateButton|ProtectedRoute|PdfPreviewHost)\\.tsx', 'utils/pdfPreview\\.ts', 'utils/notificationText\\.ts', 'components/notificationIcon\\.tsx',
    'hooks/useMediaQuery\\.ts', 'hooks/usePersistedState\\.ts', 'hooks/useStaffWrite\\.ts', 'subscription\\.tsx', 'branding\\.tsx'),
  ...r('statistics', 'pages/StatisticsPage\\.tsx', 'utils/statsFormat\\.ts'),
  ...r('dashboard',
    'pages/(Dashboard|Notifications|MyChild)Page\\.tsx', 'components/dashboard/.*', 'components/(AssistantSidebar|RollCallsOverview)\\.tsx', 'components/assistantScreen\\.ts'),
  ...r('students',
    'pages/(Students|StudentDetail|StudentRequests|Scolarite|LevelProgression|Parents|ParentDetail|Applicants)Page\\.tsx',
    'components/(AddStudentModal|StudentPicker|StudentStatusBadge|StudentAvatar|StudentClassAssignment|StudentAbsences|StudentCoursesView)\\.tsx',
    'utils/(nationalities|studentNames|fullName|studentPhoto)\\.ts', 'hooks/useStudentPhotos\\.ts'),
  ...r('teachers',
    'pages/(TeacherDetail|TeacherPortal|TeacherSessions)Page\\.tsx', 'components/(TeachersTab|TeacherCoursesView|TeacherStudentsView|TeacherFilesTab)\\.tsx'),
  ...r('academics',
    'pages/(Academics|Programs|ProgramDetail|Modules|ModuleDetail|Courses|CourseDetail|Pedagogiques|Competencies|Iso|Elearning)Page\\.tsx',
    'pages/health/.*',
    'components/(ModuleModal|CourseModal|ProgramModal|CourseFilesTab|FileList|FileUploadModal|StudyPlanPrintSheet)\\.tsx',
    'utils/(moduleRegime|studyYear|planMatch|teacherReplacement)\\.ts'),
  ...r('planning',
    'pages/(Classes|ClassDetail|ClassCourse|Timetable|Planning|Calendar|Attendance|RollCall|Exams|Rooms|DailyPlanning)Page\\.tsx',
    'pages/planning/.*', 'components/(WeekPicker|TimeField)\\.tsx', 'hooks/(useSeanceSlots|useClassNames|useClassSubjects)\\.ts', 'utils/printExamCalendar\\.ts'),
  ...r('grades',
    'pages/(Grades|Evaluations|Deliberation|Transcripts)Page\\.tsx', 'components/(StudentMarksTable|ClassAverages|GroupAssignments|PdfPlaceholderFields)\\.tsx',
    'utils/gradeFormula\\.ts'),
  ...r('finance', 'pages/(Payments|TeacherPayments|Finances)Page\\.tsx', 'pages/dashboard/caisse/.*'),
  ...r('communication',
    'pages/(Messages|Documents|ContactInbox|Complaints|Internships|Stages|BlogAdmin|FeedbackAdmin)Page\\.tsx',
    'components/(PostComposerModal|FeedbackWidget|ScreenshotAreaSelector)\\.tsx', 'components/internships/.*', 'utils/html2canvas\\.ts'),
  ...r('administration',
    'pages/(Users|Roles|Settings|Subscription|AuditLogs|Import|Administration|Profile|UserProfile)Page\\.tsx',
    'pages/DataExportTab\\.tsx',
    'components/(MfaCard|AssistedImport|ImportArchive|ChangePasswordModal|SetPasswordModal|ProfileLayout|AccountAppearance|CreateSchoolModal)\\.tsx',
    'utils/(exportCsv|generatePassword|planChange)\\.ts'),
];

/** Namespace of a path relative to apps/web/src, or null when excluded / unmapped. */
export function namespaceOf(rel) {
  if (EXCLUDED.some((re) => re.test(rel))) return null;
  for (const rule of RULES) if (rule.re.test(rel)) return rule.ns;
  return undefined; // unmapped — the checker reports it so a new file gets a home
}

export function surfaceOf(ns) {
  const bundle = BUNDLE_OF[ns];
  return bundle === 'marketing' ? 'site' : bundle === 'app' ? 'app' : 'both';
}
