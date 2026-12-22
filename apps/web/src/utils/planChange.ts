import type { Subscription, SubscriptionTier } from '../api';

type Billing = Subscription['billing'];

/** Mirrors LIVE_STRIPE_STATUSES in contracts/billing.ts: Checkout refuses a school in one of these. */
const LIVE_STATUSES = new Set(['active', 'trialing', 'past_due', 'unpaid', 'paused']);

/**
 * How an Admin changes the plan. Paying needs nobody's review: a first payment
 * goes to Checkout, a school that already pays goes to the billing portal
 * (a second Checkout would be refused). The reviewed request is only for an
 * installation without online payment.
 */
export function planChangeRoute(billing: Billing): 'checkout' | 'portal' | 'request' {
  if (!billing?.configured) return 'request';
  return billing.linked && LIVE_STATUSES.has(billing.status ?? '') ? 'portal' : 'checkout';
}

/** True when another plan has no online price, so asking is the only way to get it. */
export function hasPlanOnRequest(billing: Billing, current: SubscriptionTier): boolean {
  if (!billing?.configured) return false;
  return (Object.keys(billing.prices) as SubscriptionTier[]).some(
    (tier) => tier !== current && !billing.prices[tier].month && !billing.prices[tier].year,
  );
}
