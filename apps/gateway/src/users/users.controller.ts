import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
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
