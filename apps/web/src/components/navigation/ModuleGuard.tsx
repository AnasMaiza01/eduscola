import { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { ModuleId } from '../../utils/moduleLabels';
import { useModuleAccess } from '../../hooks/useModuleLabel';
import { useSubscription } from '../../subscription';

/**
 * Route gate for a unified module route. Bounces to the dashboard when the
 * current role has no business in this module.
 *
 * This is a UX guard, NOT a security boundary — the gateway's FeatureGuard,
 * RolesGuard and ScopeService are what actually protect the data. Its job is to
 * stop a user landing on a page that would render empty or 403, e.g. by typing
 * a URL or following a stale bookmark from the old portal routes.
 *
 * `permissions` arrive asynchronously (GET /auth/my-features). Redirecting
 * before they land would bounce legitimate users off their own pages on every
 * refresh, so while they are loading we render nothing and wait — the same
 * problem the portal tab lists had to solve.
 */
export function ModuleGuard({ module, children }: { module: ModuleId; children: ReactNode }) {
  const { loading } = useSubscription();
  const allowed = useModuleAccess(module);
  if (loading) return null;
  return allowed ? <>{children}</> : <Navigate to="/dashboard" replace />;
}
