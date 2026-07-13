import { SetMetadata } from '@nestjs/common';

/** Metadata key holding the subscription feature a route requires. */
export const FEATURE_KEY = 'subscription:feature';

/**
 * Mark a controller or handler as requiring a subscription feature, e.g.
 * `@Feature('grades')`. Enforced by FeatureGuard, which asks the core service
 * (over the bus) whether the caller's tenant tier unlocks it — 403 if not.
 * `@Public()` routes are exempt.
 */
export const Feature = (feature: string) => SetMetadata(FEATURE_KEY, feature);
