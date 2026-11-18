/**
 * Stages & PFE — fine-grained permissions (module-owned, per school).
 *
 * A permission alone never opens a dossier: every check is permission + the
 * caller's RELATION to the dossier + tenant + status (the policy lives in the
 * gateway, `internships/stages-policy.service.ts`, and the SPA reads its verdicts
 * instead of re-deriving them). Code never tests a role NAME: roles map to
 * permissions per school (`internships__role_grant`); the only place role names
 * appear is `defaultStagesGrants`, the installation default for a role that has
 * no stored mapping yet.
 */

export const STAGES_PERMISSION_NAMESPACE = 'stages';

/**
 * How the caller must relate to the dossier for the permission to apply.
 * - `owner`: the student of the dossier;
 * - `academic`: its validated academic supervisor;
 * - `company`: its company supervisor;
 * - `supervisor`: academic OR company supervisor (the school's settings narrow it);
 * - `jury`: a juror of one of its defenses (contextual — never a global role);
 * - `any`: any dossier the caller can see (management permissions).
 */
export type StagesRelation = 'owner' | 'academic' | 'company' | 'supervisor' | 'jury' | 'any';

export const STAGES_PERMISSIONS = {
  'stages.dossier.own': { relation: 'owner', label: 'Manage my own internship file', labelFr: 'Gérer mon dossier de stage' },
  'stages.journal.write': { relation: 'owner', label: 'Write my daily journal', labelFr: 'Rédiger mon journal quotidien' },
  'stages.encadrement.propose': { relation: 'any', label: 'Propose a supervision', labelFr: 'Proposer un encadrement' },
  'stages.encadrement.manage': { relation: 'academic', label: 'Follow the students I supervise', labelFr: 'Suivre mes encadrements' },
  'stages.autorisation.give': { relation: 'supervisor', label: 'Give defense and report authorizations', labelFr: 'Donner les autorisations (soutenance, rapport)' },
  'stages.journal.validate': { relation: 'supervisor', label: 'Validate journal entries and milestones', labelFr: 'Valider le journal et les jalons' },
  'stages.documents.validate': { relation: 'any', label: 'Validate internship documents', labelFr: 'Valider les documents' },
  'stages.encadrement.validate': { relation: 'any', label: 'Validate supervisions and quotas', labelFr: 'Valider les encadrements et les quotas' },
  'stages.soutenance.plan': { relation: 'any', label: 'Plan defenses and juries', labelFr: 'Planifier les soutenances et les jurys' },
  'stages.pv.note': { relation: 'jury', label: 'Grade on a defense report (as a juror)', labelFr: 'Noter au procès-verbal (en tant que juré)' },
  'stages.pv.validate': { relation: 'any', label: 'Validate, lock and reopen defense reports', labelFr: 'Valider, verrouiller et rouvrir les PV' },
  'stages.config.manage': { relation: 'any', label: 'Configure the internships module', labelFr: 'Configurer le module des stages' },
  'stages.stagiaire.view': { relation: 'company', label: 'Follow my intern (company supervisor)', labelFr: 'Suivre mon stagiaire (encadrant professionnel)' },
} as const satisfies Record<string, { relation: StagesRelation; label: string; labelFr: string }>;

export type StagesPermission = keyof typeof STAGES_PERMISSIONS;
export const STAGES_PERMISSION_KEYS = Object.keys(STAGES_PERMISSIONS) as StagesPermission[];
export const isStagesPermission = (v: unknown): v is StagesPermission =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(STAGES_PERMISSIONS, v);

/** The management permissions: holding any of them makes a caller "staff" for the module. */
export const STAGES_MANAGEMENT_PERMISSIONS: StagesPermission[] = STAGES_PERMISSION_KEYS.filter(
  (k) => STAGES_PERMISSIONS[k].relation === 'any' && k !== 'stages.encadrement.propose',
);

/**
 * What an unrestricted role (platform `permissions: null`, e.g. Admin) can never
 * lose: configuring the module, which includes this mapping — otherwise a school
 * could lock itself out of its own configuration.
 */
export const STAGES_ALWAYS_UNRESTRICTED: StagesPermission[] = ['stages.config.manage'];

/** `perms` with what an unrestricted role always keeps. */
export function withUnrestrictedFloor(perms: readonly StagesPermission[]): StagesPermission[] {
  return STAGES_PERMISSION_KEYS.filter((k) => perms.includes(k) || STAGES_ALWAYS_UNRESTRICTED.includes(k));
}

/**
 * Installation default for a role with no stored mapping. Inputs are DATA about
 * the role (its name as the school seeded it, and whether its platform
 * permissions are unrestricted / let it write `internships`), never a rule
 * elsewhere in the code. An unrestricted role (Admin) runs the module: it gets
 * the management permissions, NOT the personal ones (my internship, my
 * supervisions, my intern) unless its name is a seeded role that has them —
 * those are what make each role see its own space, and a school may still
 * grant them in the matrix.
 */
export function defaultStagesGrants(role: { name: string; unrestricted: boolean; writesInternships: boolean }): StagesPermission[] {
  const byName: Record<string, StagesPermission[]> = {
    Manager: STAGES_MANAGEMENT_PERMISSIONS.filter((k) => k !== 'stages.config.manage'),
    Teacher: ['stages.encadrement.propose', 'stages.encadrement.manage', 'stages.autorisation.give', 'stages.journal.validate', 'stages.pv.note'],
    Student: ['stages.dossier.own', 'stages.journal.write', 'stages.encadrement.propose'],
    'Company supervisor': ['stages.stagiaire.view', 'stages.journal.validate', 'stages.autorisation.give'],
    Parent: [],
  };
  const named = byName[role.name];
  // A seeded role a school left unrestricted (e.g. a Student role with no platform
  // presets) keeps its own space on top of the management permissions.
  if (role.unrestricted) return withUnrestrictedFloor([...STAGES_MANAGEMENT_PERMISSIONS, ...(named ?? [])]);
  if (named) return [...named];
  // A school's own role (e.g. an internships office) that may already write the
  // module keeps the management rights it had before permissions existed.
  return role.writesInternships ? STAGES_MANAGEMENT_PERMISSIONS.filter((k) => k !== 'stages.config.manage') : [];
}

/** A policy verdict the SPA renders as-is (`<Can>`): a refused action shows `reason`. */
export interface StagesVerdict {
  ok: boolean;
  /** Stable machine code of the refusal (translated by the SPA). */
  reason?: 'no_permission' | 'not_related' | 'locked' | 'status';
}
export type StagesCan = Partial<Record<StagesPermission, StagesVerdict>>;

export interface StagesRoleGrant {
  roleId: string;
  roleName: string;
  unrestricted: boolean;
  permissions: StagesPermission[];
  /** false = installation default, never saved by the school. */
  stored: boolean;
}
