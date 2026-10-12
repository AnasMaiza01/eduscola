import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { ListAllUsersSchema, SuspendUserSchema, ResetPasswordResponse } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { AuthService } from '../auth/auth.service';
import { TokenBlacklistService } from '../auth/token-blacklist.service';
import { CoreClient } from '../core-client.service';
import { actorOf, firstIssue, mapCoreError, RequestWithUser } from './admin.util';

/**
 * Super Admin — user management (/admin/users). Cross-tenant: lists every user,
 * suspends/reactivates accounts, and resets passwords. Guarded by SuperAdminGuard
 * and audited in the control plane by core.
 *
 * Isolation: no tenant business data is touched — only control-plane user
 * metadata (suspension, password hash).
 */
@Controller('admin/users')
@UseGuards(AuthGuard, SuperAdminGuard)
export class AdminUsersController {
  constructor(
    private readonly core: CoreClient,
    private readonly auth: AuthService,
    private readonly blacklist: TokenBlacklistService,
  ) {}

  @Get()
  async list(@Query() query: Record<string, unknown>) {
    const parsed = ListAllUsersSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    return this.core.adminListUsers(parsed.data);
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const user = await this.core.adminGetUser(id);
    if (!user) throw new NotFoundException('user not found');
    return { user };
  }

  @Post(':id/suspend')
  async suspend(@Param('id') id: string, @Body() body: unknown, @Req() req: RequestWithUser) {
    const parsed = SuspendUserSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    try {
      const user = await this.core.adminSuspendUser(id, parsed.data.reason, actorOf(req));
      // Core bumped sessions_valid_after in the DB; bump the gateway's in-memory
      // epoch too so the user's existing tokens are rejected immediately (this is
      // how the password-change / logout-all flows enforce it — see AuthController).
      this.blacklist.bumpUser(id);
      return { user };
    } catch (e) {
      mapCoreError(e);
    }
  }

  @Post(':id/unsuspend')
  async unsuspend(@Param('id') id: string, @Req() req: RequestWithUser) {
    try {
      return { user: await this.core.adminUnsuspendUser(id, actorOf(req)) };
    } catch (e) {
      mapCoreError(e);
    }
  }

  /**
   * Reset a user's password to a freshly generated temporary one. The plaintext
   * is generated HERE, Argon2-hashed, and only the hash crosses the bus (core
   * stores it and audits the action without ever seeing the plaintext). The temp
   * password is returned once to the super admin and best-effort emailed to the
   * user; rotating the hash logs out all their existing sessions (core side).
   */
  @Post(':id/reset-password')
  async resetPassword(@Param('id') id: string, @Req() req: RequestWithUser): Promise<ResetPasswordResponse> {
    // base64url of 18 bytes → 24 chars, mixed case + digits, comfortably over
    // the 16-char policy. The user changes it on first login.
    const temporaryPassword = randomBytes(18).toString('base64url');
    const hash = await this.auth.hashPassword(temporaryPassword);
    let result: { ok: boolean; email: string };
    try {
      result = await this.core.adminResetUserPassword(id, hash, actorOf(req));
    } catch (e) {
      mapCoreError(e);
    }
    if (!result.ok) throw new NotFoundException('user not found');
    // The password changed → invalidate the user's existing sessions at the
    // gateway too (core already bumped sessions_valid_after in the DB).
    this.blacklist.bumpUser(id);

    let emailed = false;
    try {
      emailed = await this.core.sendMail({
        to: result.email,
        subject: 'Your EduScola password was reset',
        text:
          `A platform administrator reset your password.\n\n` +
          `Temporary password: ${temporaryPassword}\n\n` +
          `Please sign in and change it immediately.`,
        lang: 'en',
      });
    } catch {
      emailed = false; // email is best-effort; the temp password is still returned
    }

    return { userId: id, email: result.email, temporaryPassword, emailed };
  }
}
