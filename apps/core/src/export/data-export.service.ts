import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { mkdtemp, open, readdir, rm, stat, statfs } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { DATA_EXPORT_ADMIN_ONLY, DataExport, RequestEnvelope, ResponseEnvelope } from '@eduscola/contracts';
import { EventBus, LoggerService } from '@eduscola/bus';
import { v4 as uuid } from 'uuid';
import { ControlPlaneRepo } from '../control-plane/control-plane.repo';
import { Database, TenantTransaction } from '../database/database.service';
import { quoteSqlIdentifier } from '../database/sql-identifiers';
import { BOM, csvLine, csvPath, filenameColumn, filePath, isCredentialColumn, readable } from './export-format';
import { ZipWriter } from './zip-writer';

/** A ready file stays this long, so an interrupted download can be taken again. */
const KEEP_MS = 30 * 60 * 1000;
const DIR_PREFIX = 'eduscola-export-';
/** Part sent per bus message: under NATS' 1 MB ceiling once in base64. */
const CHUNK_BYTES = 512 * 1024;
/** Rows are fetched by this much data at a time, whatever the size of one row. */
const FETCH_BYTES = 4 * 1024 * 1024;
/** Disk space never to be used up: Postgres lives on the same machine. */
const DISK_RESERVE_BYTES = 2 * 1024 * 1024 * 1024;

interface Job {
  view: DataExport;
  tenantId: string;
  userId: string;
  dir: string | null;
  path: string | null;
  timer: NodeJS.Timeout | null;
}

interface TableInfo {
  name: string;
  columns: Array<{ name: string; type: string }>;
  bytes: number;
}

type Query = TenantTransaction['query'];

/**
 * Full export of one school's database, over the bus for the DB-free gateway:
 *
 *   core.startDataExport({ userId })           → { export }
 *   core.getDataExport({ userId })             → { export | null } (the caller's latest)
 *   core.readDataExport({ userId, id, offset })→ { data, done } (one base64 part)
 *
 * The tables are listed from the school's own schema, never from a list in code: a
 * plugin installed tomorrow is exported with no change here. Everything is read in one
 * read-only snapshot (Database.withTenantSnapshot), so the tables agree with each other.
 * The school is the bus envelope's tenant; a file is only readable by who asked for it.
 *
 * ADMIN ONLY (owner's critical rule): every operation, each downloaded part included, reads
 * the caller's role in THIS school from the database. The gateway's @Roles('Admin') alone
 * trusts the session, which still says Admin for a while after the role was taken away.
 */
@Injectable()
export class DataExportService implements OnModuleInit, OnModuleDestroy {
  private readonly log;
  private readonly jobs = new Map<string, Job>();
  /** One export at a time on the platform: each holds a database connection and a disk. */
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly bus: EventBus,
    private readonly db: Database,
    private readonly repo: ControlPlaneRepo,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('data-export');
  }

  async onModuleInit(): Promise<void> {
    await this.sweepOldFiles();
    await this.bus.respond('core', 'startDataExport', 1, (req) =>
      this.handleAdmin(req, async (p) => ({ export: await this.start(req.tenantId, String(p.userId ?? '')) })),
    );
    await this.bus.respond('core', 'getDataExport', 1, (req) =>
      this.handleAdmin(req, async (p) => ({ export: this.latest(req.tenantId, String(p.userId ?? ''))?.view ?? null })),
    );
    await this.bus.respond('core', 'readDataExport', 1, (req) =>
      this.handleAdmin(req, async (p) => this.read(req.tenantId, String(p.userId ?? ''), String(p.id ?? ''), Number(p.offset ?? 0))),
    );
    this.log.info('data-export RPC responders registered', { operations: 3 });
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([...this.jobs.values()].map((job) => this.erase(job)));
  }

  private latest(tenantId: string, userId: string): Job | null {
    const own = [...this.jobs.values()].filter((job) => job.tenantId === tenantId && job.userId === userId);
    return own.at(-1) ?? null;
  }

  private async start(tenantId: string, userId: string): Promise<DataExport> {
    this.db.schemaFor(tenantId);
    const running = this.latest(tenantId, userId);
    if (running && (running.view.status === 'queued' || running.view.status === 'running')) return running.view;
    if (running) await this.erase(running);
    const now = new Date();
    const job: Job = {
      tenantId, userId, dir: null, path: null, timer: null,
      view: {
        id: uuid(), status: 'queued', tablesDone: 0, tablesTotal: 0, rows: 0, files: 0, sizeBytes: null,
        filename: `export-${tenantId}-${now.toISOString().slice(0, 10)}.zip`, requestedAt: now.toISOString(), expiresAt: null,
      },
    };
    this.jobs.set(job.view.id, job);
    this.queue = this.queue.then(() => this.run(job));
    return job.view;
  }

  private async run(job: Job): Promise<void> {
    const { view, tenantId } = job;
    let zip: ZipWriter | null = null;
    const started = Date.now();
    try {
      view.status = 'running';
      job.dir = await mkdtemp(join(tmpdir(), DIR_PREFIX)); // 0700
      job.path = join(job.dir, 'export.zip');
      zip = await ZipWriter.create(job.path);
      await this.write(job, zip);
      view.sizeBytes = await zip.finish();
      view.status = 'ready';
      view.expiresAt = new Date(Date.now() + KEEP_MS).toISOString();
      this.log.info('data export ready', { tenantId, tables: view.tablesDone, rows: view.rows, files: view.files, bytes: view.sizeBytes, ms: Date.now() - started });
    } catch (err) {
      await zip?.close();
      view.status = 'failed';
      this.log.error('data export failed', { tenantId, error: (err as Error).message });
      await this.removeFiles(job);
    }
    job.timer = setTimeout(() => void this.erase(job), KEEP_MS);
    job.timer.unref();
  }

  private async write(job: Job, zip: ZipWriter): Promise<void> {
    const { view, tenantId } = job;
    const summary: Array<Array<string | null>> = [];
    await this.db.withTenantSnapshot(tenantId, async (query) => {
      const tables = await this.tables(query);
      await this.assertDiskSpace(job.dir!, tables.reduce((total, table) => total + table.bytes, 0));
      const years = await this.yearSchemas(query);
      view.tablesTotal = tables.length;
      for (const table of tables) {
        const { rows, files, omitted } = await this.writeTable(query, zip, table, years);
        view.rows += rows;
        view.files += files;
        view.tablesDone += 1;
        summary.push([table.name, csvPath(table.name), String(rows), String(files), omitted.join(', ')]);
      }
    });
    await this.writeSchool(tenantId, zip);
    await zip.add('tables.csv', [BOM, csvLine(['table', 'fichier', 'lignes', 'documents', 'colonnes_non_exportees']), ...summary.map(csvLine)]);
    await zip.add('LISEZMOI.txt', [readme(tenantId, view)]);
  }

  /** Every table of the school's schema, whichever plugin created it. */
  private async tables(query: Query): Promise<TableInfo[]> {
    const rows = await query<{ name: string; column: string; type: string; bytes: string }>(
      `SELECT c.relname AS name, a.attname AS column, a.atttypid::regtype::text AS type,
              (pg_total_relation_size(c.oid) + COALESCE((SELECT sum(pg_total_relation_size(i.inhrelid)) FROM pg_inherits i WHERE i.inhparent = c.oid), 0))::text AS bytes
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = current_schema()
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        WHERE c.relkind IN ('r', 'p')
        ORDER BY c.relname, a.attnum`,
    );
    const tables = new Map<string, TableInfo>();
    for (const row of rows) {
      const table = tables.get(row.name) ?? { name: row.name, columns: [], bytes: Number(row.bytes) };
      table.columns.push({ name: row.column, type: row.type });
      tables.set(row.name, table);
    }
    return [...tables.values()];
  }

  /** Physical table → academic year id, for a school split into one schema per year (else empty). */
  private async yearSchemas(query: Query): Promise<Map<string, string>> {
    const rows = await query<{ oid: string; year: string }>(
      `SELECT i.inhrelid::text AS oid, substr(n.nspname, length(current_schema()) + 3) AS year
         FROM pg_inherits i
         JOIN pg_class p ON p.oid = i.inhparent
         JOIN pg_namespace b ON b.oid = p.relnamespace AND b.nspname = current_schema()
         JOIN pg_class c ON c.oid = i.inhrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE starts_with(n.nspname, current_schema() || '_y')`,
    );
    return new Map(rows.map((row) => [row.oid, row.year]));
  }

  private async writeTable(query: Query, zip: ZipWriter, table: TableInfo, years: Map<string, string>) {
    const name = quoteSqlIdentifier(table.name);
    const omitted = table.columns.filter((c) => isCredentialColumn(c.name)).map((c) => c.name);
    const kept = table.columns.filter((c) => !omitted.includes(c.name));
    const binary = kept.filter((c) => c.type === 'bytea');
    const names = kept.map((c) => c.name);
    const [{ n }] = await query<{ n: string }>(`SELECT count(*)::text AS n FROM ${name}`);
    const count = Number(n);
    const batch = Math.min(1000, Math.max(1, Math.floor(FETCH_BYTES / Math.max(1, table.bytes / Math.max(1, count)))));
    const key = names.includes('id') ? '"id"::text' : `tableoid::text || '-' || ctid::text`;
    const pathOf = (rowKey: string, column: string, row: Record<string, string | null>) => {
      const from = filenameColumn(column, names);
      const filename = from ? row[`c${names.indexOf(from)}`] : null;
      return filePath(table.name, rowKey, column, filename === null ? null : readable(filename));
    };

    let rows = 0;
    const split = years.size > 0;
    const select = kept.map((c, i) => (c.type === 'bytea' ? `(octet_length(${quoteSqlIdentifier(c.name)}) > 0)::text` : `${quoteSqlIdentifier(c.name)}::text`) + ` AS c${i}`);
    const self = this;
    await zip.add(csvPath(table.name), (async function* () {
      yield BOM + csvLine([...names, ...(split ? ['annee_universitaire_id'] : [])]);
      const all = [`${key} AS k`, 'tableoid::text AS o', ...select].join(', ');
      for await (const page of self.pages<Record<string, string | null>>(query, `SELECT ${all} FROM ${name}`, batch)) {
        rows += page.length;
        yield page.map((row) => csvLine([
          ...kept.map((c, i) => {
            const value = row[`c${i}`];
            if (c.type === 'bytea') return value === 'true' ? pathOf(String(row.k), c.name, row) : null;
            return value === null ? null : readable(value);
          }),
          ...(split ? [years.get(String(row.o)) ?? null] : []),
        ])).join('');
      }
    })());

    let files = 0;
    for (const column of binary) {
      const data = quoteSqlIdentifier(column.name);
      const from = filenameColumn(column.name, names);
      const filename = from ? `, ${quoteSqlIdentifier(from)}::text AS c${names.indexOf(from)}` : '';
      const sql = `SELECT ${key} AS k, ${data} AS data${filename} FROM ${name} WHERE octet_length(${data}) > 0`;
      for await (const page of this.pages<Record<string, string | null> & { data: Buffer }>(query, sql, batch)) {
        for (const row of page) {
          await zip.addFile(pathOf(String(row.k), column.name, row), row.data);
          files += 1;
        }
      }
    }
    return { rows, files, omitted };
  }

  private async *pages<T extends object>(query: Query, sql: string, size: number): AsyncGenerator<T[]> {
    await query(`DECLARE export_cursor NO SCROLL CURSOR FOR ${sql}`);
    for (;;) {
      const page = await query<T>(`FETCH ${size} FROM export_cursor`);
      if (page.length === 0) break;
      yield page;
    }
    await query('CLOSE export_cursor');
  }

  /** What the platform keeps for the school outside its schema: the school itself, its roles and its accounts (never a password). */
  private async writeSchool(tenantId: string, zip: ZipWriter): Promise<void> {
    const school = await this.repo.getTenant(tenantId);
    const when = (value: unknown) => (value ? new Date(value as string).toISOString() : null);
    await zip.add('etablissement/etablissement.csv', [BOM, csvLine(['code', 'nom', 'type', 'pays', 'fuseau_horaire', 'langue', 'offre', 'cree_le']),
      csvLine([tenantId, school?.name ?? null, school?.org_type ?? null, school?.country ?? null, school?.timezone ?? null, school?.language ?? null, school?.subscription_tier ?? null, when(school?.created_at)])]);
    const roles = await this.repo.listRoles(tenantId);
    await zip.add('etablissement/roles.csv', [BOM, csvLine(['id', 'nom', 'permissions']), ...roles.map((role) => csvLine([role.id, role.name, JSON.stringify(role.permissions ?? null)]))]);
    const users = await this.repo.listUsers(tenantId);
    await zip.add('etablissement/comptes.csv', [BOM, csvLine(['id', 'email', 'nom_complet', 'telephone', 'role', 'email_verifie', 'suspendu', 'cree_le']),
      ...users.map((user) => csvLine([user.id, user.email, user.full_name, user.phone, user.role, String(user.email_verified), String(user.is_suspended), when(user.created_at)]))]);
  }

  private async assertDiskSpace(dir: string, needed: number): Promise<void> {
    const disk = await statfs(dir);
    if (disk.bavail * disk.bsize < needed + DISK_RESERVE_BYTES) throw new Error('not enough disk space for the export');
  }

  private async read(tenantId: string, userId: string, id: string, offset: number): Promise<Record<string, unknown>> {
    const job = this.jobs.get(id);
    if (!job || job.tenantId !== tenantId || job.userId !== userId || job.view.status !== 'ready' || !job.path) throw new Error('export not found');
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('invalid offset');
    const file = await open(job.path, 'r');
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(CHUNK_BYTES), 0, CHUNK_BYTES, offset);
      return { data: buffer.subarray(0, bytesRead).toString('base64'), done: offset + bytesRead >= Number(job.view.sizeBytes) };
    } finally {
      await file.close();
    }
  }

  private async erase(job: Job): Promise<void> {
    if (job.timer) clearTimeout(job.timer);
    this.jobs.delete(job.view.id);
    await this.removeFiles(job);
  }

  private async removeFiles(job: Job): Promise<void> {
    const dir = job.dir;
    job.dir = null;
    job.path = null;
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }

  /** A process killed mid-way leaves its file behind. Recent ones may belong to another running server. */
  private async sweepOldFiles(): Promise<void> {
    for (const name of await readdir(tmpdir()).catch(() => [] as string[])) {
      if (!name.startsWith(DIR_PREFIX)) continue;
      const dir = join(tmpdir(), name);
      const info = await stat(join(dir, 'export.zip')).catch(() => stat(dir).catch(() => null));
      if (info && Date.now() - info.mtimeMs > 2 * KEEP_MS) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async assertAdmin(tenantId: string, userId: string): Promise<void> {
    const member = userId ? await this.repo.getUserForTenant(userId, tenantId) : null;
    if (!member || member.role !== 'Admin' || member.is_suspended) throw new Error(DATA_EXPORT_ADMIN_ONLY);
  }

  private async handleAdmin(
    req: RequestEnvelope,
    fn: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>,
  ): Promise<ResponseEnvelope> {
    try {
      return { id: uuid(), correlationId: req.correlationId, ok: true, payload: await this.assertAdmin(req.tenantId, String(req.payload.userId ?? '')).then(() => fn(req.payload)) };
    } catch (err) {
      return { id: uuid(), correlationId: req.correlationId, ok: false, error: { code: 'DATA_EXPORT_RPC_ERROR', message: (err as Error).message } };
    }
  }
}

function readme(tenantId: string, view: DataExport): string {
  return [
    `Export complet de la base de données de l'établissement « ${tenantId} »`,
    `Demandé le ${view.requestedAt}`,
    '',
    `${view.tablesTotal} tables, ${view.rows} lignes, ${view.files} documents.`,
    '',
    'donnees/        un fichier CSV par table, rangé par module (point-virgule, UTF-8 : s’ouvre dans Excel)',
    'fichiers/       les documents enregistrés dans la base ; le CSV de la table indique le chemin de chacun',
    'etablissement/  l’établissement, ses rôles et ses comptes',
    'tables.csv      la liste des tables, leur nombre de lignes et les colonnes non exportées',
    '',
    'Les mots de passe et les clés d’accès ne sont jamais exportés.',
    'Un texte commençant par = + - ou @ est précédé d’une apostrophe, pour qu’un tableur ne l’exécute pas.',
    '',
    'Ce fichier contient des données personnelles et de santé : conservez-le en lieu sûr et supprimez-le après usage.',
    '',
  ].join('\r\n');
}
