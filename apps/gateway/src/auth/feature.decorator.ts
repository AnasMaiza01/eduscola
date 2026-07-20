import { SetMetadata } from '@nestjs/common';

/** Metadata key holding the subscription feature a route requires. */
export const FEATURE_KEY = 'subscription:feature';

/**
 * Mark a controller or handler as requiring subscription feature(s), e.g.
 * `@Feature('grades')`. Enforced by FeatureGuard, which asks the core service
 * (over the bus) whether the caller's tenant tier unlocks it — 403 if not.
 * `@Public()` routes are exempt.
 *
 * Handler-level and controller-level requirements are MERGED, not overridden:
 * a `@Feature('portal.student.payments')` handler inside a `@Feature('student-
 * portal')` controller requires BOTH, so revoking the portal still shuts every
 * tab. Passing several keys to one decorator likewise requires all of them.
 */
export const Feature = (...features: string[]) => SetMetadata(FEATURE_KEY, features);
