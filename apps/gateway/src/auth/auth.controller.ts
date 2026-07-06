import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { v4 as uuid } from 'uuid';
import { RegisterSchema } from '@eduscola/contracts';
import { CoreClient } from '../core-client.service';
import { AuthService, UserClaims } from './auth.service';
import { AuthGuard } from './auth.guard';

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

    // Issue a JWT for the freshly-minted Admin of the new organization.
    const token = this.auth.issueToken({ userId: result.userId, email, tenantId: result.tenantId, role: result.role });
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

    const token = this.auth.issueToken({
      userId: user.id,
      email: user.email,
      tenantId: user.tenant_id,
      role: user.role ?? null,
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
    return { userId: u.userId, email: u.email, tenantId: u.tenantId, role: u.role ?? null };
  }
}
