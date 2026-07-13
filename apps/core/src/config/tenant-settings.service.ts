import { Injectable, Optional } from '@nestjs/common';
import { ConfigService as NestjsConfigService } from 'nestjs-config';

/** Shape of one tenant's resolved settings (defaults ⊕ per-code overrides). */
export interface TenantSettings {
  timezone: string;
  locale: string;
  dbHost?: string;
}

const HARD_DEFAULTS: TenantSettings = { timezone: 'UTC', locale: 'en' };

/**
 * Environment-based tenant configuration, on nestjs-config. Reads the
 * "tenant-config" namespace (config/tenant-config.ts → tenant-defaults.yml +
 * tenant-overrides.yml) and answers "what settings should tenant <code> get?".
 *
 * Injection is @Optional with hard-coded fallbacks so hosts that boot the
 * platform without the ConfigModule (or with an empty config dir) keep the
 * exact pre-existing behavior (UTC / en).
 */
@Injectable()
export class TenantSettingsService {
  constructor(@Optional() private readonly config?: NestjsConfigService) {}

  /** The platform-wide defaults every new tenant starts from. */
  defaults(): TenantSettings {
    const fromFile = (this.config?.get('tenant-config.defaults') ?? {}) as Partial<TenantSettings>;
    return { ...HARD_DEFAULTS, ...fromFile };
  }

  /** Overrides declared for one tenant code (empty object when none). */
  overridesFor(tenantCode: string): Partial<TenantSettings> {
    const all = (this.config?.get('tenant-config.overrides') ?? {}) as Record<string, Partial<TenantSettings>>;
    return all[tenantCode] ?? {};
  }

  /** defaults ⊕ overrides — the settings a NEW tenant with this code receives. */
  settingsFor(tenantCode: string): TenantSettings {
    return { ...this.defaults(), ...this.overridesFor(tenantCode) };
  }

  timezoneFor(tenantCode: string): string {
    return this.settingsFor(tenantCode).timezone;
  }
}
