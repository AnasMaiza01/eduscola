/**
 * The module × role label matrix — one route per module, labelled for who is
 * looking at it. "Courses" for staff, "My Courses" for a teacher or student,
 * "My Children's Courses" for a parent: same route, same page, same API, only
 * the wording and the data scope differ.
 *
 * WHAT THIS FILE DECIDES: wording, and the ROUTE each module lives at.
 *
 * WHAT IT DELIBERATELY DOES NOT DECIDE: whether a role may actually see a
 * module. That is not static — it lives in `control_plane.roles.permissions`
 * per tenant and is edited by Admins at /dashboard/roles (Phase 21). A tenant
 * that grants its Students access to Exams must get Exams in the Student nav,
 * and a hardcoded table here would silently override that. So `modulesForRole`
 * describes the DEFAULT shape of a role, and `useVisibleModules` intersects it
 * with the live `hasFeature()` permissions — the database stays authoritative.
 *
 * Custom roles (tenants may create their own beyond the five defaults) fall
 * through to the full module list and are governed purely by their granted
 * permissions, so inventing a "Registrar" role does not require editing this file.
 *
 * Labels are catalogue keys (`msg()`): `moduleLabel()` returns a `TranslationKey`, translated
 * where it is rendered — `t(moduleLabel(id, role))`.
 */

import { msg, type TranslationKey } from '../i18n';

/** Stable module identifiers. These are UI concepts, not plugin ids. */
export type ModuleId =
  | 'dashboard' | 'students' | 'teachers' | 'courses' | 'classes' | 'grades'
  | 'attendance' | 'exams' | 'timetable' | 'payments' | 'cash' | 'admissions'
  | 'documents' | 'messages' | 'iso' | 'competencies' | 'elearning' | 'statistics' | 'settings';

/** The five roles seeded into every tenant (DEFAULT_ROLE_NAMES in contracts). */
export type RoleName = 'Admin' | 'Manager' | 'Teacher' | 'Student' | 'Parent';

const KNOWN_ROLES: readonly string[] = ['Admin', 'Manager', 'Teacher', 'Student', 'Parent'];

/**
 * Display names of the built-in roles. A role name is DATA — a school may create its own
 * ("Registrar") — so only these five are translated; any other name is shown as stored.
 */
const ROLE_LABELS: Record<RoleName, TranslationKey> = {
  Admin: msg('role::Admin'),
  Manager: msg('role::Manager'),
  Teacher: msg('role::Teacher'),
  Student: msg('role::Student'),
  Parent: msg('role::Parent'),
};

/**
 * The company (host organisation) internship supervisor's role. A platform role, not a school's:
 * its NAME is fixed because the API scopes on it (hand-mirror of COMPANY_SUPERVISOR_ROLE in contracts).
 */
export const COMPANY_SUPERVISOR_ROLE = 'Company supervisor';

/** The catalogue key of a built-in role's name, or null for a school's own role (render it raw). */
export function roleLabel(role: string | null | undefined): TranslationKey | null {
  if (role === COMPANY_SUPERVISOR_ROLE) return msg('role::Company supervisor');
  return role && KNOWN_ROLES.includes(role) ? ROLE_LABELS[role as RoleName] : null;
}

export interface ModuleDef {
  id: ModuleId;
  /** Route under /dashboard. NOTE: these are the REAL existing paths. */
  path: string;
  /**
   * The subscription/permission key this module is gated by, as understood by
   * `hasFeature`. Null means "no feature gate" (Dashboard, Settings).
   */
  feature: string | null;
  /** Sidebar grouping. */
  group: 'main' | 'academic' | 'finance' | 'admin';
  /** Label per role; `default` covers Admin/Manager and any custom role. Translate where rendered: `t(label)`. */
  labels: { default: TranslationKey } & Partial<Record<RoleName, TranslationKey>>;
}

/**
 * The 17 modules. Paths are verified against the existing router — note that
 * Admissions lives at `applicants` and Timetable's feature key is `timetabling`;
 * a Student's Payments is gated by `student-payments`, not `payments`, so that
 * key is resolved per role by `moduleFeature()` below.
 */
export const MODULES: readonly ModuleDef[] = [
  {
    id: 'dashboard', path: '', feature: null, group: 'main',
    labels: { default: msg('Dashboard') },
  },
  {
    id: 'students', path: 'students', feature: 'students', group: 'academic',
    // A teacher's "Mes classes" (feedback #533): their students class by class. It replaced the
    // separate classes list in their sidebar, so this page carries the name.
    labels: { default: msg('Students'), Teacher: msg('My Classes') },
  },
  {
    id: 'teachers', path: 'teachers', feature: 'teachers', group: 'academic',
    labels: { default: msg('Teachers') },
  },
  {
    id: 'courses', path: 'courses', feature: 'courses', group: 'academic',
    labels: {
      default: msg('Courses'), Teacher: msg('My Courses'), Student: msg('My Courses'),
      Parent: msg("My Children's Courses"),
    },
  },
  {
    id: 'classes', path: 'classes', feature: 'classes', group: 'academic',
    labels: {
      default: msg('Classes'), Teacher: msg('My Classes'), Student: msg('My Classes'),
      Parent: msg("My Children's Classes"),
    },
  },
  {
    id: 'grades', path: 'grades', feature: 'grades', group: 'academic',
    labels: {
      default: msg('Grades'), Teacher: msg("My Classes' Grades"), Student: msg('My Grades'),
      Parent: msg("My Children's Grades"),
    },
  },
  {
    id: 'attendance', path: 'attendance', feature: 'attendance', group: 'academic',
    labels: {
      // Student: "Mes absences" — what a student checks here is their absences (feedback #451).
      default: msg('Attendance'), Teacher: msg("My Classes' Attendance"), Student: msg('My Absences'),
      Parent: msg("My Children's Attendance"),
    },
  },
  {
    id: 'exams', path: 'exams', feature: 'exams', group: 'academic',
    labels: {
      default: msg('Exams'), Teacher: msg("My Classes' Exams"), Student: msg('My Exams'),
      Parent: msg("My Children's Exams"),
    },
  },
  {
    id: 'timetable', path: 'timetable', feature: 'timetabling', group: 'academic',
    labels: {
      default: msg('Timetable'), Teacher: msg('My Schedule'), Student: msg('My Schedule'),
      Parent: msg("My Children's Schedule"),
    },
  },
  {
    // feature is 'competency' (singular) — matches the real registered tier
    // feature key (subscription.ts's FEATURES_MAP/MANAGEABLE_FEATURES and
    // App.tsx's <FeatureGate feature="competency">). This module id stays
    // plural; only the FEATURE key must match, or ModuleGuard's tier-unlock
    // check (hasFeature) never finds it granted on any tier for any role —
    // a real bug found via the Playwright suite: the whole module was
    // unreachable for everyone, including Admin, before this fix.
    id: 'competencies', path: 'competencies', feature: 'competency', group: 'academic',
    labels: {
      default: msg('Competencies'), Teacher: msg('My Competencies'), Student: msg('My Competencies'),
      Parent: msg("My Children's Competencies"),
    },
  },
  {
    // feature is 'student-payments' — the real @Feature() key on
    // payments.controller.ts (and the only 'payments'-ish key registered in
    // FEATURES_MAP/MANAGEABLE_FEATURES). A bare 'payments' key doesn't exist
    // anywhere in the tier/permission system, so using it here left this nav
    // item unreachable via hasFeature() for every staff role.
    id: 'payments', path: 'payments', feature: 'student-payments', group: 'finance',
    labels: {
      default: msg('Payments'), Student: msg('My Payments'), Parent: msg("My Children's Payments"),
    },
  },
  {
    // `caisse` alone is NOT a route — only caisse/expenses|register|installments
    // exist (App.tsx). `/dashboard/caisse` fell through the dashboard routes to
    // the catch-all `<Navigate to="/" />`, i.e. it ejected the user out of the
    // app onto the marketing home page. Latent today (AppShell reads only `.id`),
    // but it is a trap for the first caller that navigates with modulePath().
    id: 'cash', path: 'caisse/register', feature: 'cash', group: 'finance',
    labels: { default: msg('Cash') },
  },
  {
    // E-Learning: the course documents a teacher publishes and the students of
    // that course download. Gated by `course-materials`, the same key as the
    // "Fichiers" tab on a course — this module is the other door onto it, for
    // people who think "where are my course files?" rather than navigating to a
    // specific course first. Parent is the one default role left out (see
    // ROLE_MODULES below and DEFAULT_ROLE_PERMISSIONS in contracts/role.ts).
    id: 'elearning', path: 'elearning', feature: 'course-materials', group: 'academic',
    labels: {
      default: msg('E-Learning'), Teacher: msg('My Course Files'), Student: msg('My Course Files'),
    },
  },
  {
    id: 'documents', path: 'documents', feature: 'documents', group: 'academic',
    labels: {
      default: msg('Documents'), Teacher: msg('My Documents'), Student: msg('My Documents'),
      Parent: msg("My Children's Documents"),
    },
  },
  {
    // Internal mail is ungated on purpose: MessagesController carries no
    // @Feature, so every role can send and receive. There is no 'messages'
    // subscription key to check — inventing one here would hide the module.
    id: 'messages', path: 'messages', feature: null, group: 'main',
    labels: { default: msg('Messages') },
  },
  {
    id: 'admissions', path: 'applicants', feature: 'admissions', group: 'admin',
    labels: { default: msg('Admissions') },
  },
  {
    id: 'iso', path: 'iso', feature: 'iso', group: 'admin',
    labels: { default: msg('ISO 21001') },
  },
  {
    // Institution-wide figures: Admin + Manager only (the gateway's @Roles), so
    // it is absent from the Teacher/Student/Parent sets below AND withheld from
    // custom roles (STAFF_ONLY_MODULES) — a custom role granted the key would
    // otherwise see an entry that 403s.
    id: 'statistics', path: 'statistics', feature: 'statistics', group: 'admin',
    labels: { default: msg('Statistics') },
  },
  {
    id: 'settings', path: 'settings', feature: null, group: 'admin',
    labels: { default: msg('Settings') },
  },
];

const BY_ID = new Map<ModuleId, ModuleDef>(MODULES.map((m) => [m.id, m]));

/** Modules the gateway restricts to Admin/Manager by @Roles, not only by feature key. */
const STAFF_ONLY_MODULES: ReadonlySet<ModuleId> = new Set<ModuleId>(['statistics']);

/**
 * Default module set per role — the ❌ column of the matrix. Roles absent from
 * this map (custom tenant roles) get every module, filtered by permissions.
 */
const ROLE_MODULES: Record<RoleName, ModuleId[]> = {
  // No 'grades' for staff (feedback #455): grade entry for Admin/Manager is
  // Scolarité → Notes, and /dashboard/grades already redirects them there
  // (MergedIntoScolarite), so the sidebar "Notes" was a second door to the
  // same screen. Teachers/students/parents keep theirs.
  Admin: MODULES.map((m) => m.id).filter((id) => id !== 'grades'),
  Manager: MODULES.map((m) => m.id).filter((id) => id !== 'grades'),
  // No 'attendance' for a Teacher (feedback #463): "Faire l'appel" (roll call
  // per séance + its History tab) is their attendance module; the by-hand
  // class-session page duplicated it. /dashboard/attendance still resolves.
  Teacher: [
    'dashboard', 'students', 'courses', 'classes', 'grades',
    'exams', 'timetable', 'documents', 'messages', 'competencies', 'elearning',
  ],
  // No 'classes' for a Student (feedback #448/#449): their class and its
  // subjects live in "Mes cours" (StudentCoursesView); a one-card "Mes classes"
  // page added nothing. ModuleGuard now sends /dashboard/classes back home.
  Student: [
    'dashboard', 'courses', 'grades', 'attendance', 'exams',
    'timetable', 'payments', 'documents', 'messages', 'competencies', 'elearning',
  ],
  Parent: [
    'dashboard', 'courses', 'classes', 'grades', 'attendance', 'exams',
    'timetable', 'payments', 'documents', 'messages', 'competencies',
  ],
};

/** Look up a module definition. */
export function moduleById(id: ModuleId): ModuleDef | undefined {
  return BY_ID.get(id);
}

/** Full route for a module, e.g. `/dashboard/courses`. */
export function modulePath(id: ModuleId): string {
  const path = BY_ID.get(id)?.path ?? '';
  return path ? `/dashboard/${path}` : '/dashboard';
}

/**
 * The label a given role sees for a module. Unknown/custom roles get the
 * default (staff) wording — never a "My …" label, which would wrongly imply
 * the data is scoped to them.
 */
export function moduleLabel(id: ModuleId, role: string | null | undefined): TranslationKey {
  const def = BY_ID.get(id);
  if (!def) return '' as TranslationKey; // unreachable: every ModuleId is in MODULES
  if (role && KNOWN_ROLES.includes(role)) {
    return def.labels[role as RoleName] ?? def.labels.default;
  }
  return def.labels.default;
}

/** The permission key to check for this module. */
export function moduleFeature(id: ModuleId, _role?: string | null): string | null {
  return BY_ID.get(id)?.feature ?? null;
}

/**
 * Modules a role may see BY DEFAULT. This is the matrix, not the final answer —
 * callers must still intersect it with the tenant's live permissions (see
 * `useVisibleModules`), because an Admin can grant or revoke any of these.
 */
export function modulesForRole(role: string | null | undefined): ModuleId[] {
  if (role && role in ROLE_MODULES) return [...ROLE_MODULES[role as RoleName]];
  // Custom role: offer everything and let permissions decide — except the
  // modules the server reserves to Admin/Manager whatever the permissions.
  return MODULES.map((m) => m.id).filter((id) => !STAFF_ONLY_MODULES.has(id));
}

/** Whether the matrix grants this role the module (before permission checks). */
export function roleHasModule(id: ModuleId, role: string | null | undefined): boolean {
  return modulesForRole(role).includes(id);
}
