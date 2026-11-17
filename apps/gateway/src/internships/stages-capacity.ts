import { STAGES_MANAGEMENT_PERMISSIONS, type StagesPermission } from '@eduscola/contracts';

/** A capacity in which a caller may act on an internship. */
export type InternshipCapacity = 'staff' | 'student' | 'supervisor' | 'company' | 'jury';
export type CapacityPermissions = Partial<Record<InternshipCapacity, StagesPermission | StagesPermission[]>>;

/** The permission each capacity needs unless a route names a more specific one. */
export const CAPACITY_PERMISSIONS: Record<InternshipCapacity, StagesPermission[]> = {
  staff: STAGES_MANAGEMENT_PERMISSIONS,
  student: ['stages.dossier.own'],
  supervisor: ['stages.encadrement.manage'],
  company: ['stages.stagiaire.view'],
  jury: ['stages.pv.note'],
};

export interface CapacityInput {
  /** Identity kind resolved for the caller (null = an unscoped caller). */
  kind: 'teacher' | 'student' | 'parent' | 'company' | null;
  scoped: boolean;
  /** The caller's relation to THIS dossier (owner / assigned supervisor / named company supervisor). */
  owns: boolean;
  /** The caller sits on one of its juries. */
  jury: boolean;
  held: ReadonlySet<StagesPermission>;
  who: InternshipCapacity[];
  perms?: CapacityPermissions;
}

/**
 * Permission + relation, nothing else: a permission without the relation is a
 * refusal, a relation without the permission too, and a dossier the caller has
 * no relation to at all does not exist for them (404).
 */
export function decideCapacity(i: CapacityInput): 'ok' | 'not_found' | 'forbidden' {
  const holds = (cap: InternshipCapacity): boolean => {
    const need = i.perms?.[cap] ?? CAPACITY_PERMISSIONS[cap];
    return (Array.isArray(need) ? need : [need]).some((p) => i.held.has(p));
  };
  const may = (cap: InternshipCapacity) => i.who.includes(cap) && holds(cap);
  if (may('staff') && (!i.scoped || i.owns)) return 'ok';
  if (i.kind === 'student' && i.owns && may('student')) return 'ok';
  if (i.kind === 'teacher' && i.owns && may('supervisor')) return 'ok';
  if (i.kind === 'company' && i.owns && may('company')) return 'ok';
  if (i.kind === 'teacher' && i.jury && may('jury')) return 'ok';
  if (i.scoped && !i.owns && !i.jury) return 'not_found';
  return 'forbidden';
}
