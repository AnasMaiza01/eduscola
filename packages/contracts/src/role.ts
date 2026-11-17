import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';
import { PORTAL_TABS, portalTabFeature } from './subscription';

/** Every tab feature key of one portal — used to seed the default role presets. */
const allPortalTabs = (portal: keyof typeof PORTAL_TABS): string[] =>
  PORTAL_TABS[portal].map((tab) => portalTabFeature(portal, tab));

/**
 * Role (RBAC) contracts — control-plane, tenant-scoped roles.
 *
 * Roles live in the control plane (NOT a per-tenant schema) because users are
 * global rows bound to a tenant. Every tenant is seeded with the `is_default`
 * system roles (Admin / Manager / Teacher / Parent / Student) that may be renamed
 * but never deleted. A user carries at most one role; the role NAME is stamped
 * into the JWT so the frontend can gate routes and the gateway can enforce access.
 *
 * A role's `permissions` carry TWO access levels per feature — what the role may
 * SEE (`view`, read/GET) and what it may CHANGE (`write`, mutations). An Admin
 * (or any role whose permissions are `null`) is unrestricted. `write` is always a
 * subset of `view` — you cannot edit what you cannot see — so enforcement treats
 * `view` as the union of both lists (see `normalizeRolePermissions`).
 */

/** The system roles seeded per tenant. `is_default = true`; cannot be deleted. */
export const DEFAULT_ROLE_NAMES = ['Admin', 'Manager', 'Teacher', 'Parent', 'Student'] as const;
export type DefaultRoleName = (typeof DEFAULT_ROLE_NAMES)[number];

/**
 * Per-role feature access. `view` = feature keys the role may read (GET); `write`
 * = feature keys the role may mutate (POST/PATCH/DELETE). `write ⊆ view`. `null`
 * (as `RolePermissions | null`) means unrestricted.
 */
export interface RolePermissions {
  view: string[];
  write: string[];
}

/**
 * Coerce a stored/incoming permissions value into the canonical `{ view, write }`
 * shape (or `null` = unrestricted), tolerating:
 *  - `null`/`undefined` → `null` (unrestricted)
 *  - a legacy flat `string[]` (pre-0023) → `{ view: list, write: list }`
 *  - a partial/dirty object → filtered, deduped, with `write ⊆ view` enforced
 * `view` is returned as the UNION of the raw view and write lists so a feature can
 * never be writable-but-not-viewable.
 */
export function normalizeRolePermissions(raw: unknown): RolePermissions | null {
  if (raw == null) return null;
  const strings = (v: unknown): string[] =>
    Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0))] : [];
  if (Array.isArray(raw)) {
    const list = strings(raw);
    return { view: list, write: list };
  }
  if (typeof raw === 'object') {
    const o = raw as { view?: unknown; write?: unknown };
    const write = strings(o.write);
    const view = [...new Set([...strings(o.view), ...write])]; // write implies view
    return { view, write };
  }
  return null;
}

/**
 * Sensible starting view/write grants for the non-privileged system roles. Admin
 * is intentionally absent → it stays unrestricted (`null`), the Director's role.
 * Manager is an operational (finance/HR/admissions) role, not a second Admin: it
 * gets full CRUD on students/teachers/parents/admissions/internships/payments/
 * cash, read-only on the curriculum (classes/programs/modules/courses), and no
 * access at all to grades/exams/attendance/transcripts/deliberation or any
 * system-administration surface. These are a CEILING within the tenant's tier: a
 * role can only reach features its plan also unlocks. Applied at provisioning and
 * backfilled by migration 0023 (Teacher/Student/Parent) and 0039 (Manager) —
 * mirror these lists in SQL when changing them, keep the two in sync.
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<string, RolePermissions | null> = {
  Admin: null,
  Manager: {
    view: [
      'students', 'teachers', 'parent-portal', 'admissions', 'internships',
      'student-payments', 'teacher-payments', 'cash',
      // `documents` is a Manager grant because the STAFF student record
      // (StudentDetailPage, Admin+Manager only) lists and files a student's
      // document requests. It was reachable before /documents was feature-gated
      // (0041); the grant preserves exactly that access rather than widening it.
      'documents',
      // Curriculum structure is read-only for Manager — useful context for
      // billing/HR/planning, but editing it is an academic-admin decision.
      'classes', 'programs', 'modules', 'courses',
      // Same reasoning for course files: a Manager may open the E-Learning
      // module and read what is published, but uploading or removing a course
      // document is the teacher's call, so there is no matching `write`.
      'course-materials',
      // Institution-level statistics (VIEW only — the module has no writes).
      // The Finances view additionally needs `student-payments` (held above);
      // the Évaluations / Assiduité views need `grades` / `attendance`, which
      // Manager does not hold, so those stay closed. Backfilled by 0048.
      'statistics',
    ],
    write: [
      'students', 'teachers', 'parent-portal', 'admissions', 'internships',
      'student-payments', 'teacher-payments', 'cash', 'documents',
    ],
  },
  Teacher: {
    view: [
      'students', 'teachers', 'classes', 'courses', 'programs', 'modules',
      'grades', 'exams', 'attendance', 'transcripts', 'timetabling', 'teacher-portal',
      'competency', 'course-materials', 'complaints', 'internships',
      ...allPortalTabs('teacher'),
    ],
    // `internships`: a teacher supervises stages (reviews a logbook, records an evaluation or a
    // supervision note). InternshipsController restricts every one of those to the teacher ASSIGNED
    // to the stage; the grant only lets the request reach that check (control-plane migration 0053).
    write: ['grades', 'exams', 'attendance', 'competency', 'course-materials', 'complaints', 'internships', portalTabFeature('teacher', 'sessions')],
  },
  Parent: {
    // `student-payments` is granted so a parent can see their CHILDREN's fees —
    // ScopeService narrows the rows; the feature key only opens the module.
    view: [
      'parent-portal', 'students', 'grades', 'attendance', 'transcripts', 'student-payments',
      // Unified navigation: a parent opens the same modules as everyone else.
      // ScopeService narrows every one of these to their own children.
      //
      // `course-materials` is the ONE exception and is deliberately absent: the
      // E-Learning module is for the people who study and teach the course, and
      // a parent is neither. Revoked from existing tenants by control-plane
      // migration 0045; the "Fichiers" tab on a course therefore 403s for them
      // and the module never appears in their nav.
      'courses', 'classes', 'exams', 'timetabling', 'competency',
      // The Academics page's semester study plan (Program -> Semesters -> Units
      // -> Modules) needs both to render the hierarchy instead of falling back
      // to a flat course list. Safe unscoped: neither route returns any other
      // family's data (programs/modules are shared curriculum metadata, same as
      // 'courses' above), so this is a read of the catalogue, not a leak.
      'programs', 'modules',
      // The documents MODULE key, alongside the portal tab key below: a parent
      // requests a certificate for a child through the same /documents routes.
      // Granted when those routes were feature-gated (0041) so the existing
      // flow keeps working; the tier still decides whether the module exists.
      'documents',
      ...allPortalTabs('parent'),
    ],
    write: ['parent-portal', 'documents', portalTabFeature('parent', 'documents')],
  },
  Student: {
    view: [
      'student-portal', 'courses', 'grades', 'attendance', 'transcripts', 'timetabling', 'student-payments',
      // Unified navigation: their own classes and exam schedule, membership-scoped.
      'classes', 'exams', 'competency', 'course-materials', 'complaints',
      // See the Parent comment above: needed for the Academics semester view.
      'programs', 'modules',
      // Self-service requests (GET /students/:id) and filing one (POST) are
      // both scope-checked to the caller's own row (StudentsController); this
      // key only had to exist for FeatureGuard to let either reach that check
      // — every other route in that controller stays Admin/Manager-gated via
      // an explicit @Roles or assertNotScoped.
      'students',
      // See the Parent note above — same self-service document request flow.
      'documents',
      // A student prints their own internship paperwork (convention, attestation…)
      // and, with `write` below, logs their logbook, uploads documents / the report
      // and declares or corrects their own request. Evaluating, moving a status or
      // editing anyone else's stage is NOT reachable: InternshipsController gates
      // every mutating route on staff / the owning student / the assigned teacher.
      'internships',
      ...allPortalTabs('student'),
    ],
    write: ['student-portal', 'complaints', 'students', 'documents', 'internships', portalTabFeature('student', 'documents')],
  },
};

/**
 * Accepted `permissions` payload: the canonical `{ view, write }` object, a legacy
 * flat `string[]` (normalized on the way in), or `null` (unrestricted). The server
 * always stores the normalized object.
 */
export const RolePermissionsSchema = z.union([
  z.array(z.string().min(1)),
  z.object({
    view: z.array(z.string().min(1)),
    write: z.array(z.string().min(1)),
  }),
]);

/**
 * `permissions` lets a role be created with its feature grants in ONE step.
 * Omitted (or null — blankToUndefined drops it) still means unrestricted, which
 * the internal callers (portal enrolment, Company supervisor) rely on.
 */
export const CreateRoleSchema = blankToUndefined(
  z.object({
  name: z.string().min(1),
  description: z.string().min(1).optional(),
  permissions: RolePermissionsSchema.optional(),
}),
);
export type CreateRoleDto = z.infer<typeof CreateRoleSchema>;

/**
 * Partial update — at least one field. `description` may be nulled to clear it.
 * `permissions` = the role's view/write feature grants; `null` means unrestricted
 * (access to every feature the tenant's tier unlocks), which is the default. The
 * Admin role is always unrestricted regardless of what is stored (it can never
 * lock itself out).
 */
export const UpdateRoleSchema = z
  .object({
    name: z.string().min(1).optional(),
    description: z.string().min(1).nullable().optional(),
    permissions: RolePermissionsSchema.nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'at least one field is required',
  });
export type UpdateRoleDto = z.infer<typeof UpdateRoleSchema>;

/** Assign (or clear, with roleId = null) a user's role. */
export const AssignRoleSchema = z.object({
  userId: z.string().min(1),
  roleId: z.string().min(1).nullable(),
});
export type AssignRoleDto = z.infer<typeof AssignRoleSchema>;

/** A role as returned over the bus, with userCount resolved server-side. */
export interface RoleResponse {
  id: string;
  tenantId: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  /** View/write feature grants; null = unrestricted (all tier features). */
  permissions: RolePermissions | null;
  userCount: number;
  createdAt: string;
  updatedAt: string;
}
