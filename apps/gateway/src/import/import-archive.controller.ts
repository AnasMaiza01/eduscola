import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AppendArchiveChunkSchema, ARCHIVE_CHUNK_BYTES, ARCHIVE_MAX_FILE_BYTES, StartArchiveFileSchema } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { safeFilename } from '../internships/upload-safety';

/**
 * School file archive — the Library tab of /dashboard/import. An Admin keeps any
 * file there (no parsing, no import) and downloads it again later.
 *
 * Bytes live in the documents plugin (`documents__archive_file`), so the route
 * needs the `documents` feature as well as the Admin role. Files arrive in chunks
 * of ARCHIVE_CHUNK_BYTES (the production proxy refuses bodies over 6 MB): POST
 * starts a file, POST :id/chunk appends one slice at the offset already stored.
 *
 * Any format is accepted because nothing here renders the file: it is always
 * served back as an `application/octet-stream` attachment with `nosniff`, so a
 * stored HTML page or script can never run from the API origin.
 */
@Controller('import/archive')
@UseGuards(AuthGuard, FeatureGuard, RolesGuard)
@Roles('Admin')
@Feature('documents')
export class ImportArchiveController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  private async call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'documents',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
    if (!res.ok) {
      const msg = res.error?.message ?? `${operation} failed`;
      if (/not found/i.test(msg)) throw new NotFoundException(msg);
      if (/invalid|already|required|must|larger|bytes/i.test(msg)) throw new BadRequestException(msg);
      throw new InternalServerErrorException(msg);
    }
    return res.payload as any;
  }

  /** Every complete file, newest first (metadata only — no bytes); `?trash=1` lists the trash instead. */
  @Get()
  async list(@Query('trash') trash?: string) {
    const { files } = await this.call('listArchiveFiles', { trash: trash === '1' || trash === 'true' });
    const totalBytes = (files as Array<{ sizeBytes: number }>).reduce((sum, f) => sum + f.sizeBytes, 0);
    return { files, totalBytes };
  }

  @Post()
  start(@Body() body: Record<string, unknown>, @Req() req: any) {
    const parsed = StartArchiveFileSchema.safeParse({
      ...body,
      originalName: safeFilename(String(body?.originalName ?? '')),
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (issue?.path[0] === 'sizeBytes' && issue.code === 'too_big') throw new BadRequestException(`file is larger than ${ARCHIVE_MAX_FILE_BYTES / (1024 * 1024)} MB`);
      throw new BadRequestException(issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid file');
    }
    return this.call('startArchiveFile', {
      ...parsed.data,
      uploadedBy: req.user?.email ?? null,
      uploadedByUserId: req.user?.userId ?? null,
    }); // { file }
  }

  @Post(':id/chunk')
  appendChunk(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const data = String(body?.dataBase64 ?? '').replace(/\s+/g, '');
    const parsed = AppendArchiveChunkSchema.safeParse({ id, offset: body?.offset, data });
    if (!parsed.success) throw new BadRequestException('offset and dataBase64 are required');
    // base64 is 4/3 of the raw size: refuse an oversized slice before decoding it.
    if (data.length > Math.ceil(ARCHIVE_CHUNK_BYTES / 3) * 4) throw new BadRequestException('chunk is larger than allowed');
    return this.call('appendArchiveChunk', parsed.data); // { file }
  }

  @Get(':id/download')
  async download(@Param('id') id: string, @Res() res: any) {
    const { file } = await this.call('getArchiveFile', { id });
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(safeFilename(file.originalName))}`);
    res.end(Buffer.from(file.dataBase64, 'base64'));
  }

  /** Moves the file to the trash (restorable for ARCHIVE_TRASH_DAYS, feedback #535); nothing here erases it. */
  @Delete(':id')
  remove(@Param('id') id: string, @Req() req: any) {
    return this.call('deleteArchiveFile', { id, deletedBy: req.user?.email ?? null });
  }

  @Post(':id/restore')
  restore(@Param('id') id: string) {
    return this.call('restoreArchiveFile', { id }); // { file }
  }
}
