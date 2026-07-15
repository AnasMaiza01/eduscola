import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { v4 as uuid } from 'uuid';
import {
  RegisterSchema,
  ChangePasswordSchema,
  AdminResetPasswordSchema,
  VerifyEmailSchema,
  ResendVerificationSchema,
} from '@eduscola/contracts';
import { CoreClient } from '../core-client.service';
import { AuthService, UserClaims } from './auth.service';
import { AuthGuard } from './auth.guard';
import { RolesGuard } from './roles.guard';
import { Roles } from './roles.decorator';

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

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly core: CoreClient,
  ) {}

  @Post('register')
  async register(@Body() body: unknown) {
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
    const { email, password, tenantName, tenantCode, userFullName, timezone } = parsed.data;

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
      });
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.includes('already exists')) throw new ConflictException(msg);
      throw new BadRequestException(msg);
    }

    // Send the account-activation email (best-effort; never fails the signup).
    await this.core.requestEmailVerification(result.userId).catch(() => false);

    // When verification is enforced, DON'T auto-login the new Admin: they must
    // click the emailed link first. The web app shows a "check your inbox" notice.
    if (verificationEnforced()) {
      return { verificationRequired: true, email };
    }

    // Not enforced → behave as before: issue a JWT and land them in the dashboard.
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
  async login(@Body() body: { username?: string; email?: string; password?: string }) {
    // `username` is accepted for backward compat with the current frontend; it is
    // looked up as the account's email/identifier.
    const identifier = (body.email ?? body.username ?? '').trim();
    const password = body.password ?? '';

    const user = await this.core.getUserByEmail(identifier);
    // A missing user or a wrong password both yield the same 401 (no user enumeration).
    if (!user || !(await this.auth.verifyPassword(user.password_hash, password))) {
      throw new UnauthorizedException('Wrong username or password');
    }
    if (!user.tenant_id) throw new UnauthorizedException('User is not assigned to a school');

    const tenant = await this.core.getTenant(user.tenant_id);
    if (!tenant) throw new UnauthorizedException(`School "${user.tenant_id}" is not set up`);

    // Email-verification gate (opt-in). An unverified user cannot sign in; we
    // re-send a fresh activation link on the attempt so a stale/expired one is
    // never a dead end, then answer 403 with a clear, actionable message.
    if (verificationEnforced() && !user.email_verified) {
      await this.core.resendVerification(user.email).catch(() => undefined);
      throw new ForbiddenException(
        'Please verify your email before signing in. We just sent you a new verification link.',
      );
    }

    const token = this.auth.issueToken({
      userId: user.id,
      email: user.email,
      tenantId: user.tenant_id,
      role: user.role ?? null,
      emailVerified: user.email_verified,
    });
    return {
      token,
      user: { userId: user.id, tenantId: user.tenant_id, school: tenant.name, role: user.role ?? null },
    };
  }

  @UseGuards(AuthGuard)
  @Get('me')
  me(@Req() req: { user?: UserClaims }) {
    // AuthGuard guarantees req.user is set by ContextMiddleware from a valid JWT.
    const u = req.user as UserClaims;
    // emailVerified is a token snapshot; tokens minted before this claim existed
    // omit it → treat as verified so old sessions read as fully-verified.
    return {
      userId: u.userId,
      email: u.email,
      tenantId: u.tenantId,
      role: u.role ?? null,
      emailVerified: u.emailVerified ?? true,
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
   * The caller's effective feature permissions (from their role). `null` = the
   * role is unrestricted (may use every feature the tenant's tier unlocks); an
   * array restricts access to exactly those feature keys. Admin is always
   * unrestricted. The web app intersects this with the subscription features.
   */
  @UseGuards(AuthGuard)
  @Get('my-features')
  async myFeatures(@Req() req: { user?: UserClaims }) {
    const u = req.user as UserClaims;
    if (!u.role || u.role === 'Admin') return { permissions: null };
    const role = await this.core.getRoleByName(u.tenantId, u.role);
    return { permissions: role?.permissions ?? null };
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
    const claims = req.user as UserClaims;

    const user = await this.core.getUserById(claims.userId);
    if (!user || !(await this.auth.verifyPassword(user.password_hash, parsed.data.currentPassword))) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    const hash = await this.auth.hashPassword(parsed.data.newPassword);
    await this.core.updateUserPassword(user.id, hash);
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
    const caller = req.user as UserClaims;

    const target = await this.core.getUserByEmail(parsed.data.email.trim());
    if (!target) throw new NotFoundException('No user with that email');
    // Cross-tenant safety: never let one school's Admin reset another school's user.
    if (target.tenant_id !== caller.tenantId) {
      throw new ForbiddenException('Cannot reset a user outside your school');
    }
    const hash = await this.auth.hashPassword(parsed.data.newPassword);
    await this.core.updateUserPassword(target.id, hash);
    // Best-effort: email the user their new password (never blocks the reset).
    const emailed = await this.emailNewPassword(target.email, parsed.data.newPassword, caller.tenantId).catch(() => false);
    return { ok: true, email: target.email, emailed };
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
    return this.core.sendMail({ to: email, subject, text, html });
  }
}
