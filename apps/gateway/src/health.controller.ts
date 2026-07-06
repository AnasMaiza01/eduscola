import { Controller, Get, UseGuards } from '@nestjs/common';
import { RequestContextService } from '@eduscola/bus';
import { AuthGuard } from './auth/auth.guard';

/** Public "are you alive?" door — no token needed. */
@Controller()
export class HealthController {
  @Get('health')
  health() {
    return { ok: true, service: 'eduscola2-gateway' };
  }
}

/**
 * Protected door. The AuthGuard makes sure you have a valid token; then we read
 * back who you are from the request context that the middleware stamped.
 */
@Controller()
export class MeController {
  constructor(private readonly context: RequestContextService) {}

  @UseGuards(AuthGuard)
  @Get('me')
  me() {
    const ctx = this.context.get(); // tenantId + userId + role, set by the middleware
    return { userId: ctx.userId, tenantId: ctx.tenantId, role: ctx.role ?? null, correlationId: ctx.correlationId };
  }
}
