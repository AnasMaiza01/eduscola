import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CoreClient } from '../core-client.service';

/**
 * User administration — Admin-only. Currently just role assignment; a user and a
 * role must both belong to the caller's tenant (enforced by the core service).
 */
@Controller('users')
@UseGuards(AuthGuard, RolesGuard)
@Roles('Admin')
export class UsersController {
  constructor(
    private readonly core: CoreClient,
    private readonly context: RequestContextService,
  ) {}

  @Patch(':userId/role')
  @HttpCode(204)
  async assignRole(@Param('userId') userId: string, @Body() body: { roleId?: string | null }) {
    const tenantId = this.context.get().tenantId;
    const roleId = body.roleId ?? null; // null clears the user's role
    try {
      await this.core.assignRole(tenantId, userId, roleId);
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
  }
}
