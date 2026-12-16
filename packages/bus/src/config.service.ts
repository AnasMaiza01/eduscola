import { Injectable } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Minimal .env loader (no external dependency). Only sets keys not already in the env.
 *
 * `EDUSCOLA_ENV_FILE` selects a different file and, when set, does not fall
 * back to the repository `.env`. A local installation points this at its own
 * file so it cannot inherit the hosted machine's database URL.
 */
export function loadDotenv(root = process.cwd()): void {
  const explicit = process.env.EDUSCOLA_ENV_FILE?.trim();
  const file = explicit ? path.resolve(explicit) : path.join(root, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

export type TransportKind = 'memory' | 'nats';

@Injectable()
export class ConfigService {
  readonly databaseUrl: string;
  /**
   * Optional schema-owner connection for DDL (plugin migrations, year-schema sync,
   * schema create/drop). Prod runs the app as a least-privilege user that has only
   * USAGE on the tenant schemas, so DDL issued on DATABASE_URL is refused there
   * ("permission denied for schema t_<tenant>"). Unset = DDL uses DATABASE_URL.
   */
  readonly migratorDatabaseUrl: string | null;
  readonly controlPlaneSchema: string;
  readonly transport: TransportKind;
  readonly natsUrl: string;
  readonly logLevel: string;
  readonly logPretty: boolean;
  /**
   * Global switch for schema-per-academic-year routing (docs/architecture/year-schemas.md).
   * Off by default; even when on, only tenants with rows in `tenant_year_schemas` are affected.
   */
  readonly yearSchemas: boolean;

  constructor() {
    this.databaseUrl =
      process.env.DATABASE_URL ??
      'postgres://eduscola2_user:eduscola2_pass@localhost:5432/eduscola2';
    this.migratorDatabaseUrl = process.env.MIGRATOR_DATABASE_URL?.trim() || null;
    this.controlPlaneSchema = process.env.CONTROL_PLANE_SCHEMA ?? 'control_plane';
    this.transport = (process.env.EVENT_TRANSPORT as TransportKind) ?? 'memory';
    this.natsUrl = process.env.NATS_URL ?? 'nats://localhost:4222';
    this.logLevel = process.env.LOG_LEVEL ?? 'info';
    this.logPretty = (process.env.LOG_PRETTY ?? 'true') === 'true';
    this.yearSchemas = process.env.YEAR_SCHEMAS === 'true';
  }
}
