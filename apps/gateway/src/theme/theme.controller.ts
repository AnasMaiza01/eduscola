import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Put,
  UseGuards,
} from '@nestjs/common';
import { RequestContextService } from '@eduscola/bus';
import {
  SubscriptionTier,
  ThemeListResponse,
  ThemeResponse,
  UpdateThemeSchema,
  resolveThemeId,
  themeAvailableForTier,
  themeById,
  themesWithAvailability,
} from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CoreClient, TenantRecord } from '../core-client.service';
import { resolveTenantTheme } from './resolve-theme';

/**
 * Predefined tenant THEMES (Phase 24) — layered on the existing branding.
 *
 *   GET  /tenants/themes  — the whole catalogue, each tagged available/locked for
 *                           the caller's tier (any authenticated member; the
 *                           picker shows locked themes with an upgrade hint).
 *   GET  /tenants/theme   — the tenant's effective (tier-clamped) theme.
 *   PUT  /tenants/theme   — select a theme (Admin only). Rejected if the theme is
 *                           unknown (400) or not in the tenant's tier (403).
 *
 * Shares the `tenants` base path with the PUBLIC branding controller; that one is
 * @Public() for the pre-auth sign-in page, these all require a token (the tenant
 * is taken from the JWT). The id→colours/mode resolution and the tier gate live
 * in @eduscola/contracts so adding a theme never touches this file.
 */
@Controller('tenants')
@UseGuards(AuthGuard)
export class ThemeController {
  constructor(
    private readonly core: CoreClient,
    private readonly context: RequestContextService,
  ) {}

  private tenant(): string {
    return this.context.get().tenantId;
  }

  private async row(): Promise<TenantRecord> {
    const t = await this.core.getTenantBranding(this.tenant());
    if (!t) throw new NotFoundException('school not found');
    return t;
  }

  private static tierOf(t: TenantRecord): SubscriptionTier {
    return (t.subscription_tier ?? 'starter') as SubscriptionTier;
  }

  /** The effective-theme view returned by GET/PUT /tenants/theme. */
  private static themeResponse(t: TenantRecord): ThemeResponse {
    const resolved = resolveTenantTheme(t);
    const theme = resolveThemeId(resolved.theme);
    return { current: resolved.theme, mode: resolved.dark ? 'dark' : 'light', colors: theme.colors };
  }

  /** GET /tenants/themes — the catalogue with per-tier availability. */
  @Get('themes')
  async list(): Promise<ThemeListResponse> {
    const t = await this.row();
    const tier = ThemeController.tierOf(t);
    const current = resolveTenantTheme(t).theme;
    return {
      themes: themesWithAvailability(tier).map(({ theme, available }) => ({
        id: theme.id,
        name: theme.name,
        description: theme.description,
        requires: theme.requires,
        mode: theme.mode,
        colors: theme.colors,
        available,
      })),
      current,
      tier,
    };
  }

  /** GET /tenants/theme — this tenant's effective theme. */
  @Get('theme')
  async current(): Promise<ThemeResponse> {
    return ThemeController.themeResponse(await this.row());
  }

  /** PUT /tenants/theme — select a theme (Admin only). */
  @Put('theme')
  @UseGuards(RolesGuard)
  @Roles('Admin')
  async update(@Body() body: unknown): Promise<ThemeResponse> {
    const parsed = UpdateThemeSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid theme payload');
    }
    const { themeId } = parsed.data;
    if (!themeById(themeId)) throw new BadRequestException(`unknown theme "${themeId}"`);

    const tier = ThemeController.tierOf(await this.row());
    if (!themeAvailableForTier(themeId, tier)) {
      throw new ForbiddenException(`the "${themeId}" theme is not available on the ${tier} plan`);
    }
    const updated = await this.core.updateTenantTheme(this.tenant(), themeId);
    return ThemeController.themeResponse(updated);
  }
}
