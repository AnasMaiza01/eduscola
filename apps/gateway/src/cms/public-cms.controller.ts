import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { CMS_KINDS, CMS_LOCALES, SiteEventBatchSchema } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { Public } from '../auth/public.decorator';
import { CoreClient } from '../core-client.service';
import { AntiSpamService } from '../leads/anti-spam.service';
import { clientIp } from '../client-ip';

/**
 * The PUBLIC half of the CMS and analytics: what the marketing site reads, and
 * where it posts its telemetry. Both are unauthenticated, so both are narrow.
 *
 * ONE INVARIANT GOVERNS THE READ SIDE: `status: 'published'` is pinned here, in
 * the controller, and is not a parameter. A caller cannot ask for drafts by
 * adding `?status=draft`, because the query never reaches them. Unpublished
 * editorial work — a price change, a partner not yet authorised, a page written
 * for an announcement that has not happened — must not be reachable by guessing
 * a query string.
 */
@Controller('public')
@UseGuards(AuthGuard)
export class PublicCmsController {
  constructor(
    private readonly core: CoreClient,
    private readonly antiSpam: AntiSpamService,
  ) {}

  private locale(v: unknown): string {
    const l = String(v ?? 'fr');
    return (CMS_LOCALES as readonly string[]).includes(l) ? l : 'fr';
  }

  /**
   * PUBLISHED documents of one kind, for one locale. This is what lets the
   * marketing pages render CMS content when there is any — and, because the
   * pages fall back to their built-in copy, an empty response is a normal state
   * rather than a broken site.
   */
  @Public()
  @Get('cms/:kind')
  async list(@Param('kind') kind: string, @Query('locale') locale?: string) {
    if (!(CMS_KINDS as readonly string[]).includes(kind)) throw new BadRequestException('unknown content kind');
    return {
      documents: await this.core.listCmsDocuments({ kind, locale: this.locale(locale), status: 'published' }),
    };
  }

  /** One published document by (kind, slug, locale). */
  @Public()
  @Get('cms/:kind/:slug')
  async one(@Param('kind') kind: string, @Param('slug') slug: string, @Query('locale') locale?: string) {
    if (!(CMS_KINDS as readonly string[]).includes(kind)) throw new BadRequestException('unknown content kind');
    const doc = await this.core.getCmsDocument({ kind, slug, locale: this.locale(locale) });
    // A draft answers exactly as a non-existent document does: `{ document: null }`.
    // Reporting "exists but unpublished" would leak the editorial calendar.
    return { document: doc && doc.status === 'published' ? doc : null };
  }

  /**
   * Analytics collection (§16). Accepts a small batch and answers 204 whatever
   * happens.
   *
   * A telemetry endpoint must never be able to break the page that calls it, and
   * it must never become an oracle: a validation failure, a full quota and a
   * successful write are indistinguishable to the caller. The client only sends
   * anything at all when the visitor has ACCEPTED cookies — that gate is in
   * `analyticsAllowed()` on the web side, and it is what the consent banner
   * promised.
   */
  @Public()
  @Post('events')
  @HttpCode(204)
  async events(@Body() body: unknown, @Req() req: unknown): Promise<void> {
    const parsed = SiteEventBatchSchema.safeParse(body);
    if (!parsed.success) return;

    // Always-on per-IP cap. Generous — a single visit legitimately produces a
    // dozen events — but enough that the table cannot be filled by a script.
    const ip = clientIp(req as never, 'unknown');
    const limit = Number(process.env.ANALYTICS_RATE_LIMIT) || 300;
    if (this.antiSpam.throttle(`events:${ip}`, limit, 60 * 60 * 1000)) return;

    await this.core
      .recordSiteEvents(parsed.data.events as unknown as Record<string, unknown>[])
      .catch(() => undefined);
  }
}
