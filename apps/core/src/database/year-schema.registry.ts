import { ALL_YEARS, yearSchemaName } from '@eduscola/contracts';

type Row = Record<string, unknown>;

interface Entry {
  loadedAt: number;
  /** Academic years that have a schema of their own (tenant_year_schemas). */
  years: Set<string>;
  active?: { id: string | null; loadedAt: number };
}

const TTL_MS = 15_000;

/**
 * Which schema holds a tenant's PER-YEAR tables for a given academic year
 * (docs/architecture/year-schemas.md).
 *
 * Opt-in twice over, so nothing changes until a split is run:
 *   - the global switch (`YEAR_SCHEMAS=true`), and
 *   - the tenant having rows in `tenant_year_schemas`.
 * A tenant without rows, or the switch off, resolves to `null` and keeps running
 * against its single `t_<tenant>` schema exactly as before.
 *
 * It holds ids only (never data), so a short TTL is safe; whoever creates or
 * drops a year schema must call `invalidate(tenantId)`.
 */
export class YearSchemaRegistry {
  private readonly cache = new Map<string, Entry>();

  /**
   * Creates the schema of a year that exists but has none yet (set by
   * YearSchemaService). Without it an unknown year is simply refused.
   */
  provisionMissing?: (tenantId: string, yearId: string) => Promise<boolean>;

  constructor(
    private readonly enabled: boolean,
    /** Reads the control-plane schema. */
    private readonly control: (sql: string, params: unknown[]) => Promise<Row[]>,
    /** Reads the tenant's BASE schema only (shared tables), never a year schema. */
    private readonly base: (tenantId: string, sql: string) => Promise<Row[]>,
  ) {}

  invalidate(tenantId?: string): void {
    if (tenantId) this.cache.delete(tenantId);
    else this.cache.clear();
  }

  /**
   * The year schema to put first on `search_path`, or null when the tenant is
   * not split. A split tenant asked for a year with no schema throws: writing
   * a year-less row into the base schema would be silent data loss.
   */
  async schemaFor(tenantId: string, yearId?: string): Promise<string | null> {
    if (!this.enabled || yearId === ALL_YEARS) return null; // ALL_YEARS: the base schema alone
    let entry = await this.load(tenantId);
    if (entry.years.size === 0) return null;

    const target = yearId ?? (await this.activeYear(tenantId, entry));
    if (!target) {
      throw new Error(`Tenant "${tenantId}" has per-year schemas but no active academic year`);
    }
    if (!entry.years.has(target)) {
      // A split tenant's NEW year: create its schema on first use (this throws if the year does not exist).
      if (!this.provisionMissing || !(await this.provisionMissing(tenantId, target))) {
        throw new Error(`Academic year "${target}" has no schema for tenant "${tenantId}"`);
      }
      entry = await this.load(tenantId);
      if (!entry.years.has(target)) throw new Error(`Academic year "${target}" has no schema for tenant "${tenantId}"`);
    }
    return yearSchemaName(tenantId, target);
  }

  private async load(tenantId: string): Promise<Entry> {
    const hit = this.cache.get(tenantId);
    if (hit && Date.now() - hit.loadedAt < TTL_MS) return hit;
    const rows = await this.control(
      `SELECT academic_year_id FROM tenant_year_schemas WHERE tenant_id = $1 AND status = 'active'`,
      [tenantId],
    );
    const entry: Entry = {
      loadedAt: Date.now(),
      years: new Set(rows.map((r) => String(r.academic_year_id))),
    };
    this.cache.set(tenantId, entry);
    return entry;
  }

  /** The tenant's active year (shared table, so read from the base schema). */
  private async activeYear(tenantId: string, entry: Entry): Promise<string | null> {
    if (entry.active && Date.now() - entry.active.loadedAt < TTL_MS) return entry.active.id;
    const rows = await this.base(
      tenantId,
      `SELECT id::text AS id FROM scheduling__academic_year
        WHERE is_active = true AND deleted_at IS NULL ORDER BY id DESC LIMIT 1`,
    );
    const id = rows[0] ? String(rows[0].id) : null;
    entry.active = { id, loadedAt: Date.now() };
    return id;
  }
}
