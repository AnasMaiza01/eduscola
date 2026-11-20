import { BadRequestException, Body, Controller, Delete, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { AssistedImportService } from './assisted-import.service';

/**
 * AI-assisted import (/dashboard/import, Admin-only, feature `ai-import`).
 *
 *   POST   /import/assist           { filename, contentBase64 } → job (analysis starts)
 *   GET    /import/assist/:id       progress, then the proposed records
 *   POST   /import/assist/:id/apply { records: [{ key, fields? }] } → what was created
 *   DELETE /import/assist/:id       cancel / discard
 *
 * The school is always the caller's own (request context), never a body value.
 */
@Controller('import/assist')
@UseGuards(AuthGuard, RolesGuard, FeatureGuard)
@Roles('Admin')
@Feature('ai-import')
export class AssistedImportController {
  constructor(
    private readonly assist: AssistedImportService,
    private readonly context: RequestContextService,
  ) {}

  @Post()
  start(@Body() body: { filename?: unknown; contentBase64?: unknown }, @Req() req: { user?: { userId?: string } }) {
    if (typeof body?.contentBase64 !== 'string' || !body.contentBase64) throw new BadRequestException('contentBase64 is required');
    const filename = typeof body.filename === 'string' && body.filename.trim() ? body.filename.trim() : 'upload';
    return this.assist.start(this.context.get().tenantId, req.user?.userId ?? null, filename, body.contentBase64);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.assist.get(this.context.get().tenantId, id);
  }

  @Post(':id/apply')
  apply(@Param('id') id: string, @Body() body: { records?: Array<{ key?: unknown; fields?: unknown }> }) {
    return this.assist.apply(this.context.get().tenantId, id, body?.records ?? []);
  }

  @Delete(':id')
  cancel(@Param('id') id: string) {
    return this.assist.cancel(this.context.get().tenantId, id);
  }
}
