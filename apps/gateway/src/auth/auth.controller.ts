import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { v4 as uuid } from 'uuid';
import { deploymentMode, publicAppBaseUrl } from '@eduscola/bus';
import {
  RegisterSchema,
  CreateSchoolSchema,
  ChangePasswordSchema,
  AdminResetPasswordSchema,
  AdminSetPasswordSchema,
  VerifyEmailSchema,
  ResendVerificationSchema,
  ForgotPasswordSchema,
  ResetPasswordSchema,
  normaliseTenantCode,
  MfaVerifySchema,
  MfaDisableSchema,
  MfaLoginSchema,
  MfaRecoverySchema,
  validatePassword,
  normalizeRolePermissions,
} from '@eduscola/contracts';
import { accountForCredentials, setSchoolPassword } from './school-account';
import { tenantAppUrl } from './tenant-app-url';
import { CoreClient, UserRecord } from '../core-client.service';
import { AuthService, UserClaims } from './auth.service';
import { AuthGuard } from './auth.guard';
import { RolesGuard } from './roles.guard';
import { Roles } from './roles.decorator';
import { TokenBlacklistService } from './token-blacklist.service';
import { MfaService } from './mfa.service';
import { SessionService } from './session.service';
import { sessionFingerprint, fingerprintingEnabled } from './session-fingerprint';
import { clientIp } from '../client-ip';
import { AntiSpamService } from '../leads/anti-spam.service';
import { TenantResolver } from '../tenancy/tenant-resolver.service';
import { ScopeService } from '../scope/scope.service';

/**
 * The auth doors:
 *
 *   POST /auth/register  self-service — create a NEW organization + its first
 *                        Admin user in one call (no tenantId required), get a JWT
 *   POST /auth/login     exchange credentials for a JWT
 *   GET  /auth/me        read back who you are, straight from the verified JWT
 *
 * Accounts live in the control-plane `users` table; passwords are Argon2id, tokens
 * are HS256 JWTs. Each account is bound to one tenant, which is what routes every
 * later request into the right school's schema.
 */
/**
 * Whether email verification is ENFORCED at the door. Read dynamically (not
 * cached) so tests can toggle it and a deployment can flip it without a rebuild.
 * Default OFF → fully non-breaking: existing tenants behave exactly as before
 * until an operator opts in with EMAIL_VERIFICATION_ENFORCED=true.
 */
export function verificationEnforced(): boolean {
  return process.env.EMAIL_VERIFICATION_ENFORCED === 'true';
}

/**
 * Whether email verification is ENFORCED specifically for Admin accounts,
 * independently of the global switch above. Default OFF → non-breaking. Set
 * ADMIN_EMAIL_VERIFICATION_ENFORCED=true to require every Admin to activate
 * their email before signing in WITHOUT forcing it on Teachers/Students/Parents
 * (leave EMAIL_VERIFICATION_ENFORCED off to keep non-admins unenforced).
 */
export function adminVerificationEnforced(): boolean {
  return process.env.ADMIN_EMAIL_VERIFICATION_ENFORCED === 'true';
}

/**
 * Whether POST /auth/register may create a school WITHOUT a payment. Default
 * OFF: the public signup is the paid registration. The e2e harness and dev set
 * FREE_REGISTRATION=true. Read dynamically, like the switches above.
 */
export function freeRegistrationAllowed(): boolean {
  return process.env.FREE_REGISTRATION === 'true';
}

/** Effective email-verification requirement for a user of the given role. */
export function mustVerifyEmail(role: string | null | undefined): boolean {
  return verificationEnforced() || (adminVerificationEnforced() && role === 'Admin');
}

/**
 * Always-on throttles for the self-service password-reset endpoints (they are
 * public, and one of them sends mail on demand). Independent of the opt-in
 * RATE_LIMIT middleware: a reset flow that only rate-limits when an operator
 * remembers to switch it on is a mail-bomb relay and a token-guessing oracle.
 *
 * REQUESTS are capped tighter than redemption attempts, which looks backwards
 * until you count what each one costs: guessing a 256-bit token is hopeless at
 * any rate, whereas every request delivers an unwanted email to a real person.
 */
// Read DYNAMICALLY, not captured at module load — same reason
// verificationEnforced() above is a function: a value frozen at import time
// cannot be tuned by an operator without a restart, and cannot be exercised at
// all by a test that configures the process after the module is loaded.
function envNum(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
const resetRequestsPerIp = () => envNum('RESET_REQUESTS_PER_IP', 5);
const resetAttemptsPerIp = () => envNum('RESET_ATTEMPTS_PER_IP', 10);
const resetWindowMs = () => envNum('RESET_WINDOW_MS', 15 * 60 * 1000);

/** Client IP for audit + fingerprinting — see client-ip.ts (spoof-resistant). */
function clientIpOf(req?: { headers?: Record<string, string>; ip?: string; socket?: { remoteAddress?: string } }): string {
  return clientIp(req, 'unknown');
}

@Controller('auth')
export class AuthController {
  private readonly log = new Logger('auth');

  constructor(
    private readonly auth: AuthService,
    private readonly core: CoreClient,
    private readonly blacklist: TokenBlacklistService,
    private readonly antiSpam: AntiSpamService,
    private readonly mfa: MfaService,
    private readonly sessions: SessionService,
    private readonly tenants: TenantResolver,
    private readonly scope: ScopeService,
  ) {}

  /**
   * Reject weak passwords per the active policy (no-op on the legacy default).
   * Reports every violation at once (not just the first) — under the strict
   * policy a password can fail length AND multiple character-class checks
   * simultaneously, and showing only one left the caller unaware of the rest.
   */
  private enforcePasswordPolicy(password: string): void {
    const { ok, errors } = validatePassword(password);
    if (!ok) throw new BadRequestException(errors.join(' '));
  }

  /**
   * Set the session JWT as an httpOnly cookie (Phase 2). Sent automatically by the
   * browser on every request; ContextMiddleware accepts it OR the Bearer header
   * (dual-mode → non-breaking for the current SPA + all e2e). Secure defaults on
   * (set AUTH_COOKIE_SECURE=false only for plain-http local dev).
   */
  private setSessionCookie(res: Response | undefined, token: string): void {
    res?.cookie?.('token', token, {
      httpOnly: true,
      secure: process.env.AUTH_COOKIE_SECURE !== 'false',
      sameSite: 'strict',
      path: '/',
      maxAge: Number(process.env.JWT_EXPIRY ?? 28800) * 1000,
    });
  }
  private clearSessionCookie(res: Response | undefined): void {
    res?.clearCookie?.('token', { path: '/' });
  }

  /**
   * The school a public request is about: the code typed in the form, else the
   * school whose address it came from, else none (the main site).
   */
  private requestedSchool(bodyCode: string | undefined, req?: unknown): string | null {
    return normaliseTenantCode(bodyCode ?? '') || this.tenants.resolveFromRequest((req ?? {}) as { headers?: Record<string, string> }) || null;
  }

  /**
   * Issue a full session for an authenticated user: compute the (optional) device
   * fingerprint + MFA-grace claims, mint the JWT, set the cookie, record the
   * trusted device, and return the token + user summary. Shared by login,
   * mfa/login, mfa/recovery, and register.
   */
  private async issueSession(
    user: UserRecord,
    school: string,
    req: { headers?: Record<string, string>; ip?: string; socket?: { remoteAddress?: string } } | undefined,
    res: Response | undefined,
    deviceId?: string,
  ): Promise<{ token: string; user: { userId: string; tenantId: string; school: string; role: string | null } }> {
    if (fingerprintingEnabled()) {
      const fp = sessionFingerprint({ userAgent: req?.headers?.['user-agent'], ip: clientIpOf(req) });
      await this.recordDevice(user.id, fp, deviceId).catch(() => undefined);
    }
    const token = this.sessions.buildToken(user, req);
    this.setSessionCookie(res, token);
    return { token, user: { userId: user.id, tenantId: user.tenant_id as string, school, role: user.role ?? null } };
  }

  /** Record/refresh a trusted device entry (best-effort, capped at 20). */
  private async recordDevice(userId: string, fp: string, deviceId?: string): Promise<void> {
    const devices = await this.core.getTrustedDevices(userId);
    const now = new Date().toISOString();
    const existing = devices.find((d) => d.fp === fp);
    if (existing) existing.lastSeen = now;
    else devices.push({ id: deviceId || uuid(), fp, lastSeen: now });
    await this.core.setTrustedDevices(userId, devices.slice(-20));
  }

  @Post('register')
  async register(
    @Body() body: unknown,
    @Req() req?: { headers?: Record<string, string>; ip?: string; socket?: { remoteAddress?: string } },
    @Res({ passthrough: true }) res?: Response,
  ) {
    // A local installation creates its school through the one-time setup token,
    // not through the public cloud signup. Cloud is unchanged.
    if (deploymentMode() === 'local' && process.env.LOCAL_ALLOW_PUBLIC_REGISTER !== 'true') {
      throw new ForbiddenException('Public registration is disabled on this installation.');
    }
    // Cloud schools are created by the paid registration (POST /registrations):
    // this door makes a school with no payment, so it stays shut unless an
    // operator opens it (dev, the e2e harness). Local installs keep their switch above.
    if (deploymentMode() !== 'local' && !freeRegistrationAllowed()) {
      throw new ForbiddenException('Registration requires a subscription. Create your organization from the registration page.');
    }
    // Registration CREATES A NEW ORGANISATION — an apex-only action. If the
    // request arrives with a tenant context (X-Tenant-Code header or a tenant
    // subdomain, stamped onto req.tenantCode by SubdomainTenantResolver), it came
    // from an institution's own sign-in page, where signup is not offered — refuse
    // it. A bare apex request has no tenantCode and proceeds normally. This is the
    // server-side half of the rule; the SPA also hides the route + link.
    const tenantCtx = (req as { tenantCode?: unknown } | undefined)?.tenantCode;
    if (typeof tenantCtx === 'string' && tenantCtx.trim()) {
      throw new ForbiddenException(
        'Registration is not available from an organisation sign-in page. Create a new organisation at the main site.',
      );
    }

    // Normalise the tenant code (lowercase) BEFORE validation so the schema-safe
    // regex sees the final value, then validate the whole registration payload.
    const raw = (body ?? {}) as Record<string, unknown>;
    const normalized = {
      ...raw,
      tenantCode: typeof raw.tenantCode === 'string' ? raw.tenantCode.trim().toLowerCase() : raw.tenantCode,
    };
    const parsed = RegisterSchema.safeParse(normalized);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid registration details');
    }
    const {
      email,
      password,
      tenantName,
      tenantCode,
      userFullName,
      timezone,
      phone,
      orgType,
      country,
      language,
      contactPerson,
      acceptTerms,
      acceptPrivacy,
    } = parsed.data;
    this.enforcePasswordPolicy(password);

    // An address that already has an account creates its next school from inside the
    // app (POST /auth/schools), where the person has proved who they are. This route
    // is public, so it answers 409 instead.
    if ((await this.core.listAccountsByEmail(email)).length > 0) {
      throw new ConflictException(
        'An account with this email already exists. Sign in and create your organisation from your dashboard.',
      );
    }

    // Consent is timestamped HERE, at the moment we accept it — the client's
    // clock is not evidence of anything.
    const now = new Date().toISOString();

    // Provision the whole organization atomically in the core service. Crypto
    // (the password hash) is computed here and never leaves the gateway as plaintext.
    const userId = uuid();
    const passwordHash = await this.auth.hashPassword(password);
    let result: { tenantId: string; userId: string; role: string };
    try {
      result = await this.core.createTenantWithAdmin({
        tenantName,
        tenantCode,
        email,
        passwordHash,
        userId,
        userFullName,
        timezone,
        phone,
        orgType,
        country,
        language,
        contactPerson,
        termsAcceptedAt: acceptTerms ? now : undefined,
        privacyAcceptedAt: acceptPrivacy ? now : undefined,
      });
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.includes('already exists')) throw new ConflictException(msg);
      throw new BadRequestException(msg);
    }

    // Send the account-activation email (best-effort; never fails the signup).
    await this.core.requestEmailVerification(result.userId).catch(() => false);

    // When verification is enforced (globally, or for Admins specifically —
    // registration always creates an Admin), DON'T auto-login the new Admin:
    // they must click the emailed link first. The web app shows a "check your
    // inbox" notice.
    if (mustVerifyEmail(result.role)) {
      return { verificationRequired: true, email };
    }

    // Not enforced → behave as before: issue a JWT (+ cookie) and land them in the
    // dashboard. Load the freshly-created row so the session carries the right
    // mfa/grace claims.
    const created = await this.core.getUserById(result.userId);
    if (created) return this.issueSession(created, tenantName, req, res);
    // Fallback (should not happen): mint a minimal token without the extra claims.
    const token = this.auth.issueToken({
      userId: result.userId,
      email,
      tenantId: result.tenantId,
      role: result.role,
      emailVerified: false,
    });
    return {
      token,
      user: { userId: result.userId, tenantId: result.tenantId, school: tenantName, role: result.role },
    };
  }

  @Post('login')
  async login(
    @Body() body: { username?: string; email?: string; password?: string; deviceId?: string; tenantCode?: string },
    @Req() req?: { headers?: Record<string, string>; ip?: string; socket?: { remoteAddress?: string } },
    @Res({ passthrough: true }) res?: Response,
  ) {
    // `username` is accepted for backward compat with the current frontend; it is
    // looked up as the account's email/identifier.
    const identifier = (body.email ?? body.username ?? '').trim();
    const password = body.password ?? '';

    // One account per school: on {code}.<domain> (or with a code typed) only THAT
    // school's account counts; on the main site, the one this password opens.
    const user = await accountForCredentials(
      this.core,
      (hash, plain) => this.auth.verifyPassword(hash, plain),
      identifier,
      password,
      this.requestedSchool(body.tenantCode, req),
    );
    // No account in this school and a wrong password yield the same 401: a school's
    // sign-in page never tells that the address exists somewhere else.
    if (!user) {
      // Structured, greppable audit line so fail2ban (deploy/security) can ban a
      // brute-forcing IP. Never logs the password; the identifier aids triage.
      this.log.warn(`AUTH_FAIL ip=${clientIpOf(req)} id=${identifier || '-'}`);
      throw new UnauthorizedException('Wrong username or password');
    }
    if (!user.tenant_id) throw new UnauthorizedException('User is not assigned to a school');

    const tenant = await this.core.getTenant(user.tenant_id as string);
    if (!tenant) throw new UnauthorizedException(`School "${user.tenant_id}" is not set up`);

    // Soft-deleted tenant (0035): members are locked out for the whole 15-day
    // undo window — the data is hidden and doomed. A platform owner must still
    // be able to sign in to restore the organization (mirrors suspension).
    if (tenant.deleted_at && !user.is_super_admin) {
      throw new ForbiddenException('This school has been deleted. Please contact your administrator.');
    }

    // Suspension kill-switch (Super Admin backoffice, 0022). A suspended USER is
    // locked out unconditionally; a suspended TENANT locks out its members — but
    // never a platform owner, who must still sign in to lift the suspension.
    if (user.is_suspended) {
      throw new ForbiddenException('This account has been suspended.');
    }
    if (tenant.is_suspended && !user.is_super_admin) {
      throw new ForbiddenException('This organization has been suspended. Contact the platform administrator.');
    }

    // Email-verification gate (opt-in). An unverified user cannot sign in; we
    // re-send a fresh activation link on the attempt so a stale/expired one is
    // never a dead end, then answer 403 with a clear, actionable message.
    if (mustVerifyEmail(user.role) && !user.email_verified) {
      await this.core.requestEmailVerification(user.id).catch(() => undefined);
      throw new ForbiddenException(
        'Please verify your email before signing in. We just sent you a new verification link.',
      );
    }

    // MFA second factor: if the account has TOTP active, password success only
    // earns a short-lived challenge token — the real session is issued after the
    // OTP step (POST /auth/mfa/login or /auth/mfa/recovery).
    if (user.mfa_enabled) {
      return { mfaRequired: true, mfaToken: this.auth.issueMfaChallenge(user.id, user.tenant_id as string) };
    }

    return this.issueSession(user, tenant.name, req, res, body.deviceId);
  }

  // ── MFA (Phase 2) ─────────────────────────────────────────────────────────

  /**
   * Begin MFA enrolment: generate + persist a TOTP secret, return the QR + secret.
   * An account that ALREADY has MFA must send its current OTP, because this
   * replaces the live secret. Read from the database: the token's `mfaEnabled`
   * is a snapshot, still false in the session that did the enrolling.
   */
  @UseGuards(AuthGuard)
  @Post('mfa/setup')
  @HttpCode(200)
  async mfaSetup(@Req() req: { user?: UserClaims }, @Body() body: unknown) {
    const u = req.user as UserClaims;
    const account = await this.core.getUserById(u.userId);
    if (!account) throw new UnauthorizedException('account unavailable');
    if (account.mfa_enabled) {
      const parsed = MfaVerifySchema.safeParse(body);
      if (!parsed.success) {
        throw new BadRequestException('MFA is already active: enter your current 6-digit code to set it up again');
      }
      const current = await this.core.getMfaSecret(u.userId);
      if (!current || !this.mfa.verifyTotp(current, parsed.data.otp)) throw new UnauthorizedException('Invalid code');
    }
    const { base32, otpauthUrl } = this.mfa.generateSecret(u.email);
    await this.core.setMfaSecret(u.userId, base32);
    return { qrDataUrl: await this.mfa.qrDataUrl(otpauthUrl), secret: base32, otpauthUrl };
  }

  /** Confirm the first OTP → enable MFA and return the one-time recovery codes. */
  @UseGuards(AuthGuard)
  @Post('mfa/verify')
  @HttpCode(200)
  async mfaVerify(@Req() req: { user?: UserClaims }, @Body() body: unknown) {
    const parsed = MfaVerifySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid code');
    const u = req.user as UserClaims;
    const secret = await this.core.getMfaSecret(u.userId);
    if (!secret || !this.mfa.verifyTotp(secret, parsed.data.otp)) throw new UnauthorizedException('Invalid code');
    const { codes, hashes } = await this.mfa.generateRecoveryCodes();
    await this.core.enableMfa(u.userId, hashes);
    // MFA change → log out every other session; the caller keeps this one.
    this.blacklist.bumpUser(u.userId);
    return { enabled: true, recoveryCodes: codes };
  }

  /** Disable MFA (requires a current OTP). Logs out all sessions. */
  @UseGuards(AuthGuard)
  @Post('mfa/disable')
  @HttpCode(200)
  async mfaDisable(@Req() req: { user?: UserClaims }, @Body() body: unknown) {
    const parsed = MfaDisableSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid code');
    const u = req.user as UserClaims;
    const secret = await this.core.getMfaSecret(u.userId);
    if (!secret || !this.mfa.verifyTotp(secret, parsed.data.otp)) throw new UnauthorizedException('Invalid code');
    await this.core.disableMfa(u.userId);
    this.blacklist.bumpUser(u.userId);
    return { disabled: true };
  }

  /** Complete login with a TOTP code (after /auth/login returned mfaRequired). */
  @Post('mfa/login')
  @HttpCode(200)
  async mfaLogin(
    @Body() body: unknown,
    @Req() req?: { headers?: Record<string, string>; ip?: string; socket?: { remoteAddress?: string } },
    @Res({ passthrough: true }) res?: Response,
  ) {
    const parsed = MfaLoginSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid request');
    const challenge = this.auth.verifyMfaChallenge(parsed.data.mfaToken);
    if (!challenge) throw new UnauthorizedException('MFA session expired — sign in again');
    const secret = await this.core.getMfaSecret(challenge.userId);
    if (!secret || !this.mfa.verifyTotp(secret, parsed.data.otp)) {
      this.log.warn(`AUTH_FAIL ip=${clientIpOf(req)} id=mfa:${challenge.userId}`);
      throw new UnauthorizedException('Invalid code');
    }
    return this.completeChallengeSession(challenge, req, res, parsed.data.deviceId);
  }

  /** Complete login with a one-time recovery code (consumes it). */
  @Post('mfa/recovery')
  @HttpCode(200)
  async mfaRecovery(
    @Body() body: unknown,
    @Req() req?: { headers?: Record<string, string>; ip?: string; socket?: { remoteAddress?: string } },
    @Res({ passthrough: true }) res?: Response,
  ) {
    const parsed = MfaRecoverySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid request');
    const challenge = this.auth.verifyMfaChallenge(parsed.data.mfaToken);
    if (!challenge) throw new UnauthorizedException('MFA session expired — sign in again');
    const hashes = await this.core.getRecoveryHashes(challenge.userId);
    let matchIdx = -1;
    for (let i = 0; i < hashes.length; i++) {
      if (await this.mfa.verifyRecovery(hashes[i], parsed.data.code)) {
        matchIdx = i;
        break;
      }
    }
    if (matchIdx < 0) {
      this.log.warn(`AUTH_FAIL ip=${clientIpOf(req)} id=recovery:${challenge.userId}`);
      throw new UnauthorizedException('Invalid recovery code');
    }
    // Single-use: remove the consumed code.
    await this.core.setRecoveryHashes(challenge.userId, hashes.filter((_, i) => i !== matchIdx));
    return this.completeChallengeSession(challenge, req, res, parsed.data.deviceId);
  }

  /** Shared tail for mfa/login + mfa/recovery: load the account the password step opened and issue its session. */
  private async completeChallengeSession(
    challenge: { userId: string; tenantId: string },
    req: { headers?: Record<string, string>; ip?: string; socket?: { remoteAddress?: string } } | undefined,
    res: Response | undefined,
    deviceId?: string,
  ) {
    const user = await this.core.getUserForTenant(challenge.userId, challenge.tenantId);
    if (!user || !user.tenant_id) throw new UnauthorizedException('account unavailable');
    const tenant = await this.core.getTenant(user.tenant_id);
    return this.issueSession(user, tenant?.name ?? '', req, res, deviceId);
  }

  /**
   * POST /auth/schools — a signed-in account creates ANOTHER school and becomes
   * its Admin, with no platform-owner involvement.
   *
   * This is the in-app twin of /auth/register, and it exists because the two
   * halves of "self-service" were previously split: a stranger could create an
   * organisation from the public site, while an existing CUSTOMER had to ask a
   * super admin to create their second one. Asking permission is now reserved
   * for the thing that actually costs money — see POST /subscription/requests.
   *
   * Any authenticated role may do this. The gate would be meaningless anyway
   * (the same person can create an unlimited number of organisations from the
   * public signup form with a second email address), and a Teacher at one
   * school opening their own is a real case. The new school is theirs alone:
   * nothing about the CURRENT school is read, written or carried over.
   *
   * Every new school starts on `starter`, like every registration.
   */
  @UseGuards(AuthGuard)
  @Post('schools')
  async createSchool(
    @Body() body: unknown,
    @Req() req: { user?: UserClaims; headers?: Record<string, string>; ip?: string; socket?: { remoteAddress?: string } },
    @Res({ passthrough: true }) res?: Response,
  ) {
    const u = req.user as UserClaims;

    // Provisioning a school creates a Postgres schema and runs every plugin's
    // migrations into it — expensive enough that an unthrottled authenticated
    // loop is a denial-of-service against the database, not just noise. Always
    // on, like the password-reset throttles and for the same reason: protection
    // that only works when an operator remembers to enable it is not protection.
    if (this.antiSpam.throttle(`schools:${u.userId}`, envNum('SCHOOLS_PER_USER_PER_DAY', 5), 86_400_000)) {
      throw new BadRequestException(
        'You have created several organisations recently. Please try again later or contact support.',
      );
    }

    const raw = (body ?? {}) as Record<string, unknown>;
    const parsed = CreateSchoolSchema.safeParse({
      ...raw,
      tenantCode: typeof raw.tenantCode === 'string' ? raw.tenantCode.trim().toLowerCase() : raw.tenantCode,
    });
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid organisation details');
    }

    let created: { tenantId: string; userId: string; role: string };
    try {
      created = await this.core.createSchoolForUser({
        // From the verified token, never the body.
        userId: u.userId,
        tenantName: parsed.data.tenantName,
        tenantCode: parsed.data.tenantCode,
        timezone: parsed.data.timezone,
        orgType: parsed.data.orgType,
        country: parsed.data.country,
        language: parsed.data.language,
      });
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.includes('already exists')) throw new ConflictException(msg);
      throw new BadRequestException(msg);
    }

    this.log.log(`school ${created.tenantId} created by ${u.email}`);
    // The new school has its own account for this person: answer with a session for it,
    // and the app moves there. The cookie is replaced only on the main site: a school's
    // address keeps its own session.
    const [account, school] = await Promise.all([
      this.core.getUserForTenant(created.userId, created.tenantId),
      this.core.getTenant(created.tenantId),
    ]);
    if (!account) throw new BadRequestException('The organisation was created. Sign in at its address.');
    const session = await this.issueSession(account, school?.name ?? parsed.data.tenantName, req, this.requestedSchool(undefined, req) ? undefined : res);
    return { tenantId: created.tenantId, role: created.role, session };
  }

  @UseGuards(AuthGuard)
  @Get('me')
  async me(@Req() req: { user?: UserClaims }) {
    // AuthGuard guarantees req.user is set by ContextMiddleware from a valid JWT.
    const u = req.user as UserClaims;
    // emailVerified is a token snapshot; tokens minted before this claim existed
    // omit it → treat as verified so old sessions read as fully-verified.
    // teacherType (permanent/vacataire/contractuel) drives the role-based
    // sidebar split for Teacher accounts — resolved the same way ScopeService
    // resolves everything else (JWT email → teacher record), never trusted
    // from the client. null for every other role.
    const teacherType = (u.role ?? null) === 'Teacher' ? (await this.scope.resolve()).teacherType : null;
    return {
      userId: u.userId,
      email: u.email,
      tenantId: u.tenantId,
      role: u.role ?? null,
      teacherType,
      emailVerified: u.emailVerified ?? true,
      mfaEnabled: u.mfaEnabled ?? false,
      // Deadline (epoch secs) by which an MFA-less account must enrol when
      // MFA_ENFORCED — lets the SPA show the reminder banner / force setup.
      mfaGraceUntil: u.mfaGraceUntil ?? null,
    };
  }

  /**
   * The caller's OWN profile, fresh from the control plane (unlike /auth/me,
   * which only echoes JWT claims). Carries the Microsoft Teams provisioning
   * state so the SPA profile page can show the status + "Open Teams" button.
   * Available to every authenticated role.
   */
  @UseGuards(AuthGuard)
  @Get('profile')
  async profile(@Req() req: { user?: UserClaims }) {
    const u = req.user as UserClaims;
    const [user, teamsConfigured] = await Promise.all([
      this.core.getUserById(u.userId),
      this.core.teamsConfigured(u.tenantId),
    ]);
    if (!user) throw new NotFoundException('user not found');
    return {
      userId: user.id,
      email: user.email,
      fullName: user.full_name,
      tenantId: u.tenantId,
      role: user.role,
      emailVerified: user.email_verified,
      mfaEnabled: user.mfa_enabled,
      createdAt: user.created_at,
      teams: {
        configured: teamsConfigured,
        status: user.teams_status,
        error: user.teams_error,
        provisionedAt: user.teams_provisioned_at,
      },
    };
  }

  /**
   * Public — activate an account with the token from the verification email.
   * Returns a discriminated result so the web page can show the right state
   * (verified / expired / invalid) without leaking which accounts exist.
   */
  @Post('verify')
  @HttpCode(200)
  async verify(@Body() body: unknown) {
    const parsed = VerifyEmailSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid token');
    const { result, email } = await this.core.verifyEmail(parsed.data.token);
    return { result, email: result === 'verified' ? email : undefined };
  }

  /**
   * Public — request a fresh verification link for an address. Always answers
   * 200 (no account enumeration): the response never reveals whether the email
   * exists or was already verified.
   */
  @Post('resend-verification')
  @HttpCode(200)
  async resendVerification(@Body() body: unknown, @Req() req?: unknown) {
    const parsed = ResendVerificationSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid email');
    await this.core.resendVerification(parsed.data.email.trim(), this.requestedSchool(undefined, req)).catch(() => undefined);
    return { ok: true };
  }

  /**
   * PUBLIC — "Mot de passe oublié" (cahier des charges §8).
   *
   * ALWAYS answers `{ ok: true }`, whatever happened. An unknown address, a
   * suspended account, a throttled repeat and a mail-provider failure are
   * indistinguishable from success. That is the entire security posture of this
   * endpoint: anything else turns it into a free oracle for "does this person
   * have an account here", which is exactly the list an attacker wants before
   * credential stuffing.
   *
   * The reset LINK is composed from server-side configuration and the account's
   * OWN tenant — never from the request (see `resetLinkBase`).
   */
  @Post('forgot-password')
  @HttpCode(200)
  async forgotPassword(@Req() req: unknown, @Body() body: unknown) {
    const parsed = ForgotPasswordSchema.safeParse(body);
    // Even a malformed body gets the generic answer: a 400 on "not an email" is
    // fine, but nothing below this line may vary with whether the account exists.
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid email');
    const email = parsed.data.email;

    // Always-on per-IP throttle (the RATE_LIMIT middleware is opt-in, and this
    // endpoint sends mail on demand). Over budget → still `{ ok: true }`.
    const ip = clientIp(req as never, 'unknown');
    if (this.antiSpam.throttle(`forgot:${ip}`, resetRequestsPerIp(), resetWindowMs())) {
      this.log.warn(`password reset throttled for ip=${ip}`);
      return { ok: true };
    }

    try {
      // Asked on a school's address: that school's account. On the main site: each
      // account of this address, one link per school (the mail names the school).
      const asked = this.requestedSchool(undefined, req);
      const accounts = asked ? [await this.core.getAccount(email, asked)] : (await this.core.listAccountsByEmail(email)).slice(0, 5);
      for (const account of accounts) {
        if (!account?.tenant_id) continue;
        const tenant = await this.core.getTenant(account.tenant_id).catch(() => null);
        if (!tenant || tenant.deleted_at) continue;
        await this.core.requestPasswordReset(account.id, this.resetLinkBase(account.tenant_id), tenant.name, account.tenant_id);
      }
    } catch (e) {
      // A core/mail failure must not become a signal either.
      this.log.warn(`password reset request failed: ${(e as Error).message}`);
    }
    return { ok: true };
  }

  /**
   * PUBLIC — redeem a reset link and set the new password.
   *
   * Unlike the request side, this one DOES report its outcome: the person is
   * holding the token, so telling them it expired is help, not disclosure. It
   * distinguishes 'expired' from 'invalid' so the UI can offer a fresh link
   * instead of a dead end.
   */
  @Post('reset-password')
  @HttpCode(200)
  async resetPassword(@Req() req: unknown, @Body() body: unknown) {
    const parsed = ResetPasswordSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid request');
    // Token GUESSING is the threat here, so throttle harder than the request side.
    const ip = clientIp(req as never, 'unknown');
    if (this.antiSpam.throttle(`reset:${ip}`, resetAttemptsPerIp(), resetWindowMs())) {
      throw new BadRequestException('Too many attempts. Please request a new link and try again later.');
    }
    // Policy BEFORE hashing: no point spending Argon2 on a password we refuse,
    // and it keeps the failure message about the password, not the token.
    this.enforcePasswordPolicy(parsed.data.newPassword);

    const hash = await this.auth.hashPassword(parsed.data.newPassword);
    const { result, userId, email } = await this.core.resetPasswordWithToken(parsed.data.token, hash);
    if (result !== 'ok') return { result };

    // The DB's sessions_valid_after is not visible to the gateway's in-memory
    // epoch, so bump it explicitly — otherwise a session opened before the reset
    // keeps working here, which is the whole point of resetting.
    //
    // The cut-off is now + 1 SECOND, not now. A JWT's `iat` has one-second
    // resolution and isStale() compares with a strict `<`, so a session issued
    // during the current second would survive a reset performed in that same
    // second — a small window, but "the stolen session outlives the reset" is
    // the one outcome this call exists to prevent, so it fails closed. Moving to
    // the next second cannot lock out a legitimate re-login: that login is a
    // round-trip away and gets an `iat` of at least now + 1, which is not < the
    // cut-off. (bumpUser's default is left alone — mfa/verify relies on it.)
    if (userId) this.blacklist.bumpUser(userId, Math.floor(Date.now() / 1000) + 1);
    this.log.log(`password reset completed for ${email}`);
    return { result: 'ok', email };
  }

  /** Where a reset link must land — see tenantAppUrl (server-side configuration only, never the request). */
  private resetLinkBase(tenantId: string | null): string {
    return tenantAppUrl(tenantId);
  }

  /**
   * The caller's effective feature permissions (from their role). `null` = the
   * role is unrestricted (may use every feature the tenant's tier unlocks); a
   * `{ view, write }` object restricts what the role may see and change. Admin is
   * always unrestricted. The web app intersects this with the subscription
   * features (view → visible nav/routes, write → editable actions).
   */
  @UseGuards(AuthGuard)
  @Get('my-features')
  async myFeatures(@Req() req: { user?: UserClaims }) {
    const u = req.user as UserClaims;
    if (!u.role || u.role === 'Admin') return { permissions: null };
    const role = await this.core.getRoleByName(u.tenantId, u.role);
    return { permissions: normalizeRolePermissions(role?.permissions) };
  }

  /**
   * Log out — revoke THIS token immediately. After this the same JWT is refused
   * by ContextMiddleware even though it is still cryptographically valid and
   * unexpired. Idempotent and safe to call with any authenticated token.
   */
  @UseGuards(AuthGuard)
  @Post('logout')
  @HttpCode(200)
  logout(@Req() req: { user?: UserClaims }, @Res({ passthrough: true }) res?: Response) {
    const u = req.user as UserClaims;
    this.blacklist.revoke(u.jti, u.exp);
    this.clearSessionCookie(res);
    return { ok: true };
  }

  /**
   * Change your OWN password. Requires a valid token AND the current password,
   * so a stolen session alone can't lock the real owner out.
   */
  @UseGuards(AuthGuard)
  @Post('change-password')
  @HttpCode(200)
  async changePassword(@Req() req: { user?: UserClaims }, @Body() body: unknown) {
    const parsed = ChangePasswordSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid password change');
    // Additional strength policy on top of the DTO floor (opt-in; see PASSWORD_POLICY).
    this.enforcePasswordPolicy(parsed.data.newPassword);
    const claims = req.user as UserClaims;

    const user = await this.core.getUserById(claims.userId);
    if (!user || !(await this.auth.verifyPassword(user.password_hash, parsed.data.currentPassword))) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    const hash = await this.auth.hashPassword(parsed.data.newPassword);
    await this.core.updateUserPassword(user.id, hash);
    // Force logout EVERYWHERE on password change: bump the user's session epoch
    // (invalidates all existing tokens) and revoke this jti. A new login is
    // required. Defends against a leaked old token on any device.
    //
    // `iat` has one-second resolution, so with a cut-off at "now" a session opened
    // in this same second would survive. The cut-off is therefore the NEXT second,
    // and the answer waits for it (< 1 s): a login made after it is always valid.
    const cutoff = Math.floor(Date.now() / 1000) + 1;
    this.blacklist.bumpUser(user.id, cutoff);
    this.blacklist.revoke(claims.jti, claims.exp);
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, cutoff * 1000 - Date.now())));
    return { ok: true };
  }

  /**
   * Admin resets ANOTHER user's password — the way to unlock accounts that have
   * no known password (e.g. migrated users). Admin-only (RolesGuard) and strictly
   * tenant-scoped: an Admin can only touch accounts in their OWN school.
   */
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('Admin')
  @Post('admin/reset-password')
  @HttpCode(200)
  async adminResetPassword(@Req() req: { user?: UserClaims }, @Body() body: unknown) {
    const parsed = AdminResetPasswordSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid reset request');
    this.enforcePasswordPolicy(parsed.data.newPassword);
    const caller = req.user as UserClaims;

    // The account of this address IN THIS SCHOOL: its password opens nothing else.
    const target = await this.core.getAccount(parsed.data.email.trim(), caller.tenantId);
    if (!target) throw new NotFoundException('No user with that email in your school');
    const hash = await this.auth.hashPassword(parsed.data.newPassword);
    await this.core.updateUserPassword(target.id, hash);
    // The new password replaces the old one everywhere this account can sign
    // in, so sessions issued before the reset must die too.
    this.blacklist.bumpUser(target.id);
    // Best-effort: email the user their new password (never blocks the reset).
    const emailed = await this.emailNewPassword(target.email, parsed.data.newPassword, caller.tenantId).catch(() => false);
    return { ok: true, email: target.email, emailed };
  }

  /**
   * Admin sets a password for someone in their own school — creating the login
   * if it doesn't exist yet.
   *
   * Students/teachers imported in bulk have a record but often no account, so a
   * plain reset can't help them. This is create-or-reset in one call, which is
   * what the "Set password" action on the Students/Teachers/Parents pages needs.
   *
   * Guard rails:
   *  - Admin-only, and only the account of this address IN THE CALLER'S SCHOOL is
   *    read, created or changed; what the address has elsewhere is never looked at.
   *  - `role` applies ONLY when creating. An existing user's role is never
   *    changed, so this cannot escalate anyone to Admin.
   *  - The role row is created on demand: assignRoleByName silently no-ops when
   *    the role is missing, and tenants are provisioned without a Parent role.
   */
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('Admin')
  @Post('admin/set-password')
  @HttpCode(200)
  async adminSetPassword(@Req() req: { user?: UserClaims }, @Body() body: unknown) {
    const parsed = AdminSetPasswordSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid request');
    this.enforcePasswordPolicy(parsed.data.newPassword);
    const caller = req.user as UserClaims;
    const email = parsed.data.email.trim().toLowerCase();

    const hash = await this.auth.hashPassword(parsed.data.newPassword);
    const { userId, created } = await setSchoolPassword(this.core, { tenantId: caller.tenantId, email, passwordHash: hash, role: parsed.data.role });
    // Existing sessions must die: the point of setting a password is often to
    // lock out whoever had the old one.
    if (!created) this.blacklist.bumpUser(userId);

    const emailed = await this.emailNewPassword(email, parsed.data.newPassword, caller.tenantId).catch(() => false);
    return { ok: true, email, created, emailed };
  }

  /** Compose + dispatch the "your password was reset" email via core (Brevo). */
  private async emailNewPassword(email: string, newPassword: string, tenantId: string): Promise<boolean> {
    const tenant = await this.core.getTenant(tenantId).catch(() => null);
    const school = tenant?.name ?? 'your school';
    const appUrl = publicAppBaseUrl('http://144.91.111.53:5180');
    const subject = `Your ${school} account password was reset`;
    const text =
      `An administrator has set a new password for your ${school} account.\n\n` +
      `Email: ${email}\nTemporary password: ${newPassword}\n\n` +
      `Sign in at ${appUrl} and change it right away from the key icon in the top bar.`;
    const html =
      `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:520px;margin:auto;color:#1f2937">` +
      `<h2 style="margin:0 0 12px">Your password was reset</h2>` +
      `<p>An administrator has set a new password for your <strong>${school}</strong> account.</p>` +
      `<table style="border-collapse:collapse;margin:16px 0"><tr><td style="padding:4px 12px 4px 0;color:#6b7280">Email</td>` +
      `<td style="padding:4px 0"><strong>${email}</strong></td></tr>` +
      `<tr><td style="padding:4px 12px 4px 0;color:#6b7280">Temporary password</td>` +
      `<td style="padding:4px 0"><code style="background:#f3f4f6;padding:2px 6px;border-radius:4px">${newPassword}</code></td></tr></table>` +
      `<p><a href="${appUrl}" style="display:inline-block;background:#0A66E0;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px">Sign in</a></p>` +
      `<p style="color:#6b7280;font-size:13px">For your security, change this password right after signing in (the key icon in the top bar).</p></div>`;
    return this.core.sendMail({ to: email, subject, text, html, schoolCode: tenantId, lang: 'en' });
  }
}
