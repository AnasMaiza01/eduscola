import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  BILLING_INTERVALS,
  REGISTRATION_STATUSES,
  SUBSCRIPTION_TIERS,
  type BillingInterval,
  type RequestEnvelope,
  type ResponseEnvelope,
  type SubscriptionTier,
} from '@eduscola/contracts';
import { EventBus, LoggerService } from '@eduscola/bus';
import { v4 as uuid } from 'uuid';
import { SelfRegistrationService } from './self-registration.service';

const str = (v: unknown): string => (v == null ? '' : String(v));
const opt = (v: unknown): string | undefined => (v == null || v === '' ? undefined : String(v));

function tierOf(v: unknown): SubscriptionTier | undefined {
  return SUBSCRIPTION_TIERS.includes(v as SubscriptionTier) ? (v as SubscriptionTier) : undefined;
}
function intervalOf(v: unknown): BillingInterval | undefined {
  return BILLING_INTERVALS.includes(v as BillingInterval) ? (v as BillingInterval) : undefined;
}

/**
 * Bus surface of paid self-service registration. The gateway validates every
 * body with the zod schemas first; each field is still re-read here by name,
 * so a field missing below never reaches the service.
 */
@Injectable()
export class SelfRegistrationRpc implements OnModuleInit {
  private readonly log;

  constructor(
    private readonly bus: EventBus,
    private readonly service: SelfRegistrationService,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('self-registration-rpc');
  }

  async onModuleInit(): Promise<void> {
    const on = (op: string, fn: (p: Record<string, unknown>) => Promise<unknown>) =>
      this.bus.respond('core', op, 1, (req) => this.handle(req, fn));

    await on('registrationPlans', async () => this.service.plans());
    await on('registrationCodeAvailable', async (p) => this.service.codeAvailable(str(p.code)));
    await on('registrationCreate', async (p) => {
      const tier = tierOf(p.tier);
      const interval = intervalOf(p.interval);
      if (!tier || !interval) throw new Error('invalid plan');
      return this.service.create({
        tenantName: str(p.tenantName),
        orgType: str(p.orgType),
        country: str(p.country),
        contactEmail: str(p.contactEmail),
        phone: opt(p.phone),
        language: p.language === 'en' ? 'en' : 'fr',
        tenantCode: str(p.tenantCode),
        timezone: opt(p.timezone),
        adminFullName: str(p.adminFullName),
        adminEmail: str(p.adminEmail),
        passwordHash: str(p.passwordHash),
        tier,
        interval,
        ipHash: opt(p.ipHash),
      });
    });
    await on('registrationVerifyEmail', async (p) => this.service.verifyEmail(str(p.token)));
    await on('registrationResend', async (p) => this.service.resendVerification(str(p.email)));
    await on('registrationStatus', async (p) => ({
      registration: await this.service.status(str(p.id), str(p.accessToken)),
    }));
    await on('registrationCheckout', async (p) =>
      this.service.checkout(str(p.id), str(p.accessToken), { tier: tierOf(p.tier), interval: intervalOf(p.interval) }),
    );

    // Backoffice. The gateway's SuperAdminGuard is the gate; the actor is audited.
    const actor = (p: Record<string, unknown>) => ({
      actorUserId: opt(p.actorUserId) ?? null,
      actorEmail: opt(p.actorEmail) ?? null,
    });
    await on('adminListRegistrations', async (p) => {
      const status = REGISTRATION_STATUSES.includes(p.status as never) ? String(p.status) : null;
      const limit = Number(p.limit ?? 200);
      return this.service.adminList(status, Number.isFinite(limit) ? limit : 200);
    });
    await on('adminRetryRegistration', async (p) => ({ registration: await this.service.adminRetry(str(p.id), actor(p)) }));
    await on('adminCancelRegistration', async (p) => ({ registration: await this.service.adminCancel(str(p.id), actor(p)) }));

    this.log.info('self-registration RPC responders registered', { operations: 10 });
  }

  private async handle(
    req: RequestEnvelope,
    fn: (payload: Record<string, unknown>) => Promise<unknown>,
  ): Promise<ResponseEnvelope> {
    try {
      const payload = (await fn(req.payload ?? {})) as Record<string, unknown>;
      return { id: uuid(), correlationId: req.correlationId, ok: true, payload };
    } catch (err) {
      return {
        id: uuid(),
        correlationId: req.correlationId,
        ok: false,
        error: { code: 'REGISTRATION_ERROR', message: (err as Error).message },
      };
    }
  }
}
