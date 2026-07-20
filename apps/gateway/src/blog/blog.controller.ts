import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { v4 as uuid } from 'uuid';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { Public } from '../auth/public.decorator';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { resolvePublicTenant } from '../public/public-tenant';

/**
 * Blog / News routes. Split brain by design:
 *  - The public READ surface (GET /blog/posts, GET /blog/posts/:slug) is @Public()
 *    — the marketing website (on the apex) reads PUBLISHED posts with no token,
 *    resolving the target tenant from X-Tenant-Code (or PUBLIC_TENANT_CODE).
 *  - The admin CRUD surface (POST/PATCH/DELETE) is Admin-only and @Feature('blog')
 *    — tenant + correlation come from the authenticated request context.
 *
 * Both forward to the blog plugin over the bus.
 */
@Controller('blog')
@UseGuards(AuthGuard, RolesGuard, FeatureGuard)
@Roles('Admin', 'Manager')
@Feature('blog')
export class BlogController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  /** Admin call — tenant + correlation from the authenticated context. */
  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'blog',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
  }

  /** Public call — tenant resolved from the request (subdomain / X-Tenant-Code / env). */
  private callPublic(req: unknown, operation: string, payload: Record<string, unknown>) {
    const tenantId = resolvePublicTenant(req);
    return this.bus.request({
      targetPlugin: 'blog',
      operation,
      version: 1,
      tenantId,
      source: 'gateway',
      correlationId: uuid(),
      payload,
    });
  }

  private fail(msg: string): never {
    if (msg.includes('not found')) throw new NotFoundException(msg);
    if (msg.includes('already exists')) throw new ConflictException(msg);
    throw new BadRequestException(msg);
  }

  // --- public read surface --------------------------------------------------

  /** PUBLIC: list PUBLISHED posts for the marketing site. */
  @Public()
  @Get('posts')
  async listPublic(@Req() req: unknown, @Query('search') search?: string, @Query('tag') tag?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    const res = await this.callPublic(req, 'list', {
      publishedOnly: true,
      ...(search ? { search } : {}),
      ...(tag ? { tag } : {}),
      ...(limit !== undefined ? { limit: Number(limit) } : {}),
      ...(offset !== undefined ? { offset: Number(offset) } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { posts: [...] }
  }

  /** PUBLIC: fetch a single PUBLISHED post by slug and bump its view counter. */
  @Public()
  @Get('posts/:slug')
  async getPublic(@Req() req: unknown, @Param('slug') slug: string) {
    const res = await this.callPublic(req, 'getBySlug', { slug, publishedOnly: true });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { post?: unknown }).post) throw new NotFoundException('post not found');
    // Best-effort view bump — never let it fail the read.
    const bumped = await this.callPublic(req, 'incrementView', { slug });
    if (bumped.ok && (bumped.payload as { post?: unknown }).post) return bumped.payload;
    return res.payload; // { post }
  }

  // --- admin CRUD (Admin-only, @Feature('blog')) ----------------------------

  @Get('admin/posts')
  async listAdmin(@Query('search') search?: string, @Query('tag') tag?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    const res = await this.call('list', {
      ...(search ? { search } : {}),
      ...(tag ? { tag } : {}),
      ...(limit !== undefined ? { limit: Number(limit) } : {}),
      ...(offset !== undefined ? { offset: Number(offset) } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { posts: [...] } — includes drafts
  }

  @Get('admin/posts/:id')
  async getByIdAdmin(@Param('id') id: string) {
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { post?: unknown }).post) throw new NotFoundException('post not found');
    return res.payload; // { post }
  }

  @Post('posts')
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('create', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { post }
  }

  @Patch('posts/:id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('update', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { post }
  }

  @Delete('posts/:id')
  async remove(@Param('id') id: string) {
    const res = await this.call('delete', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }
}
