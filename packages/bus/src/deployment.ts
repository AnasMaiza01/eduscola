import * as path from 'path';

/**
 * Which installation this process is.
 *
 * `cloud` is the hosted product (the default, so an existing process that does
 * not set the variable keeps today's behaviour). `local` is a self-contained
 * installation: its own Postgres, its own files, no central EduScola service.
 *
 * Read on each call. Startup validates once; tests can switch the variable
 * before they boot a process.
 */
export type DeploymentMode = 'cloud' | 'local';

export function deploymentMode(): DeploymentMode {
  const raw = (process.env.EDUSCOLA_DEPLOYMENT ?? 'cloud').trim().toLowerCase();
  if (raw === 'cloud' || raw === 'local') return raw;
  throw new Error(`EDUSCOLA_DEPLOYMENT must be "cloud" or "local" (got ${JSON.stringify(raw)})`);
}

export function isLocalDeployment(): boolean {
  return deploymentMode() === 'local';
}

/**
 * What `/health` should say about background jobs.
 *
 * A local process runs the file worker in-process. A Redis URL left in the
 * environment does not mean that worker is BullMQ, so local mode reports the
 * file worker (`local` or `down`) and ignores REDIS_URL. Cloud is unchanged:
 * a non-empty REDIS_URL means the separate BullMQ workers are the queue.
 */
export function jobWorkerStatus(
  mode: DeploymentMode,
  redisUrl: string | undefined,
  localWorkerRunning: boolean,
): 'local' | 'down' | 'redis' | 'not_configured' {
  if (mode === 'local') return localWorkerRunning ? 'local' : 'down';
  return redisUrl && redisUrl.trim() ? 'redis' : 'not_configured';
}

/** Absolute data directory for a local installation. Throws when it is not usable. */
export function localDataDir(): string {
  const raw = process.env.LOCAL_DATA_DIR?.trim();
  if (!raw) throw new Error('LOCAL_DATA_DIR is required when EDUSCOLA_DEPLOYMENT=local');
  if (!path.isAbsolute(raw)) throw new Error('LOCAL_DATA_DIR must be an absolute path');
  const data = path.resolve(raw);
  const install = process.env.EDUSCOLA_INSTALL_DIR?.trim();
  if (install) {
    const root = path.resolve(install);
    const rel = path.relative(root, data);
    const inside = rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
    if (inside) {
      throw new Error('LOCAL_DATA_DIR must be outside EDUSCOLA_INSTALL_DIR (customer data is not stored in the application directory)');
    }
  }
  return data;
}

/**
 * Public origin of the web app. An explicit PUBLIC_APP_URL always wins.
 * Local mode never falls back to a hosted address: with nothing configured it
 * stays on the loopback web port. Cloud keeps the historical fallback the
 * mail links already used, so an existing hosted install is unchanged.
 */
export function publicAppBaseUrl(cloudFallback: string): string {
  const explicit = process.env.PUBLIC_APP_URL?.trim();
  if (explicit) return explicit.replace(/\/$/, '');
  if (isLocalDeployment()) return 'http://127.0.0.1:5180';
  return cloudFallback;
}

function databaseName(databaseUrl: string): string {
  try {
    const url = new URL(databaseUrl);
    return decodeURIComponent(url.pathname.replace(/^\//, ''));
  } catch {
    throw new Error('DATABASE_URL is not a valid Postgres connection URL');
  }
}

/**
 * Fail closed before a local process opens a database or listens.
 * Sets ENCRYPTION_AT_REST so a local installation does not store PII in plaintext.
 * Refuses the hosted production database name so a copied env file cannot
 * point a local process at it.
 */
export function assertLocalCoreConfig(): void {
  if (deploymentMode() !== 'local') return;
  assertLocalGatewayConfig();
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) throw new Error('DATABASE_URL is required when EDUSCOLA_DEPLOYMENT=local');
  const name = databaseName(databaseUrl);
  if (!name) throw new Error('DATABASE_URL must name a database');
  if (name === 'eduscola2_prod') {
    throw new Error('EDUSCOLA_DEPLOYMENT=local refuses database eduscola2_prod');
  }
  const key = process.env.DATA_ENCRYPTION_KEY?.trim() ?? '';
  if (key.length < 32) {
    throw new Error('DATA_ENCRYPTION_KEY must be at least 32 characters when EDUSCOLA_DEPLOYMENT=local');
  }
  process.env.ENCRYPTION_AT_REST = 'true';
  localDataDir();
  const tier = (process.env.LOCAL_SUBSCRIPTION_TIER ?? 'enterprise').trim();
  if (tier !== 'starter' && tier !== 'professional' && tier !== 'enterprise') {
    throw new Error('LOCAL_SUBSCRIPTION_TIER must be starter, professional, or enterprise');
  }
}

/** The gateway holds no database. It still needs a real signing secret. */
export function assertLocalGatewayConfig(): void {
  if (deploymentMode() !== 'local') return;
  const secret = process.env.AUTH_SECRET?.trim() ?? '';
  if (secret.length < 32) {
    throw new Error('AUTH_SECRET must be at least 32 characters when EDUSCOLA_DEPLOYMENT=local');
  }
}
