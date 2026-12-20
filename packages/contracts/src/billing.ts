import { z } from 'zod';
import { FEATURES_MAP, SUBSCRIPTION_TIERS, TIER_LIMITS, type SubscriptionTier } from './subscription';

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

export type StripeSubscriptionDecision =
  | { ignore: true; reason: string; reconcile?: 'cancel-incoming' }
  | { ignore: false; effect: BillingEffect };

/** Statuses that still occupy the school's single paid subscription. */
const LIVE_STRIPE_STATUSES = new Set(['active', 'trialing', 'past_due', 'unpaid', 'paused']);

export function stripeSubscriptionIsLive(status: string | null | undefined): boolean {
  return LIVE_STRIPE_STATUSES.has(status ?? '');
}

export const DEFAULT_BILLING_GRACE_DAYS = 30;

/**
 * Read and export that remain after a paid school is past its grace period.
 * Academic rows are never removed. Finance, grades, exams and AI stay off.
 */
export const RESTRICTED_BILLING_FEATURES = ['students', 'teachers', 'classes', 'courses', 'programs', 'modules'] as const;

export const BILLING_ACCESS_MODES = ['legacy', 'full', 'grace', 'restricted'] as const;
export type BillingAccessMode = (typeof BILLING_ACCESS_MODES)[number];

/** Days of full access after the paid period. Unset, blank, or invalid values use 30. */
export function billingGraceDays(env: Record<string, string | undefined>): number {
  const raw = env.BILLING_GRACE_DAYS?.trim() ?? '';
  if (!raw) return DEFAULT_BILLING_GRACE_DAYS;
  const days = Number(raw);
  if (!Number.isInteger(days) || days < 0 || days > 3650) return DEFAULT_BILLING_GRACE_DAYS;
  return days;
}

/**
 * Paid feature access, separate from academic data.
 * A school with no Stripe customer is legacy and keeps its current tier.
 * A linked school keeps full access through the paid period, then for the grace
 * window, then only the restricted set. Active and trialing always stay full,
 * so a renewal restores the tier immediately.
 */
export function billingAccess(input: {
  linked: boolean;
  status: string | null;
  expiresAt: string | null;
  nowMs: number;
  graceDays: number;
}): BillingAccessMode {
  if (!input.linked) return 'legacy';
  if (input.status === 'active' || input.status === 'trialing') return 'full';
  const end = input.expiresAt ? Date.parse(input.expiresAt) : Number.NaN;
  if (Number.isFinite(end) && input.nowMs <= end) return 'full';
  if (!Number.isFinite(end)) return 'grace';
  const graceMs = input.graceDays * 86_400_000;
  if (input.nowMs <= end + graceMs) return 'grace';
  return 'restricted';
}

/** Features the school may use. Restricted mode never adds a feature the tier lacks. */
export function featuresForAccess(tier: SubscriptionTier, access: BillingAccessMode): string[] {
  const full = FEATURES_MAP[tier] ?? [];
  if (access !== 'restricted') return [...full];
  const allowed = new Set<string>(RESTRICTED_BILLING_FEATURES);
  return full.filter((feature) => allowed.has(feature));
}

function periodEndIso(unixSeconds: number | null): string | null {
  if (unixSeconds == null || !Number.isFinite(unixSeconds)) return null;
  const ms = unixSeconds * 1000;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * What a verified Stripe subscription event may change.
 * Unknown prices do not move the tier. Cancellation records the end of the
 * Stripe subscription and does not assign Starter: Starter is a paid plan.
 * Caps and academic rows stay as they are.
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
  storedStatus?: string | null;
}): StripeSubscriptionDecision {
  const stored = input.storedSubscriptionId;
  if (stored && input.subscriptionId && stored !== input.subscriptionId) {
    if (input.deleted) return { ignore: true, reason: 'deleted subscription is not the one on file' };
    if (stripeSubscriptionIsLive(input.storedStatus)) {
      return { ignore: true, reason: 'another subscription is already on file', reconcile: 'cancel-incoming' };
    }
  }

  if (input.deleted || input.status === 'canceled' || input.status === 'incomplete_expired') {
    return {
      ignore: false,
      effect: {
        tier: null,
        limits: null,
        status: 'canceled',
        expiresAt: periodEndIso(input.currentPeriodEnd),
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

const PUBLISHABLE_KEY = /^pk_(test|live)_[A-Za-z0-9]+$/;

/** The browser key. A secret key or any other string is refused. */
export function stripePublishableKey(env: Record<string, string | undefined>): string | null {
  const key = env.STRIPE_PUBLISHABLE_KEY?.trim() ?? '';
  return PUBLISHABLE_KEY.test(key) ? key : null;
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
  /** pk_test_ or pk_live_. Null on a local install and when the env value is not a publishable key. */
  publishableKey: string | null;
  /** legacy schools are not on Stripe. grace and restricted apply only after a paid link. */
  access: BillingAccessMode;
}
