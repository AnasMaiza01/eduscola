import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  checkoutLineItem,
  decideStripeSubscription,
  stripePriceAvailability,
  stripePriceId,
  stripePriceMap,
  stripePublishableKey,
  stripeSubscriptionIsLive,
  type BillingInterval,
  type StripePriceAvailability,
  type SubscriptionTier,
} from '@eduscola/contracts';
import { LoggerService, deploymentMode } from '@eduscola/bus';
import Stripe from 'stripe';
import { ControlPlaneRepo } from '../control-plane/control-plane.repo';

/** Tests replace this. Production always constructs the official client. */
export const stripeClients = {
  create(key: string): Stripe {
    return new Stripe(key);
  },
};

const EMPTY_PRICES: StripePriceAvailability = {
  starter: { month: false, year: false },
  professional: { month: false, year: false },
  enterprise: { month: false, year: false },
};

/**
 * Stripe Checkout, the Customer Portal, and signed webhooks.
 * The gateway never decides a tier from an unsigned body: it forwards the raw
 * webhook bytes, and only a verified event reaches applyStripeBilling.
 * Amounts stay in Stripe. This service never reads a student count.
 */
@Injectable()
export class StripeBillingService {
  private readonly log;

  constructor(
    private readonly repo: ControlPlaneRepo,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('stripe-billing');
  }

  /**
   * Paid self-service registration consumes its own Checkout events (they carry
   * `metadata.purpose = 'registration'`). Registered by SelfRegistrationService,
   * so this service does not depend on it. Returns true when it handled the event.
   */
  private registrationEvents: ((event: Stripe.Event) => Promise<boolean>) | null = null;

  handleRegistrationEvents(handler: (event: Stripe.Event) => Promise<boolean>): void {
    this.registrationEvents = handler;
  }

  /** The secret-key client. Throws when Stripe is not configured on this installation. */
  client(): Stripe {
    const secrets = this.secrets();
    if (!secrets) throw new Error('Stripe billing is not configured');
    return stripeClients.create(secrets.key);
  }

  /**
   * Apply a subscription read back from Stripe with the secret key, through the
   * same decision as a webhook. Used once a registration's school exists.
   */
  async syncSubscription(sub: Stripe.Subscription): Promise<void> {
    await this.applySubscription(sub, false, null);
  }

  /** True when an Admin can be sent to Checkout for at least one configured price. */
  uiConfigured(): boolean {
    return this.secrets() !== null && stripePriceMap(process.env).size > 0;
  }

  priceAvailability(): StripePriceAvailability {
    return this.uiConfigured() ? stripePriceAvailability(process.env) : EMPTY_PRICES;
  }

  /** Browser key for Stripe.js. Checkout itself uses the secret key on the server. */
  publishableKey(): string | null {
    if (deploymentMode() === 'local') return null;
    return stripePublishableKey(process.env);
  }

  async createCheckout(
    tenantId: string,
    input: { tier: SubscriptionTier; interval: BillingInterval; email: string; returnBase: string },
  ): Promise<{ url: string }> {
    const secrets = this.secrets();
    const priceId = stripePriceId(process.env, input.tier, input.interval);
    if (!secrets || !priceId) throw new Error('Stripe billing is not configured');
    const origin = returnOrigin(input.returnBase);
    return this.repo.withStripeCheckoutLock(tenantId, async ({ load, linkCustomer }) => {
      const tenant = await load();
      if (!tenant || tenant.deleted_at) throw new Error('school not found');
      if (tenant.stripe_subscription_id && stripeSubscriptionIsLive(tenant.stripe_status)) {
        throw new Error('A paid subscription is already active. Use the billing portal to change it.');
      }
      const stripe = stripeClients.create(secrets.key);
      const customerId = await this.customerId(
        stripe,
        tenant.id,
        tenant.name,
        tenant.stripe_customer_id ?? null,
        input.email,
        linkCustomer,
      );
      const open = await stripe.checkout.sessions.list({ customer: customerId, status: 'open', limit: 10 });
      const same = open.data.find(
        (session) =>
          session.mode === 'subscription' &&
          session.metadata?.tenantId === tenantId &&
          session.metadata?.priceId === priceId &&
          Boolean(session.url),
      );
      if (same?.url) return { url: same.url };
      for (const session of open.data) {
        if (session.mode === 'subscription' && session.metadata?.tenantId === tenantId) {
          await stripe.checkout.sessions.expire(session.id);
        }
      }
      const session = await stripe.checkout.sessions.create(
        {
          mode: 'subscription',
          customer: customerId,
          client_reference_id: tenantId,
          line_items: [checkoutLineItem(priceId)],
          success_url: `${origin}/dashboard/subscription?billing=success`,
          cancel_url: `${origin}/dashboard/subscription?billing=cancel`,
          metadata: { tenantId, priceId },
          subscription_data: { metadata: { tenantId } },
          allow_promotion_codes: true,
        },
        { idempotencyKey: `eduscola-checkout-${tenantId}-${randomUUID()}` },
      );
      if (!session.url) throw new Error('Stripe did not return a checkout url');
      return { url: session.url };
    });
  }

  async createPortal(tenantId: string, returnBase: string): Promise<{ url: string }> {
    const secrets = this.secrets();
    if (!secrets) throw new Error('Stripe billing is not configured');
    const tenant = await this.repo.getTenant(tenantId);
    if (!tenant?.stripe_customer_id || tenant.deleted_at) throw new Error('Stripe customer is not linked');
    const stripe = stripeClients.create(secrets.key);
    const session = await stripe.billingPortal.sessions.create({
      customer: tenant.stripe_customer_id,
      return_url: `${returnOrigin(returnBase)}/dashboard/subscription`,
    });
    return { url: session.url };
  }

  async applyWebhook(rawBase64: string, signature: string): Promise<{ received: true }> {
    const secrets = this.secrets();
    if (!secrets) throw new Error('Stripe billing is not configured');
    const stripe = stripeClients.create(secrets.key);
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(Buffer.from(rawBase64, 'base64'), signature, secrets.webhook);
    } catch (err) {
      this.log.warn('stripe webhook rejected', { message: (err as Error).message });
      throw new Error('Invalid Stripe signature');
    }
    await this.applyEvent(event);
    return { received: true };
  }

  /** Apply one already-verified Stripe event. Idempotent per event id. */
  async applyEvent(event: Stripe.Event): Promise<void> {
    const claim = await this.repo.claimStripeEvent(event.id, event.type);
    if (claim === 'done') return;
    if (claim === 'processing') throw new Error('Stripe event is already being processed');
    try {
      await this.dispatch(event);
      await this.repo.finishStripeEvent(event.id);
    } catch (err) {
      await this.repo.releaseStripeEvent(event.id);
      throw err;
    }
  }

  private async dispatch(event: Stripe.Event): Promise<void> {
    if (this.registrationEvents && (await this.registrationEvents(event))) return;
    if (event.type === 'checkout.session.completed') {
      await this.linkCheckoutCustomer(event.data.object as Stripe.Checkout.Session);
      return;
    }
    if (event.type === 'invoice.payment_failed') {
      await this.markPastDue(event.data.object as Stripe.Invoice);
      return;
    }
    if (
      event.type !== 'customer.subscription.created' &&
      event.type !== 'customer.subscription.updated' &&
      event.type !== 'customer.subscription.deleted'
    ) {
      return;
    }
    await this.applySubscription(
      event.data.object as Stripe.Subscription,
      event.type === 'customer.subscription.deleted',
      event.created,
    );
  }

  private async linkCheckoutCustomer(session: Stripe.Checkout.Session): Promise<void> {
    if (session.mode !== 'subscription') return;
    const customerId = idOf(session.customer);
    const tenantId = session.metadata?.tenantId || session.client_reference_id || '';
    if (!customerId || !tenantId) return;
    const tenant = await this.repo.getTenant(tenantId);
    if (!tenant || tenant.deleted_at) return;
    const linked = await this.repo.rememberStripeCustomer(tenant.id, customerId);
    if (!linked) this.log.warn('stripe customer was not linked', { tenantId });
  }

  private async markPastDue(invoice: Stripe.Invoice): Promise<void> {
    const customerId = idOf(invoice.customer);
    const tenant = await this.tenantFor(customerId, null);
    if (!tenant || tenant.stripe_status === 'canceled') return;
    await this.repo.setStripeStatus(tenant.id, 'past_due');
  }

  private async applySubscription(sub: Stripe.Subscription, deleted: boolean, eventCreated: number | null): Promise<void> {
    const customerId = idOf(sub.customer);
    const tenant = await this.tenantFor(customerId, sub.metadata?.tenantId ?? null);
    if (!tenant) {
      this.log.warn('stripe subscription has no school', { subscriptionId: sub.id });
      return;
    }
    if (customerId) await this.repo.rememberStripeCustomer(tenant.id, customerId);
    const decision = decideStripeSubscription({
      status: sub.status,
      priceId: priceIdOf(sub),
      priceMap: stripePriceMap(process.env),
      currentPeriodEnd: periodEnd(sub),
      cancelAtPeriodEnd: sub.cancel_at_period_end === true,
      deleted,
      subscriptionId: sub.id,
      storedSubscriptionId: tenant.stripe_subscription_id ?? null,
      storedStatus: tenant.stripe_status ?? null,
    });
    if (decision.ignore) {
      if (decision.reconcile === 'cancel-incoming') await this.cancelExtraSubscription(sub.id);
      else this.log.info('stripe subscription ignored', { subscriptionId: sub.id, reason: decision.reason });
      return;
    }
    const written = await this.repo.applyStripeBilling(
      tenant.id,
      decision.effect,
      customerId,
      deleted ? null : sub.id,
      eventCreated,
    );
    if (written === 'duplicate') await this.cancelExtraSubscription(sub.id);
  }

  /** Stop a second paid subscription. Academic data is not touched. */
  private async cancelExtraSubscription(subscriptionId: string): Promise<void> {
    const secrets = this.secrets();
    if (!secrets) throw new Error('Stripe billing is not configured');
    const stripe = stripeClients.create(secrets.key);
    await stripe.subscriptions.cancel(subscriptionId, { prorate: false, invoice_now: false });
    this.log.info('duplicate stripe subscription cancelled', { subscriptionId });
  }

  private async tenantFor(customerId: string | null, metadataTenant: string | null) {
    const fromCustomer = customerId ? await this.repo.findTenantIdByStripeCustomer(customerId) : null;
    const claimed = metadataTenant?.trim() || null;
    if (claimed && fromCustomer && claimed !== fromCustomer) {
      this.log.warn('stripe tenant does not match the customer', { claimed, fromCustomer });
      return null;
    }
    const id = fromCustomer ?? claimed;
    if (!id) return null;
    const tenant = await this.repo.getTenant(id);
    if (!tenant || tenant.deleted_at) return null;
    return tenant;
  }

  private async customerId(
    stripe: Stripe,
    tenantId: string,
    name: string,
    existing: string | null,
    email: string,
    link: (customerId: string) => Promise<boolean> = (customerId) => this.repo.rememberStripeCustomer(tenantId, customerId),
  ): Promise<string> {
    if (existing) return existing;
    const customer = await stripe.customers.create({
      email,
      name,
      metadata: { tenantId },
    });
    const linked = await link(customer.id);
    if (!linked) throw new Error('school not found');
    return customer.id;
  }

  private secrets(): { key: string; webhook: string } | null {
    if (deploymentMode() === 'local') return null;
    const key = process.env.STRIPE_SECRET_KEY?.trim() ?? '';
    const webhook = process.env.STRIPE_WEBHOOK_SECRET?.trim() ?? '';
    if (!key || !webhook) return null;
    return { key, webhook };
  }
}

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === 'string' ? value : value.id;
}

function priceIdOf(sub: Stripe.Subscription): string | null {
  const ids = (sub.items?.data ?? [])
    .map((item) => (typeof item.price === 'string' ? item.price : item.price?.id ?? null))
    .filter((id): id is string => Boolean(id));
  const known = stripePriceMap(process.env);
  return ids.find((id) => known.has(id)) ?? ids[0] ?? null;
}

function periodEnd(sub: Stripe.Subscription): number | null {
  const top = (sub as Stripe.Subscription & { current_period_end?: number }).current_period_end;
  if (typeof top === 'number') return top;
  const item = sub.items?.data?.[0] as { current_period_end?: number } | undefined;
  return typeof item?.current_period_end === 'number' ? item.current_period_end : null;
}

/** https origin, or loopback http. The browser does not choose this. */
export function returnOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('invalid return url');
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('invalid return url');
  }
  return url.origin;
}
