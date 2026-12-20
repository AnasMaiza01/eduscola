import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import {
  BILLING_INTERVALS,
  REGISTRATION_AUTO_ATTEMPTS,
  REGISTRATION_EMAIL_TTL_MS,
  REGISTRATION_PAYABLE_STATUSES,
  REGISTRATION_UNPAID_TTL_MS,
  SUBSCRIPTION_TIERS,
  TENANT_CODE_RE,
  TIER_LIMITS,
  checkoutLineItem,
  decryptField,
  encryptField,
  registrationSiteUrl,
  stripePriceId,
  stripePriceMap,
  tenantCodeReserved,
  tenantWorkspaceUrl,
  type BillingInterval,
  type RegistrationAdminRow,
  type RegistrationPlans,
  type RegistrationView,
  type SubscriptionTier,
} from '@eduscola/contracts';
import { LoggerService, deploymentMode } from '@eduscola/bus';
import type Stripe from 'stripe';
import { v4 as uuid } from 'uuid';
import { StripeBillingService } from '../billing/stripe-billing.service';
import { ControlPlaneRepo } from '../control-plane/control-plane.repo';
import { MailService } from '../mail/mail.service';
import { escapeHtml } from '../mail/email-layout';
import { TeamsProvisioningService } from '../teams/teams-provisioning.service';
import { ProvisioningService } from '../tenancy/provisioning.service';
import { RegistrationRepo, type RegistrationRow } from './registration.repo';

/** Unpaid registrations one address may hold at once. */
const OPEN_PER_EMAIL = 3;
/** Automatic retry delays after attempt 1 and 2; the third failure waits for the backoffice. */
const RETRY_DELAYS_MS = [60_000, 5 * 60_000];
/** How long Checkout stays open. Stripe accepts 30 minutes to 24 hours. */
const CHECKOUT_TTL_S = 2 * 60 * 60;
const PRICE_CACHE_MS = 10 * 60_000;
const STATUS_SYNC_MS = 5_000;

/** A failure a retry cannot fix (the code or the customer belongs to someone else). */
export class RegistrationConflict extends Error {}

export interface CreateRegistrationInput {
  tenantName: string;
  orgType: string;
  country: string;
  contactEmail: string;
  phone?: string;
  language: 'en' | 'fr';
  tenantCode: string;
  timezone?: string;
  adminFullName: string;
  adminEmail: string;
  passwordHash: string;
  tier: SubscriptionTier;
  interval: BillingInterval;
  ipHash?: string;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('hex');

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === 'string' ? value : value.id;
}

function priceIdsOf(sub: Stripe.Subscription): string[] {
  return (sub.items?.data ?? [])
    .map((item) => (typeof item.price === 'string' ? item.price : item.price?.id ?? null))
    .filter((id): id is string => Boolean(id));
}

const TIER_LABEL: Record<SubscriptionTier, string> = {
  starter: 'Starter',
  professional: 'Professional',
  enterprise: 'Entreprise',
};

/**
 * Paid self-service registration, from the wizard to a working school.
 *
 * Nothing here decides that a payment happened from what the browser says.
 * A school is created only after Stripe confirms a paid subscription in a
 * signed webhook, or when core reads the Checkout Session back from Stripe with
 * the secret key. Provisioning reuses ProvisioningService.createTenantWithAdmin
 * and StripeBillingService's subscription decision; it is claimed with a
 * conditional UPDATE, so duplicate events and concurrent retries run it once,
 * and a failure keeps the payment and is retried. Checkout is refused once a
 * payment is recorded, so a failed provisioning never asks for a second payment.
 */
@Injectable()
export class SelfRegistrationService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log;
  private timer: NodeJS.Timeout | null = null;
  private prices: { at: number; value: RegistrationPlans } | null = null;
  private readonly lastSync = new Map<string, number>();
  private readonly running = new Set<Promise<unknown>>();

  constructor(
    private readonly repo: RegistrationRepo,
    private readonly control: ControlPlaneRepo,
    private readonly provisioning: ProvisioningService,
    private readonly stripe: StripeBillingService,
    private readonly mail: MailService,
    private readonly teams: TeamsProvisioningService,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('self-registration');
    this.stripe.handleRegistrationEvents((event) => this.handleStripeEvent(event));
  }

  onApplicationBootstrap(): void {
    if (deploymentMode() === 'local') return;
    const every = Number(process.env.REGISTRATION_SWEEP_MS ?? 60_000);
    if (!Number.isFinite(every) || every <= 0) return;
    this.timer = setInterval(() => void this.sweep().catch((e) => this.log.warn('registration sweep failed', { message: (e as Error).message })), every);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Wait for provisioning runs started in the background (tests and shutdown). */
  async settle(): Promise<void> {
    while (this.running.size > 0) await Promise.allSettled([...this.running]);
  }

  /** Online registration takes payments only where Stripe is configured (never on a local installation). */
  open(): boolean {
    return deploymentMode() !== 'local' && this.stripe.uiConfigured();
  }

  // ── the wizard ────────────────────────────────────────────────────────────

  async plans(): Promise<RegistrationPlans> {
    const empty = (open: boolean): RegistrationPlans => ({
      open,
      plans: SUBSCRIPTION_TIERS.flatMap((tier) =>
        BILLING_INTERVALS.map((interval) => ({
          tier,
          interval,
          available: false,
          amount: null,
          currency: null,
          maxStudents: TIER_LIMITS[tier].maxStudents,
        })),
      ),
    });
    if (!this.open()) return empty(false);
    if (this.prices && Date.now() - this.prices.at < PRICE_CACHE_MS) return this.prices.value;
    const stripe = this.stripe.client();
    const value = empty(true);
    for (const plan of value.plans) {
      const id = stripePriceId(process.env, plan.tier, plan.interval);
      if (!id) continue;
      try {
        const price = await stripe.prices.retrieve(id);
        // A price whose billing period does not match its env slot is a misconfiguration: not sold.
        if (!price.active || price.recurring?.interval !== plan.interval || price.recurring?.interval_count !== 1) continue;
        plan.available = true;
        plan.amount = price.unit_amount ?? null;
        plan.currency = price.currency ?? null;
      } catch (err) {
        this.log.warn('stripe price could not be read', { tier: plan.tier, interval: plan.interval, message: (err as Error).message });
      }
    }
    this.prices = { at: Date.now(), value };
    return value;
  }

  async codeAvailable(raw: string): Promise<{ available: boolean }> {
    const code = raw.trim().toLowerCase();
    if (!TENANT_CODE_RE.test(code) || code.length < 3 || code.length > 40 || code.endsWith('_') || tenantCodeReserved(code)) {
      return { available: false };
    }
    if (await this.control.getTenant(code)) return { available: false };
    return { available: !(await this.repo.codeHeld(code)) };
  }

  async create(input: CreateRegistrationInput): Promise<{ id: string; accessToken: string; status: string }> {
    if (!this.open()) throw new Error('Online registration is not available on this installation');
    const code = input.tenantCode.trim().toLowerCase();
    if (!TENANT_CODE_RE.test(code) || tenantCodeReserved(code)) throw new Error('invalid institution code');
    if (!stripePriceId(process.env, input.tier, input.interval)) throw new Error('This plan cannot be bought online');
    const adminEmail = input.adminEmail.trim().toLowerCase();
    // Same rule as the free door: an address that already has an account adds
    // its next school from inside the app, where it has proved who it is.
    if ((await this.control.listAccountsByEmail(adminEmail)).length > 0) {
      throw new Error('An account with this email already exists. Sign in and create your organisation from your dashboard.');
    }
    if (await this.control.getTenant(code)) throw new Error(`a school with code "${code}" already exists`);
    if ((await this.repo.countOpenForEmail(adminEmail)) >= OPEN_PER_EMAIL) {
      throw new Error('Too many registrations are waiting for this email address. Finish or let one expire first.');
    }
    const id = uuid();
    const accessToken = secret();
    const emailToken = secret();
    const now = Date.now();
    const inserted = await this.repo.insert({
      id,
      tenant_code: code,
      tenant_name: input.tenantName.trim(),
      org_type: input.orgType,
      country: input.country,
      language: input.language,
      timezone: input.timezone ?? null,
      contact_email: input.contactEmail.trim().toLowerCase(),
      phone: input.phone ? encryptField(input.phone) ?? null : null,
      admin_email: adminEmail,
      admin_full_name: encryptField(input.adminFullName.trim()) ?? null,
      admin_user_id: uuid(),
      password_hash: input.passwordHash,
      tier: input.tier,
      billing_interval: input.interval,
      access_token_hash: sha256(accessToken),
      email_token_hash: sha256(emailToken),
      email_token_expires_at: new Date(now + REGISTRATION_EMAIL_TTL_MS).toISOString(),
      // Consent is stamped here, by the server; the wizard cannot submit without both.
      terms_accepted_at: new Date(now).toISOString(),
      privacy_accepted_at: new Date(now).toISOString(),
      created_ip_hash: input.ipHash ?? null,
      expires_at: new Date(now + REGISTRATION_UNPAID_TTL_MS).toISOString(),
    });
    if (inserted === 'code_taken') throw new Error(`a school with code "${code}" already exists`);
    const row = await this.repo.get(id);
    if (row) await this.sendVerification(row, emailToken);
    await this.audit('registration.created', row, { tier: input.tier, interval: input.interval });
    return { id, accessToken, status: 'pending_email' };
  }

  /** Redeem the emailed link. The link proves the address, so it also hands over a fresh access token. */
  async verifyEmail(token: string): Promise<
    { result: 'verified'; id: string; accessToken: string; registration: RegistrationView } | { result: 'expired' | 'invalid' }
  > {
    const accessToken = secret();
    const row = await this.repo.verifyEmail(sha256(token), sha256(accessToken));
    if (row === 'invalid' || row === 'expired') return { result: row };
    return { result: 'verified', id: row.id, accessToken, registration: this.view(row) };
  }

  /** Always the same answer: it does not say whether the address has a registration. */
  async resendVerification(email: string): Promise<{ ok: true }> {
    for (const row of await this.repo.listPendingEmailFor(email.trim().toLowerCase())) {
      const token = secret();
      if (await this.repo.rotateEmailToken(row.id, sha256(token), new Date(Date.now() + REGISTRATION_EMAIL_TTL_MS).toISOString())) {
        await this.sendVerification(row, token);
      }
    }
    return { ok: true };
  }

  async status(id: string, accessToken: string): Promise<RegistrationView> {
    let row = await this.owned(id, accessToken);
    // The page that Stripe sends back polls here. Reading the session from Stripe
    // (secret key, server side) covers a webhook that is late or not configured.
    if (row.status === 'checkout_open' && row.stripe_checkout_session_id && this.open()) {
      const last = this.lastSync.get(row.id) ?? 0;
      if (Date.now() - last > STATUS_SYNC_MS) {
        this.lastSync.set(row.id, Date.now());
        await this.syncCheckout(row).catch((e) => this.log.warn('checkout read-back failed', { message: (e as Error).message }));
        row = (await this.repo.get(row.id)) ?? row;
      }
    }
    if (row.status === 'paid') {
      this.provisionInBackground(row.id);
    }
    return this.view(row);
  }

  async checkout(id: string, accessToken: string, plan: { tier?: SubscriptionTier; interval?: BillingInterval }): Promise<{ url: string }> {
    if (!this.open()) throw new Error('Online registration is not available on this installation');
    await this.owned(id, accessToken);
    return this.repo.withCheckoutLock(id, async () => {
      let row = await this.repo.get(id);
      if (!row) throw new Error('registration not found');
      if (row.stripe_subscription_id || ['paid', 'provisioning', 'completed', 'failed', 'flagged'].includes(row.status)) {
        throw new Error('Payment is already recorded for this registration');
      }
      if (row.status === 'pending_email') throw new Error('Confirm your email address before paying');
      if (!REGISTRATION_PAYABLE_STATUSES.includes(row.status)) throw new Error('This registration has expired. Please register again.');
      if (Date.parse(row.expires_at) < Date.now() && row.status !== 'checkout_open') {
        throw new Error('This registration has expired. Please register again.');
      }
      const tier = plan.tier ?? (row.tier as SubscriptionTier);
      const interval = plan.interval ?? (row.billing_interval as BillingInterval);
      const priceId = stripePriceId(process.env, tier, interval);
      if (!priceId) throw new Error('This plan cannot be bought online');
      if (tier !== row.tier || interval !== row.billing_interval) {
        await this.repo.setPlan(id, tier, interval);
        row = (await this.repo.get(id)) ?? row;
      }
      const stripe = this.stripe.client();

      if (row.stripe_checkout_session_id) {
        const current = await stripe.checkout.sessions.retrieve(row.stripe_checkout_session_id);
        if (current.status === 'complete') {
          await this.applyPaidSession(current);
          throw new Error('Payment is already recorded for this registration');
        }
        if (current.status === 'open' && current.metadata?.priceId === priceId && current.url) return { url: current.url };
        if (current.status === 'open') await stripe.checkout.sessions.expire(current.id);
      }

      let customerId = row.stripe_customer_id;
      if (!customerId) {
        const customer = await stripe.customers.create(
          {
            email: row.admin_email,
            name: row.tenant_name,
            preferred_locales: row.language ? [row.language] : undefined,
            metadata: { registrationId: row.id, tenantCode: row.tenant_code },
          },
          { idempotencyKey: `eduscola-registration-customer-${row.id}` },
        );
        customerId = customer.id;
        await this.repo.setCustomer(row.id, customerId);
      }

      const site = registrationSiteUrl(process.env);
      const back = `${site}/register/complete?registration=${encodeURIComponent(row.id)}`;
      const session = await stripe.checkout.sessions.create(
        {
          mode: 'subscription',
          customer: customerId,
          client_reference_id: row.id,
          line_items: [checkoutLineItem(priceId)],
          success_url: back,
          cancel_url: `${back}&checkout=canceled`,
          locale: row.language === 'fr' ? 'fr' : 'en',
          expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_TTL_S,
          metadata: { purpose: 'registration', registrationId: row.id, priceId },
          subscription_data: { metadata: { registrationId: row.id } },
        },
        { idempotencyKey: `eduscola-registration-checkout-${row.id}-${randomBytes(8).toString('hex')}` },
      );
      if (!session.url) throw new Error('Stripe did not return a checkout url');
      if (!(await this.repo.openCheckout(row.id, session.id, priceId))) {
        await stripe.checkout.sessions.expire(session.id).catch(() => undefined);
        throw new Error('Payment is already recorded for this registration');
      }
      return { url: session.url };
    });
  }

  // ── Stripe ────────────────────────────────────────────────────────────────

  /** Called by StripeBillingService with a verified event. True when it was a registration event. */
  async handleStripeEvent(event: Stripe.Event): Promise<boolean> {
    if (!event.type.startsWith('checkout.session.')) return false;
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.metadata?.purpose !== 'registration' || !session.metadata?.registrationId) return false;
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        await this.applyPaidSession(session);
        return true;
      case 'checkout.session.async_payment_failed':
        await this.endCheckout(session, 'failed');
        return true;
      case 'checkout.session.expired':
        await this.endCheckout(session, 'expired');
        return true;
      default:
        return true;
    }
  }

  private async endCheckout(session: Stripe.Checkout.Session, outcome: 'failed' | 'expired'): Promise<void> {
    const id = session.metadata?.registrationId ?? '';
    if (await this.repo.checkoutEnded(id, session.id, outcome)) {
      this.log.info('registration checkout ended without payment', { registrationId: id, outcome });
    }
  }

  /** Read an open session back from Stripe and apply what it says. */
  private async syncCheckout(row: RegistrationRow): Promise<void> {
    if (!row.stripe_checkout_session_id) return;
    const session = await this.stripe.client().checkout.sessions.retrieve(row.stripe_checkout_session_id);
    if (session.metadata?.registrationId !== row.id) return;
    if (session.status === 'complete') await this.applyPaidSession(session);
    else if (session.status === 'expired') await this.endCheckout(session, 'expired');
  }

  /**
   * A completed Checkout Session. Payment counts only when Stripe says the
   * session is paid and the subscription it created is active (or trialing)
   * on one of the configured plan prices.
   */
  async applyPaidSession(session: Stripe.Checkout.Session): Promise<void> {
    const id = session.metadata?.registrationId ?? '';
    const row = id ? await this.repo.get(id) : null;
    if (!row) {
      this.log.warn('stripe registration session has no registration', { sessionId: session.id });
      return;
    }
    if (session.mode !== 'subscription') return;
    const customerId = idOf(session.customer);
    const subscriptionId = idOf(session.subscription);
    if (session.payment_status !== 'paid' || !subscriptionId || !customerId) {
      // Delayed payment methods: wait for async_payment_succeeded.
      await this.repo.setPaymentStatus(row.id, session.payment_status ?? 'unpaid');
      return;
    }
    if (row.stripe_customer_id && row.stripe_customer_id !== customerId) {
      await this.repo.flag(row.id, 'Checkout customer does not match the registration');
      await this.audit('registration.flagged', row, { reason: 'customer mismatch' });
      return;
    }
    const stripe = this.stripe.client();
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    const known = stripePriceMap(process.env);
    const priceId = priceIdsOf(sub).find((p) => known.has(p)) ?? null;
    if (!priceId) {
      await this.repo.flag(row.id, 'Paid subscription is not on a configured plan price');
      await this.audit('registration.flagged', row, { reason: 'unknown price' });
      return;
    }
    if (sub.status !== 'active' && sub.status !== 'trialing') {
      // Stripe retries this event; the subscription becomes active once the first invoice is paid.
      throw new Error(`registration subscription is ${sub.status}`);
    }
    const choice = known.get(priceId)!;
    if (choice.tier !== row.tier || choice.interval !== row.billing_interval) {
      // What Stripe charged is the plan. The row follows it.
      await this.repo.setPlan(row.id, choice.tier, choice.interval);
    }
    const outcome = await this.repo.markPaid(row.id, {
      sessionId: session.id,
      customerId,
      subscriptionId,
      priceId,
      paymentStatus: session.payment_status,
    });
    if (outcome === 'paid') {
      this.log.info('registration paid', { registrationId: row.id, tier: choice.tier, interval: choice.interval });
      await this.audit('registration.paid', row, { tier: choice.tier, interval: choice.interval, subscriptionId });
      this.provisionInBackground(row.id);
      return;
    }
    if (outcome === 'other' || outcome === 'not_payable') {
      // A second paid Checkout for the same registration, or one for a canceled
      // registration: stop that subscription and leave the refund to a person.
      await stripe.subscriptions.cancel(subscriptionId, { prorate: false, invoice_now: false }).catch((e) =>
        this.log.error('extra registration subscription could not be canceled', { subscriptionId, message: (e as Error).message }),
      );
      await this.repo.noteFlag(row.id, `Extra payment: subscription ${subscriptionId} canceled, refund to review`);
      await this.audit('registration.flagged', row, { reason: 'duplicate payment', subscriptionId });
    }
  }

  // ── provisioning ──────────────────────────────────────────────────────────

  private provisionInBackground(id: string): void {
    const run = this.provision(id).catch((e) => this.log.error('registration provisioning crashed', { registrationId: id, message: (e as Error).message }));
    this.running.add(run);
    void run.finally(() => this.running.delete(run));
  }

  /**
   * Run (or resume) provisioning for a paid registration. Only the caller that
   * claims the row runs it. `manual` is the backoffice retry.
   */
  async provision(id: string, manual = false): Promise<RegistrationRow | null> {
    const row = await this.repo.claimProvisioning(id, manual);
    if (!row) return this.repo.get(id);
    try {
      const tenantId = await this.build(row);
      await this.repo.completed(row.id, tenantId);
      await this.audit('registration.completed', row, { tenantId, attempts: row.attempts });
      this.log.info('registration provisioned', { registrationId: row.id, tenantId });
      await this.sendWelcome(row, tenantId);
    } catch (err) {
      const message = (err as Error).message || 'provisioning failed';
      if (err instanceof RegistrationConflict) {
        await this.repo.provisioningFlagged(row.id, message);
        await this.audit('registration.flagged', row, { reason: message });
      } else {
        const delay = manual ? null : RETRY_DELAYS_MS[row.attempts - 1] ?? null;
        await this.repo.provisioningFailed(row.id, message, row.attempts < REGISTRATION_AUTO_ATTEMPTS ? delay : null);
        await this.audit('registration.failed', row, { attempt: row.attempts, error: message.slice(0, 200) });
      }
      this.log.error('registration provisioning failed', { registrationId: row.id, attempt: row.attempts, message });
    }
    return this.repo.get(id);
  }

  /** Idempotent: every step can run again after a crash at any point. */
  private async build(row: RegistrationRow): Promise<string> {
    const code = row.tenant_code;
    const customerId = row.stripe_customer_id;
    const subscriptionId = row.stripe_subscription_id;
    if (!customerId || !subscriptionId) throw new RegistrationConflict('registration has no Stripe payment');

    const existing = await this.control.getTenant(code);
    if (existing) {
      // Resume only a school this registration created: its first Admin is our account id.
      const admin = await this.control.getUserById(row.admin_user_id);
      if (!admin || admin.tenant_id !== code) {
        throw new RegistrationConflict(`code "${code}" belongs to another school`);
      }
    } else {
      if (!row.password_hash) throw new RegistrationConflict('registration has no password to create the account with');
      const fullName = decryptField(row.admin_full_name) ?? undefined;
      await this.provisioning.createTenantWithAdmin({
        tenantName: row.tenant_name,
        tenantCode: code,
        email: row.admin_email,
        passwordHash: row.password_hash,
        userId: row.admin_user_id,
        userFullName: fullName,
        timezone: row.timezone ?? undefined,
        phone: decryptField(row.phone) ?? undefined,
        orgType: row.org_type ?? undefined,
        country: row.country ?? undefined,
        language: row.language ?? undefined,
        contactPerson: fullName,
        termsAcceptedAt: row.terms_accepted_at ?? undefined,
        privacyAcceptedAt: row.privacy_accepted_at ?? undefined,
      });
      this.teams.provisionInBackground(row.admin_user_id);
    }
    await this.repo.markAdminVerified(row.admin_user_id);

    await this.control.rememberStripeCustomer(code, customerId);
    const linked = await this.control.getTenant(code);
    if (linked?.stripe_customer_id !== customerId) {
      throw new RegistrationConflict('the school is linked to another Stripe customer');
    }
    const stripe = this.stripe.client();
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    await this.stripe.syncSubscription(sub);
    const after = await this.control.getTenant(code);
    if (!after?.stripe_status) throw new Error(`subscription ${sub.status} was not applied yet`);

    // Later webhooks also find the school through this metadata. Best effort.
    await stripe.customers
      .update(customerId, { metadata: { tenantId: code, registrationId: row.id } })
      .catch((e) => this.log.warn('stripe customer metadata not updated', { message: (e as Error).message }));
    await stripe.subscriptions
      .update(subscriptionId, { metadata: { tenantId: code, registrationId: row.id } })
      .catch((e) => this.log.warn('stripe subscription metadata not updated', { message: (e as Error).message }));
    return code;
  }

  /** Background work: expire stale claims, read back open checkouts, run due provisioning. */
  async sweep(): Promise<void> {
    if (!this.open()) return;
    await this.repo.expireStale();
    for (const row of await this.repo.listOpenCheckouts()) {
      await this.syncCheckout(row).catch((e) => this.log.warn('checkout read-back failed', { message: (e as Error).message }));
    }
    for (const id of await this.repo.listDue()) await this.provision(id);
  }

  // ── backoffice ────────────────────────────────────────────────────────────

  async adminList(status: string | null, limit: number): Promise<{ registrations: RegistrationAdminRow[]; counts: Record<string, number> }> {
    const rows = await this.repo.list(status, Math.min(Math.max(limit, 1), 500));
    return { registrations: rows.map((r) => this.adminRow(r)), counts: await this.repo.counts() };
  }

  async adminRetry(id: string, actor: { actorUserId?: string | null; actorEmail?: string | null }): Promise<RegistrationAdminRow> {
    const before = await this.repo.get(id);
    if (!before) throw new Error('registration not found');
    if (!['paid', 'failed', 'flagged', 'provisioning'].includes(before.status) || !before.stripe_subscription_id) {
      throw new Error('Only a paid registration that is not completed can be retried');
    }
    await this.control.insertSuperAdminAudit({
      ...actor,
      action: 'registration.retry',
      targetType: 'registration',
      targetId: id,
      tenantId: null,
      detail: { status: before.status, attempts: before.attempts },
    });
    const after = await this.provision(id, true);
    return this.adminRow(after ?? before);
  }

  async adminCancel(id: string, actor: { actorUserId?: string | null; actorEmail?: string | null }): Promise<RegistrationAdminRow> {
    const row = await this.repo.get(id);
    if (!row) throw new Error('registration not found');
    if (row.stripe_subscription_id) throw new Error('A paid registration cannot be canceled here');
    if (row.stripe_checkout_session_id && this.open()) {
      await this.stripe.client().checkout.sessions.expire(row.stripe_checkout_session_id).catch(() => undefined);
    }
    if (!(await this.repo.cancel(id))) throw new Error('This registration cannot be canceled');
    await this.control.insertSuperAdminAudit({
      ...actor,
      action: 'registration.cancel',
      targetType: 'registration',
      targetId: id,
      tenantId: null,
      detail: { status: row.status },
    });
    return this.adminRow((await this.repo.get(id)) ?? row);
  }

  // ── helpers ───────────────────────────────────────────────────────────────

  private async owned(id: string, accessToken: string): Promise<RegistrationRow> {
    const row = await this.repo.get(id);
    // One answer for "no such id" and "wrong token": the id alone opens nothing.
    if (!row || !sameHash(row.access_token_hash, sha256(accessToken))) throw new Error('registration not found');
    return row;
  }

  private view(row: RegistrationRow): RegistrationView {
    return {
      id: row.id,
      status: row.status,
      tenantName: row.tenant_name,
      tenantCode: row.tenant_code,
      adminEmail: row.admin_email,
      tier: row.tier as SubscriptionTier,
      interval: row.billing_interval as BillingInterval,
      emailVerified: Boolean(row.email_verified_at),
      workspaceUrl: row.status === 'completed' && row.tenant_id ? tenantWorkspaceUrl(process.env, row.tenant_id) : null,
    };
  }

  private adminRow(r: RegistrationRow): RegistrationAdminRow {
    return {
      id: r.id,
      status: r.status,
      tenantName: r.tenant_name,
      tenantCode: r.tenant_code,
      adminEmail: r.admin_email,
      contactEmail: r.contact_email,
      country: r.country,
      tier: r.tier,
      interval: r.billing_interval,
      paymentStatus: r.payment_status,
      stripeCustomerId: r.stripe_customer_id,
      stripeSubscriptionId: r.stripe_subscription_id,
      attempts: r.attempts,
      lastError: r.last_error,
      flagReason: r.flag_reason,
      tenantId: r.tenant_id,
      createdAt: new Date(r.created_at).toISOString(),
      emailVerifiedAt: r.email_verified_at ? new Date(r.email_verified_at).toISOString() : null,
      paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
      completedAt: r.completed_at ? new Date(r.completed_at).toISOString() : null,
    };
  }

  /** Platform audit trail. No password, no token, no personal detail beyond the school code. */
  private async audit(action: string, row: RegistrationRow | null, detail: Record<string, unknown>): Promise<void> {
    if (!row) return;
    await this.control
      .insertSuperAdminAudit({
        actorUserId: null,
        action,
        targetType: 'registration',
        targetId: row.id,
        tenantId: action === 'registration.completed' ? row.tenant_code : null,
        detail: { tenantCode: row.tenant_code, ...detail },
      })
      .catch((e) => this.log.warn('registration audit not written', { action, message: (e as Error).message }));
  }

  private async sendVerification(row: RegistrationRow, token: string): Promise<void> {
    const link = `${registrationSiteUrl(process.env)}/register/verify?token=${encodeURIComponent(token)}`;
    const name = decryptField(row.admin_full_name)?.trim() || row.admin_email;
    const fr = row.language !== 'en';
    const subject = fr ? 'Confirmez votre adresse email – EduScola' : 'Confirm your email address – EduScola';
    const text = fr
      ? `Bonjour ${name},\n\nVous avez commencé l'inscription de « ${row.tenant_name} » sur EduScola. ` +
        `Confirmez votre adresse email pour passer au paiement. Ce lien expire dans 24 h.\n\n${link}\n\n` +
        `Si vous n'êtes pas à l'origine de cette demande, ignorez cet email : rien ne sera créé.`
      : `Hello ${name},\n\nYou started registering "${row.tenant_name}" on EduScola. ` +
        `Confirm your email address to continue to payment. This link expires in 24 hours.\n\n${link}\n\n` +
        `If you did not ask for this, ignore this email: nothing will be created.`;
    const html =
      `<p>${escapeHtml(fr ? `Bonjour ${name},` : `Hello ${name},`)}</p>` +
      `<p>${escapeHtml(
        fr
          ? `Vous avez commencé l'inscription de « ${row.tenant_name} » sur EduScola. Confirmez votre adresse email pour passer au paiement. Ce lien expire dans 24 h.`
          : `You started registering "${row.tenant_name}" on EduScola. Confirm your email address to continue to payment. This link expires in 24 hours.`,
      )}</p>` +
      `<p style="margin:20px 0"><a href="${escapeHtml(link)}" style="display:inline-block;background:#0A66E0;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px">${escapeHtml(fr ? 'Confirmer mon adresse' : 'Confirm my address')}</a></p>` +
      `<p style="color:#6b7280;font-size:13px">${escapeHtml(fr ? "Si vous n'êtes pas à l'origine de cette demande, ignorez cet email : rien ne sera créé." : 'If you did not ask for this, ignore this email: nothing will be created.')}</p>`;
    await this.mail.send({ to: row.admin_email, subject, text, html, lang: fr ? 'fr' : 'en' });
  }

  /** Onboarding mail, once. Never a password: the person chose it in the wizard. */
  private async sendWelcome(row: RegistrationRow, tenantId: string): Promise<void> {
    if (!(await this.repo.claimWelcome(row.id))) return;
    const fresh = (await this.repo.get(row.id)) ?? row;
    const url = tenantWorkspaceUrl(process.env, tenantId);
    const fr = row.language !== 'en';
    const name = decryptField(row.admin_full_name)?.trim() || row.admin_email;
    const tier = TIER_LABEL[fresh.tier as SubscriptionTier] ?? fresh.tier;
    const period = fresh.billing_interval === 'year' ? (fr ? 'annuel' : 'annual') : fr ? 'mensuel' : 'monthly';
    const lines = fr
      ? [
          `Bonjour ${name},`,
          `Votre paiement est confirmé et l'espace de « ${row.tenant_name} » est prêt.`,
          `Établissement : ${row.tenant_name}\nCode : ${tenantId}\nFormule : ${tier} (${period})\nAdresse de votre espace : ${url}`,
          `Pour vous connecter : ouvrez ${url}/login, puis saisissez ${row.admin_email} et le mot de passe choisi lors de l'inscription. ` +
            `Vous êtes l'administrateur de l'établissement. En cas d'oubli, utilisez « Mot de passe oublié » sur la page de connexion.`,
        ]
      : [
          `Hello ${name},`,
          `Your payment is confirmed and the workspace of "${row.tenant_name}" is ready.`,
          `Institution: ${row.tenant_name}\nCode: ${tenantId}\nPlan: ${tier} (${period})\nWorkspace address: ${url}`,
          `To sign in: open ${url}/login, then enter ${row.admin_email} and the password you chose during registration. ` +
            `You are the institution's administrator. If you forget it, use "Forgot password" on the sign-in page.`,
        ];
    const subject = fr ? `Votre espace EduScola est prêt – ${row.tenant_name}` : `Your EduScola workspace is ready – ${row.tenant_name}`;
    await this.mail.send({ to: row.admin_email, subject, text: lines.join('\n\n'), lang: fr ? 'fr' : 'en' });
    if (row.contact_email && row.contact_email !== row.admin_email) {
      const contactLines = lines.slice(1, 3);
      await this.mail.send({ to: row.contact_email, subject, text: contactLines.join('\n\n'), lang: fr ? 'fr' : 'en' });
    }
  }
}
