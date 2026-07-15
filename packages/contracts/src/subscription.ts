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
const STARTER_FEATURES = ['students', 'teachers', 'courses', 'classes'] as const;
const PROFESSIONAL_FEATURES = [
  ...STARTER_FEATURES,
  'grades',
  'exams',
  'attendance',
  'transcripts',
  'programs',
  'modules',
  'student-payments',
] as const;
const ENTERPRISE_FEATURES = [
  ...PROFESSIONAL_FEATURES,
  'teacher-payments',
  'admissions',
  'timetabling',
  'teacher-portal',
  'student-portal',
  'parent-portal',
  'ai',
  'iso',
  'competency',
  'blog',
  'contact',
  'ai-fixer',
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
  { key: 'admissions', label: 'Admissions', group: 'People' },
  { key: 'student-payments', label: 'Student Payments', group: 'Finance' },
  { key: 'teacher-payments', label: 'Teacher Payments', group: 'Finance' },
  { key: 'timetabling', label: 'Timetabling', group: 'Planning' },
  { key: 'teacher-portal', label: 'Teacher Portal', group: 'Portals' },
  { key: 'student-portal', label: 'Student Portal', group: 'Portals' },
  { key: 'parent-portal', label: 'Parent Portal', group: 'Portals' },
  { key: 'ai', label: 'AI & Analytics', group: 'Insights' },
  { key: 'iso', label: 'ISO 21001', group: 'Insights' },
  { key: 'competency', label: 'Competencies', group: 'Insights' },
  { key: 'blog', label: 'Blog', group: 'Website' },
  { key: 'contact', label: 'Contact Inbox', group: 'Website' },
];
export const MANAGEABLE_FEATURE_KEYS: string[] = MANAGEABLE_FEATURES.map((f) => f.key);

/** Per-tier usage caps. `null` = unlimited (enterprise). */
export const TIER_LIMITS: Record<SubscriptionTier, { maxStudents: number | null; maxTeachers: number | null; maxClasses: number | null }> = {
  starter: { maxStudents: 200, maxTeachers: 20, maxClasses: 50 },
  professional: { maxStudents: 1000, maxTeachers: 100, maxClasses: 500 },
  enterprise: { maxStudents: null, maxTeachers: null, maxClasses: null },
};

/** Is `feature` unlocked at `tier`? */
export function tierHasFeature(tier: SubscriptionTier, feature: string): boolean {
  return (FEATURES_MAP[tier] ?? []).includes(feature);
}

export interface SubscriptionResponse {
  tier: SubscriptionTier;
  features: string[];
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
