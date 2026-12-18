import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  TIER_LIMITS,
  checkoutLineItem,
  decideStripeSubscription,
  stripePriceId,
  stripePriceMap,
  type BillingEffect,
} from '@eduscola/contracts';
import Stripe from 'stripe';
import { returnOrigin, StripeBillingService } from './stripe-billing.service';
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
    async applyStripeBilling(tenantId: string, effect: BillingEffect) {
      const row = tenants.get(tenantId);
      if (!row) throw new Error('school not found');
      applied.push(effect);
      if (effect.tier) {
        const limits = TIER_LIMITS[effect.tier];
        row.subscription_tier = effect.tier;
        row.max_students = limits.maxStudents;
        row.max_teachers = limits.maxTeachers;
        row.max_classes = limits.maxClasses;
      }
      row.stripe_status = effect.status;
      if (effect.clearSubscription) row.stripe_subscription_id = null;
    },
  };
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
}): Stripe.Event {
  return {
    id: input.id,
    object: 'event',
    type: input.type,
    data: {
      object: {
        id: input.subscriptionId,
        object: 'subscription',
        customer: input.customerId,
        status: input.deleted ? 'canceled' : input.status,
        metadata: { tenantId: input.tenantId },
        cancel_at_period_end: false,
        current_period_end: 1_893_456_000,
        items: {
          object: 'list',
          data: [{ id: 'si_1', price: { id: input.priceId }, quantity: input.quantity }],
        },
      },
    },
  } as unknown as Stripe.Event;
}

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
  assert.equal(TIER_LIMITS.enterprise.maxStudents, null);
  assert.equal(decision.effect.clearSubscription, false);
});

test('cancellation applies the starter cap and does not describe a student delete', () => {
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
  assert.equal(decision.effect.tier, 'starter');
  assert.equal(decision.effect.limits?.maxStudents, 200);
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
    assert.equal(billing.uiConfigured(), false);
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

test('cancelling the subscription keeps every student and sets the starter cap', async () => {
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
  assert.equal(row?.subscription_tier, 'starter');
  assert.equal(row?.max_students, 200);
  assert.equal(state.students.count, 1201);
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
    prices: Object.fromEntries(Object.keys(PRICE_ENV).map((name) => [name, process.env[name]])),
  };
}

function restore(previous: ReturnType<typeof snapshotEnv>): void {
  assign('EDUSCOLA_DEPLOYMENT', previous.deployment);
  assign('STRIPE_SECRET_KEY', previous.key);
  assign('STRIPE_WEBHOOK_SECRET', previous.webhook);
  for (const [name, value] of Object.entries(previous.prices)) assign(name, value);
}

function assign(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
