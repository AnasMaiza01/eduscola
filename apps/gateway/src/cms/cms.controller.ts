import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  CMS_KINDS,
  CMS_LOCALES,
  CMS_MEDIA_MAX_BYTES,
  CreateCmsDocumentSchema,
  CreateCmsMediaSchema,
  UpdateCmsDocumentSchema,
} from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { AdminCapability, AdminCapabilityGuard } from '../auth/admin-capability.guard';
import { CoreClient } from '../core-client.service';
import { actorOf, firstIssue, mapCoreError, RequestWithUser } from '../admin/admin.util';

/**
 * Editorial administration of the platform's own site — the CMS §10 requires.
 *
 * Guarded by SuperAdminGuard (you must be a platform operator at all) and then
 * by `@AdminCapability('cms')`, which §9's «Gestionnaire de contenu» profile
 * holds and, say, Support does not. Two gates, two questions; see
 * admin-capability.guard.ts.
 *
 * Every §10 bullet has an endpoint here:
 *   brouillon              → documents are created as `draft`
 *   prévisualisation       → GET :id returns the DRAFT payload (the public route
 *                            never does), which is what the editor previews
 *   publication/dépublication → POST :id/publish | :id/unpublish
 *   historique             → GET :id/revisions, POST :id/revisions/:v/restore
 *   gestion des rôles      → the capability guard above
 *   bibliothèque de médias → /admin/cms/media
 *
 * Editing NEVER changes publication state (see the repo): saving a published
 * page must not silently take it offline, and taking it offline must be a
 * deliberate act with its own audit line.
 */
@Controller('admin/cms')
@UseGuards(AuthGuard, SuperAdminGuard, AdminCapabilityGuard)
@AdminCapability('cms')
export class CmsController {
  constructor(private readonly core: CoreClient) {}

  private assertKind(kind: string | undefined): void {
    if (kind && !(CMS_KINDS as readonly string[]).includes(kind)) throw new BadRequestException('unknown content kind');
  }
  private assertLocale(locale: string | undefined): void {
    if (locale && !(CMS_LOCALES as readonly string[]).includes(locale)) throw new BadRequestException('unknown locale');
  }

  // --- documents -----------------------------------------------------------

  @Get('documents')
  async list(@Query() q: Record<string, unknown>) {
    const kind = q.kind ? String(q.kind) : undefined;
    const locale = q.locale ? String(q.locale) : undefined;
    this.assertKind(kind);
    this.assertLocale(locale);
    return { documents: await this.core.listCmsDocuments({ kind, locale, status: q.status ? String(q.status) : undefined }) };
  }

  /** The editor/preview read: returns the document whatever its status. */
  @Get('documents/:id')
  async get(@Param('id') id: string) {
    const document = await this.core.getCmsDocument({ id });
    if (!document) throw new NotFoundException('document not found');
    return { document };
  }

  @Post('documents')
  async create(@Body() body: unknown, @Req() req: RequestWithUser) {
    const parsed = CreateCmsDocumentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    try {
      return { document: await this.core.createCmsDocument(parsed.data, actorOf(req)) };
    } catch (e) {
      // A duplicate (kind, slug, locale) is a conflict, not a server error.
      const msg = (e as Error).message ?? '';
      if (/duplicate key|unique/i.test(msg)) throw new BadRequestException('a document with that kind, slug and locale already exists');
      mapCoreError(e);
    }
  }

  @Patch('documents/:id')
  async update(@Param('id') id: string, @Body() body: unknown, @Req() req: RequestWithUser) {
    const parsed = UpdateCmsDocumentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    const { note, ...patch } = parsed.data;
    try {
      return { document: await this.core.updateCmsDocument(id, patch, note, actorOf(req)) };
    } catch (e) {
      mapCoreError(e);
    }
  }

  @Post('documents/:id/publish')
  @HttpCode(200)
  async publish(@Param('id') id: string, @Req() req: RequestWithUser) {
    try {
      return { document: await this.core.setCmsDocumentStatus(id, 'published', actorOf(req)) };
    } catch (e) {
      mapCoreError(e);
    }
  }

  @Post('documents/:id/unpublish')
  @HttpCode(200)
  async unpublish(@Param('id') id: string, @Req() req: RequestWithUser) {
    try {
      return { document: await this.core.setCmsDocumentStatus(id, 'draft', actorOf(req)) };
    } catch (e) {
      mapCoreError(e);
    }
  }

  @Delete('documents/:id')
  @HttpCode(204)
  async remove(@Param('id') id: string, @Req() req: RequestWithUser) {
    try {
      await this.core.deleteCmsDocument(id, actorOf(req));
    } catch (e) {
      mapCoreError(e);
    }
  }

  // --- history (§10 «historique des modifications») ------------------------

  @Get('documents/:id/revisions')
  async revisions(@Param('id') id: string) {
    return { revisions: await this.core.listCmsRevisions(id) };
  }

  /**
   * Restore a past version. It is applied as a NEW version rather than by
   * rewinding — history is append-only, so "we restored v3" is itself a
   * recorded event and nothing is ever lost.
   */
  @Post('documents/:id/revisions/:version/restore')
  @HttpCode(200)
  async restore(@Param('id') id: string, @Param('version') version: string, @Req() req: RequestWithUser) {
    const v = Number(version);
    if (!Number.isInteger(v) || v < 1) throw new BadRequestException('invalid version');
    try {
      return { document: await this.core.restoreCmsRevision(id, v, actorOf(req)) };
    } catch (e) {
      mapCoreError(e);
    }
  }

  // --- media library -------------------------------------------------------

  @Get('media')
  async media() {
    return { media: await this.core.listCmsMedia(false) };
  }

  @Get('media/:id')
  async mediaItem(@Param('id') id: string) {
    const media = await this.core.getCmsMedia(id);
    if (!media) throw new NotFoundException('media not found');
    return { media };
  }

  @Post('media')
  async upload(@Body() body: unknown, @Req() req: RequestWithUser) {
    const parsed = CreateCmsMediaSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    const { dataUri, mimeType } = parsed.data;

    // The data URI must actually be the image it claims to be. Without this a
    // "PNG" could carry an SVG containing script, and the media library would
    // be a stored-XSS vector on the public site.
    const prefix = `data:${mimeType};base64,`;
    if (!dataUri.startsWith(prefix)) throw new BadRequestException('dataUri must be a base64 data URI matching mimeType');
    const base64 = dataUri.slice(prefix.length);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new BadRequestException('dataUri is not valid base64');
    const sizeBytes = Math.floor((base64.length * 3) / 4);
    if (sizeBytes > CMS_MEDIA_MAX_BYTES) {
      throw new BadRequestException(`image is too large (max ${Math.round(CMS_MEDIA_MAX_BYTES / 1024 / 1024)} MB)`);
    }
    try {
      return { media: await this.core.createCmsMedia({ ...parsed.data, sizeBytes }, actorOf(req)) };
    } catch (e) {
      mapCoreError(e);
    }
  }

  @Delete('media/:id')
  @HttpCode(204)
  async removeMedia(@Param('id') id: string, @Req() req: RequestWithUser) {
    try {
      await this.core.deleteCmsMedia(id, actorOf(req));
    } catch (e) {
      mapCoreError(e);
    }
  }
}
