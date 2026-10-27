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
  TENANT_CODE_RE,
  normaliseTenantCode,
  tenantSlugFromCode,
  MfaVerifySchema,
  MfaDisableSchema,
  MfaLoginSchema,
  MfaRecoverySchema,
  SwitchSchoolSchema,
  validatePassword,
  normalizeRolePermissions,
} from '@eduscola/contracts';
import { enrolExistingAccount, sendEnrolledEmail } from './enroll-existing-account';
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
   * Issue a full session for an authenticated user: compute the (optional) device
   * fingerprint + MFA-grace claims, mint the JWT, set the cookie, record the
   * trusted device, and return the token + user summary. Shared by login,
   * mfa/login, mfa/recovery, and register.
   */
  /**
   * Decide which school a sign-in is for and return the account AS A MEMBER of
   * it (0036) — the record whose tenant_id/role the JWT is minted from.
   *
   * Order: an explicit tenantCode (the school picker) beats the subdomain the
   * request arrived on, and both beat the account's home school. Membership is
   * checked against user_tenants and FAILS CLOSED: signing in on a school you
   * do not belong to is refused here, with a message that says so, rather than
   * silently issuing a home-school token that then 403s on every subsequent
   * call in ContextMiddleware.
   */
  private async resolveLoginSchool(
    account: UserRecord,
    bodyCode: string | undefined,
    req?: { headers?: Record<string, string> },
  ): Promise<UserRecord> {
    const requested =
      normaliseTenantCode(bodyCode ?? '') || this.tenants.resolveFromRequest(req ?? {}) || null;
    if (!requested || requested === account.tenant_id) return account;
    const member = await this.core.getUserForTenant(account.id, requested);
    if (!member) {
      this.log.warn(`AUTH_WRONG_SCHOOL ip=${clientIpOf(req)} id=${account.id} school=${requested}`);
      throw new ForbiddenException('This account does not belong to this school.');
    }
    return member;
  }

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

    // An email that ALREADY has an account cannot create a school from here.
    //
    // Core happily enrols a known email as the new school's Admin (0036, so a
    // returning customer can own a second school), and that is right for the
    // paths where the person is already authenticated: POST /auth/schools
    // below, and the super admin creating a tenant on someone's behalf. It is
    // NOT right for this route, which is public and unauthenticated. Anyone who
    // knew a customer's address could register a throwaway school, be handed a
    // session for THAT PERSON'S account (register issues one on success), and
    // then walk into their real school through POST /auth/switch-school — a
    // full takeover from a public endpoint, no password involved. Enforcing
    // email verification would have blocked it, but it is off by default.
    //
    // So the answer is the same one the product now gives everywhere else: sign
    // in, then create the school from inside the app.
    if (await this.core.getUserByEmail(email)) {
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

    const account = await this.core.getUserByEmail(identifier);
    // A missing user or a wrong password both yield the same 401 (no user enumeration).
    if (!account || !(await this.auth.verifyPassword(account.password_hash, password))) {
      // Structured, greppable audit line so fail2ban (deploy/security) can ban a
      // brute-forcing IP. Never logs the password; the identifier aids triage.
      this.log.warn(`AUTH_FAIL ip=${clientIpOf(req)} id=${identifier || '-'}`);
      throw new UnauthorizedException('Wrong username or password');
    }
    if (!account.tenant_id) throw new UnauthorizedException('User is not assigned to a school');

    // Which school is this sign-in FOR? (0036) On {code}.<domain> the subdomain
    // names it; otherwise the account's home school. Everything below — the
    // suspension checks, the JWT's tenantId and role — is about THAT school, so
    // an account that belongs to several signs into the one it asked for.
    const user = await this.resolveLoginSchool(account, body.tenantCode, req);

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
      await this.core.resendVerification(user.email).catch(() => undefined);
      throw new ForbiddenException(
        'Please verify your email before signing in. We just sent you a new verification link.',
      );
    }

    // MFA second factor: if the account has TOTP active, password success only
    // earns a short-lived challenge token — the real session is issued after the
    // OTP step (POST /auth/mfa/login or /auth/mfa/recovery).
    if (user.mfa_enabled) {
      // The challenge carries the school resolved above, so the OTP step lands
      // in the school the sign-in was for, not the account's home one.
      return { mfaRequired: true, mfaToken: this.auth.issueMfaChallenge(user.id, user.tenant_id as string) };
    }

    return this.issueSession(user, tenant.name, req, res, body.deviceId);
  }

  // ── MFA (Phase 2) ─────────────────────────────────────────────────────────

  /** Begin MFA enrolment: generate + persist a TOTP secret, return the QR + secret. */
  @UseGuards(AuthGuard)
  @Post('mfa/setup')
  @HttpCode(200)
  async mfaSetup(@Req() req: { user?: UserClaims }) {
    const u = req.user as UserClaims;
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

  /**
   * Shared tail for mfa/login + mfa/recovery: load the user and issue the
   * session. The school comes from the CHALLENGE, which the password step
   * already resolved and membership-checked (0036) — reloading by id alone
   * would drop someone who signed in on their second school back into their
   * home one after passing the OTP.
   */
  private async completeChallengeSession(
    challenge: { userId: string; tenantId: string },
    req: { headers?: Record<string, string>; ip?: string; socket?: { remoteAddress?: string } } | undefined,
    res: Response | undefined,
    deviceId?: string,
  ) {
    const user =
      (await this.core.getUserForTenant(challenge.userId, challenge.tenantId)) ??
      (await this.core.getUserById(challenge.userId));
    if (!user || !user.tenant_id) throw new UnauthorizedException('account unavailable');
    const tenant = await this.core.getTenant(user.tenant_id);
    return this.issueSession(user, tenant?.name ?? '', req, res, deviceId);
  }

  // --- school memberships (0036) --------------------------------------------

  /**
   * The schools this account belongs to. Drives the header switcher, so it is
   * available to EVERY authenticated role — it only ever reveals the caller's
   * own memberships.
   */
  @UseGuards(AuthGuard)
  @Get('memberships')
  async memberships(@Req() req: { user?: UserClaims }) {
    const u = req.user as UserClaims;
    const rows = await this.core.listMemberships(u.userId);
    return {
      current: u.tenantId,
      memberships: rows.map((m) => ({
        tenantId: m.tenant_id,
        name: m.tenant_name,
        role: m.role,
        isHome: m.is_home,
        // A suspended or soft-deleted school is still a membership, but signing
        // into it would be refused — say so instead of offering a dead door.
        available: !m.is_suspended && !m.deleted_at,
      })),
    };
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

    let created: { tenantId: string; role: string };
    try {
      created = await this.core.createSchoolForUser({
        // From the verified token, never the body — the body has no say in
        // whose account this school is attached to.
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
    // The session still names the OLD school — a JWT names exactly one. The SPA
    // follows this with POST /auth/switch-school to move into the new one,
    // rather than being handed a token it did not ask for.
    return { tenantId: created.tenantId, role: created.role };
  }

  /**
   * Re-scope the CURRENT session to another school this account belongs to.
   *
   * A JWT names exactly one tenant, so switching means minting a new one. The
   * password was already proven for this session and MFA (if any) already
   * passed — this is the same account, so there is no second challenge; what
   * IS re-checked is membership and the destination school's suspension state,
   * both fail-closed. The SPA then hands the new token to that school's
   * subdomain, because the subdomain guard binds a token to its host.
   */
  @UseGuards(AuthGuard)
  @Post('switch-school')
  @HttpCode(200)
  async switchSchool(
    @Req() req: { user?: UserClaims; headers?: Record<string, string>; ip?: string; socket?: { remoteAddress?: string } },
    @Body() body: unknown,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const parsed = SwitchSchoolSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid request');
    const u = req.user as UserClaims;
    const code = parsed.data.tenantCode.trim().toLowerCase();

    const member = await this.core.getUserForTenant(u.userId, code);
    if (!member) throw new ForbiddenException('This account does not belong to that school.');
    if (member.is_suspended) throw new ForbiddenException('This account has been suspended.');

    const tenant = await this.core.getTenant(code);
    if (!tenant) throw new UnauthorizedException(`School "${code}" is not set up`);
    if (tenant.deleted_at && !member.is_super_admin) {
      throw new ForbiddenException('This school has been deleted. Please contact your administrator.');
    }
    if (tenant.is_suspended && !member.is_super_admin) {
      throw new ForbiddenException('This organization has been suspended. Contact the platform administrator.');
    }
    return this.issueSession(member, tenant.name, req, res);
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
  async resendVerification(@Body() body: unknown) {
    const parsed = ResendVerificationSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid email');
    await this.core.resendVerification(parsed.data.email.trim()).catch(() => undefined);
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
      const target = await this.core.getUserByEmail(email);
      // Point the link (and the school named in the mail) at the school the
      // person asked from, not blindly at their HOME school: an account that
      // belongs to several schools would otherwise get a link to the wrong one.
      // Only a school the account is really a member of qualifies, so the
      // request's tenant context cannot steer the link anywhere else; otherwise
      // fall back to the home school, as before.
      let tenantId = target?.tenant_id ?? null;
      const asked = this.tenants.resolveFromRequest((req ?? {}) as { headers?: Record<string, unknown> });
      if (target && asked && asked !== tenantId) {
        const memberships = await this.core.listMemberships(target.id).catch(() => []);
        if (memberships.some((m) => m.tenant_id === asked && !m.deleted_at)) tenantId = asked;
      }
      const tenant = tenantId ? await this.core.getTenant(tenantId).catch(() => null) : null;
      await this.core.requestPasswordReset(email, this.resetLinkBase(tenantId), tenant?.name ?? null);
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

  /**
   * Where a reset link must land. Composed ONLY from server-side configuration:
   *
   *   1. `{tenant}.{PUBLIC_DOMAIN}` — the account's own white-labelled sign-in
   *      host, which is the only place its members can actually authenticate.
   *      ONLY when TENANT_SUBDOMAINS=true: like the SPA's VITE_TENANT_SUBDOMAINS
   *      (see deploy.sh), tenant hosts must not be linked to before the wildcard
   *      DNS + vhost + cert are live, or the mail carries a dead URL.
   *   2. `PUBLIC_APP_URL` — single-domain deployments.
   *   3. `https://{PUBLIC_DOMAIN}` / the local dev SPA.
   *
   * Nothing here reads the request. Building this URL from an Origin or Host
   * header is host-header reset poisoning: the attacker requests the victim's
   * reset, names their own domain, and the mail delivers a working token to
   * them. The tenant id comes from the account row, not from the caller.
   */
  private resetLinkBase(tenantId: string | null): string {
    const domain = process.env.PUBLIC_DOMAIN?.trim().replace(/^\.+|\.+$/g, '');
    const subdomainsLive = process.env.TENANT_SUBDOMAINS === 'true';
    // The hostname carries the tenant's public SLUG (`_` → `-`): underscores are
    // not valid in DNS names, and the wildcard vhost/cert only cover slug hosts.
    if (subdomainsLive && domain && tenantId && TENANT_CODE_RE.test(tenantId)) {
      return `https://${tenantSlugFromCode(tenantId)}.${domain}`;
    }
    const explicit = process.env.PUBLIC_APP_URL?.trim();
    if (explicit) return explicit.replace(/\/+$/, '');
    if (domain) return `https://${domain}`;
    return 'http://localhost:5180';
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
    this.blacklist.bumpUser(user.id);
    this.blacklist.revoke(claims.jti, claims.exp);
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

    const target = await this.core.getUserByEmail(parsed.data.email.trim());
    if (!target) throw new NotFoundException('No user with that email');
    // Cross-tenant safety: never let one school's Admin reset another school's
    // user. This compares the HOME school and must NOT be relaxed to a
    // membership check (0036) — a password is one global credential, so setting
    // it for a guest whose account lives elsewhere would hand this Admin a
    // working login for that other school.
    if (target.tenant_id !== caller.tenantId) {
      throw new ForbiddenException('Cannot reset a user outside your school');
    }
    const hash = await this.auth.hashPassword(parsed.data.newPassword);
    await this.core.updateUserPassword(target.id, hash);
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
   *  - Admin-only, and the target must be in the CALLER's tenant. An email that
   *    already exists in ANOTHER tenant is refused (emails are globally unique,
   *    so creating would collide and resetting would cross a tenant boundary).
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

    // HOME school only — see adminResetPassword above for why a membership
    // check would be an escalation across tenants. An account that lives at
    // another school is therefore never given a password here: it is ENROLLED
    // in this school (own credentials kept) and told so, instead of refused —
    // one person may legitimately belong to several schools.
    const existing = await this.core.getUserByEmail(email);
    if (existing && existing.tenant_id !== caller.tenantId) {
      const added = await enrolExistingAccount(this.core, existing.id, caller.tenantId, parsed.data.role);
      const emailed = added ? await sendEnrolledEmail(this.core, email, caller.tenantId, '').catch(() => false) : false;
      return { ok: true, email, created: false, emailed, linked: true };
    }

    const hash = await this.auth.hashPassword(parsed.data.newPassword);
    let created = false;
    if (existing) {
      await this.core.updateUserPassword(existing.id, hash);
      // Existing sessions must die: the point of setting a password is often to
      // lock out whoever had the old one.
      this.blacklist.bumpUser(existing.id);
    } else {
      const id = uuid();
      await this.core.insertUser(id, email, hash, caller.tenantId);
      const role = await this.core.getRoleByName(caller.tenantId, parsed.data.role);
      if (!role) await this.core.createRole(caller.tenantId, parsed.data.role, `${parsed.data.role} portal access`);
      await this.core.assignRoleByName(caller.tenantId, id, parsed.data.role);
      created = true;
    }

    const emailed = await this.emailNewPassword(email, parsed.data.newPassword, caller.tenantId).catch(() => false);
    return { ok: true, email, created, emailed };
  }

  /** Compose + dispatch the "your password was reset" email via core (Brevo). */
  private async emailNewPassword(email: string, newPassword: string, tenantId: string): Promise<boolean> {
    const tenant = await this.core.getTenant(tenantId).catch(() => null);
    const school = tenant?.name ?? 'your school';
    const appUrl = process.env.PUBLIC_APP_URL ?? 'http://144.91.111.53:5180';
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
      `<p><a href="${appUrl}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px">Sign in</a></p>` +
      `<p style="color:#6b7280;font-size:13px">For your security, change this password right after signing in (the key icon in the top bar).</p></div>`;
    return this.core.sendMail({ to: email, subject, text, html, schoolCode: tenantId, lang: 'en' });
  }
}
