import type common from './fr/common';
import type app from './fr/app';
import type site from './fr/site';

/**
 * Every translatable key, derived from the FRENCH catalogues — French is complete by
 * construction, so `t('Some new text')` does not compile until the French exists. Type-only:
 * nothing here reaches the bundle.
 */
export type AppKey = keyof typeof common | keyof typeof app;
export type SiteKey = keyof typeof common | keyof typeof site;
export type TranslationKey = AppKey | SiteKey;
