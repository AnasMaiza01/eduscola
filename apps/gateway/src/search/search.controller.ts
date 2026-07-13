import { BadRequestException, Controller, Get, InternalServerErrorException, Query, UseGuards } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { SEARCH_RESULT_TYPES } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';

/**
 * Global search — GET /search?q=&limit=&types=student,teacher. Enterprise-gated
 * (@Feature('ai')). Forwards to the Search plugin, which fans out over the bus.
 */
@Controller('search')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('ai')
export class SearchController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  @Get()
  async search(@Query('q') q?: string, @Query('limit') limit?: string, @Query('types') types?: string) {
    const ctx = this.context.get();
    const typeList = (types ?? '').split(',').map((t) => t.trim()).filter((t) => (SEARCH_RESULT_TYPES as readonly string[]).includes(t));
    const res = await this.bus.request({
      targetPlugin: 'search',
      operation: 'search',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: {
        query: q ?? '',
        ...(limit ? { limit: Number(limit) } : {}),
        ...(typeList.length ? { types: typeList } : {}),
      },
    });
    if (!res.ok) {
      const msg = res.error?.message ?? 'search failed';
      if (msg.includes('at least 2')) throw new BadRequestException(msg);
      throw new InternalServerErrorException(msg);
    }
    return res.payload; // { results, total }
  }
}
