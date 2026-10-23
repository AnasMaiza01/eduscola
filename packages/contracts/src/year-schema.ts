/**
 * Naming and wire constants for schema-per-academic-year
 * (docs/architecture/year-schemas.md).
 */

/** HTTP header the SPA sends with the year the user is looking at (lower-case, as Node exposes it). */
export const ACADEMIC_YEAR_HEADER = 'x-academic-year';

/**
 * `TenantQuery.forYear(ALL_YEARS)` token: read the tenant's BASE schema alone. The year
 * schemas' tables inherit from the base ones, so a SELECT there spans every year.
 */
export const ALL_YEARS = '*';

/** Academic-year ids are numeric strings (BIGSERIAL in scheduling__academic_year). */
export const YEAR_ID_RE = /^[0-9]{1,18}$/;

export function isYearId(value: unknown): value is string {
  return typeof value === 'string' && YEAR_ID_RE.test(value);
}

/**
 * Schema holding one tenant's PER-YEAR tables for one academic year. The
 * `tenant_year_schemas` control-plane table is the authority for which of these
 * exist - never parse a schema name back into ids.
 */
export function yearSchemaName(tenantId: string, yearId: string): string {
  if (!isYearId(yearId)) throw new Error(`Invalid academic year id "${yearId}"`);
  return `t_${tenantId}_y${yearId}`;
}
