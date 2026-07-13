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
