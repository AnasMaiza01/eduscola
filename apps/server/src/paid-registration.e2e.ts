import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  PluginRuntime,
  Database,
  MailService,
  SelfRegistrationService,
  stripeClients,
} from '@eduscola/core';
import { TIER_LIMITS, type BillingInterval, type SubscriptionTier } from '@eduscola/contracts';
import students from '@eduscola/plugin-students';
import Stripe from 'stripe';
import * as jwt from 'jsonwebtoken';
import { v4 as uuid } from 'uuid';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { applyBodyLimits } from '../../gateway/src/body-limits';

/* eslint-disable no-console */
/**
 * Paid self-service registration, end to end, on a real database.
 *
 * The HTTP API, core, Postgres and provisioning are real. Stripe is a recorded
 * in-memory double (no network), and every webhook is signed and verified by
 * the official Stripe library with a test secret. Covers each plan monthly and
 * annual through to a working sign-in, declined/abandoned/async-failed
 * Checkout, duplicate and concurrent webhooks, concurrent registrations, a
 * provisioning failure with its retry (no second payment), a code taken by
 * another school (flagged, school untouched), tenant isolation, and that
 * existing schools are not changed.
 */

// Stripe test settings for this process only (set before loadDotenv, which never overrides).
const WEBHOOK_SECRET = 'whsec_e2e_paid_registration';
Object.assign(process.env, {
  EDUSCOLA_DEPLOYMENT: 'cloud',
  STRIPE_SECRET_KEY: 'sk_test_e2e_double',
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  STRIPE_PUBLISHABLE_KEY: 'pk_test_e2edouble',
  STRIPE_PRICE_STARTER_MONTHLY: 'price_e2e_starter_m',
  STRIPE_PRICE_STARTER_ANNUAL: 'price_e2e_starter_y',
  STRIPE_PRICE_PROFESSIONAL_MONTHLY: 'price_e2e_pro_m',
  STRIPE_PRICE_PROFESSIONAL_ANNUAL: 'price_e2e_pro_y',
  STRIPE_PRICE_ENTERPRISE_MONTHLY: 'price_e2e_ent_m',
  STRIPE_PRICE_ENTERPRISE_ANNUAL: 'price_e2e_ent_y',
  REGISTRATION_SWEEP_MS: '0',
  REGISTRATIONS_PER_IP: '100',
  REGISTRATION_RESEND_PER_IP: '100',
  EMAIL_VERIFICATION_ENFORCED: 'false',
  ADMIN_EMAIL_VERIFICATION_ENFORCED: 'false',
  MFA_ENFORCED: 'false',
  RATE_LIMIT: 'false',
  TENANT_SUBDOMAINS: 'true',
  PUBLIC_DOMAIN: 'eduscola.net',
  PUBLIC_APP_URL: '',
});
delete process.env.FREE_REGISTRATION;

const PRICES: Record<string, { tier: SubscriptionTier; interval: BillingInterval; amount: number }> = {
  price_e2e_starter_m: { tier: 'starter', interval: 'month', amount: 4999 },
  price_e2e_starter_y: { tier: 'starter', interval: 'year', amount: 49990 },
  price_e2e_pro_m: { tier: 'professional', interval: 'month', amount: 14999 },
  price_e2e_pro_y: { tier: 'professional', interval: 'year', amount: 149990 },
  price_e2e_ent_m: { tier: 'enterprise', interval: 'month', amount: 24999 },
  price_e2e_ent_y: { tier: 'enterprise', interval: 'year', amount: 249990 },
};

// ── Stripe double ─────────────────────────────────────────────────────────────
type Obj = Record<string, any>;
const store = {
  customers: new Map<string, Obj>(),
  sessions: new Map<string, Obj>(),
  subs: new Map<string, Obj>(),
  idem: new Map<string, Obj>(),
  canceled: [] as string[],
  sessionsCreated: 0,
  subRetrieves: new Map<string, number>(),
  failSubRetrieveOnCall: new Map<string, number>(),
};
let seq = 0;
const next = (p: string) => `${p}_e2e_${Date.now().toString(36)}_${++seq}`;
const realStripe = new Stripe('sk_test_e2e_double');
const fake = {
  webhooks: realStripe.webhooks,
  prices: {
    async retrieve(id: string) {
      const p = PRICES[id];
      if (!p) throw new Error('No such price');
      return { id, active: true, unit_amount: p.amount, currency: 'eur', recurring: { interval: p.interval, interval_count: 1 } };
    },
  },
  customers: {
    async create(params: Obj, opts?: { idempotencyKey?: string }) {
      if (opts?.idempotencyKey && store.idem.has(opts.idempotencyKey)) return store.idem.get(opts.idempotencyKey);
      const c = { id: next('cus'), ...params };
      store.customers.set(c.id, c);
      if (opts?.idempotencyKey) store.idem.set(opts.idempotencyKey, c);
      return c;
    },
    async update(id: string, params: Obj) {
      const c = store.customers.get(id) ?? { id };
      Object.assign(c, params);
      store.customers.set(id, c);
      return c;
    },
  },
  checkout: {
    sessions: {
      async create(params: Obj) {
        store.sessionsCreated += 1;
        const s = {
          id: next('cs'),
          object: 'checkout.session',
          url: `https://checkout.stripe.test/${seq}`,
          status: 'open',
          payment_status: 'unpaid',
          subscription: null,
          ...params,
        };
        store.sessions.set(s.id, s);
        return s;
      },
      async retrieve(id: string) {
        const s = store.sessions.get(id);
        if (!s) throw new Error('No such checkout session');
        return { ...s };
      },
      async expire(id: string) {
        const s = store.sessions.get(id);
        if (s && s.status === 'open') s.status = 'expired';
        return s;
      },
      async list() {
        return { data: [] };
      },
    },
  },
  subscriptions: {
    async retrieve(id: string) {
      const n = (store.subRetrieves.get(id) ?? 0) + 1;
      store.subRetrieves.set(id, n);
      if (store.failSubRetrieveOnCall.get(id) === n) throw new Error('Stripe is unreachable (simulated)');
      const s = store.subs.get(id);
      if (!s) throw new Error('No such subscription');
      return JSON.parse(JSON.stringify(s));
    },
    async update(id: string, params: Obj) {
      const s = store.subs.get(id);
      if (s && params.metadata) s.metadata = { ...s.metadata, ...params.metadata };
      return s;
    },
    async cancel(id: string) {
      const s = store.subs.get(id);
      if (s) s.status = 'canceled';
      store.canceled.push(id);
      return s;
    },
  },
};
stripeClients.create = () => fake as unknown as Stripe;

/** Complete a session the way Stripe does: a subscription on the session's price. */
function completeSession(sessionId: string, opts: { paid?: boolean; subStatus?: string } = {}): Obj {
  const s = store.sessions.get(sessionId)!;
  const priceId = s.line_items[0].price;
  const sub = {
    id: next('sub'),
    object: 'subscription',
    customer: s.customer,
    status: opts.subStatus ?? (opts.paid === false ? 'incomplete' : 'active'),
    cancel_at_period_end: false,
    metadata: { ...(s.subscription_data?.metadata ?? {}) },
    items: { data: [{ price: { id: priceId }, current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 }] },
  };
  store.subs.set(sub.id, sub);
  s.status = 'complete';
  s.payment_status = opts.paid === false ? 'unpaid' : 'paid';
  s.subscription = sub.id;
  return s;
}

function event(type: string, object: Obj): Obj {
  return { id: next('evt'), object: 'event', type, created: Math.floor(Date.now() / 1000), data: { object: { ...object } } };
}

@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean, detail?: unknown) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}${!ok && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 300)}` : ''}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}

const RUN = Date.now().toString(36).slice(-5);
const code = (s: string) => `prg_${s}_${RUN}`;
const PASSWORD = 'Registration-Pass-2026';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the paid-registration e2e');

  // Same body parsing as dev.ts/main.ts: the webhook route needs the raw bytes for its signature.
  const app = await NestFactory.create(TestBackendModule, { logger: false, bodyParser: false });
  applyBodyLimits(app);
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);
  const mail = app.get(MailService);
  const service = app.get(SelfRegistrationService);

  await migrations.runControlPlane();
  await runtime.register(students);
  if (!(await repo.getTenant('acme'))) await provisioning.provisionTenant('acme', 'Acme Institute');
  const acmeBefore = await repo.getTenant('acme');

  const createdCodes: string[] = [];
  const PORT = Number(process.env.E2E_PAID_REGISTRATION_PORT ?? 4117);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(`${B}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
  };
  const deliver = async (evt: Obj) => {
    const payload = JSON.stringify(evt);
    const header = realStripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
    const r = await fetch(`${B}/billing/stripe/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': header },
      body: payload,
    });
    return r.status;
  };
  const lastToken = (to: string): string | null => {
    const m = [...mail.sentLog].reverse().find((x) => x.to === to && /register\/verify\?token=/.test(x.text));
    return m ? decodeURIComponent(/token=([a-f0-9]+)/.exec(m.text)?.[1] ?? '') : null;
  };
  const payload = (c: string, email: string, tier: SubscriptionTier, interval: BillingInterval, extra: Obj = {}) => ({
    tenantName: `Paid School ${c}`,
    orgType: 'school',
    country: 'FR',
    contactEmail: `contact+${c}@school.test`,
    language: 'fr',
    tenantCode: c,
    adminFullName: 'Ada Admin',
    adminEmail: email,
    password: PASSWORD,
    tier,
    interval,
    acceptTerms: true,
    acceptPrivacy: true,
    ...extra,
  });
  const regRow = async (id: string) =>
    (await db.controlQuery<Obj>(`SELECT * FROM registrations WHERE id = $1`, [id]))[0];

  /** create → verify → checkout. Returns ids, the access token and the open session id. */
  async function startPaid(c: string, tier: SubscriptionTier, interval: BillingInterval) {
    createdCodes.push(c);
    const email = `admin+${c}@school.test`;
    const created = await send('POST', '/registrations', payload(c, email, tier, interval));
    const token = lastToken(email);
    const verified = token ? await send('POST', '/registrations/verify-email', { token }) : { status: 0, body: {} };
    const access = verified.body.accessToken as string;
    const id = created.body.id as string;
    const checkout = await send('POST', `/registrations/${id}/checkout`, {}, { 'X-Registration-Token': access });
    const row = await regRow(id);
    return { email, id, access, created, verified, checkout, sessionId: row?.stripe_checkout_session_id as string };
  }

  try {
    // ==========================================================================
    banner('1. Plans come from Stripe prices; free door closed');
    const plans = await send('GET', '/registrations/plans');
    check('plans endpoint is open with six sellable prices', plans.status === 200 && plans.body.open === true && plans.body.plans.filter((p: Obj) => p.available).length === 6, plans.body);
    const proYear = plans.body.plans?.find((p: Obj) => p.tier === 'professional' && p.interval === 'year');
    check('amounts are read from Stripe (Professional annual 1,499.90 EUR)', proYear?.amount === 149990 && proYear?.currency === 'eur');
    check('Entreprise shows unlimited students', plans.body.plans?.find((p: Obj) => p.tier === 'enterprise')?.maxStudents === null);
    const free = await send('POST', '/auth/register', { email: `free-${RUN}@school.test`, password: PASSWORD, tenantName: 'Free', tenantCode: `free_${RUN}` });
    check('free POST /auth/register is closed by default (403)', free.status === 403);

    // ==========================================================================
    banner('2. Validation and ownership');
    const bad = await send('POST', '/registrations', { ...payload(code('bad'), `x+${RUN}@school.test`, 'starter', 'month'), acceptTerms: false });
    check('missing consent → 400', bad.status === 400);
    const reserved = await send('POST', '/registrations', payload('admin', `r+${RUN}@school.test`, 'starter', 'month'));
    check('reserved code → 400', reserved.status === 400);
    const taken = await send('POST', '/registrations', payload('acme', `t+${RUN}@school.test`, 'starter', 'month'));
    check("an existing school's code → 409", taken.status === 409);
    const fromSchool = await send('POST', '/registrations', payload(code('sub'), `s+${RUN}@school.test`, 'starter', 'month'), { 'X-Tenant-Code': 'acme' });
    check('registration from a school sign-in page → 403', fromSchool.status === 403);
    const avail = await send('GET', `/registrations/code-availability?code=acme`);
    check('code availability: taken code is not available', avail.status === 200 && avail.body.available === false);
    const weak = await send('POST', '/registrations', { ...payload(code('weak'), `w+${RUN}@school.test`, 'starter', 'month'), password: 'short' });
    check('weak password → 400', weak.status === 400);

    // ==========================================================================
    banner('3. Each plan, monthly and annual, from the wizard to a sign-in');
    const combos: Array<[SubscriptionTier, BillingInterval]> = [
      ['starter', 'month'], ['starter', 'year'], ['professional', 'month'], ['professional', 'year'], ['enterprise', 'month'], ['enterprise', 'year'],
    ];
    const done: Array<{ c: string; email: string; id: string; access: string }> = [];
    for (const [tier, interval] of combos) {
      const c = code(`${tier.slice(0, 3)}${interval[0]}`);
      const r = await startPaid(c, tier, interval);
      const tag = `${tier}/${interval}`;
      check(`${tag}: registration created pending email`, r.created.status === 201 && r.created.body.status === 'pending_email', r.created.body);
      check(`${tag}: email link verifies and returns an access token`, r.verified.body.result === 'verified' && /^[a-f0-9]{64}$/.test(r.verified.body.accessToken ?? ''));
      check(`${tag}: checkout returns a Stripe url`, r.checkout.status === 200 && /^https:\/\/checkout\.stripe\.test\//.test(r.checkout.body.url ?? ''), r.checkout.body);
      const s = store.sessions.get(r.sessionId)!;
      const expected = Object.entries(PRICES).find(([, p]) => p.tier === tier && p.interval === interval)![0];
      check(`${tag}: subscription mode, quantity 1, server price`, s.mode === 'subscription' && s.line_items[0].quantity === 1 && s.line_items[0].price === expected);
      const pending = await send('GET', `/registrations/${r.id}`, undefined, { 'X-Registration-Token': r.access });
      check(`${tag}: no workspace before payment`, pending.body.registration?.status === 'checkout_open' && pending.body.registration?.workspaceUrl === null);
      check(`${tag}: no school before payment`, (await repo.getTenant(c)) === null);
      const status = await deliver(event('checkout.session.completed', completeSession(r.sessionId)));
      await service.settle();
      const after = await send('GET', `/registrations/${r.id}`, undefined, { 'X-Registration-Token': r.access });
      const t = await repo.getTenant(c);
      check(`${tag}: webhook accepted`, status === 200 || status === 201);
      check(`${tag}: registration completed with workspace url`, after.body.registration?.status === 'completed' && after.body.registration?.workspaceUrl === `https://${c.replace(/_/g, '-')}.eduscola.net`, after.body);
      check(`${tag}: school on the paid tier with its caps`, t?.subscription_tier === tier && t?.max_students === TIER_LIMITS[tier].maxStudents && t?.max_teachers === null && t?.max_classes === null, t);
      check(`${tag}: Stripe customer and subscription linked`, Boolean(t?.stripe_customer_id) && t?.stripe_subscription_id === s.subscription && t?.stripe_status === 'active' && t?.stripe_interval === interval);
      const login = await send('POST', '/auth/login', { email: r.email, password: PASSWORD, tenantCode: c });
      check(`${tag}: administrator signs in`, login.status === 200 || login.status === 201, login.body);
      check(`${tag}: as Admin of that school`, login.body.user?.role === 'Admin' && login.body.user?.tenantId === c);
      const welcome = [...mail.sentLog].reverse().find((m) => m.to === r.email && /espace EduScola est prêt/.test(m.subject));
      check(`${tag}: onboarding email sent without the password`, Boolean(welcome) && welcome!.text.includes(c) && !welcome!.text.includes(PASSWORD));
      done.push({ c, email: r.email, id: r.id, access: r.access });
    }
    const one = done[0];

    // ==========================================================================
    banner('4. Duplicate and concurrent webhooks, payment never asked twice');
    const row1 = await regRow(one.id);
    const sess1 = store.sessions.get(row1.stripe_checkout_session_id)!;
    const dupEvent = event('checkout.session.completed', sess1);
    await deliver(dupEvent);
    await deliver(dupEvent);
    await Promise.all([deliver(event('checkout.session.completed', sess1)), deliver(event('checkout.session.async_payment_succeeded', sess1))]);
    await service.settle();
    const row1b = await regRow(one.id);
    check('repeated deliveries provision once (attempts = 1)', row1b.attempts === 1 && row1b.status === 'completed');
    const again = await send('POST', `/registrations/${one.id}/checkout`, {}, { 'X-Registration-Token': one.access });
    check('checkout after payment → 409', again.status === 409);
    const tenantsWithCode = await db.controlQuery<Obj>(`SELECT count(*)::int AS n FROM tenants WHERE id = $1`, [one.c]);
    check('one school per registration', tenantsWithCode[0].n === 1);

    // ==========================================================================
    banner('5. Declined, async-failed and abandoned Checkout');
    const dec = await startPaid(code('decl'), 'starter', 'month');
    const unpaid = completeSession(dec.sessionId, { paid: false });
    await deliver(event('checkout.session.completed', unpaid));
    await service.settle();
    check('unpaid completion creates nothing', (await regRow(dec.id)).status === 'checkout_open' && (await repo.getTenant(dec.email)) === null && (await repo.getTenant(code('decl'))) === null);
    await deliver(event('checkout.session.async_payment_failed', unpaid));
    check('async payment failure → back to email_verified', (await regRow(dec.id)).status === 'email_verified');
    const retryPay = await send('POST', `/registrations/${dec.id}/checkout`, {}, { 'X-Registration-Token': dec.access });
    check('a new Checkout can be opened after a decline', retryPay.status === 200);
    const abandonedSession = store.sessions.get((await regRow(dec.id)).stripe_checkout_session_id)!;
    abandonedSession.status = 'expired';
    await deliver(event('checkout.session.expired', abandonedSession));
    check('abandoned (expired) Checkout → email_verified, no school', (await regRow(dec.id)).status === 'email_verified' && (await repo.getTenant(code('decl'))) === null);
    const before = store.sessionsCreated;
    const reopen = await send('POST', `/registrations/${dec.id}/checkout`, { tier: 'professional', interval: 'year' }, { 'X-Registration-Token': dec.access });
    const reopened = store.sessions.get((await regRow(dec.id)).stripe_checkout_session_id)!;
    check('plan can be changed at Checkout; server picks the price', reopen.status === 200 && store.sessionsCreated === before + 1 && reopened.line_items[0].price === 'price_e2e_pro_y');
    const same = await send('POST', `/registrations/${dec.id}/checkout`, { tier: 'professional', interval: 'year' }, { 'X-Registration-Token': dec.access });
    check('the open Checkout is reused for the same plan', same.body.url === reopen.body.url && store.sessionsCreated === before + 1);

    // ==========================================================================
    banner('6. Status read-back from Stripe (no webhook)');
    completeSession(reopened.id);
    const polled = await send('GET', `/registrations/${dec.id}`, undefined, { 'X-Registration-Token': dec.access });
    await service.settle();
    const polled2 = await send('GET', `/registrations/${dec.id}`, undefined, { 'X-Registration-Token': dec.access });
    check('status poll confirms the payment with Stripe and provisions', ['paid', 'provisioning', 'completed'].includes(polled.body.registration?.status) && polled2.body.registration?.status === 'completed', polled2.body);
    const decTenant = await repo.getTenant(code('decl'));
    check('the paid price decides the plan (Professional annual)', decTenant?.subscription_tier === 'professional' && decTenant?.stripe_interval === 'year');

    // ==========================================================================
    banner('7. Provisioning failure, then retry (no new payment)');
    const fail = await startPaid(code('fail'), 'professional', 'month');
    const failSession = completeSession(fail.sessionId);
    // 1st retrieve: payment check. 2nd: inside provisioning → fails after the school is created.
    store.failSubRetrieveOnCall.set(failSession.subscription, 2);
    const sessionsBeforeFail = store.sessionsCreated;
    await deliver(event('checkout.session.completed', failSession));
    await service.settle();
    const failed = await regRow(fail.id);
    check('provisioning failure is recorded as failed', failed.status === 'failed' && failed.attempts === 1 && /unreachable/.test(failed.last_error ?? ''), failed);
    const failStatus = await send('GET', `/registrations/${fail.id}`, undefined, { 'X-Registration-Token': fail.access });
    check('no workspace url while failed', failStatus.body.registration?.workspaceUrl === null);
    const noRepay = await send('POST', `/registrations/${fail.id}/checkout`, {}, { 'X-Registration-Token': fail.access });
    check('a failed provisioning never opens a second Checkout', noRepay.status === 409 && store.sessionsCreated === sessionsBeforeFail);
    const superId = uuid();
    const superToken = jwt.sign({ userId: superId, email: `owner+${RUN}@platform.test`, tenantId: 'acme', role: 'Admin', isSuperAdmin: true }, secret, { algorithm: 'HS256', expiresIn: 3600 });
    const adminToken = jwt.sign({ userId: uuid(), email: `a+${RUN}@acme.test`, tenantId: 'acme', role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
    const list = await send('GET', '/admin/registrations?status=failed', undefined, { Authorization: `Bearer ${superToken}` });
    check('backoffice lists the failed registration', list.status === 200 && list.body.registrations.some((r: Obj) => r.id === fail.id && !('passwordHash' in r)));
    const notSuper = await send('POST', `/admin/registrations/${fail.id}/retry`, {}, { Authorization: `Bearer ${adminToken}` });
    check('a school Admin cannot retry (403)', notSuper.status === 403);
    const retried = await send('POST', `/admin/registrations/${fail.id}/retry`, {}, { Authorization: `Bearer ${superToken}` });
    check('backoffice retry completes the same registration', retried.status === 200 && retried.body.registration?.status === 'completed', retried.body);
    const failLogin = await send('POST', '/auth/login', { email: fail.email, password: PASSWORD, tenantCode: code('fail') });
    check('after retry the administrator signs in', failLogin.status === 200 || failLogin.status === 201);
    const audit = await db.controlQuery<Obj>(`SELECT action FROM super_admin_audit WHERE target_id = $1 ORDER BY id`, [fail.id]);
    check('audit trail: created, paid, failed, retry, completed', ['registration.created', 'registration.paid', 'registration.failed', 'registration.retry', 'registration.completed'].every((a) => audit.some((x) => x.action === a)), audit);

    // ==========================================================================
    banner('8. A code taken meanwhile by another school is flagged; that school is untouched');
    const clash = await startPaid(code('clash'), 'starter', 'month');
    await provisioning.provisionTenant(code('clash'), 'Someone Else');
    await deliver(event('checkout.session.completed', completeSession(clash.sessionId)));
    await service.settle();
    const clashRow = await regRow(clash.id);
    const other = await repo.getTenant(code('clash'));
    check('registration flagged for a person', clashRow.status === 'flagged' && /belongs to another school/.test(clashRow.flag_reason ?? ''), clashRow);
    check('the other school keeps its name and is not linked to the payment', other?.name === 'Someone Else' && !other?.stripe_customer_id && !other?.stripe_subscription_id);

    // ==========================================================================
    banner('9. A second payment for one registration is stopped');
    const dupSession = await fake.checkout.sessions.create({
      mode: 'subscription',
      customer: (await regRow(one.id)).stripe_customer_id,
      line_items: [{ price: 'price_e2e_starter_m', quantity: 1 }],
      metadata: { purpose: 'registration', registrationId: one.id, priceId: 'price_e2e_starter_m' },
      subscription_data: { metadata: { registrationId: one.id } },
    });
    const dupPaid = completeSession(dupSession.id);
    await deliver(event('checkout.session.completed', dupPaid));
    await service.settle();
    const oneAfter = await regRow(one.id);
    check('the extra subscription is canceled and flagged for refund', store.canceled.includes(dupPaid.subscription) && /Extra payment/.test(oneAfter.flag_reason ?? '') && oneAfter.status === 'completed');
    check('the school keeps its first subscription', (await repo.getTenant(one.c))?.stripe_subscription_id === row1.stripe_subscription_id);

    // ==========================================================================
    banner('10. Concurrent registrations and isolation');
    const raceCode = code('race');
    createdCodes.push(raceCode);
    const race = await Promise.all([
      send('POST', '/registrations', payload(raceCode, `race1+${RUN}@school.test`, 'starter', 'month')),
      send('POST', '/registrations', payload(raceCode, `race2+${RUN}@school.test`, 'starter', 'month')),
    ]);
    check('two registrations for one code: one wins, one 409', race.map((r) => r.status).sort().join(',') === '201,409', race.map((r) => r.status));
    const wrongToken = await send('GET', `/registrations/${one.id}`, undefined, { 'X-Registration-Token': done[1].access });
    check("another registration's token opens nothing (404)", wrongToken.status === 404);
    const noToken = await send('GET', `/registrations/${one.id}`);
    check('the id alone opens nothing (404)', noToken.status === 404);
    const crossLogin = await send('POST', '/auth/login', { email: one.email, password: PASSWORD, tenantCode: done[1].c });
    check("an administrator cannot sign in to another new school (401)", crossLogin.status === 401);
    const known = await send('POST', '/registrations', payload(code('known'), one.email, 'starter', 'month'));
    check('an address that already has an account can register another school (201)', known.status === 201);
    const resendUnknown = await send('POST', '/registrations/resend', { email: `nobody+${RUN}@school.test` });
    check('resend answers the same for an unknown address', resendUnknown.status === 200 && resendUnknown.body.ok === true);
    const badSig = await fetch(`${B}/billing/stripe/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': 't=1,v1=deadbeef' },
      body: JSON.stringify(event('checkout.session.completed', dupPaid)),
    });
    check('an unsigned webhook is refused (400)', badSig.status === 400);

    // ==========================================================================
    banner('11. Existing schools are unchanged');
    const acmeAfter = await repo.getTenant('acme');
    check(
      'acme keeps its tier, caps and billing link',
      acmeAfter?.subscription_tier === acmeBefore?.subscription_tier &&
        acmeAfter?.max_students === acmeBefore?.max_students &&
        (acmeAfter?.stripe_customer_id ?? null) === (acmeBefore?.stripe_customer_id ?? null) &&
        (acmeAfter?.stripe_subscription_id ?? null) === (acmeBefore?.stripe_subscription_id ?? null),
    );
  } finally {
    await service.settle();
    for (const c of createdCodes) await provisioning.deprovisionTenant(c).catch(() => undefined);
    await db.controlQuery(`DELETE FROM registrations WHERE tenant_code = ANY($1::text[])`, [createdCodes]);
    await db.controlQuery(`DELETE FROM super_admin_audit WHERE action LIKE 'registration.%' AND detail->>'tenantCode' = ANY($1::text[])`, [createdCodes]);
    await db.controlQuery(`DELETE FROM stripe_events WHERE id LIKE 'evt_e2e_%'`);
    await app.close();
  }

  const failed = Object.entries(results).filter(([, ok]) => !ok);
  console.log(`\n${Object.keys(results).length - failed.length}/${Object.keys(results).length} checks passed`);
  if (failed.length) process.exit(1);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
