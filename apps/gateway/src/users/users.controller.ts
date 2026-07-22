import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { v4 as uuid } from 'uuid';
import { CreateUserSchema, validatePassword } from '@eduscola/contracts';
import { RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { AuthService } from '../auth/auth.service';
import { mustVerifyEmail } from '../auth/auth.controller';
import { CoreClient, TeamsSyncSummary, UserRecord } from '../core-client.service';

/**
 * User administration — Admin-only. Lists the tenant's user accounts (with
 * their Microsoft Teams provisioning status), assigns roles, and drives Teams
 * provisioning (retry one / sync all). Data comes from the core service over
 * the bus; the gateway stays database-free.
 */

/** Public shape of a user account (never carries the password hash). */
export interface UserResponse {
  id: string;
  email: string;
  fullName: string | null;
  role: string | null;
  emailVerified: boolean;
  mfaEnabled: boolean;
  createdAt: string;
  /** Teams provisioning state; render "Not configured" when the integration is off. */
  teamsStatus: 'pending' | 'active' | 'failed';
  teamsAadId: string | null;
  teamsError: string | null;
  teamsProvisionedAt: string | null;
}

@Controller('users')
@UseGuards(AuthGuard, RolesGuard)
@Roles('Admin')
export class UsersController {
  constructor(
    private readonly core: CoreClient,
    private readonly context: RequestContextService,
    private readonly auth: AuthService,
  ) {}

  private tenant(): string {
    return this.context.get().tenantId;
  }

  private toResponse(u: UserRecord): UserResponse {
    return {
      id: u.id,
      email: u.email,
      fullName: u.full_name,
      role: u.role,
      emailVerified: u.email_verified,
      mfaEnabled: u.mfa_enabled,
      createdAt: u.created_at,
      teamsStatus: u.teams_status,
      teamsAadId: u.teams_aad_id,
      teamsError: u.teams_error,
      teamsProvisionedAt: u.teams_provisioned_at,
    };
  }

  @Get()
  async list(): Promise<{ users: UserResponse[]; teamsConfigured: boolean }> {
    const tenantId = this.tenant();
    const [users, teamsConfigured] = await Promise.all([
      this.core.listUsers(tenantId),
      this.core.teamsConfigured(tenantId),
    ]);
    return { users: users.map((u) => this.toResponse(u)), teamsConfigured };
  }

  /**
   * Create a brand-new user in the caller's tenant with ANY role — including
   * Admin. This is the deliberate admin-creates-admin path (unlike
   * /auth/admin/set-password, which forbids Admin). Admin-only + same-tenant:
   * the role is looked up from THIS tenant's roles, and the email must be free
   * (emails are globally unique). When the new account is an Admin and admin
   * activation is enforced, it is created unverified and gets an activation
   * email — `verificationSent` tells the UI to show the "must verify" notice.
   */
  @Post()
  @HttpCode(201)
  async create(@Body() body: unknown): Promise<{ user: UserResponse | null; verificationSent: boolean }> {
    const parsed = CreateUserSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid request');
    const { ok, errors } = validatePassword(parsed.data.password);
    if (!ok) throw new BadRequestException(errors[0]);

    const tenantId = this.tenant();
    const email = parsed.data.email.trim().toLowerCase();

    // Validate the role belongs to THIS tenant BEFORE creating anything, so a bad
    // roleId can never leave a freshly-created user stranded without a role.
    const role = (await this.core.listRoles(tenantId)).find((r) => r.id === parsed.data.roleId);
    if (!role) throw new BadRequestException('Unknown role for this tenant');

    if (await this.core.getUserByEmail(email)) {
      throw new ConflictException('An account with that email already exists');
    }

    const id = uuid();
    const hash = await this.auth.hashPassword(parsed.data.password);
    await this.core.insertUser(id, email, hash, tenantId, parsed.data.fullName ?? null);
    await this.core.assignRole(tenantId, id, role.id);

    // A new Admin under enforced activation is created unverified (insertUser
    // default) and gets an activation link now — they must click it before login.
    let verificationSent = false;
    if (role.name === 'Admin' && mustVerifyEmail(role.name)) {
      verificationSent = await this.core.requestEmailVerification(id).catch(() => false);
    }

    const created = await this.core.getUserById(id);
    return { user: created ? this.toResponse(created) : null, verificationSent };
  }

  /** Whether the platform's Teams (Microsoft Graph) integration is configured. */
  @Get('teams/config')
  async teamsConfig(): Promise<{ configured: boolean }> {
    return { configured: await this.core.teamsConfigured(this.tenant()) };
  }

  /** Bulk-provision every not-yet-active user ("Sync All Users to Teams"). */
  @Post('teams/sync')
  async teamsSyncAll(): Promise<{ summary: TeamsSyncSummary }> {
    const summary = await this.core.teamsSyncAll(this.tenant());
    if (!summary.configured) throw new BadRequestException('Teams provisioning is not configured');
    return { summary };
  }

  /** (Re-)provision one user's Teams account now ("Retry Teams Provisioning"). */
  @Post(':userId/teams/retry')
  async teamsRetry(@Param('userId') userId: string) {
    try {
      const { result, user } = await this.core.teamsProvision(this.tenant(), userId);
      return { result, user: user ? this.toResponse(user) : null };
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
  }

  @Patch(':userId/role')
  @HttpCode(204)
  async assignRole(@Param('userId') userId: string, @Body() body: { roleId?: string | null }) {
    const tenantId = this.context.get().tenantId;
    const roleId = body.roleId ?? null; // null clears the user's role
    try {
      const updated = await this.core.assignRole(tenantId, userId, roleId);
      // Promotion to Admin: an Admin must activate their email before they can
      // sign in (ADMIN_EMAIL_VERIFICATION_ENFORCED). If the freshly-Admin user
      // hasn't verified yet, send the activation link now. Already-verified users
      // are left alone — no needless re-verification, no lockout. Best-effort:
      // a mail hiccup never fails the role assignment.
      if (updated && updated.role === 'Admin' && !updated.email_verified && mustVerifyEmail(updated.role)) {
        await this.core.requestEmailVerification(userId).catch(() => undefined);
      }
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
  }
}
