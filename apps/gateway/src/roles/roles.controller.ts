import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { RequestContextService } from '@eduscola/bus';
import { CreateRoleSchema, UpdateRoleSchema, RoleResponse, RolePermissions, normalizeRolePermissions } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CoreClient, RoleRecord } from '../core-client.service';

/**
 * Role administration (RBAC) — Admin-only. Every route requires a valid token
 * (AuthGuard → 401) AND the Admin role (RolesGuard → 403). Roles are resolved
 * from the CORE service over the bus (CoreClient); the gateway holds no DB.
 */
@Controller('roles')
@UseGuards(AuthGuard, RolesGuard)
@Roles('Admin')
export class RolesController {
  constructor(
    private readonly core: CoreClient,
    private readonly context: RequestContextService,
  ) {}

  private tenant(): string {
    return this.context.get().tenantId;
  }

  private toResponse(r: RoleRecord): RoleResponse {
    return {
      id: r.id,
      tenantId: r.tenant_id,
      name: r.name,
      description: r.description,
      isDefault: r.is_default,
      permissions: r.permissions ?? null,
      userCount: r.user_count,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  private fail(msg: string): never {
    if (msg.includes('not found')) throw new NotFoundException(msg);
    if (msg.includes('already exists') || msg.includes('cannot be deleted')) throw new ConflictException(msg);
    throw new BadRequestException(msg);
  }

  @Get()
  async list(@Query('search') search?: string) {
    const roles = await this.core.listRoles(this.tenant(), search?.trim() || undefined);
    return { roles: roles.map((r) => this.toResponse(r)) };
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const role = await this.core.getRoleById(this.tenant(), id);
    if (!role) throw new NotFoundException('role not found');
    return { role: this.toResponse(role) };
  }

  @Post()
  async create(@Body() body: unknown) {
    const parsed = CreateRoleSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('name is required');
    try {
      const permissions = parsed.data.permissions !== undefined ? normalizeRolePermissions(parsed.data.permissions) : undefined;
      const role = await this.core.createRole(this.tenant(), parsed.data.name.trim(), parsed.data.description?.trim() ?? null, permissions);
      return { role: this.toResponse(role) };
    } catch (e) {
      return this.fail((e as Error).message);
    }
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: unknown) {
    const parsed = UpdateRoleSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('at least one field is required');
    const patch: { name?: string; description?: string | null; permissions?: RolePermissions | null } = {};
    if (parsed.data.name !== undefined) patch.name = parsed.data.name.trim();
    if (parsed.data.description !== undefined) patch.description = parsed.data.description;
    // Normalize the accepted shapes (canonical { view, write }, legacy array, null)
    // to the canonical object before it crosses the bus.
    if (parsed.data.permissions !== undefined) patch.permissions = normalizeRolePermissions(parsed.data.permissions);
    try {
      const role = await this.core.updateRole(this.tenant(), id, patch);
      return { role: this.toResponse(role) };
    } catch (e) {
      return this.fail((e as Error).message);
    }
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    try {
      await this.core.deleteRole(this.tenant(), id);
    } catch (e) {
      return this.fail((e as Error).message);
    }
  }
}
