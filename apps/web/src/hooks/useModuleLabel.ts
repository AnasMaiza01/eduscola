import { useAuth } from '../auth';
import { useSubscription } from '../subscription';
import { useI18n, type TranslationKey } from '../i18n';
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

/**
 * The label the current user should see for a module, e.g. "My Courses" —
 * ALREADY TRANSLATED. Every caller renders it as a page title, and returning
 * the raw English left it to the runtime machine translator, which invented
 * "Mes Cours" / "Mes Notes de Mes Cours" beside a sidebar that said "Mes
 * classes" / "Notes de mes classes" (feedback #435, #437). The FR catalogue
 * already carries every role label; it just was never consulted here.
 */
export function useModuleLabel(id: ModuleId): string {
  const { user } = useAuth();
  const { t } = useI18n();
  return t(moduleLabel(id, user?.role));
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
export function useVisibleModules(): Array<{ id: ModuleId; label: TranslationKey; path: string }> {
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
