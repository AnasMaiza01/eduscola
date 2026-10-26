import { BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { v4 as uuid } from 'uuid';
import { AdminCreateTenantSchema, AdminCreateTenantResult, DeleteTenantResult, ListTenantsSchema, RestoreTenantResult, SuspendTenantSchema, TENANT_CODE_RE, tenantSlugFromCode, UpdateTenantSubscriptionSchema } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { AuthService } from '../auth/auth.service';
import { TokenBlacklistService } from '../auth/token-blacklist.service';
import { CoreClient } from '../core-client.service';
import { actorOf, firstIssue, mapCoreError, RequestWithUser } from './admin.util';

/**
 * Super Admin — tenant management (/admin/tenants). Cross-tenant: lists every
 * tenant, suspends/reactivates them, and changes their subscription tier. The
 * SuperAdminGuard (platform-owner JWT flag) gates the whole controller; every
 * mutating call is audited in the control plane by core.
 *
 * Isolation: these routes never touch tenant business data — only control-plane
 * tenant metadata (suspension flags, tier) plus a read-only usage count.
 */
@Controller('admin/tenants')
@UseGuards(AuthGuard, SuperAdminGuard)
export class AdminTenantsController {
  constructor(
    private readonly core: CoreClient,
    private readonly auth: AuthService,
    private readonly blacklist: TokenBlacklistService,
  ) {}

  @Get()
  async list(@Query() query: Record<string, unknown>) {
    const parsed = ListTenantsSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    return this.core.adminListTenants(parsed.data);
  }

  /**
   * Provision a brand-new organisation and its first Admin on a prospect's
   * behalf — the same provisioning path as self-service registration, but the
   * password is minted HERE (Argon2-hashed; only the hash crosses the bus),
   * returned once to the super admin and best-effort emailed to the prospect.
   * The prospect never consented here, so terms/privacy stay NULL.
   */
  @Post()
  async create(@Body() body: unknown, @Req() req: RequestWithUser): Promise<AdminCreateTenantResult> {
    const parsed = AdminCreateTenantSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    const {
      tenantName, tenantCode, email, userFullName, phone, orgType, country, language, contactPerson, timezone,
    } = parsed.data;

    const temporaryPassword = randomBytes(18).toString('base64url');
    const passwordHash = await this.auth.hashPassword(temporaryPassword);
    let result: { tenantId: string; userId: string; role: string; attachedExisting: boolean };
    try {
      result = await this.core.adminCreateTenant(
        {
          tenantName, tenantCode, email, passwordHash, userId: uuid(),
          userFullName, phone, orgType, country, language, contactPerson, timezone,
        },
        actorOf(req),
      );
    } catch (e) {
      const msg = (e as Error).message;
      if (/already exists/i.test(msg)) throw new ConflictException(msg);
      throw new BadRequestException(msg);
    }

    // The email already had an account and was ENROLLED as this school's Admin
    // (0036), which leaves its password alone. The platform owner wants every
    // new school's owner to receive working credentials, so the account gets the
    // freshly minted password too (same path as POST /admin/users/:id/reset-password,
    // which rotates the hash and kills the account's existing sessions). If that
    // rotation fails the account keeps its old password, so we must not hand out
    // the new one — fall back to the "use your usual password" mail.
    const attached = result.attachedExisting;
    let passwordApplied = !attached;
    if (attached) {
      try {
        const reset = await this.core.adminResetUserPassword(result.userId, passwordHash, actorOf(req));
        if (reset.ok) {
          this.blacklist.bumpUser(result.userId);
          passwordApplied = true;
        }
      } catch {
        passwordApplied = false;
      }
    }
    const { url: loginUrl, needsCode } = this.loginUrlFor(result.tenantId);
    const where =
      `Sign in at: ${loginUrl}\n` +
      (needsCode ? `School code: ${result.tenantId}\n` : '');
    let emailed = false;
    try {
      emailed = await this.core.sendMail({
        to: email,
        subject: 'Your EduScola account is ready',
        text: passwordApplied
          ? `A platform administrator created your organisation on EduScola.\n\n` +
            `Organisation: ${tenantName}\n` +
            `${where}\n` +
            `Email: ${email}\n` +
            `Temporary password: ${temporaryPassword}\n\n` +
            (attached
              ? `This email already had an EduScola account, so this password replaces the ` +
                `previous one for all your schools.\n\n`
              : '') +
            `Please sign in and change it immediately.`
          : `A platform administrator created a new organisation for you on EduScola.\n\n` +
            `Organisation: ${tenantName}\n\n` +
            `It has been added to your existing account (${email}) — sign in with your ` +
            `usual password and pick "${tenantName}" from the school switcher.\n\n` +
            where + '\n' +
            `Don't remember your password? Set a new one here: ${loginUrl.replace(/\/login$/, '/forgot-password')}`,
        lang: 'en',
      });
    } catch {
      emailed = false; // email is best-effort; the temp password is still returned
    }

    return {
      tenantId: result.tenantId,
      code: result.tenantId,
      name: tenantName,
      adminEmail: email,
      temporaryPassword: passwordApplied ? temporaryPassword : null,
      loginUrl,
      attachedExisting: attached,
      emailed,
    };
  }

  /**
   * Where the new school's members sign in. Composed ONLY from server-side
   * configuration (same rule as the password-reset link): the tenant's own
   * `{slug}.{PUBLIC_DOMAIN}` host when subdomains are live, else the single web
   * origin — where the school code must be typed, hence `needsCode`.
   */
  private loginUrlFor(tenantId: string): { url: string; needsCode: boolean } {
    const domain = process.env.PUBLIC_DOMAIN?.trim().replace(/^\.+|\.+$/g, '');
    if (process.env.TENANT_SUBDOMAINS === 'true' && domain && TENANT_CODE_RE.test(tenantId)) {
      return { url: `https://${tenantSlugFromCode(tenantId)}.${domain}/login`, needsCode: false };
    }
    const explicit = process.env.PUBLIC_APP_URL?.trim().replace(/\/+$/, '');
    const base = explicit || (domain ? `https://${domain}` : 'http://localhost:5180');
    return { url: `${base}/login`, needsCode: true };
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const tenant = await this.core.adminGetTenant(id);
    if (!tenant) throw new NotFoundException('client not found');
    return { tenant };
  }

  @Get(':id/usage')
  async usage(@Param('id') id: string) {
    try {
      return { usage: await this.core.adminGetTenantUsage(id) };
    } catch (e) {
      mapCoreError(e);
    }
  }

  @Post(':id/suspend')
  async suspend(@Param('id') id: string, @Body() body: unknown, @Req() req: RequestWithUser) {
    const parsed = SuspendTenantSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    try {
      return { tenant: await this.core.adminSuspendTenant(id, parsed.data.reason, actorOf(req)) };
    } catch (e) {
      mapCoreError(e);
    }
  }

  @Post(':id/unsuspend')
  async unsuspend(@Param('id') id: string, @Req() req: RequestWithUser) {
    try {
      return { tenant: await this.core.adminUnsuspendTenant(id, actorOf(req)) };
    } catch (e) {
      mapCoreError(e);
    }
  }

  @Put(':id/subscription')
  async subscription(@Param('id') id: string, @Body() body: unknown, @Req() req: RequestWithUser) {
    const parsed = UpdateTenantSubscriptionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    try {
      return { tenant: await this.core.adminUpdateTenantSubscription(id, parsed.data.tier, actorOf(req)) };
    } catch (e) {
      mapCoreError(e);
    }
  }

  /**
   * Soft-delete an organization: the tenant keeps its row + schema for 15 days
   * (the undo window), its members are locked out immediately (DeletedTenantGuard
   * + the login check), and it surfaces in the list as `deleted_pending`. The
   * daily purge then drops the schema + row irreversibly. Audited by core.
   */
  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req: RequestWithUser): Promise<DeleteTenantResult> {
    try {
      const r = await this.core.adminDeleteTenant(id, actorOf(req));
      return { id: r.id, deleted_at: r.deletedAt, delete_expires_at: r.deleteExpiresAt };
    } catch (e) {
      mapCoreError(e);
    }
  }

  /**
   * Undo a deletion within the 15-day window. A tenant whose window has already
   * passed is semantically gone — the purge may not have run yet, but restore
   * still answers 410 Gone rather than resurrecting a doomed row.
   */
  @Post(':id/restore')
  async restore(@Param('id') id: string, @Req() req: RequestWithUser): Promise<RestoreTenantResult> {
    try {
      const r = await this.core.adminRestoreTenant(id, actorOf(req));
      return { id: r.id, restored_at: r.restoredAt };
    } catch (e) {
      mapCoreError(e);
    }
  }
}
