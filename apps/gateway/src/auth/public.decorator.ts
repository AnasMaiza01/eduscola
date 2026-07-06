import { SetMetadata } from '@nestjs/common';

/** Metadata key marking a route as public (no authentication required). */
export const IS_PUBLIC_KEY = 'auth:isPublic';

/**
 * Mark a controller or handler as PUBLIC — it bypasses both AuthGuard and
 * RolesGuard, so no token (and no role) is required. Used for the admissions
 * application-submission endpoint (POST /applicants/public), where prospective
 * students have no account. Everything else stays protected by default.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
