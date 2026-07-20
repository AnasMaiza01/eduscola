import { useAuth } from '../auth';
import { useSubscription } from '../subscription';
import {
  ModuleId, MODULES, moduleLabel, moduleFeature, modulesForRole, modulePath,
} from '../utils/moduleLabels';

/**
 * Role-aware navigation hooks. One route per module; the label and the data
 * scope change with who is looking.
 *
 * The division of labour matters:
 *   - the LABEL is static per (module, role) and comes from the matrix;
 *   - ACCESS is not static. It lives in `control_plane.roles.permissions`, is
 *     editable per tenant at /dashboard/roles, and is the same source the
 *     gateway's FeatureGuard consults. `useModuleAccess` therefore intersects
 *     the matrix with the live permissions rather than trusting the matrix
 *     alone — otherwise the UI and the API could disagree, and the user would
 *     get a nav item that 403s (or lose one an Admin deliberately granted).
 */

/** The label the current user should see for a module, e.g. "My Courses". */
export function useModuleLabel(id: ModuleId): string {
  const { user } = useAuth();
  return moduleLabel(id, user?.role);
}

/**
 * May the current user open this module?
 *
 * Both tests must pass: the matrix must offer the module to this role (the ❌
 * column), and the tenant's permissions must actually grant the feature key.
 * A module with no feature key (Dashboard, Messages, Settings) is gated by the
 * matrix alone — there is nothing for FeatureGuard to check.
 */
export function useModuleAccess(id: ModuleId): boolean {
  const { user } = useAuth();
  const { hasFeature } = useSubscription();
  const role = user?.role;
  if (!modulesForRole(role).includes(id)) return false;
  const feature = moduleFeature(id, role);
  return feature === null || hasFeature(feature);
}

/** Every module the current user may see, in matrix order, with labels resolved. */
export function useVisibleModules(): Array<{ id: ModuleId; label: string; path: string }> {
  const { user } = useAuth();
  const { hasFeature } = useSubscription();
  const role = user?.role;
  const allowed = new Set(modulesForRole(role));
  return MODULES.filter((m) => {
    if (!allowed.has(m.id)) return false;
    const feature = moduleFeature(m.id, role);
    return feature === null || hasFeature(feature);
  }).map((m) => ({ id: m.id, label: moduleLabel(m.id, role), path: modulePath(m.id) }));
}
