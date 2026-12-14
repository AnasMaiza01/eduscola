import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { v4 as uuid } from 'uuid';
import { AttachMemberSchema, CreateUserSchema, SuspendUserSchema, validatePassword } from '@eduscola/contracts';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { randomBytes } from 'crypto';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { AuthService, UserClaims } from '../auth/auth.service';
import { SessionService } from '../auth/session.service';
import { TokenBlacklistService } from '../auth/token-blacklist.service';
import { mustVerifyEmail } from '../auth/auth.controller';
import { CoreClient, SuspendResult, TeamsSyncSummary, UserRecord } from '../core-client.service';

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
  /**
   * True when this person's HOME school is a different one (0036) — they were
   * enrolled here. Worth showing, because removing them from this school does
   * not delete their account, and their profile is not this school's to edit.
   */
  isGuest: boolean;
  isSuspended: boolean;
  suspendedAt: string | null;
  suspendedReason: string | null;
}

@Controller('users')
@UseGuards(AuthGuard, RolesGuard)
@Roles('Admin')
export class UsersController {
  constructor(
    private readonly core: CoreClient,
    private readonly context: RequestContextService,
    private readonly auth: AuthService,
    private readonly blacklist: TokenBlacklistService,
    private readonly sessions: SessionService,
    private readonly bus: EventBus,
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
      // home_tenant_id is absent on records minted before 0036 — fall back to
      // tenant_id, which reads as "this is their home school" (the old truth).
      isGuest: (u.home_tenant_id ?? u.tenant_id) !== this.tenant(),
      isSuspended: u.is_suspended ?? false,
      suspendedAt: u.suspended_at ?? null,
      suspendedReason: u.suspended_reason ?? null,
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
   * One account, as seen from THIS school — powers /dashboard/profile/:id, the
   * Users list's detail view. getUserForTenant is the same fail-closed,
   * membership-scoped read every other route in this controller already uses
   * (create/attachMember/detachMember above); it returns null for an id that
   * isn't a member here, which becomes 404 rather than leaking whether the id
   * exists at all on the platform. A single-segment GET here is safe to add
   * without reordering: it can't shadow 'teams/config' (two segments) above.
   */
  @Get(':userId')
  async getOne(@Param('userId') userId: string): Promise<{ user: UserResponse }> {
    let member: UserRecord | null;
    try {
      member = await this.core.getUserForTenant(userId, this.tenant());
    } catch (e) {
      // A malformed (non-uuid) id reaches the repo's uuid-typed column and
      // throws a raw Postgres error — surface it as a 400, not a bare 500.
      throw new BadRequestException((e as Error).message);
    }
    if (!member) throw new NotFoundException('user not found');
    return { user: this.toResponse(member) };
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
    if (!role) throw new BadRequestException('Unknown role for this school');

    // Still a conflict — this endpoint CREATES an account, and the address is
    // taken. Since 0036 that is no longer a dead end: point at the enrolment
    // path, which adds the existing person to this school without touching
    // their credentials. Say which case it is, so the message is actionable.
    const clash = await this.core.getUserByEmail(email);
    if (clash) {
      const here = await this.core.getUserForTenant(clash.id, tenantId);
      // `code` lets the form offer the enrolment on the spot (feedback #50).
      throw new ConflictException(
        here
          ? { statusCode: 409, code: 'already_member', message: 'That account is already a member of this school' }
          : {
              statusCode: 409,
              code: 'account_exists',
              message: 'An account with that email already exists — use "Add an existing account" to enrol it in this school',
            },
      );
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

  /**
   * Enrol an EXISTING account in this school (0036) — the "one person, several
   * schools" path. Nothing about the person is created or changed: no password,
   * no name, no consent. They keep their credentials and their other schools;
   * they simply also belong here now, with a role from THIS school's roles.
   *
   * Admin-only, and the role is looked up in the caller's own tenant, so this
   * cannot grant anything anywhere else. Unknown address → 404 (an Admin can
   * already enumerate their own users, and a silent success would look like a
   * delivered invitation that never arrives).
   */
  @Post('members')
  @HttpCode(201)
  async attachMember(@Body() body: unknown): Promise<{ user: UserResponse | null; alreadyMember: boolean }> {
    const parsed = AttachMemberSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid request');
    const tenantId = this.tenant();
    const { email, roleId } = parsed.data;

    const role = (await this.core.listRoles(tenantId)).find((r) => r.id === roleId);
    if (!role) throw new BadRequestException('Unknown role for this school');

    const target = await this.core.getUserByEmail(email);
    if (!target) throw new NotFoundException('No account with that email. Create a new user instead.');

    const alreadyMember = Boolean(await this.core.getUserForTenant(target.id, tenantId));
    await this.core.addMembership(target.id, tenantId, roleId);
    const member = await this.core.getUserForTenant(target.id, tenantId);
    return { user: member ? this.toResponse(member) : null, alreadyMember };
  }

  /**
   * Remove someone from THIS school. Their account, credentials and other
   * schools are untouched — this is an un-enrolment, not a deletion, and core
   * refuses it outright when this is their only school (an account with no
   * school could never sign in again).
   *
   * Removing YOURSELF is refused: an Admin who did that would lose the school
   * they are administering, with no way back in from inside the app.
   */
  @Delete(':userId/membership')
  @HttpCode(204)
  async detachMember(@Param('userId') userId: string): Promise<void> {
    const tenantId = this.tenant();
    if (userId === this.context.get().userId) {
      throw new BadRequestException('You cannot remove yourself from this school');
    }
    if (!(await this.core.getUserForTenant(userId, tenantId))) {
      throw new NotFoundException('That account is not a member of this school');
    }
    try {
      await this.core.removeMembership(userId, tenantId);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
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

  /**
   * Refuse a role change that would leave the school with NO Admin.
   *
   * Nothing enforced this before, because the endpoint had no UI: `assignRole`
   * in core is a bare membership upsert with no notion of what the role means.
   * Now that the Users page can change a role in two clicks, the obvious
   * mis-click — an Admin demoting themselves, or demoting the only other
   * Admin — would lock the tenant out of its own administration permanently:
   * users, roles, settings and subscription are all Admin-only, so no one left
   * inside could undo it. Recovery would need a platform operator.
   *
   * Counted from the tenant's own member list rather than a dedicated query so
   * it stays correct for guests (Phase 28 memberships): `listUsers` already
   * returns the role each member holds AT THIS SCHOOL.
   */
  private async assertNotLastAdmin(tenantId: string, userId: string, nextRoleId: string | null): Promise<void> {
    const members = await this.core.listUsers(tenantId);
    const target = members.find((u) => String(u.id) === String(userId));
    if (!target || target.role !== 'Admin') return; // not demoting an Admin
    const nextRole = nextRoleId ? (await this.core.listRoles(tenantId)).find((r) => String(r.id) === String(nextRoleId)) : null;
    if (nextRole?.name === 'Admin') return; // still an Admin afterwards
    const admins = members.filter((u) => u.role === 'Admin').length;
    if (admins <= 1) {
      throw new BadRequestException(
        'This is the only Admin of this school. Promote another user to Admin first, otherwise nobody could manage users, roles or settings.',
      );
    }
  }

  @Patch(':userId/role')
  @HttpCode(204)
  async assignRole(@Param('userId') userId: string, @Body() body: { roleId?: string | null }) {
    const tenantId = this.context.get().tenantId;
    const roleId = body.roleId ?? null; // null clears the user's role
    await this.assertNotLastAdmin(tenantId, userId, roleId);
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

  /**
   * Suspend a user of THIS school. Home-tenant-only: a guest whose account lives
   * at another school cannot be suspended from here, because is_suspended is one
   * global flag and suspending it here would lock them out of their home school
   * too. Password reset is the opposite (a member may be reset). Bumps the
   * blacklist so any already-issued token dies immediately, not just at next
   * login (mirrors AdminUsersController.suspend).
   */
  @Post(':userId/suspend')
  async suspend(@Param('userId') userId: string, @Body() body: unknown): Promise<{ user: SuspendResult }> {
    if (userId === this.context.get().userId) {
      throw new BadRequestException('You cannot suspend your own account');
    }
    const parsed = SuspendUserSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid request');
    const target = await this.core.getUserById(userId);
    if (!target) throw new NotFoundException('user not found');
    if ((target.home_tenant_id ?? target.tenant_id) !== this.tenant()) {
      throw new ForbiddenException('Cannot suspend a user outside your school');
    }
    const user = await this.core.tenantSuspendUser(this.tenant(), userId, parsed.data.reason);
    this.blacklist.bumpUser(userId);
    return { user };
  }

  /**
   * "Log in as" — an Admin opens a session AS a student / teacher / parent of
   * THIS school, with no password, to see exactly what that person sees. The
   * token is the target's in every respect (userId/email/role, so ScopeService
   * and the portals resolve them, not the Admin) plus `impersonatorId`, which
   * the AuthGuard uses to refuse the account-security endpoints and the
   * AuditInterceptor to name the Admin as the actor. Refused for Admin/Manager
   * targets (a peer's session grants nothing you lack and hides who acted),
   * platform owners, suspended accounts, yourself, and from an already
   * impersonated session (no chaining). The target is named by id OR by e-mail
   * (the student/teacher/parent records link to their account by e-mail), and
   * must be a MEMBER here — getUserForTenant is the fail-closed read, so an
   * account at another school is a 404, not a session. No cookie is set: the
   * Admin's own cookie session stays intact for the "back to my account" step.
   */
  @Post('impersonate')
  @HttpCode(200)
  async impersonate(
    @Req() req: { user?: UserClaims; headers?: Record<string, string>; ip?: string; socket?: { remoteAddress?: string } },
    @Body() body: unknown,
  ): Promise<{ token: string; user: { userId: string; tenantId: string; school: string; role: string | null; email: string; fullName: string | null } }> {
    const actor = req.user as UserClaims;
    if (actor.impersonatorId) throw new ForbiddenException('Return to your own account before opening another session.');
    const b = (body ?? {}) as { userId?: unknown; email?: unknown; record?: { kind?: unknown; id?: unknown } };
    const userId = typeof b.userId === 'string' ? b.userId.trim() : '';
    const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
    const recordKind = typeof b.record?.kind === 'string' ? b.record.kind : '';
    const recordId = b.record?.id !== undefined && b.record?.id !== null ? String(b.record.id).trim() : '';
    if (!userId && !email && !(recordKind && recordId)) throw new BadRequestException('userId, email or record is required');

    const tenantId = this.tenant();
    let member: UserRecord | null = null;
    try {
      if (recordKind && recordId) {
        // From a student/teacher/parent RECORD (feedback #434): the record may
        // predate accounts, so its account is created here on first use.
        member = await this.accountForRecord(tenantId, recordKind, recordId);
      } else {
        const id = userId || (await this.core.getUserByEmail(email))?.id;
        member = id ? await this.core.getUserForTenant(id, tenantId) : null;
      }
    } catch (e) {
      if (e instanceof NotFoundException || e instanceof ForbiddenException) throw e;
      throw new BadRequestException((e as Error).message);
    }
    if (!member) throw new NotFoundException('No user account for this person in your school');
    if (member.id === actor.userId) throw new BadRequestException('You cannot log in as yourself');
    if (member.is_super_admin) throw new ForbiddenException('This account cannot be impersonated');
    if (member.role === 'Admin' || member.role === 'Manager') {
      throw new ForbiddenException('Only student, teacher and parent accounts can be opened this way');
    }
    if (member.is_suspended) throw new ForbiddenException('This account is suspended');

    const tenant = await this.core.getTenant(tenantId);
    const token = this.sessions.buildToken(member, req, { userId: actor.userId, email: actor.email });
    return {
      token,
      user: {
        userId: member.id,
        tenantId,
        school: tenant?.name ?? tenantId,
        role: member.role ?? null,
        email: member.email,
        fullName: member.full_name ?? null,
      },
    };
  }

  /**
   * The account behind a student / teacher / parent RECORD of this school,
   * created on first use (feedback #434 — "No user account for this person"
   * on a record whose person had simply never been given a login). The e-mail
   * and name are read from the record over the bus, never taken from the
   * client, so this cannot mint an account for an arbitrary address.
   *
   *  - no account for the e-mail → one is created with this school as HOME,
   *    the kind's role, and a random password nobody knows (nothing is mailed;
   *    the person signs in via "forgot password" or an Admin sets one);
   *  - an account exists but is not a member here → it is ENROLLED with the
   *    kind's role (same as POST /users/members); its password, name and other
   *    schools are untouched;
   *  - already a member → returned as is (its role is never changed here).
   */
  private async accountForRecord(tenantId: string, kind: string, id: string): Promise<UserRecord | null> {
    const spec: Record<string, { plugin: string; op: string; key: string; role: string }> = {
      student: { plugin: 'students', op: 'get', key: 'student', role: 'Student' },
      teacher: { plugin: 'teachers', op: 'getById', key: 'teacher', role: 'Teacher' },
      parent: { plugin: 'parents', op: 'getById', key: 'parent', role: 'Parent' },
    };
    const k = spec[kind];
    if (!k) throw new BadRequestException('record.kind must be student, teacher or parent');
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: k.plugin, operation: k.op, version: 1, tenantId, source: 'gateway', correlationId: ctx.correlationId, payload: { id },
    });
    const row = res.ok ? ((res.payload as Record<string, unknown>)?.[k.key] as Record<string, unknown> | null) : null;
    if (!row) throw new NotFoundException(`${k.role} record not found`);
    const email = String(row.email ?? '').trim().toLowerCase();
    if (!email) throw new BadRequestException('This record has no e-mail address, so it cannot have an account');
    const name = String(row.name ?? row.full_name ?? '').trim() || null;

    const existing = await this.core.getUserByEmail(email);
    if (existing) {
      const here = await this.core.getUserForTenant(existing.id, tenantId);
      if (here) return here;
      const role = (await this.core.getRoleByName(tenantId, k.role)) ?? (await this.core.createRole(tenantId, k.role, null));
      await this.core.addMembership(existing.id, tenantId, role.id);
      return this.core.getUserForTenant(existing.id, tenantId);
    }
    const newId = uuid();
    await this.core.insertUser(newId, email, await this.auth.hashPassword(randomBytes(24).toString('base64url')), tenantId, name);
    if (!(await this.core.getRoleByName(tenantId, k.role))) await this.core.createRole(tenantId, k.role, null);
    await this.core.assignRoleByName(tenantId, newId, k.role);
    return this.core.getUserForTenant(newId, tenantId);
  }

  @Post(':userId/unsuspend')
  async unsuspend(@Param('userId') userId: string): Promise<{ user: SuspendResult }> {
    const target = await this.core.getUserById(userId);
    if (!target) throw new NotFoundException('user not found');
    if ((target.home_tenant_id ?? target.tenant_id) !== this.tenant()) {
      throw new ForbiddenException('Cannot unsuspend a user outside your school');
    }
    const user = await this.core.tenantUnsuspendUser(this.tenant(), userId);
    return { user };
  }
}
