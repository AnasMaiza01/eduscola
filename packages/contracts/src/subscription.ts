import { z } from 'zod';

/**
 * Subscription contracts — the platform's three-tier plan model. A tenant's tier
 * gates which features it may use and caps how many students / teachers / classes
 * it may create. This lives in the CONTROL PLANE (per-tenant metadata on the
 * tenants row), not in a business plugin — like RBAC roles and branding.
 */

export const SUBSCRIPTION_TIERS = ['starter', 'professional', 'enterprise'] as const;
export type SubscriptionTier = (typeof SUBSCRIPTION_TIERS)[number];

/**
 * Which feature keys each tier unlocks. Higher tiers are supersets. The keys are
 * logical feature names (NOT plugin ids) referenced by the gateway's @Feature().
 */
// Programs + modules are in STARTER on purpose: courses hang off modules, and
// modules hang off programs, so a Courses feature without them would be useless.
//
// `student-payments` is in STARTER for the same reason. A school that can
// enrol students but cannot record what they paid has to keep tuition in a
// separate spreadsheet — which is the exact problem this product exists to
// remove, and it made the smallest tenants the ones least served. It is the
// MINIMUM money surface: recording payments against students, the balance
// summary, invoices/receipts and fee templates.
//
// The rest of the finance suite stays paid: `teacher-payments` (payroll) and
// `cash` (Caisse — expenses, register, instalment plans) remain ENTERPRISE.
// Starter therefore gets "what did this student pay?", not the institution's
// full accounting.
// `ai-import` (assisted import on /dashboard/import) is on every tier by product
// decision: the per-school AI budget is the protection, not the plan. It is a key
// of its own so it can be moved to a paid tier later without touching the route.
const STARTER_FEATURES = ['students', 'teachers', 'courses', 'classes', 'programs', 'modules', 'student-payments', 'ai-import'] as const;
// `statistics` (the Statistiques module) starts at PROFESSIONAL: it is the
// institution-level read of the data a Starter school mostly does not have
// yet (grades, attendance). Its Évaluations / Assiduité / Finances views also
// need their own keys, so a tier or role without `grades` still gets no grade
// statistics — the gateway demands both keys on those routes.
const PROFESSIONAL_FEATURES = [
  ...STARTER_FEATURES,
  'grades',
  'exams',
  'attendance',
  'transcripts',
  'complaints',
  'statistics',
] as const;
/**
 * Portal TAB feature keys. Each tab of the teacher/student/parent portals is its
 * own grantable feature, so an Admin can decide (per role) that e.g. students may
 * see their grades but not their payments. A tab requires BOTH the portal key
 * (`student-portal`) and its own key — FeatureGuard merges the controller-level
 * and handler-level `@Feature(...)` and demands all of them.
 */
export const PORTAL_TABS = {
  teacher: ['classes', 'schedule', 'students', 'exams', 'grades', 'attendance', 'honoraires', 'internships', 'sessions'],
  student: ['classes', 'schedule', 'grades', 'attendance', 'payments', 'exams', 'internships', 'documents', 'competencies'],
  parent: ['grades', 'attendance', 'payments', 'documents'],
} as const;

/** Display labels for the tab keys above (shared by every portal). */
const PORTAL_TAB_LABELS: Record<string, string> = {
  classes: 'Classes',
  schedule: 'Schedule',
  students: 'Students',
  exams: 'Exams',
  grades: 'Grades',
  attendance: 'Attendance',
  honoraires: 'Honoraires',
  internships: 'Internships',
  sessions: 'Sessions',
  payments: 'Payments',
  documents: 'Documents',
  competencies: 'Competencies',
};

/** `portalTabFeature('student', 'payments')` → `'portal.student.payments'`. */
export function portalTabFeature(portal: keyof typeof PORTAL_TABS, tab: string): string {
  return `portal.${portal}.${tab}`;
}

const PORTAL_TAB_FEATURES: string[] = Object.entries(PORTAL_TABS).flatMap(([portal, tabs]) =>
  tabs.map((tab) => portalTabFeature(portal as keyof typeof PORTAL_TABS, tab)),
);

const ENTERPRISE_FEATURES = [
  ...PROFESSIONAL_FEATURES,
  ...PORTAL_TAB_FEATURES,
  'internships',
  'documents',
  'teacher-payments',
  'admissions',
  'timetabling',
  'course-materials',
  'teacher-portal',
  'student-portal',
  'parent-portal',
  'ai',
  'iso',
  'competency',
  'blog',
  'contact',
  'ai-fixer',
  'cash',
] as const;

export const FEATURES_MAP: Record<SubscriptionTier, string[]> = {
  starter: [...STARTER_FEATURES],
  professional: [...PROFESSIONAL_FEATURES],
  enterprise: [...ENTERPRISE_FEATURES],
};

/**
 * Feature catalogue an Admin can grant/revoke per role (role permissions).
 * `key` matches the @Feature()/hasFeature() key; `group` mirrors the sidebar
 * sections. Effective access = tenant tier unlocks the feature AND the user's
 * role is granted it (Admin is always granted everything).
 */
export const MANAGEABLE_FEATURES: { key: string; label: string; group: string }[] = [
  { key: 'students', label: 'Students', group: 'Academics' },
  { key: 'teachers', label: 'Teachers', group: 'Academics' },
  { key: 'courses', label: 'Courses', group: 'Academics' },
  { key: 'classes', label: 'Classes', group: 'Academics' },
  { key: 'programs', label: 'Programs', group: 'Academics' },
  { key: 'modules', label: 'Modules', group: 'Academics' },
  { key: 'grades', label: 'Grades', group: 'Academics' },
  { key: 'exams', label: 'Exams', group: 'Academics' },
  { key: 'attendance', label: 'Attendance', group: 'Academics' },
  { key: 'transcripts', label: 'Transcripts', group: 'Academics' },
  { key: 'complaints', label: 'Complaints', group: 'Academics' },
  { key: 'admissions', label: 'Admissions', group: 'People' },
  { key: 'student-payments', label: 'Student Payments', group: 'Finance' },
  { key: 'teacher-payments', label: 'Teacher Payments', group: 'Finance' },
  { key: 'cash', label: 'Cash / Caisse', group: 'Finance' },
  { key: 'timetabling', label: 'Timetabling', group: 'Planning' },
  { key: 'course-materials', label: 'Course Materials', group: 'Academics' },
  { key: 'teacher-portal', label: 'Teacher Portal', group: 'Portals' },
  { key: 'student-portal', label: 'Student Portal', group: 'Portals' },
  { key: 'parent-portal', label: 'Parent Portal', group: 'Portals' },
  { key: 'ai', label: 'AI & Analytics', group: 'Insights' },
  { key: 'statistics', label: 'Statistics', group: 'Insights' },
  { key: 'iso', label: 'ISO 21001', group: 'Insights' },
  { key: 'competency', label: 'Competencies', group: 'Insights' },
  { key: 'internships', label: 'Internships', group: 'People' },
  { key: 'documents', label: 'Documents', group: 'People' },
  { key: 'blog', label: 'Blog', group: 'Website' },
  { key: 'contact', label: 'Contact Inbox', group: 'Website' },
  // One row per portal tab, so an Admin can hide individual tabs per role.
  ...Object.entries(PORTAL_TABS).flatMap(([portal, tabs]) =>
    tabs.map((tab) => ({
      key: portalTabFeature(portal as keyof typeof PORTAL_TABS, tab),
      label: PORTAL_TAB_LABELS[tab] ?? tab,
      group: `${portal.charAt(0).toUpperCase()}${portal.slice(1)} Portal Tabs`,
    })),
  ),
];
export const MANAGEABLE_FEATURE_KEYS: string[] = MANAGEABLE_FEATURES.map((f) => f.key);

/**
 * Per-tier usage caps. `null` means unlimited.
 * Enterprise students are unlimited: the cap is `null`, never a large integer.
 * A lower plan does not delete students who already exceed it; it only refuses new ones.
 */
/** Student caps only. Teachers, classes and administrative accounts are unlimited on every plan. */
export const TIER_LIMITS: Record<SubscriptionTier, { maxStudents: number | null; maxTeachers: number | null; maxClasses: number | null }> = {
  starter: { maxStudents: 200, maxTeachers: null, maxClasses: null },
  professional: { maxStudents: 1000, maxTeachers: null, maxClasses: null },
  enterprise: { maxStudents: null, maxTeachers: null, maxClasses: null },
};

/** True when another student must be refused. A null cap never blocks and never bills by headcount. */
export function studentCreateBlocked(maxStudents: number | null, studentCount: number): boolean {
  return maxStudents !== null && studentCount >= maxStudents;
}

/** Is `feature` unlocked at `tier`? */
export function tierHasFeature(tier: SubscriptionTier, feature: string): boolean {
  return (FEATURES_MAP[tier] ?? []).includes(feature);
}

export interface SubscriptionResponse {
  tier: SubscriptionTier;
  features: string[];
  /** Tier feature keys backed by at least one registered plugin. */
  pluginFeatures?: string[];
  /** The subset currently enabled for this tenant. */
  enabledPluginFeatures?: string[];
  /** Plugin ids enabled for this tenant, independent of shared feature keys. */
  enabledPlugins?: string[];
  limits: {
    maxStudents: number | null;
    maxTeachers: number | null;
    maxClasses: number | null;
  };
  expiresAt: string | null;
}

export const UpdateSubscriptionSchema = z.object({ tier: z.enum(SUBSCRIPTION_TIERS) });
export type UpdateSubscriptionDto = z.infer<typeof UpdateSubscriptionSchema>;

export const CheckFeatureSchema = z.object({ feature: z.string().min(1) });
export type CheckFeatureDto = z.infer<typeof CheckFeatureSchema>;

export interface CheckFeatureResponse {
  allowed: boolean;
}

/** Current usage vs. limits. maxes echoed so the UI can render progress bars. */
export interface SubscriptionLimitsResponse {
  studentCount: number;
  teacherCount: number;
  classCount: number;
  maxStudents: number | null;
  maxTeachers: number | null;
  maxClasses: number | null;
  withinLimits: boolean;
}
