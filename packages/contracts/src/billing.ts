import { z } from 'zod';
import { SUBSCRIPTION_TIERS, TIER_LIMITS, type SubscriptionTier } from './subscription';

/**
 * Hosted Stripe billing for a school's plan.
 *
 * Amounts are never written here. Each tier has a monthly price and an annual
 * price, and those are Stripe Price ids supplied in the environment
 * (STRIPE_PRICE_<TIER>_MONTHLY / _ANNUAL). A missing id means that option
 * cannot be bought. The public site stays "On quote".
 *
 * A subscription is a flat fee. The Checkout quantity is always 1.
 * Student count is not a quantity and never an extra fee. Enterprise stays
 * unlimited (TIER_LIMITS.enterprise.maxStudents === null). A paid downgrade
 * only moves the cap; it does not delete students.
 */

export const BILLING_INTERVALS = ['month', 'year'] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

export const STRIPE_PRICE_ENV: Record<SubscriptionTier, Record<BillingInterval, string>> = {
  starter: { month: 'STRIPE_PRICE_STARTER_MONTHLY', year: 'STRIPE_PRICE_STARTER_ANNUAL' },
  professional: { month: 'STRIPE_PRICE_PROFESSIONAL_MONTHLY', year: 'STRIPE_PRICE_PROFESSIONAL_ANNUAL' },
  enterprise: { month: 'STRIPE_PRICE_ENTERPRISE_MONTHLY', year: 'STRIPE_PRICE_ENTERPRISE_ANNUAL' },
};

export interface StripePriceChoice {
  tier: SubscriptionTier;
  interval: BillingInterval;
}

export type StripePriceAvailability = Record<SubscriptionTier, Record<BillingInterval, boolean>>;

/** Price id → tier and interval. Blank and duplicate ids are dropped. */
export function stripePriceMap(env: Record<string, string | undefined>): Map<string, StripePriceChoice> {
  const map = new Map<string, StripePriceChoice>();
  for (const tier of SUBSCRIPTION_TIERS) {
    for (const interval of BILLING_INTERVALS) {
      const id = env[STRIPE_PRICE_ENV[tier][interval]]?.trim();
      if (!id || map.has(id)) continue;
      map.set(id, { tier, interval });
    }
  }
  return map;
}

export function stripePriceAvailability(env: Record<string, string | undefined>): StripePriceAvailability {
  const availability = {
    starter: { month: false, year: false },
    professional: { month: false, year: false },
    enterprise: { month: false, year: false },
  };
  for (const choice of stripePriceMap(env).values()) {
    availability[choice.tier][choice.interval] = true;
  }
  return availability;
}

export function stripePriceId(
  env: Record<string, string | undefined>,
  tier: SubscriptionTier,
  interval: BillingInterval,
): string | null {
  const id = env[STRIPE_PRICE_ENV[tier][interval]]?.trim();
  if (!id) return null;
  const choice = stripePriceMap(env).get(id);
  return choice && choice.tier === tier && choice.interval === interval ? id : null;
}

/** The only Checkout line this product sells. Quantity is never the student count. */
export function checkoutLineItem(priceId: string): { price: string; quantity: 1 } {
  return { price: priceId, quantity: 1 };
}

export interface BillingEffect {
  /** null keeps the tier the school already has. */
  tier: SubscriptionTier | null;
  /** Caps written with the tier. null when the tier does not move. */
  limits: { maxStudents: number | null; maxTeachers: number | null; maxClasses: number | null } | null;
  status: string;
  expiresAt: string | null;
  priceId: string | null;
  interval: BillingInterval | null;
  cancelAtPeriodEnd: boolean;
  /** Drop the stored subscription id. The Stripe customer id stays. */
  clearSubscription: boolean;
}

export type StripeSubscriptionDecision = { ignore: true; reason: string } | { ignore: false; effect: BillingEffect };

function periodEndIso(unixSeconds: number | null): string | null {
  if (unixSeconds == null || !Number.isFinite(unixSeconds)) return null;
  const ms = unixSeconds * 1000;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * What a verified Stripe subscription event may change.
 * Unknown prices do not move the tier. Cancellation applies the starter cap
 * and leaves every existing student row alone (limits come from TIER_LIMITS).
 */
export function decideStripeSubscription(input: {
  status: string;
  priceId: string | null;
  priceMap: ReadonlyMap<string, StripePriceChoice>;
  currentPeriodEnd: number | null;
  cancelAtPeriodEnd: boolean;
  deleted: boolean;
  subscriptionId: string;
  storedSubscriptionId: string | null;
}): StripeSubscriptionDecision {
  const stored = input.storedSubscriptionId;
  if (stored && input.subscriptionId && stored !== input.subscriptionId && input.deleted) {
    return { ignore: true, reason: 'deleted subscription is not the one on file' };
  }

  if (input.deleted || input.status === 'canceled' || input.status === 'incomplete_expired') {
    return {
      ignore: false,
      effect: {
        tier: 'starter',
        limits: TIER_LIMITS.starter,
        status: 'canceled',
        expiresAt: null,
        priceId: null,
        interval: null,
        cancelAtPeriodEnd: false,
        clearSubscription: true,
      },
    };
  }

  if (input.status === 'past_due' || input.status === 'unpaid' || input.status === 'paused') {
    return {
      ignore: false,
      effect: {
        tier: null,
        limits: null,
        status: input.status,
        expiresAt: periodEndIso(input.currentPeriodEnd),
        priceId: input.priceId,
        interval: input.priceId ? input.priceMap.get(input.priceId)?.interval ?? null : null,
        cancelAtPeriodEnd: input.cancelAtPeriodEnd,
        clearSubscription: false,
      },
    };
  }

  if (input.status !== 'active' && input.status !== 'trialing') {
    return { ignore: true, reason: `subscription status ${input.status} does not change the plan` };
  }

  const choice = input.priceId ? input.priceMap.get(input.priceId) : undefined;
  if (!choice) {
    return { ignore: true, reason: 'subscription price is not one of the configured plan prices' };
  }

  return {
    ignore: false,
    effect: {
      tier: choice.tier,
      limits: TIER_LIMITS[choice.tier],
      status: input.status,
      expiresAt: periodEndIso(input.currentPeriodEnd),
      priceId: input.priceId,
      interval: choice.interval,
      cancelAtPeriodEnd: input.cancelAtPeriodEnd,
      clearSubscription: false,
    },
  };
}

export const StripeCheckoutSchema = z.object({
  tier: z.enum(SUBSCRIPTION_TIERS),
  interval: z.enum(BILLING_INTERVALS),
});
export type StripeCheckoutDto = z.infer<typeof StripeCheckoutSchema>;

export interface SubscriptionBilling {
  configured: boolean;
  prices: StripePriceAvailability;
  status: string | null;
  interval: BillingInterval | null;
  cancelAtPeriodEnd: boolean;
  linked: boolean;
}
