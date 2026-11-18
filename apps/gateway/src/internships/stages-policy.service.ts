import { BadRequestException, CanActivate, ExecutionContext, ForbiddenException, Injectable, NotFoundException, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { randomUUID } from 'crypto';
import { EventBus, RequestContextService } from '@eduscola/bus';
import {
  STAGES_MANAGEMENT_PERMISSIONS,
  STAGES_PERMISSIONS,
  STAGES_PERMISSION_KEYS,
  defaultStagesGrants,
  isStagesPermission,
  normalizeRolePermissions,
  type StagesPermission,
  type StagesRoleGrant,
  type UiContribution,
} from '@eduscola/contracts';
import { CoreClient, type RoleRecord } from '../core-client.service';
import { IS_PUBLIC_KEY } from '../auth/public.decorator';

interface Caller { tenantId: string; role: string | null }
const TTL_MS = 30_000;

/**
 * The Stages module's permission half of every decision: which `stages.*`
 * permissions the caller's role holds in THIS school. The relation half (owner /
 * supervisor / company / juror of the dossier) and the status half stay in
 * `InternshipsAccess.assertMay` and the plugin. Nothing here compares a role
 * name: a role's grants come from the school's mapping (installation default
 * persisted by the plugin the first time a role is seen). An unrestricted role
 * (platform permissions `null`, e.g. Admin) is mapped like the others — by
 * default the management permissions, never the personal spaces — and always
 * keeps `stages.config.manage`.
 */
@Injectable()
export class StagesPolicy {
  private readonly cache = new Map<string, { at: number; perms: Set<StagesPermission> }>();

  constructor(
    private readonly bus: EventBus,
    private readonly core: CoreClient,
    private readonly context: RequestContextService,
  ) {}

  private caller(): Caller {
    const c = this.context.get();
    return { tenantId: c.tenantId, role: c.role ?? null };
  }

  private async ask(tenantId: string, operation: string, payload: Record<string, unknown>): Promise<any> {
    let correlationId: string = randomUUID();
    try { correlationId = this.context.get().correlationId || correlationId; } catch { /* guard: no context yet */ }
    const res = await this.bus.request({ targetPlugin: 'internships', operation, version: 1, tenantId, source: 'gateway', correlationId, payload });
    if (!res.ok) {
      const msg = res.error?.message ?? `${operation} failed`;
      if (/not enabled for /.test(msg)) throw new NotFoundException('the internships module is not enabled for this school');
      throw new BadRequestException(msg);
    }
    return res.payload as any;
  }

  private static roleInput(r: RoleRecord) {
    const perms = normalizeRolePermissions(r.permissions);
    return { id: r.id, name: r.name, unrestricted: perms === null, writesInternships: perms?.write.includes('internships') ?? false };
  }

  /** Grants of the caller's role (cached briefly per school + role). */
  async permissionsFor(caller: Caller = this.caller()): Promise<Set<StagesPermission>> {
    // A session with no role is unrestricted platform-wide (FeatureGuard, ScopeService):
    // it gets what an unrestricted role gets by default — it runs the module, it has
    // no internship / supervision / intern of its own.
    if (!caller.role) return new Set(defaultStagesGrants({ name: '', unrestricted: true, writesInternships: true }));
    const key = `${caller.tenantId}\u0000${caller.role}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.perms;
    const role = await this.core.getRoleByName(caller.tenantId, caller.role);
    let perms = new Set<StagesPermission>();
    if (role) {
      const { grants } = await this.ask(caller.tenantId, 'stages.grants.resolve', { roles: [StagesPolicy.roleInput(role)] });
      perms = new Set(((grants as StagesRoleGrant[])[0]?.permissions ?? []).filter(isStagesPermission));
    }
    this.cache.set(key, { at: Date.now(), perms });
    return perms;
  }

  async has(perm: StagesPermission): Promise<boolean> {
    return (await this.permissionsFor()).has(perm);
  }
  async hasAny(perms: StagesPermission[]): Promise<boolean> {
    const mine = await this.permissionsFor();
    return perms.some((p) => mine.has(p));
  }
  /** Holds one of the management permissions (the module's "staff"). */
  async isManagement(): Promise<boolean> {
    return this.hasAny(STAGES_MANAGEMENT_PERMISSIONS);
  }
  async assertHas(perm: StagesPermission | StagesPermission[]): Promise<void> {
    const list = Array.isArray(perm) ? perm : [perm];
    if (!(await this.hasAny(list))) throw new ForbiddenException(`your role does not hold the permission ${list.join(' or ')}`);
  }

  /** Every role of the school with its grants (the configuration matrix). */
  async matrix(tenantId = this.caller().tenantId): Promise<StagesRoleGrant[]> {
    const roles = await this.core.listRoles(tenantId);
    if (!roles.length) return [];
    const { grants } = await this.ask(tenantId, 'stages.grants.resolve', { roles: roles.map(StagesPolicy.roleInput) });
    return grants as StagesRoleGrant[];
  }

  /** Names of the roles holding a permission — e.g. who is notified of a document to review. */
  async roleNamesHolding(perm: StagesPermission): Promise<Set<string>> {
    return new Set((await this.matrix()).filter((g) => g.permissions.includes(perm)).map((g) => g.roleName));
  }

  async setGrant(roleId: string, permissions: unknown): Promise<StagesRoleGrant> {
    const { tenantId } = this.caller();
    if (!Array.isArray(permissions) || permissions.some((p) => !isStagesPermission(p))) {
      throw new BadRequestException(`permissions must be a list of: ${STAGES_PERMISSION_KEYS.join(', ')}`);
    }
    const role = (await this.core.listRoles(tenantId)).find((r) => r.id === roleId);
    if (!role) throw new NotFoundException('role not found');
    // An unrestricted role is configurable too; the plugin keeps its floor (stages.config.manage).
    const unrestricted = normalizeRolePermissions(role.permissions) === null;
    const c = this.context.get();
    const res = await this.ask(tenantId, 'stages.grants.set', { roleId, permissions, unrestricted, actor: { id: c.userId ?? null } });
    for (const key of this.cache.keys()) if (key.startsWith(`${tenantId}\u0000`)) this.cache.delete(key);
    return { roleId, roleName: role.name, unrestricted, permissions: res.permissions, stored: true };
  }

  /**
   * The module's UI contribution, filtered to what the caller holds. A space is
   * kept when the caller holds one of its `can`, keeps only the menu entries they
   * hold, and — when it names a `relation` — only if `relations[relation]()`
   * confirms the caller has it (e.g. sits on a jury). Unknown relation = hidden.
   */
  async ui(relations: Record<string, () => Promise<boolean>> = {}): Promise<UiContribution & { permissions: StagesPermission[] }> {
    const perms = await this.permissionsFor();
    const { ui } = await this.ask(this.caller().tenantId, 'stages.ui', {});
    // Several declarations may open the same entry (one per permission): keep the first.
    const allowed = <T extends { can?: string; to?: string; path?: string; id?: string; section?: string }>(list: T[] | undefined): T[] => {
      const seen = new Set<string>();
      return (list ?? []).filter((x) => {
        if (x.can && !(isStagesPermission(x.can) && perms.has(x.can))) return false;
        const key = `${x.section ?? ''}\u0000${x.to ?? x.path ?? x.id ?? ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    };
    const u = ui as UiContribution;
    const holdsAny = (list: string[] | undefined) => (list ?? []).some((p) => isStagesPermission(p) && perms.has(p));
    const spaces: UiContribution['spaces'] = [];
    for (const sp of u.spaces ?? []) {
      if (!holdsAny(sp.can)) continue;
      const menu = sp.menu.filter((e) => (e.can?.length ? holdsAny(e.can) : true));
      if (!menu.length) continue;
      if (sp.relation && !(await relations[sp.relation]?.().catch(() => false))) continue;
      spaces.push({ ...sp, menu });
    }
    return {
      routes: allowed(u.routes), navEntries: allowed(u.navEntries), home: allowed(u.home), widgets: allowed(u.widgets), slots: u.slots ?? [], spaces,
      permissions: STAGES_PERMISSION_KEYS.filter((k) => perms.has(k)),
    };
  }

  static relationOf(perm: StagesPermission) {
    return STAGES_PERMISSIONS[perm].relation;
  }

  /** Guard entry point: request user claims, no ambient context needed. */
  async guardHas(user: { tenantId?: string; role?: string | null } | undefined, perms: StagesPermission[]): Promise<boolean> {
    if (!user?.tenantId) return false;
    const mine = await this.permissionsFor({ tenantId: user.tenantId, role: user.role ?? null });
    return perms.some((p) => mine.has(p));
  }
}

export const STAGES_CAN_KEY = 'stages:can';
/** Route needs ONE of these permissions (no dossier involved: settings, lists, configuration). */
export const StagesCan = (...perms: StagesPermission[]) => SetMetadata(STAGES_CAN_KEY, perms);

@Injectable()
export class StagesPermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly policy: StagesPolicy,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()])) return true;
    const perms = this.reflector.getAllAndOverride<StagesPermission[]>(STAGES_CAN_KEY, [context.getHandler(), context.getClass()]);
    if (!perms?.length) return true;
    const user = context.switchToHttp().getRequest<{ user?: { tenantId?: string; role?: string | null } }>().user;
    if (await this.policy.guardHas(user, perms)) return true;
    throw new ForbiddenException(`your role does not hold the permission ${perms.join(' or ')}`);
  }
}
