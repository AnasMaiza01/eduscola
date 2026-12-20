import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { deploymentMode } from '@eduscola/bus';
import {
  RegistrationAccessTokenSchema,
  RegistrationCheckoutSchema,
  RegistrationIdSchema,
  RegistrationResendSchema,
  RegistrationVerifySchema,
  SelfRegistrationSchema,
  validatePassword,
} from '@eduscola/contracts';
import { AuthService } from '../auth/auth.service';
import { clientIp } from '../client-ip';
import { CoreClient } from '../core-client.service';
import { AntiSpamService } from '../leads/anti-spam.service';

type PublicRequest = { headers?: Record<string, string>; ip?: string; socket?: { remoteAddress?: string }; tenantCode?: unknown };

function envNum(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Core errors cross the bus as plain messages; map them by wording, like every gateway controller. */
function mapError(e: unknown): never {
  const msg = (e as Error).message ?? 'request failed';
  if (/not available on this installation|not configured/i.test(msg)) throw new ServiceUnavailableException(msg);
  if (/not found/i.test(msg)) throw new NotFoundException('Registration not found');
  if (/already exists/i.test(msg)) throw new ConflictException(msg);
  if (/too many/i.test(msg)) throw new HttpException(msg, HttpStatus.TOO_MANY_REQUESTS);
  if (/already recorded/i.test(msg)) throw new ConflictException(msg);
  if (/confirm your email|expired|cannot be bought|invalid|reserved/i.test(msg)) throw new BadRequestException(msg);
  throw new ServiceUnavailableException('Registration could not be processed. Please try again.');
}

/**
 * Paid self-service registration (public, main site only).
 *
 *   GET  /registrations/plans               prices read from Stripe by core
 *   GET  /registrations/code-availability   is a workspace code free
 *   POST /registrations                     create a pending registration, email a link
 *   POST /registrations/verify-email        redeem the link → access token
 *   POST /registrations/resend              new link (same answer whatever the address)
 *   GET  /registrations/:id                 status, with X-Registration-Token
 *   POST /registrations/:id/checkout        Stripe Checkout url, with X-Registration-Token
 *
 * The gateway hashes the password (Argon2id) and never sends the plaintext to
 * core. The access token is the proof of ownership: the id alone opens nothing.
 * A school is created by core from a Stripe-verified payment, never from here.
 */
@Controller('registrations')
export class RegistrationController {
  constructor(
    private readonly core: CoreClient,
    private readonly auth: AuthService,
    private readonly antiSpam: AntiSpamService,
  ) {}

  @Get('plans')
  async plans() {
    try {
      return await this.core.registrationPlans();
    } catch (e) {
      mapError(e);
    }
  }

  @Get('code-availability')
  async codeAvailability(@Query('code') code: string | undefined, @Req() req?: PublicRequest) {
    this.limit(req, 'reg-code', envNum('REGISTRATION_CODE_CHECKS_PER_IP', 60), 10 * 60_000);
    const value = (code ?? '').trim().toLowerCase().replace(/-/g, '_');
    if (!value || value.length > 40) return { available: false };
    try {
      return await this.core.registrationCodeAvailable(value);
    } catch (e) {
      mapError(e);
    }
  }

  @Post()
  async create(@Body() body: unknown, @Req() req?: PublicRequest) {
    this.apexOnly(req);
    this.limit(req, 'reg-create', envNum('REGISTRATIONS_PER_IP', 5), envNum('REGISTRATION_WINDOW_MS', 60 * 60_000));
    const raw = (body ?? {}) as Record<string, unknown>;
    // Hidden field a person never fills. A bot that fills it gets the normal answer and nothing happens.
    if (typeof raw.website === 'string' && raw.website.trim()) return { id: null, accessToken: null, status: 'pending_email' };
    const parsed = SelfRegistrationSchema.safeParse(raw);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid registration details');
    const policy = validatePassword(parsed.data.password);
    if (!policy.ok) throw new BadRequestException(policy.errors.join(' '));
    const { password, acceptTerms: _t, acceptPrivacy: _p, ...rest } = parsed.data;
    const passwordHash = await this.auth.hashPassword(password);
    try {
      return await this.core.registrationCreate({ ...rest, passwordHash, ipHash: this.ipHash(req) });
    } catch (e) {
      mapError(e);
    }
  }

  @Post('verify-email')
  @HttpCode(200)
  async verifyEmail(@Body() body: unknown, @Req() req?: PublicRequest) {
    this.limit(req, 'reg-verify', envNum('REGISTRATION_VERIFY_PER_IP', 20), 15 * 60_000);
    const parsed = RegistrationVerifySchema.safeParse(body);
    if (!parsed.success) return { result: 'invalid' };
    try {
      return await this.core.registrationVerifyEmail(parsed.data.token);
    } catch (e) {
      mapError(e);
    }
  }

  @Post('resend')
  @HttpCode(200)
  async resend(@Body() body: unknown, @Req() req?: PublicRequest) {
    this.limit(req, 'reg-resend', envNum('REGISTRATION_RESEND_PER_IP', 3), 15 * 60_000);
    const parsed = RegistrationResendSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('invalid email');
    // Same answer whatever happens: it must not say whether the address registered.
    await this.core.registrationResend(parsed.data.email).catch(() => undefined);
    return { ok: true };
  }

  @Get(':id')
  async status(@Param('id') id: string, @Headers('x-registration-token') token: string | undefined, @Req() req?: PublicRequest) {
    this.limit(req, 'reg-status', envNum('REGISTRATION_STATUS_PER_IP', 240), 10 * 60_000);
    const access = this.access(id, token);
    try {
      return { registration: await this.core.registrationStatus(access.id, access.token) };
    } catch (e) {
      mapError(e);
    }
  }

  @Post(':id/checkout')
  @HttpCode(200)
  async checkout(
    @Param('id') id: string,
    @Headers('x-registration-token') token: string | undefined,
    @Body() body: unknown,
    @Req() req?: PublicRequest,
  ) {
    this.limit(req, 'reg-checkout', envNum('REGISTRATION_CHECKOUTS_PER_IP', 20), 60 * 60_000);
    const access = this.access(id, token);
    const parsed = RegistrationCheckoutSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException('invalid plan');
    try {
      return await this.core.registrationCheckout(access.id, access.token, parsed.data);
    } catch (e) {
      mapError(e);
    }
  }

  /** Creating an organisation is a main-site action, like POST /auth/register. */
  private apexOnly(req?: PublicRequest): void {
    if (deploymentMode() === 'local') throw new ForbiddenException('Online registration is not available on this installation.');
    const tenantCtx = req?.tenantCode;
    if (typeof tenantCtx === 'string' && tenantCtx.trim()) {
      throw new ForbiddenException('Registration is only available on the main site.');
    }
  }

  private access(id: string, token: string | undefined): { id: string; token: string } {
    const idOk = RegistrationIdSchema.safeParse(id);
    const tokenOk = RegistrationAccessTokenSchema.safeParse(token ?? '');
    if (!idOk.success || !tokenOk.success) throw new NotFoundException('Registration not found');
    return { id: idOk.data, token: tokenOk.data };
  }

  private limit(req: PublicRequest | undefined, bucket: string, max: number, windowMs: number): void {
    if (this.antiSpam.throttle(`${bucket}:${clientIp(req, 'unknown')}`, max, windowMs)) {
      throw new HttpException('Too many requests. Please wait a few minutes and try again.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  /** The address is kept only as a keyed digest, to spot abuse without storing it. */
  private ipHash(req?: PublicRequest): string {
    return createHash('sha256')
      .update(`${process.env.AUTH_SECRET ?? ''}:${clientIp(req, 'unknown')}`)
      .digest('hex');
  }
}
