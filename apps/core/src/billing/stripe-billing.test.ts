import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'vitest';
import {
  TIER_LIMITS,
  checkoutLineItem,
  decideStripeSubscription,
  billingAccess,
  billingGraceDays,
  featuresForAccess,
  stripePriceId,
  stripePriceMap,
  stripePublishableKey,
  stripeSubscriptionIsLive,
  type BillingEffect,
} from '@eduscola/contracts';
import Stripe from 'stripe';
import { returnOrigin, stripeClients, StripeBillingService } from './stripe-billing.service';
import type { ControlPlaneRepo, TenantRow } from '../control-plane/control-plane.repo';

const PRICE_ENV = {
  STRIPE_PRICE_STARTER_MONTHLY: 'price_starter_m',
  STRIPE_PRICE_STARTER_ANNUAL: 'price_starter_y',
  STRIPE_PRICE_PROFESSIONAL_MONTHLY: 'price_pro_m',
  STRIPE_PRICE_PROFESSIONAL_ANNUAL: 'price_pro_y',
  STRIPE_PRICE_ENTERPRISE_MONTHLY: 'price_ent_m',
  STRIPE_PRICE_ENTERPRISE_ANNUAL: 'price_ent_y',
};

function school(patch: Partial<TenantRow> = {}): TenantRow {
  return {
    id: 'school_a',
    name: 'School A',
    schema_name: 't_school_a',
    status: 'active',
    logo_url: null,
    favicon_url: null,
    primary_color: '#0A66E0',
    secondary_color: '#06B6D4',
    login_background: null,
    theme: null,
    subscription_tier: 'starter',
    max_students: 200,
    max_teachers: 20,
    max_classes: 50,
    subscription_expires_at: null,
    org_type: null,
    country: null,
    language: null,
    contact_person: null,
    created_at: '2026-01-01T00:00:00.000Z',
    timezone: 'UTC',
    is_suspended: false,
    suspended_at: null,
    suspended_reason: null,
    subscription_updated_at: null,
    subscription_updated_by: null,
    deleted_at: null,
    delete_expires_at: null,
    deleted_by: null,
    stripe_customer_id: 'cus_1',
    stripe_subscription_id: 'sub_1',
    stripe_status: 'active',
    ...patch,
  };
}

function memoryRepo(initial: TenantRow) {
  const tenants = new Map<string, TenantRow>([[initial.id, { ...initial }]]);
  const events = new Map<string, string>();
  const applied: BillingEffect[] = [];
  const students = { count: 1201 };
  const eventAt = new Map<string, number>();
  const repo = {
    async getTenant(id: string) {
      const row = tenants.get(id);
      return row ? { ...row } : null;
    },
    async findTenantIdByStripeCustomer(customerId: string) {
      for (const row of tenants.values()) if (row.stripe_customer_id === customerId) return row.id;
      return null;
    },
    async claimStripeEvent(id: string, _type: string) {
      const existing = events.get(id);
      if (!existing) {
        events.set(id, 'processing');
        return 'new' as const;
      }
      return existing === 'done' ? 'done' as const : 'processing' as const;
    },
    async finishStripeEvent(id: string) {
      events.set(id, 'done');
    },
    async releaseStripeEvent(id: string) {
      if (events.get(id) === 'processing') events.delete(id);
    },
    async rememberStripeCustomer(tenantId: string, customerId: string) {
      const row = tenants.get(tenantId);
      if (!row) return false;
      if (row.stripe_customer_id && row.stripe_customer_id !== customerId) return true;
      row.stripe_customer_id = customerId;
      return true;
    },
    async setStripeStatus(tenantId: string, status: string) {
      const row = tenants.get(tenantId);
      if (!row || row.stripe_status === 'canceled') return;
      row.stripe_status = status;
    },
    async applyStripeBilling(tenantId: string, effect: BillingEffect, _customerId: string | null, subscriptionId: string | null, eventCreated: number | null = null) {
      const row = tenants.get(tenantId);
      if (!row) throw new Error('school not found');
      const incoming = effect.clearSubscription ? null : subscriptionId;
      if (
        incoming &&
        row.stripe_subscription_id &&
        row.stripe_subscription_id !== incoming &&
        stripeSubscriptionIsLive(row.stripe_status)
      ) {
        return 'duplicate' as const;
      }
      const watermark = eventAt.get(tenantId) ?? null;
      if (eventCreated != null && watermark != null && watermark > eventCreated) return 'stale' as const;
      if (eventCreated != null) eventAt.set(tenantId, eventCreated);
      applied.push(effect);
      if (effect.tier) {
        const limits = TIER_LIMITS[effect.tier];
        row.subscription_tier = effect.tier;
        row.max_students = limits.maxStudents;
        row.max_teachers = limits.maxTeachers;
        row.max_classes = limits.maxClasses;
      }
      if (effect.expiresAt) row.subscription_expires_at = effect.expiresAt;
      row.stripe_status = effect.status;
      if (effect.clearSubscription) row.stripe_subscription_id = null;
      else if (subscriptionId) row.stripe_subscription_id = subscriptionId;
      return 'applied' as const;
    },
    async withStripeCheckoutLock(
      tenantId: string,
      fn: (ctx: {
        load: () => Promise<TenantRow | null>;
        linkCustomer: (customerId: string) => Promise<boolean>;
      }) => Promise<unknown>,
    ) {
      const previous = checkoutTail;
      let release = () => {};
      checkoutTail = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      try {
        return await fn({
          load: async () => {
            const row = tenants.get(tenantId);
            return row ? { ...row } : null;
          },
          linkCustomer: async (customerId: string) => {
            const row = tenants.get(tenantId);
            if (!row) return false;
            if (row.stripe_customer_id && row.stripe_customer_id !== customerId) return true;
            row.stripe_customer_id = customerId;
            return true;
          },
        });
      } finally {
        release();
      }
    },
  };
  let checkoutTail = Promise.resolve();
  return { repo: repo as unknown as ControlPlaneRepo, tenants, applied, students, events };
}

function service(repo: ControlPlaneRepo): StripeBillingService {
  const logger = {
    forComponent: () => ({
      warn() {},
      info() {},
      error() {},
      debug() {},
    }),
  };
  return new StripeBillingService(repo, logger as never);
}

function subscriptionEvent(input: {
  id: string;
  type: 'customer.subscription.updated' | 'customer.subscription.deleted';
  status: string;
  priceId: string;
  quantity: number;
  tenantId: string;
  subscriptionId: string;
  customerId: string;
  deleted?: boolean;
  created?: number;
  cancelAtPeriodEnd?: boolean;
}): Stripe.Event {
  return {
    id: input.id,
    object: 'event',
    created: input.created ?? 1_700_000_000,
    type: input.type,
    data: {
      object: {
        id: input.subscriptionId,
        object: 'subscription',
        customer: input.customerId,
        status: input.deleted ? 'canceled' : input.status,
        metadata: { tenantId: input.tenantId },
        cancel_at_period_end: input.cancelAtPeriodEnd === true,
        current_period_end: 1_893_456_000,
        items: {
          object: 'list',
          data: [{ id: 'si_1', price: { id: input.priceId }, quantity: input.quantity }],
        },
      },
    },
  } as unknown as Stripe.Event;
}

test('only a pk_test or pk_live value is accepted as the publishable key', () => {
  assert.equal(stripePublishableKey({ STRIPE_PUBLISHABLE_KEY: 'pk_test_abc123' }), 'pk_test_abc123');
  assert.equal(stripePublishableKey({ STRIPE_PUBLISHABLE_KEY: 'pk_live_abc123' }), 'pk_live_abc123');
  assert.equal(stripePublishableKey({ STRIPE_PUBLISHABLE_KEY: 'sk_test_abc123' }), null);
  assert.equal(stripePublishableKey({}), null);
});

test('a price id belongs to the first plan that names it, and checkout quantity is 1', () => {
  const env = { ...PRICE_ENV, STRIPE_PRICE_STARTER_ANNUAL: 'price_ent_m' };
  const map = stripePriceMap(env);
  assert.equal(map.get('price_ent_m')?.tier, 'starter');
  assert.equal(map.get('price_ent_m')?.interval, 'year');
  assert.equal(stripePriceId(env, 'enterprise', 'month'), null);
  assert.equal(stripePriceId(env, 'starter', 'year'), 'price_ent_m');
  assert.deepEqual(checkoutLineItem('price_ent_m'), { price: 'price_ent_m', quantity: 1 });
});

test('an active enterprise price removes the student cap and ignores quantity', () => {
  const decision = decideStripeSubscription({
    status: 'active',
    priceId: 'price_ent_m',
    priceMap: stripePriceMap(PRICE_ENV),
    currentPeriodEnd: 1_893_456_000,
    cancelAtPeriodEnd: false,
    deleted: false,
    subscriptionId: 'sub_1',
    storedSubscriptionId: 'sub_1',
  });
  assert.equal(decision.ignore, false);
  if (decision.ignore) return;
  assert.equal(decision.effect.tier, 'enterprise');
  assert.equal(decision.effect.limits?.maxStudents, null);
  assert.equal(decision.effect.limits?.maxTeachers, null);
  assert.equal(decision.effect.limits?.maxClasses, null);
  assert.equal(TIER_LIMITS.starter.maxStudents, 200);
  assert.equal(TIER_LIMITS.starter.maxTeachers, null);
  assert.equal(TIER_LIMITS.professional.maxStudents, 1000);
  assert.equal(TIER_LIMITS.professional.maxTeachers, null);
  assert.equal(TIER_LIMITS.enterprise.maxStudents, null);
  assert.equal(decision.effect.clearSubscription, false);
});

test('cancellation does not assign the paid Starter plan and does not describe a student delete', () => {
  const decision = decideStripeSubscription({
    status: 'canceled',
    priceId: 'price_ent_m',
    priceMap: stripePriceMap(PRICE_ENV),
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    deleted: true,
    subscriptionId: 'sub_1',
    storedSubscriptionId: 'sub_1',
  });
  assert.equal(decision.ignore, false);
  if (decision.ignore) return;
  assert.equal(decision.effect.tier, null);
  assert.equal(decision.effect.limits, null);
  assert.equal(decision.effect.status, 'canceled');
  assert.equal(decision.effect.clearSubscription, true);
  assert.equal('deleteStudents' in decision.effect, false);
});

test('an unknown price and a past-due invoice do not move the tier', () => {
  const unknown = decideStripeSubscription({
    status: 'active',
    priceId: 'price_other',
    priceMap: stripePriceMap(PRICE_ENV),
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    deleted: false,
    subscriptionId: 'sub_1',
    storedSubscriptionId: 'sub_1',
  });
  assert.equal(unknown.ignore, true);
  const pastDue = decideStripeSubscription({
    status: 'past_due',
    priceId: 'price_pro_m',
    priceMap: stripePriceMap(PRICE_ENV),
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    deleted: false,
    subscriptionId: 'sub_1',
    storedSubscriptionId: 'sub_1',
  });
  assert.equal(pastDue.ignore, false);
  if (pastDue.ignore) return;
  assert.equal(pastDue.effect.tier, null);
});

test('deleting an older subscription does not downgrade the current one', () => {
  const decision = decideStripeSubscription({
    status: 'canceled',
    priceId: 'price_starter_m',
    priceMap: stripePriceMap(PRICE_ENV),
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    deleted: true,
    subscriptionId: 'sub_old',
    storedSubscriptionId: 'sub_current',
  });
  assert.equal(decision.ignore, true);
});

test('return origins are the server https origin or loopback', () => {
  assert.equal(returnOrigin('https://school.eduscola.net/dashboard'), 'https://school.eduscola.net');
  assert.equal(returnOrigin('http://localhost:5180/dashboard'), 'http://localhost:5180');
  assert.throws(() => returnOrigin('http://evil.example/dashboard'), /invalid return url/);
});

test('the billing write updates caps and does not delete student rows', () => {
  const source = readFileSync(path.join(process.cwd(), 'apps/core/src/control-plane/control-plane.repo.ts'), 'utf8');
  const start = source.indexOf('async applyStripeBilling');
  const body = source.slice(start, source.indexOf('/** Whether `feature` is unlocked', start));
  assert.ok(start > 0 && body.length > 0);
  assert.match(body, /max_students/);
  assert.doesNotMatch(body, /students__student|DELETE FROM/i);
});

test('a signed webhook applies enterprise without removing students, once', async () => {
  const previous = {
    deployment: process.env.EDUSCOLA_DEPLOYMENT,
    key: process.env.STRIPE_SECRET_KEY,
    webhook: process.env.STRIPE_WEBHOOK_SECRET,
    publishable: process.env.STRIPE_PUBLISHABLE_KEY,
    prices: { ...PRICE_ENV },
  };
  process.env.EDUSCOLA_DEPLOYMENT = 'cloud';
  process.env.STRIPE_SECRET_KEY = 'sk_test_123';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  for (const [name, value] of Object.entries(PRICE_ENV)) process.env[name] = value;
  try {
    const state = memoryRepo(school({ subscription_tier: 'starter', max_students: 200, stripe_subscription_id: null }));
    const billing = service(state.repo);
    const event = subscriptionEvent({
      id: 'evt_ent',
      type: 'customer.subscription.updated',
      status: 'active',
      priceId: 'price_ent_m',
      quantity: 5000,
      tenantId: 'school_a',
      subscriptionId: 'sub_ent',
      customerId: 'cus_1',
    });
    const payload = JSON.stringify(event);
    const stripe = new Stripe('sk_test_123');
    const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_test' });
    const rawBase64 = Buffer.from(payload).toString('base64');
    await billing.applyWebhook(rawBase64, signature);
    await billing.applyWebhook(rawBase64, signature);
    const row = state.tenants.get('school_a');
    assert.equal(row?.subscription_tier, 'enterprise');
    assert.equal(row?.max_students, null);
    assert.equal(state.students.count, 1201);
    assert.equal(state.applied.length, 1);
    assert.equal(state.applied[0].limits?.maxStudents, null);
  } finally {
    restore(previous);
  }
});

test('a bad signature does not change the school', async () => {
  const previous = snapshotEnv();
  process.env.EDUSCOLA_DEPLOYMENT = 'cloud';
  process.env.STRIPE_SECRET_KEY = 'sk_test_123';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  try {
    const state = memoryRepo(school());
    const billing = service(state.repo);
    await assert.rejects(
      () => billing.applyWebhook(Buffer.from('{"id":"evt_x"}').toString('base64'), 't=1,v1=dead'),
      /Invalid Stripe signature/,
    );
    assert.equal(state.applied.length, 0);
    assert.equal(state.tenants.get('school_a')?.subscription_tier, 'starter');
  } finally {
    restore(previous);
  }
});

test('a local install does not accept Stripe', async () => {
  const previous = snapshotEnv();
  process.env.EDUSCOLA_DEPLOYMENT = 'local';
  process.env.STRIPE_SECRET_KEY = 'sk_test_123';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  for (const [name, value] of Object.entries(PRICE_ENV)) process.env[name] = value;
  try {
    const state = memoryRepo(school());
    const billing = service(state.repo);
    process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_localkey';
    assert.equal(billing.uiConfigured(), false);
    assert.equal(billing.publishableKey(), null);
    await assert.rejects(
      () => billing.createCheckout('school_a', {
        tier: 'enterprise',
        interval: 'month',
        email: 'admin@school.test',
        returnBase: 'http://localhost:5180',
      }),
      /Stripe billing is not configured/,
    );
  } finally {
    restore(previous);
  }
});

test('cancelling the subscription keeps every student and does not grant Starter', async () => {
  const state = memoryRepo(school({
    subscription_tier: 'enterprise',
    max_students: null,
    max_teachers: null,
    max_classes: null,
  }));
  const billing = service(state.repo);
  await billing.applyEvent(subscriptionEvent({
    id: 'evt_cancel',
    type: 'customer.subscription.deleted',
    status: 'canceled',
    priceId: 'price_ent_m',
    quantity: 1,
    tenantId: 'school_a',
    subscriptionId: 'sub_1',
    customerId: 'cus_1',
    deleted: true,
  }));
  const row = state.tenants.get('school_a');
  assert.equal(row?.subscription_tier, 'enterprise');
  assert.equal(row?.max_students, null);
  assert.equal(row?.max_teachers, null);
  assert.equal(row?.stripe_status, 'canceled');
  assert.equal(row?.stripe_subscription_id, null);
  assert.equal(state.students.count, 1201);
});

test('an older subscription event does not overwrite a newer one', async () => {
  const state = memoryRepo(school({ subscription_tier: 'starter', max_students: 200 }));
  const billing = service(state.repo);
  await billing.applyEvent(subscriptionEvent({
    id: 'evt_new',
    type: 'customer.subscription.updated',
    status: 'active',
    priceId: 'price_ent_m',
    quantity: 4,
    tenantId: 'school_a',
    subscriptionId: 'sub_1',
    customerId: 'cus_1',
    created: 200,
  }));
  await billing.applyEvent(subscriptionEvent({
    id: 'evt_old',
    type: 'customer.subscription.updated',
    status: 'active',
    priceId: 'price_starter_m',
    quantity: 1,
    tenantId: 'school_a',
    subscriptionId: 'sub_1',
    customerId: 'cus_1',
    created: 100,
  }));
  const row = state.tenants.get('school_a');
  assert.equal(row?.subscription_tier, 'enterprise');
  assert.equal(row?.max_students, null);
  assert.equal(state.applied.length, 1);
});

test('cancel at period end keeps the paid plan until the subscription ends', () => {
  const decision = decideStripeSubscription({
    status: 'active',
    priceId: 'price_pro_m',
    priceMap: stripePriceMap(PRICE_ENV),
    currentPeriodEnd: 1_893_456_000,
    cancelAtPeriodEnd: true,
    deleted: false,
    subscriptionId: 'sub_1',
    storedSubscriptionId: 'sub_1',
  });
  assert.equal(decision.ignore, false);
  if (decision.ignore) return;
  assert.equal(decision.effect.tier, 'professional');
  assert.equal(decision.effect.limits?.maxStudents, 1000);
  assert.equal(decision.effect.limits?.maxTeachers, null);
  assert.equal(decision.effect.cancelAtPeriodEnd, true);
  assert.equal(decision.effect.clearSubscription, false);
});

test('a customer that belongs to another school is not moved', async () => {
  const state = memoryRepo(school());
  state.tenants.set('school_b', school({ id: 'school_b', stripe_customer_id: 'cus_b', stripe_subscription_id: 'sub_b' }));
  const billing = service(state.repo);
  await billing.applyEvent(subscriptionEvent({
    id: 'evt_mismatch',
    type: 'customer.subscription.updated',
    status: 'active',
    priceId: 'price_ent_m',
    quantity: 1,
    tenantId: 'school_a',
    subscriptionId: 'sub_b',
    customerId: 'cus_b',
  }));
  assert.equal(state.tenants.get('school_a')?.subscription_tier, 'starter');
  assert.equal(state.tenants.get('school_b')?.subscription_tier, 'starter');
  assert.equal(state.applied.length, 0);
});

function snapshotEnv() {
  return {
    deployment: process.env.EDUSCOLA_DEPLOYMENT,
    key: process.env.STRIPE_SECRET_KEY,
    webhook: process.env.STRIPE_WEBHOOK_SECRET,
    publishable: process.env.STRIPE_PUBLISHABLE_KEY,
    prices: Object.fromEntries(Object.keys(PRICE_ENV).map((name) => [name, process.env[name]])),
  };
}

function restore(previous: ReturnType<typeof snapshotEnv>): void {
  assign('EDUSCOLA_DEPLOYMENT', previous.deployment);
  assign('STRIPE_SECRET_KEY', previous.key);
  assign('STRIPE_WEBHOOK_SECRET', previous.webhook);
  assign('STRIPE_PUBLISHABLE_KEY', previous.publishable);
  for (const [name, value] of Object.entries(previous.prices)) assign(name, value);
}

function assign(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

const DAY = 86_400_000;

test('grace days default to 30 and reject invalid values', () => {
  assert.equal(billingGraceDays({}), 30);
  assert.equal(billingGraceDays({ BILLING_GRACE_DAYS: '14' }), 14);
  assert.equal(billingGraceDays({ BILLING_GRACE_DAYS: '0' }), 0);
  assert.equal(billingGraceDays({ BILLING_GRACE_DAYS: '-1' }), 30);
  assert.equal(billingGraceDays({ BILLING_GRACE_DAYS: 'nope' }), 30);
});

test('paid access lasts through the period and the grace window, then restricts without dropping data', () => {
  const now = Date.parse('2026-06-15T00:00:00.000Z');
  const periodEnd = new Date(now + 5 * DAY).toISOString();
  assert.equal(billingAccess({ linked: false, status: 'canceled', expiresAt: '2020-01-01T00:00:00.000Z', nowMs: now, graceDays: 30 }), 'legacy');
  assert.equal(billingAccess({ linked: true, status: 'canceled', expiresAt: periodEnd, nowMs: now, graceDays: 30 }), 'full');
  assert.equal(billingAccess({ linked: true, status: 'past_due', expiresAt: periodEnd, nowMs: now, graceDays: 30 }), 'full');
  const duringGrace = new Date(now - 10 * DAY).toISOString();
  assert.equal(billingAccess({ linked: true, status: 'canceled', expiresAt: duringGrace, nowMs: now, graceDays: 30 }), 'grace');
  assert.equal(billingAccess({ linked: true, status: 'past_due', expiresAt: null, nowMs: now, graceDays: 30 }), 'grace');
  const afterGrace = new Date(now - 40 * DAY).toISOString();
  assert.equal(billingAccess({ linked: true, status: 'canceled', expiresAt: afterGrace, nowMs: now, graceDays: 30 }), 'restricted');
  assert.equal(billingAccess({ linked: true, status: 'active', expiresAt: afterGrace, nowMs: now, graceDays: 30 }), 'full');
  const restricted = featuresForAccess('enterprise', 'restricted');
  assert.ok(restricted.includes('students'));
  assert.ok(restricted.includes('teachers'));
  assert.equal(restricted.includes('grades'), false);
  assert.equal(restricted.includes('ai'), false);
  assert.equal(restricted.includes('student-payments'), false);
  assert.ok(featuresForAccess('enterprise', 'legacy').includes('grades'));
  assert.ok(featuresForAccess('professional', 'grace').includes('grades'));
});

test('a second subscription completed at the same time is cancelled and academic data stays', async () => {
  const previous = snapshotEnv();
  process.env.EDUSCOLA_DEPLOYMENT = 'cloud';
  process.env.STRIPE_SECRET_KEY = 'sk_test_123';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  for (const [name, value] of Object.entries(PRICE_ENV)) process.env[name] = value;
  const cancelled: string[] = [];
  const original = stripeClients.create;
  stripeClients.create = ((key: string) => {
    const real = original(key);
    return Object.assign(real, {
      subscriptions: { cancel: async (id: string) => { cancelled.push(id); return { id }; } },
    });
  }) as typeof stripeClients.create;
  try {
    const state = memoryRepo(school({
      subscription_tier: 'professional',
      max_students: 1000,
      stripe_subscription_id: null,
      stripe_status: null,
    }));
    const billing = service(state.repo);
    const eventFor = (id: string, subscriptionId: string) => subscriptionEvent({
      id,
      type: 'customer.subscription.updated',
      status: 'active',
      priceId: 'price_pro_m',
      quantity: 1,
      tenantId: 'school_a',
      subscriptionId,
      customerId: 'cus_1',
      created: 300,
    });
    await Promise.all([
      billing.applyEvent(eventFor('evt_a', 'sub_a')),
      billing.applyEvent(eventFor('evt_b', 'sub_b')),
    ]);
    const row = state.tenants.get('school_a');
    assert.ok(row?.stripe_subscription_id === 'sub_a' || row?.stripe_subscription_id === 'sub_b');
    assert.equal(cancelled.length, 1);
    assert.notEqual(cancelled[0], row?.stripe_subscription_id);
    assert.equal(row?.subscription_tier, 'professional');
    assert.equal(row?.max_students, 1000);
    assert.equal(state.students.count, 1201);
    assert.equal(state.applied.length, 1);
  } finally {
    stripeClients.create = original;
    restore(previous);
  }
});

test('an open checkout is reused and a live subscription blocks another one', async () => {
  const previous = snapshotEnv();
  process.env.EDUSCOLA_DEPLOYMENT = 'cloud';
  process.env.STRIPE_SECRET_KEY = 'sk_test_123';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  for (const [name, value] of Object.entries(PRICE_ENV)) process.env[name] = value;
  const original = stripeClients.create;
  const sessions: Array<{ id: string; url: string; status: string; mode: string; customer: string; metadata: Record<string, string> }> = [];
  let creates = 0;
  let releaseHold = () => {};
  const hold = new Promise<void>((resolve) => { releaseHold = resolve; });
  let markStarted = () => {};
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  stripeClients.create = (() => ({
    checkout: {
      sessions: {
        list: async () => ({ data: sessions.filter((session) => session.status === 'open') }),
        expire: async (id: string) => {
          const session = sessions.find((item) => item.id === id);
          if (session) session.status = 'expired';
          return { id };
        },
        create: async (params: { customer: string; metadata: Record<string, string> }) => {
          creates += 1;
          if (creates === 1) {
            markStarted();
            await hold;
          }
          const session = {
            id: `cs_${creates}`,
            url: `https://checkout.stripe.test/${creates}`,
            status: 'open',
            mode: 'subscription',
            customer: params.customer,
            metadata: params.metadata,
          };
          sessions.push(session);
          return session;
        },
      },
    },
    customers: { create: async () => ({ id: 'cus_new' }) },
    subscriptions: { cancel: async (id: string) => ({ id }) },
  })) as unknown as typeof stripeClients.create;
  try {
    const state = memoryRepo(school());
    const billing = service(state.repo);
    await assert.rejects(
      () => billing.createCheckout('school_a', {
        tier: 'professional',
        interval: 'month',
        email: 'admin@school.test',
        returnBase: 'http://127.0.0.1:5180',
      }),
      /already active/,
    );
    state.tenants.get('school_a')!.stripe_subscription_id = null;
    state.tenants.get('school_a')!.stripe_status = null;
    const first = billing.createCheckout('school_a', {
      tier: 'professional',
      interval: 'month',
      email: 'admin@school.test',
      returnBase: 'http://127.0.0.1:5180',
    });
    const second = billing.createCheckout('school_a', {
      tier: 'professional',
      interval: 'month',
      email: 'admin@school.test',
      returnBase: 'http://127.0.0.1:5180',
    });
    await started;
    releaseHold();
    const [a, b] = await Promise.all([first, second]);
    assert.equal(a.url, b.url);
    assert.equal(creates, 1);
    assert.equal(state.students.count, 1201);
  } finally {
    stripeClients.create = original;
    restore(previous);
  }
});

test('a failed payment marks past due and a later active renewal restores the paid status', async () => {
  const previous = snapshotEnv();
  process.env.EDUSCOLA_DEPLOYMENT = 'cloud';
  process.env.STRIPE_SECRET_KEY = 'sk_test_123';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  for (const [name, value] of Object.entries(PRICE_ENV)) process.env[name] = value;
  try {
    const state = memoryRepo(school({
      subscription_tier: 'professional',
      max_students: 1000,
      stripe_status: 'active',
      subscription_expires_at: '2026-07-01T00:00:00.000Z',
    }));
    const billing = service(state.repo);
    await billing.applyEvent({
      id: 'evt_fail',
      object: 'event',
      created: 400,
      type: 'invoice.payment_failed',
      data: { object: { id: 'in_1', object: 'invoice', customer: 'cus_1' } },
    } as unknown as Stripe.Event);
    assert.equal(state.tenants.get('school_a')?.stripe_status, 'past_due');
    assert.equal(state.tenants.get('school_a')?.subscription_tier, 'professional');
    assert.equal(state.students.count, 1201);
    await billing.applyEvent(subscriptionEvent({
      id: 'evt_renew',
      type: 'customer.subscription.updated',
      status: 'active',
      priceId: 'price_pro_m',
      quantity: 1,
      tenantId: 'school_a',
      subscriptionId: 'sub_1',
      customerId: 'cus_1',
      created: 500,
    }));
    const row = state.tenants.get('school_a');
    assert.equal(row?.stripe_status, 'active');
    assert.equal(row?.subscription_tier, 'professional');
    assert.equal(row?.max_students, 1000);
    assert.equal(billingAccess({
      linked: true,
      status: row?.stripe_status ?? null,
      expiresAt: row?.subscription_expires_at ?? null,
      nowMs: Date.parse('2026-06-15T00:00:00.000Z'),
      graceDays: 30,
    }), 'full');
  } finally {
    restore(previous);
  }
});
