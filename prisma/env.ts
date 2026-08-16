import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Prisma 7 no longer auto-loads .env, and this repo intentionally has no
 * dotenv dependency (see loadDotenv in @eduscola/core). This mirrors that
 * loader for the Prisma CLI configs: real environment variables win over .env.
 */
function loadDotenv(): Record<string, string> {
  const vars: Record<string, string> = {};
  try {
    const raw = readFileSync(join(__dirname, '..', '.env'), 'utf8');
    for (const line of raw.split('\n')) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!m) continue;
      vars[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  } catch {
    /* no .env — rely on process.env */
  }
  return vars;
}

const dotenv = loadDotenv();

function get(name: string): string | undefined {
  return process.env[name] ?? dotenv[name];
}

const DATABASE_URL = get('DATABASE_URL');

/** Connection URL pinned to a specific Postgres schema via ?schema=. */
export function urlForSchema(schema: string): string {
  const base = DATABASE_URL;
  if (!base) throw new Error('DATABASE_URL is not set (env or .env)');
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}schema=${schema}`;
}

/** control_plane, unless PRISMA_CONTROL_DATABASE_URL overrides it. */
export function controlUrl(): string {
  return get('PRISMA_CONTROL_DATABASE_URL') ?? urlForSchema(get('CONTROL_PLANE_SCHEMA') ?? 'control_plane');
}

/**
 * Tenant schema targeted by the Prisma CLI. Defaults to the t_acme dev tenant;
 * scripts/prisma-migrate-tenants.sh overrides PRISMA_TENANT_SCHEMA per tenant.
 */
export function tenantUrl(): string {
  return get('PRISMA_TENANT_DATABASE_URL') ?? urlForSchema(get('PRISMA_TENANT_SCHEMA') ?? 't_acme');
}

/**
 * Scratch schema `prisma migrate diff --from-migrations`/`migrate dev` uses to
 * replay migration history before diffing — required since Prisma 5+ whenever
 * a migrations directory (not a live datasource) is one side of the diff.
 * Prisma creates and drops this schema itself; it is never a real tenant.
 */
export function shadowControlUrl(): string {
  return get('PRISMA_SHADOW_CONTROL_DATABASE_URL') ?? urlForSchema('prisma_shadow_control');
}

export function shadowTenantUrl(): string {
  return get('PRISMA_SHADOW_TENANT_DATABASE_URL') ?? urlForSchema('prisma_shadow_tenant');
}
