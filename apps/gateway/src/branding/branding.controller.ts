import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Put,
  UseGuards,
} from '@nestjs/common';
import { RequestContextService } from '@eduscola/bus';
import {
  BrandingResponse,
  DEFAULT_PRIMARY_COLOR,
  DEFAULT_SECONDARY_COLOR,
  UpdateBrandingSchema,
} from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CoreClient, TenantRecord } from '../core-client.service';
import { resolveTenantTheme } from '../theme/resolve-theme';

/**
 * Tenant branding (white-label). Every route requires a valid token (AuthGuard).
 * READING branding is open to any authenticated member of the tenant — the shell
 * needs the logo + favicon to render. WRITING is Admin-only (RolesGuard) so only
 * an org admin can change how the platform looks for everyone in their org.
 *
 * Assets are resolved from the CORE service over the bus (CoreClient); the
 * gateway holds no database.
 */
@Controller('branding')
@UseGuards(AuthGuard)
export class BrandingController {
  constructor(
    private readonly core: CoreClient,
    private readonly context: RequestContextService,
  ) {}

  private tenant(): string {
    return this.context.get().tenantId;
  }

  private toResponse(t: TenantRecord): BrandingResponse {
    // The effective palette + mode is resolved from the tenant's selected theme
    // (tier-clamped). When the theme is the default, this returns the tenant's
    // own custom colours — so the existing branding behaviour is unchanged.
    const resolved = resolveTenantTheme(t);
    return {
      tenantId: t.id,
      name: t.name,
      logoUrl: t.logo_url ?? null,
      faviconUrl: t.favicon_url ?? null,
      // The columns are NOT NULL, but a row read before migration 0029 ran (or a
      // stubbed record in a test) has neither — fall back rather than emit null
      // for a field the contract types as always-present.
      primaryColor: resolved.primaryColor ?? DEFAULT_PRIMARY_COLOR,
      secondaryColor: resolved.secondaryColor ?? DEFAULT_SECONDARY_COLOR,
      loginBackground: t.login_background ?? null,
      theme: resolved.theme,
      dark: resolved.dark,
      // NOT NULL DEFAULT true in the DB; falls back to true here only for a row
      // read before migration 0047 ran (a stubbed record in a test, e.g.).
      showLogoOnDocuments: t.show_logo_on_documents ?? true,
      // NOT NULL DEFAULT 'last' (0049); anything but 'first' reads as the default.
      studentNameOrder: t.student_name_order === 'first' ? 'first' : 'last',
      customPrimaryColor: t.primary_color ?? DEFAULT_PRIMARY_COLOR,
      customSecondaryColor: t.secondary_color ?? DEFAULT_SECONDARY_COLOR,
    };
  }

  /** GET /branding — this tenant's logo + favicon (any authenticated member). */
  @Get()
  async get() {
    const tenant = await this.core.getTenantBranding(this.tenant());
    if (!tenant) throw new NotFoundException('school not found');
    return { branding: this.toResponse(tenant) };
  }

  /** PUT /branding — upload/clear logo and/or favicon (Admin only). */
  @Put()
  @UseGuards(RolesGuard)
  @Roles('Admin')
  async update(@Body() body: unknown) {
    const parsed = UpdateBrandingSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid branding payload');
    }
    const tenant = await this.core.updateTenantBranding(this.tenant(), parsed.data);
    return { branding: this.toResponse(tenant) };
  }
}
