import { Controller, Get, InternalServerErrorException, NotFoundException, Param, UseGuards } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';

/**
 * Academics study-plan route: GET /academics/:programId returns the program's
 * curriculum grouped Semester → Unit → Module. The grouping lives in the Modules
 * plugin (getCurriculum); the program's own name/code is resolved there too.
 */
@Controller('academics')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('modules')
export class AcademicsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  @Get(':programId')
  async curriculum(@Param('programId') programId: string) {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'modules',
      operation: 'getCurriculum',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: { programId },
    });
    if (!res.ok) {
      if ((res.error?.message ?? '').includes('not found')) throw new NotFoundException(res.error?.message ?? 'program not found');
      throw new InternalServerErrorException(res.error?.message ?? 'curriculum lookup failed');
    }
    return res.payload; // { program, semesters }
  }
}
