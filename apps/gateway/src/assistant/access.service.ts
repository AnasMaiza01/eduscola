import { Injectable } from '@nestjs/common';
import { normalizeRolePermissions } from '@eduscola/contracts';
import { UserClaims } from '../auth/auth.service';
import { CoreClient } from '../core-client.service';
import { AssistantTool } from './tools';

/**
 * May this user use this tool? The same three questions FeatureGuard and
 * RolesGuard ask of the route behind it — plan, role grant (view for a read,
 * write for a change), role allow-list — asked up front so a tool the user
 * cannot use is neither offered to the model nor prepared for approval. The
 * route still enforces all of it (and row-level scope) when it is called.
 */
@Injectable()
export class AssistantAccess {
  constructor(private readonly core: CoreClient) {}

  async allowed(user: UserClaims, tool: { kind: 'read' | 'write'; feature: string | null; roles?: readonly string[] }): Promise<boolean> {
    if (tool.roles && !tool.roles.includes(user.role ?? '')) return false;
    if (!tool.feature) return true;
    if (!(await this.core.checkFeature(user.tenantId, tool.feature))) return false;
    if (!user.role) return false;
    if (user.role === 'Admin') return true;
    const perms = normalizeRolePermissions((await this.core.getRolePermissions(user.tenantId, user.role)).permissions);
    if (perms === null) return true;
    return (tool.kind === 'write' ? perms.write : perms.view).includes(tool.feature);
  }

  async toolsFor(user: UserClaims, tools: readonly AssistantTool[]): Promise<AssistantTool[]> {
    const verdicts = await Promise.all(tools.map((t) => this.allowed(user, t).catch(() => false)));
    return tools.filter((_, i) => verdicts[i]);
  }
}
