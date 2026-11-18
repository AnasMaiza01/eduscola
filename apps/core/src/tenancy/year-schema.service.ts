import { Injectable, OnModuleInit } from '@nestjs/common';
import { PoolClient } from 'pg';
import { LoggerService } from '@eduscola/bus';
import { YEAR_TABLES, tablePlacement, yearSchemaName, isYearId } from '@eduscola/contracts';
import { Database } from '../database/database.service';
import { quoteSqlIdentifier as quote } from '../database/sql-identifiers';

interface ColumnRow { name: string; type: string; notnull: boolean; dflt: string | null }
interface ConstraintRow { name: string; contype: string; def: string; reftable: string | null }

/**
 * Creates and keeps in sync the per-academic-year schemas of a tenant
 * (docs/architecture/year-schemas.md).
 *
 * The tenant's BASE schema stays the template: every plugin migration keeps
 * running against it exactly as today, so it holds every table. A year schema
 * is derived from it - only the PER-YEAR tables (contracts/table-placement.ts), each a CHILD
 * of its base table (table inheritance) with its own indexes and keys:
 *
 *   - the child inherits columns, NOT NULLs, defaults and CHECKs, so a column added to the base
 *     later reaches every year by itself; indexes, PRIMARY/UNIQUE keys and FOREIGN KEYs are
 *     not inherited and are copied here;
 *   - reading the base table spans every year, which is how cross-year code works
 *     (TenantQuery.allYears) with its SQL unchanged;
 *   - defaults still call the BASE sequences, so a per-year row id is unique
 *     across every year of the tenant (a `student_id` kept as TEXT in another
 *     plugin never collides);
 *   - a foreign key to a SHARED table points at the base table, one to another
 *     per-year table points inside the year schema.
 *
 * `sync` is idempotent and additive (new tables, columns, indexes, constraints
 * - never drops), the same discipline as the Prisma align step. It runs after
 * the plugin migrations on every boot and when a year schema is first created.
 */
@Injectable()
export class YearSchemaService implements OnModuleInit {
  private readonly log;
  /** Bases already warned about, so a boot that syncs every year does not repeat the same warning. */
  private readonly warnedUnplaced = new Set<string>();

  constructor(
    private readonly db: Database,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('year-schemas');
  }

  /** Let the router create the schema of a not-yet-seen year on first use. */
  onModuleInit(): void {
    this.db.yearSchemas.provisionMissing = async (tenantId, yearId) => {
      await this.ensure(tenantId, yearId);
      return true;
    };
  }

  /** Years that currently have a schema, for a tenant. */
  async list(tenantId: string): Promise<{ yearId: string; schema: string }[]> {
    const rows = await this.db.controlQuery<{ academic_year_id: string; schema_name: string }>(
      `SELECT academic_year_id, schema_name FROM tenant_year_schemas
        WHERE tenant_id = $1 AND status = 'active' ORDER BY academic_year_id::bigint`,
      [tenantId],
    );
    return rows.map((r) => ({ yearId: r.academic_year_id, schema: r.schema_name }));
  }

  /**
   * Make sure a year has its schema (creating and registering it on first use).
   * The year must exist and not be deleted in the tenant's shared year table, so
   * a mistyped header cannot conjure a schema.
   */
  async ensure(tenantId: string, yearId: string): Promise<string> {
    if (!isYearId(yearId)) throw new Error(`Invalid academic year id "${yearId}"`);
    const base = this.db.schemaFor(tenantId);
    const year = yearSchemaName(tenantId, yearId);

    await this.db.withClient(async (client) => {
      await client.query('BEGIN');
      try {
        // One creator at a time per (tenant, year); the loser finds it done.
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`yearschema:${tenantId}:${yearId}`]);
        const exists = await client.query(
          `SELECT 1 FROM ${quote(base)}.scheduling__academic_year WHERE id = $1::bigint AND deleted_at IS NULL`,
          [yearId],
        );
        if (exists.rowCount === 0) throw new Error(`Academic year "${yearId}" does not exist for tenant "${tenantId}"`);
        await this.syncOn(client, base, year);
        await client.query(
          `INSERT INTO ${quote(this.db.controlSchema)}.tenant_year_schemas (tenant_id, academic_year_id, schema_name)
           VALUES ($1, $2, $3)
           ON CONFLICT (tenant_id, academic_year_id) DO UPDATE SET status = 'active', schema_name = EXCLUDED.schema_name`,
          [tenantId, yearId, year],
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    });
    this.db.yearSchemas.invalidate(tenantId);
    this.log.info('year schema ready', { tenantId, yearId, schema: year });
    return year;
  }

  /** Bring every registered year schema of a tenant up to the base template (boot, after migrations). */
  async syncAll(tenantId: string): Promise<void> {
    const years = await this.list(tenantId);
    if (years.length === 0) return;
    const base = this.db.schemaFor(tenantId);
    for (const y of years) {
      await this.db.withClient(async (client) => {
        await client.query('BEGIN');
        try {
          await this.syncOn(client, base, y.schema);
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        }
      });
    }
  }

  /** Drop one year's schema and its registration (irreversible). */
  async drop(tenantId: string, yearId: string): Promise<void> {
    const schema = yearSchemaName(tenantId, yearId);
    await this.db.withClient((c) => c.query(`DROP SCHEMA IF EXISTS ${quote(schema)} CASCADE`));
    await this.db.controlQuery(`DELETE FROM tenant_year_schemas WHERE tenant_id = $1 AND academic_year_id = $2`, [tenantId, yearId]);
    this.db.yearSchemas.invalidate(tenantId);
  }

  /** Drop every year schema of a tenant (tenant erasure). Never throws on an unsplit tenant. */
  async dropAll(tenantId: string): Promise<void> {
    for (const y of await this.list(tenantId)) {
      await this.db.withClient((c) => c.query(`DROP SCHEMA IF EXISTS ${quote(y.schema)} CASCADE`));
    }
    await this.db.controlQuery(`DELETE FROM tenant_year_schemas WHERE tenant_id = $1`, [tenantId]);
    this.db.yearSchemas.invalidate(tenantId);
  }

  /**
   * Create / sync one year's schema on the CALLER's connection, inside the caller's transaction,
   * WITHOUT registering it. The split tool uses it so a dry run (which rolls back) can build the
   * schemas, move the data and verify it all in one transaction.
   */
  async syncOnClient(client: PoolClient, tenantId: string, yearId: string): Promise<string> {
    if (!isYearId(yearId)) throw new Error(`Invalid academic year id "${yearId}"`);
    const year = yearSchemaName(tenantId, yearId);
    await this.syncOn(client, this.db.schemaFor(tenantId), year);
    return year;
  }

  // --- structural copy ---------------------------------------------------

  /** Copy the PER-YEAR tables of `base` into `year` (idempotent, additive). Runs inside the caller's transaction. */
  private async syncOn(client: PoolClient, base: string, year: string): Promise<void> {
    // Every name below is fully qualified; with an empty path pg_get_expr / pg_get_constraintdef
    // also print referenced sequences and tables schema-qualified instead of relative to the pool's
    // leftover search_path.
    await this.db.setCatalogSearchPath(client, true);
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${quote(year)}`);
    await this.db.grantSchemaUsageToApp(client, year);

    const present: string[] = [];
    for (const table of YEAR_TABLES) {
      const r = await client.query(`SELECT to_regclass($1) AS oid`, [`${quote(base)}.${quote(table)}`]);
      if (r.rows[0].oid) present.push(table); // plugin not enabled for this tenant -> nothing to copy
    }
    await this.warnUnplaced(client, base);

    // 1. tables (columns, NOT NULL, defaults, CHECKs; defaults keep calling the BASE sequences)
    for (const table of present) {
      const exists = await client.query(`SELECT to_regclass($1) AS oid`, [`${quote(year)}.${quote(table)}`]);
      if (!exists.rows[0].oid) {
        // INHERITS: the year's table is a child of the base one. It takes the parent's columns,
        // NOT NULLs, defaults (so ids still come from the BASE sequences) and CHECKs, and any
        // later ALTER of the base reaches it automatically. Reading the base table then spans
        // every year (TenantQuery.allYears), while search_path "<year>", "<base>" hides the parent.
        await client.query(`CREATE TABLE ${quote(year)}.${quote(table)} () INHERITS (${quote(base)}.${quote(table)})`);
      }
    }
    // 2. columns added to the base since the copy was made
    for (const table of present) await this.syncColumns(client, base, year, table);
    // 3. plain indexes
    for (const table of present) await this.syncIndexes(client, base, year, table);
    // 4. PRIMARY KEY / UNIQUE / EXCLUDE, then FOREIGN KEYs once every target has its key
    for (const table of present) await this.syncConstraints(client, base, year, table, ['p', 'u', 'x']);
    for (const table of present) await this.syncConstraints(client, base, year, table, ['f']);
  }

  private async columns(client: PoolClient, schema: string, table: string): Promise<ColumnRow[]> {
    const r = await client.query(
      `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS notnull,
              pg_get_expr(d.adbin, d.adrelid) AS dflt
         FROM pg_attribute a
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = to_regclass($1) AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY a.attnum`,
      [`${quote(schema)}.${quote(table)}`],
    );
    return r.rows as ColumnRow[];
  }

  private async syncColumns(client: PoolClient, base: string, year: string, table: string): Promise<void> {
    const have = new Set((await this.columns(client, year, table)).map((c) => c.name));
    for (const c of await this.columns(client, base, table)) {
      if (have.has(c.name)) continue;
      await client.query(
        `ALTER TABLE ${quote(year)}.${quote(table)} ADD COLUMN ${quote(c.name)} ${c.type}` +
          (c.dflt ? ` DEFAULT ${c.dflt}` : '') +
          (c.notnull ? ' NOT NULL' : ''),
      );
    }
  }

  private async syncIndexes(client: PoolClient, base: string, year: string, table: string): Promise<void> {
    const r = await client.query(
      `SELECT c.relname AS name, pg_get_indexdef(i.indexrelid) AS def
         FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
        WHERE i.indrelid = to_regclass($1)
          AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid)`,
      [`${quote(base)}.${quote(table)}`],
    );
    for (const idx of r.rows as { name: string; def: string }[]) {
      const have = await client.query(`SELECT 1 FROM pg_indexes WHERE schemaname = $1 AND indexname = $2`, [year, idx.name]);
      if (have.rowCount) continue;
      const retargeted = idx.def.replace(
        new RegExp(`\\bON\\s+(?:ONLY\\s+)?(?:"?${escapeRe(base)}"?\\.)?"?${escapeRe(table)}"?`),
        `ON ${quote(year)}.${quote(table)}`,
      );
      if (retargeted === idx.def) throw new Error(`year-schemas: cannot retarget index ${idx.name}: ${idx.def}`);
      await client.query(retargeted);
    }
  }

  private async syncConstraints(
    client: PoolClient,
    base: string,
    year: string,
    table: string,
    kinds: string[],
  ): Promise<void> {
    const r = await client.query(
      `SELECT k.conname AS name, k.contype AS contype, pg_get_constraintdef(k.oid) AS def, ft.relname AS reftable
         FROM pg_constraint k LEFT JOIN pg_class ft ON ft.oid = k.confrelid
        WHERE k.conrelid = to_regclass($1) AND k.contype = ANY($2::"char"[])`,
      [`${quote(base)}.${quote(table)}`, kinds],
    );
    const have = await client.query(
      `SELECT conname FROM pg_constraint WHERE conrelid = to_regclass($1)`,
      [`${quote(year)}.${quote(table)}`],
    );
    const haveNames = new Set(have.rows.map((x: { conname: string }) => x.conname));
    for (const k of r.rows as ConstraintRow[]) {
      if (haveNames.has(k.name)) continue;
      // A foreign key from a per-year table to ITSELF (students__enrollment.previous_enrollment_id)
      // links a row to one of an EARLIER year, which lives in another schema's table. Postgres
      // cannot enforce that, so the link stays a plain id (resolved with TenantQuery.allYears).
      if (k.contype === 'f' && k.reftable === table) {
        this.log.debug('self-referencing foreign key not copied into the year schema', { table, constraint: k.name });
        continue;
      }
      let def = k.def;
      if (k.contype === 'f' && k.reftable) {
        const targetSchema = tablePlacement(k.reftable) === 'year' ? year : base;
        const retargeted = def.replace(
          new RegExp(`REFERENCES\\s+(?:"?${escapeRe(base)}"?\\.)?"?${escapeRe(k.reftable)}"?\\(`),
          `REFERENCES ${quote(targetSchema)}.${quote(k.reftable)}(`,
        );
        if (retargeted === def) throw new Error(`year-schemas: cannot retarget foreign key ${k.name}: ${def}`);
        def = retargeted;
      }
      await client.query(`ALTER TABLE ${quote(year)}.${quote(table)} ADD CONSTRAINT ${quote(k.name)} ${def}`);
    }
  }

  /** A base table nobody placed would silently stay shared; say so loudly. */
  private async warnUnplaced(client: PoolClient, base: string): Promise<void> {
    const r = await client.query(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 AND c.relkind = 'r' AND c.relname LIKE '%\\_\\_%'`,
      [base],
    );
    const unplaced = r.rows.map((x: { relname: string }) => x.relname).filter((t: string) => !tablePlacement(t));
    const key = `${base}:${unplaced.join(',')}`;
    if (unplaced.length && !this.warnedUnplaced.has(key)) {
      this.warnedUnplaced.add(key);
      this.log.warn('tables without a year/shared placement stay shared', { base, tables: unplaced });
    }
  }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
