import { SetMetadata } from '@nestjs/common';

/** Metadata key holding the role names a route requires. */
export const ROLES_KEY = 'rbac:roles';

/**
 * Mark a controller or handler as requiring one of the given role names, e.g.
 * `@Roles('Admin')`. Enforced by RolesGuard, which reads the role from the
 * verified JWT and answers 403 when it doesn't match.
 */
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);
