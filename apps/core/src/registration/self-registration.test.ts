import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  SelfRegistrationSchema,
  registrationSiteUrl,
  tenantCodeReserved,
  tenantWorkspaceUrl,
} from '@eduscola/contracts';
import type Stripe from 'stripe';
import { StripeBillingService } from '../billing/stripe-billing.service';
import { MailService } from '../mail/mail.service';
import { SelfRegistrationService } from './self-registration.service';

const VALID = {
  tenantName: 'Lycée Exemple',
  orgType: 'school',
  country: 'fr',
  contactEmail: 'Contact@Example.org',
  language: 'fr',
  tenantCode: 'lycee-exemple',
  adminFullName: 'Ada Admin',
  adminEmail: 'Ada@Example.org',
  password: 'Correct-Horse-1',
  tier: 'professional',
  interval: 'year',
  acceptTerms: true,
  acceptPrivacy: true,
};

test('the wizard payload is normalised and carries no price', () => {
  const parsed = SelfRegistrationSchema.parse({ ...VALID, amount: 1, priceId: 'price_x', quantity: 50 });
  assert.equal(parsed.tenantCode, 'lycee_exemple');
  assert.equal(parsed.country, 'FR');
  assert.equal(parsed.adminEmail, 'ada@example.org');
  assert.ok(!('amount' in parsed) && !('priceId' in parsed) && !('quantity' in parsed));
});

test('consent, plan and code are required and checked', () => {
  assert.equal(SelfRegistrationSchema.safeParse({ ...VALID, acceptTerms: false }).success, false);
  assert.equal(SelfRegistrationSchema.safeParse({ ...VALID, acceptPrivacy: undefined }).success, false);
  assert.equal(SelfRegistrationSchema.safeParse({ ...VALID, tier: 'platinum' }).success, false);
  assert.equal(SelfRegistrationSchema.safeParse({ ...VALID, interval: 'week' }).success, false);
  assert.equal(SelfRegistrationSchema.safeParse({ ...VALID, tenantCode: 'admin' }).success, false);
  assert.equal(SelfRegistrationSchema.safeParse({ ...VALID, tenantCode: 'ab' }).success, false);
  assert.equal(SelfRegistrationSchema.safeParse({ ...VALID, tenantCode: 'école' }).success, false);
  assert.ok(tenantCodeReserved('www') && tenantCodeReserved('api') && !tenantCodeReserved('lycee_exemple'));
});

test('workspace and site urls come from configuration only', () => {
  const env = { PUBLIC_DOMAIN: 'eduscola.net', TENANT_SUBDOMAINS: 'true' };
  assert.equal(tenantWorkspaceUrl(env, 'lycee_exemple'), 'https://lycee-exemple.eduscola.net');
  assert.equal(tenantWorkspaceUrl({ PUBLIC_DOMAIN: 'eduscola.net' }, 'lycee_exemple'), 'https://eduscola.net');
  assert.equal(registrationSiteUrl(env), 'https://eduscola.net');
  assert.equal(registrationSiteUrl({}), 'http://localhost:5180');
});

function service() {
  const calls: string[] = [];
  const repo = {
    async get() {
      calls.push('get');
      return null;
    },
    async checkoutEnded() {
      calls.push('ended');
      return true;
    },
  };
  const stripe = { handleRegistrationEvents() {} } as unknown as StripeBillingService;
  const logger = { forComponent: () => ({ info() {}, warn() {}, error() {} }) };
  const svc = new SelfRegistrationService(repo as never, {} as never, {} as never, stripe, {} as never, {} as never, logger as never);
  return { svc, calls };
}

const evt = (type: string, object: Record<string, unknown>) => ({ id: 'evt_1', type, data: { object } }) as unknown as Stripe.Event;

test('events of an existing school are left to the billing service', async () => {
  const { svc, calls } = service();
  assert.equal(await svc.handleStripeEvent(evt('checkout.session.completed', { metadata: { tenantId: 'acme' } })), false);
  assert.equal(await svc.handleStripeEvent(evt('customer.subscription.updated', { metadata: { registrationId: 'r' } })), false);
  assert.equal(await svc.handleStripeEvent(evt('checkout.session.completed', { metadata: { registrationId: 'r' } })), false);
  assert.deepEqual(calls, []);
});

test('registration checkout events are consumed', async () => {
  const { svc, calls } = service();
  const meta = { purpose: 'registration', registrationId: '00000000-0000-4000-8000-000000000001' };
  assert.equal(await svc.handleStripeEvent(evt('checkout.session.expired', { id: 'cs_1', metadata: meta })), true);
  assert.equal(await svc.handleStripeEvent(evt('checkout.session.completed', { id: 'cs_1', metadata: meta })), true);
  assert.deepEqual(calls, ['ended', 'get']);
});

test('the billing service hands registration events over before its own handling', async () => {
  const seen: string[] = [];
  const repo = {
    async claimStripeEvent() {
      return 'new';
    },
    async finishStripeEvent() {
      seen.push('finish');
    },
    async releaseStripeEvent() {},
    async getTenant() {
      seen.push('tenant');
      return null;
    },
  };
  const logger = { forComponent: () => ({ info() {}, warn() {}, error() {} }) };
  const billing = new StripeBillingService(repo as never, logger as never);
  billing.handleRegistrationEvents(async (e) => {
    seen.push(`hook:${e.type}`);
    return (e.data.object as { metadata?: { purpose?: string } }).metadata?.purpose === 'registration';
  });
  await billing.applyEvent(evt('checkout.session.completed', { mode: 'subscription', customer: 'cus_1', metadata: { purpose: 'registration' } }));
  assert.deepEqual(seen, ['hook:checkout.session.completed', 'finish']);
  seen.length = 0;
  await billing.applyEvent(evt('checkout.session.completed', { mode: 'subscription', customer: 'cus_1', metadata: { tenantId: 'acme' } }));
  assert.deepEqual(seen, ['hook:checkout.session.completed', 'tenant', 'finish']);
});

test('an address with an account in another school can register a new one', async () => {
  // One account per school: an existing address elsewhere is not a reason to refuse.
  process.env.STRIPE_PRICE_PROFESSIONAL_ANNUAL ??= 'price_test';
  let inserted: { admin_email: string } | null = null;
  const repo = {
    async countOpenForEmail() { return 0; },
    async insert(row: { admin_email: string }) { inserted = row; return 'ok'; },
    async get() { return null; },
  };
  const control = {
    async listAccountsByEmail() { return [{ id: 'u1', tenant_id: 'acme' }]; },
    async getTenant() { return null; },
  };
  const stripe = { handleRegistrationEvents() {}, uiConfigured: () => true } as unknown as StripeBillingService;
  const logger = { forComponent: () => ({ info() {}, warn() {}, error() {} }) };
  const svc = new SelfRegistrationService(repo as never, control as never, {} as never, stripe, {} as never, {} as never, logger as never);
  const created = await svc.create({
    tenantName: 'Second School', orgType: 'school', country: 'TN', contactEmail: 'owner@example.org', language: 'fr',
    tenantCode: 'second_school', adminFullName: 'Ada Admin', adminEmail: 'Owner@Example.org', passwordHash: 'hash',
    tier: 'professional', interval: 'year',
  });
  assert.equal(created.status, 'pending_email');
  assert.equal((inserted as { admin_email: string } | null)?.admin_email, 'owner@example.org');
});

test('MAIL_ONLY_TO holds back every other recipient', async () => {
  const before = { ...process.env };
  Object.assign(process.env, { MAIL_ENABLED: 'true', MAIL_ONLY_TO: 'Owner@Example.org', MAIL_HOST: '127.0.0.1', MAIL_PORT: '1', BREVO_API_KEY: '' });
  try {
    const lines: string[] = [];
    const logger = { forComponent: () => ({ info: (m: string) => lines.push(m), warn: (m: string) => lines.push(m), error() {} }) };
    const mail = new MailService(logger as never);
    const held = () => lines.filter((l) => l.includes('MAIL_ONLY_TO')).length;
    assert.equal(await mail.send({ to: 'someone@else.org', subject: 's', text: 't' }), false);
    assert.equal(held(), 1);
    // The listed address reaches the transport (which fails here: nothing listens on port 1).
    await mail.send({ to: 'owner@example.org', subject: 's', text: 't' });
    assert.equal(held(), 1);
    assert.ok(lines.includes('mail send failed'));
  } finally {
    process.env = before;
  }
});
