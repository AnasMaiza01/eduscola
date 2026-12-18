import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  ALL_YEARS, RequestEnvelope, ResponseEnvelope,
  expandYearCopyGroups, YearCopyGroupId, YearCopyResult, YearCopyTableResult,
} from '@eduscola/contracts';
import { EventBus, LoggerService } from '@eduscola/bus';
import { v4 as uuid } from 'uuid';
import { Database, TenantTransaction } from '../database/database.service';
import { ControlPlaneRepo } from '../control-plane/control-plane.repo';

/**
 * Copies one academic year's rows into another year of the same school.
 *
 * It lives in core, next to the year-schema router, because the rows belong to
 * many plugins and the copy has to land in the right year schema. It never
 * deletes and never updates a row that was already in the destination: a match
 * is reused, and a unique collision is skipped. The source is unchanged, except
 * the one case re-enrolment already has — when every year shares one table, a
 * copied student takes the email and the source row keeps an archive address.
 */

const IDENT = /^[a-z_][a-z0-9_]*$/;

type Group = YearCopyGroupId;

interface Remap {
  column: string;
  from: string[];
  /** A missing parent becomes NULL. Otherwise the row is skipped. */
  nullIfMissing?: boolean;
}

interface TableSpec {
  group: Group;
  table: string;
  /** Shared tables are not isolated by the year schema. */
  shared?: boolean;
  /** Read these rows by the source ids already copied from `from`, not by year. */
  parent?: { column: string; from: string[] };
  remap: Remap[];
  /** Set to NULL on the copy (a one-time company link must not be shared). */
  clear?: string[];
  /** After remap, a destination row matching these columns is reused. */
  match?: string[];
  /** This column is NOT NULL and unique across the school. Skip the copy when the destination already has the value. */
  skipIfNumberTaken?: string;
  /** Nullable number: blank it on the copy when the destination already has it. */
  blankIfNumberTaken?: string;
}

const TABLES: TableSpec[] = [
  { group: 'teachers', table: 'teachers__teacher_year', shared: true, remap: [], match: ['teacher_id'] },
  { group: 'classes', table: 'classes__class', remap: [], match: ['name', 'program_id', 'level'] },
  { group: 'classes', table: 'classes__cohort', remap: [], match: ['name', 'program_id', 'level'] },
  { group: 'classTeachers', table: 'classes__class_course_teacher', remap: [{ column: 'class_id', from: ['classes__class', 'classes__cohort'], nullIfMissing: true }], match: ['class_id', 'course_id'] },
  { group: 'students', table: 'students__student', remap: [{ column: 'class_id', from: ['classes__class', 'classes__cohort'], nullIfMissing: true }], match: [] },
  { group: 'students', table: 'students__enrollment', remap: [
    { column: 'student_id', from: ['students__student'] },
    { column: 'cohort_id', from: ['classes__cohort'], nullIfMissing: true },
    { column: 'previous_enrollment_id', from: ['students__enrollment'], nullIfMissing: true },
  ], match: ['student_id'] },
  { group: 'students', table: 'students__student_request', remap: [{ column: 'student_id', from: ['students__student'] }], match: ['student_id', 'type', 'created_at'] },
  { group: 'students', table: 'classes__class_student', parent: { column: 'class_id', from: ['classes__class'] }, remap: [
    { column: 'class_id', from: ['classes__class'] },
    { column: 'student_id', from: ['students__student'] },
  ], match: ['class_id', 'student_id'] },
  { group: 'planning', table: 'planning__seance', remap: [{ column: 'classe_id', from: ['classes__class', 'classes__cohort'] }], match: ['classe_id', 'day_of_week', 'start_time', 'professeur_id', 'matiere_id'] },
  { group: 'planning', table: 'planning__seance_exception', parent: { column: 'seance_id', from: ['planning__seance'] }, remap: [{ column: 'seance_id', from: ['planning__seance'] }], match: ['seance_id', 'date'] },
  { group: 'grades', table: 'grades__grade', remap: [
    { column: 'class_id', from: ['classes__class', 'classes__cohort'] },
    { column: 'student_id', from: ['students__student'] },
  ], match: ['student_id', 'class_id', 'course_id', 'category', 'semester', 'session'] },
  { group: 'grades', table: 'grades__publication', parent: { column: 'class_id', from: ['classes__class', 'classes__cohort'] }, remap: [{ column: 'class_id', from: ['classes__class', 'classes__cohort'] }], match: ['class_id'] },
  { group: 'attendance', table: 'attendance__session', remap: [
    { column: 'class_id', from: ['classes__class', 'classes__cohort'] },
    { column: 'seance_id', from: ['planning__seance'], nullIfMissing: true },
  ], match: ['class_id', 'date', 'seance_id'] },
  { group: 'attendance', table: 'attendance__record', parent: { column: 'session_id', from: ['attendance__session'] }, remap: [
    { column: 'session_id', from: ['attendance__session'] },
    { column: 'student_id', from: ['students__student'] },
  ], match: ['session_id', 'student_id'] },
  { group: 'exams', table: 'exams__exam', remap: [{ column: 'class_id', from: ['classes__class', 'classes__cohort'] }], match: ['class_id', 'name', 'date', 'start_time'] },
  { group: 'exams', table: 'exams__seating', parent: { column: 'exam_id', from: ['exams__exam'] }, remap: [
    { column: 'exam_id', from: ['exams__exam'] },
    { column: 'student_id', from: ['students__student'] },
  ], match: ['exam_id', 'student_id'] },
  { group: 'exams', table: 'exams__absence', parent: { column: 'exam_id', from: ['exams__exam'] }, remap: [
    { column: 'exam_id', from: ['exams__exam'] },
    { column: 'student_id', from: ['students__student'] },
  ], match: ['exam_id', 'student_id'] },
  { group: 'exams', table: 'exams__group_assignment', remap: [{ column: 'class_id', from: ['classes__class', 'classes__cohort'] }], match: ['class_id', 'label', 'kind', 'start_date'] },
  { group: 'exams', table: 'exams__group_assignment_group', parent: { column: 'assignment_id', from: ['exams__group_assignment'] }, remap: [{ column: 'assignment_id', from: ['exams__group_assignment'] }], match: ['assignment_id', 'position'] },
  { group: 'exams', table: 'exams__group_assignment_member', parent: { column: 'assignment_id', from: ['exams__group_assignment'] }, remap: [
    { column: 'assignment_id', from: ['exams__group_assignment'] },
    { column: 'group_id', from: ['exams__group_assignment_group'] },
    { column: 'student_id', from: ['students__student'] },
  ], match: ['assignment_id', 'student_id'] },
  { group: 'payments', table: 'payments__payment', remap: [{ column: 'student_id', from: ['students__student'] }], match: ['student_id', 'amount', 'due_date', 'fee_type', 'description'], blankIfNumberTaken: 'invoice_number' },
  { group: 'payments', table: 'payments__scholarship', remap: [{ column: 'student_id', from: ['students__student'] }], match: ['student_id'] },
  { group: 'payments', table: 'payments__receipt', parent: { column: 'payment_id', from: ['payments__payment'] }, remap: [
    { column: 'payment_id', from: ['payments__payment'] },
    { column: 'student_id', from: ['students__student'] },
  ], skipIfNumberTaken: 'receipt_number' },
  { group: 'payments', table: 'payments__invoice', remap: [{ column: 'student_id', from: ['students__student'] }], match: ['student_id', 'issued_on', 'total'], skipIfNumberTaken: 'invoice_number' },
  { group: 'payments', table: 'payments__invoice_item', parent: { column: 'invoice_id', from: ['payments__invoice'] }, remap: [
    { column: 'invoice_id', from: ['payments__invoice'] },
    { column: 'payment_id', from: ['payments__payment'], nullIfMissing: true },
  ], match: ['invoice_id', 'position', 'description'] },
  { group: 'payments', table: 'cash__installment_plan', remap: [{ column: 'student_id', from: ['students__student'], nullIfMissing: true }], match: ['student_id', 'label', 'start_date', 'total_amount'] },
  { group: 'payments', table: 'cash__installment', parent: { column: 'plan_id', from: ['cash__installment_plan'] }, remap: [{ column: 'plan_id', from: ['cash__installment_plan'] }], match: ['plan_id', 'due_date', 'amount'] },
  { group: 'teacherWork', table: 'teacher_payments__payment', remap: [], match: ['teacher_id', 'period_start', 'period_end', 'type', 'amount'] },
  { group: 'teacherWork', table: 'teacher_sessions__session', remap: [{ column: 'class_id', from: ['classes__class', 'classes__cohort'], nullIfMissing: true }], match: ['teacher_id', 'date', 'class_id', 'course_id'] },
  { group: 'teacherWork', table: 'teacher_sessions__attendance', remap: [{ column: 'class_id', from: ['classes__class', 'classes__cohort'], nullIfMissing: true }], match: ['teacher_id', 'date'] },
  { group: 'documents', table: 'documents__document_request', remap: [{ column: 'student_id', from: ['students__student'] }], match: ['student_id', 'type_id', 'created_at'] },
  { group: 'documents', table: 'documents__request_field', parent: { column: 'request_id', from: ['documents__document_request'] }, remap: [{ column: 'request_id', from: ['documents__document_request'] }], match: ['request_id', 'placeholder'] },
  { group: 'internships', table: 'internships__stage', remap: [{ column: 'student_id', from: ['students__student'] }], match: ['student_id', 'type_id', 'subject', 'start_date'], clear: ['company_token_hash', 'company_token_expires_at', 'company_link_sent_at'] },
  { group: 'internships', table: 'internships__stage_file', shared: true, parent: { column: 'stage_id', from: ['internships__stage'] }, remap: [{ column: 'stage_id', from: ['internships__stage'] }], match: ['stage_id', 'kind', 'filename', 'created_at'] },
  { group: 'internships', table: 'internships__stage_log', shared: true, parent: { column: 'stage_id', from: ['internships__stage'] }, remap: [{ column: 'stage_id', from: ['internships__stage'] }], match: ['stage_id', 'action', 'created_at'] },
  { group: 'internships', table: 'internships__company_dir_stage', shared: true, parent: { column: 'stage_id', from: ['internships__stage'] }, remap: [{ column: 'stage_id', from: ['internships__stage'] }], match: ['stage_id'] },
  { group: 'internships', table: 'internships__journal_entry', shared: true, parent: { column: 'stage_id', from: ['internships__stage'] }, remap: [{ column: 'stage_id', from: ['internships__stage'] }], match: ['stage_id', 'week_start'] },
  { group: 'internships', table: 'internships__journal_note', shared: true, parent: { column: 'entry_id', from: ['internships__journal_entry'] }, remap: [{ column: 'entry_id', from: ['internships__journal_entry'] }], match: ['entry_id', 'created_at', 'body'] },
  { group: 'results', table: 'deliberation__deliberation', parent: { column: 'class_id', from: ['classes__class', 'classes__cohort'] }, remap: [{ column: 'class_id', from: ['classes__class', 'classes__cohort'] }], match: ['class_id'] },
  { group: 'results', table: 'transcripts__transcript', parent: { column: 'student_id', from: ['students__student'] }, remap: [{ column: 'student_id', from: ['students__student'] }], match: ['student_id', 'generated_at'] },
  { group: 'calendar', table: 'scheduling__calendar_event', remap: [], match: ['title', 'date', 'type'] },
  { group: 'calendar', table: 'scheduling__timetable_slot', remap: [{ column: 'class_id', from: ['classes__class', 'classes__cohort'] }], match: ['class_id', 'day_of_week', 'start_time', 'course_id', 'teacher_id'] },
  { group: 'competencies', table: 'iso_competency__student_competency', parent: { column: 'student_id', from: ['students__student'] }, remap: [{ column: 'student_id', from: ['students__student'] }], match: ['student_id', 'competency_id'] },
  { group: 'complaints', table: 'complaints__complaint', parent: { column: 'student_id', from: ['students__student'] }, remap: [{ column: 'student_id', from: ['students__student'] }], match: ['student_id', 'subject', 'created_at'] },
];

interface ColumnInfo {
  name: string;
  type: string;
  notnull: boolean;
  dflt: string | null;
  identity: string;
  generated: string;
}

type Row = Record<string, unknown>;
type IdMap = Map<string, Map<string, string>>;

function qi(name: string): string {
  if (!IDENT.test(name)) throw new Error('Invalid SQL identifier');
  return `"${name}"`;
}

function text(value: unknown): string {
  return value == null ? '' : String(value);
}

/** Bind a JS value as the column's type. A bare string would be `text` and fail a bigint comparison. */
function paramCast(type: string): string {
  if (type === 'bigint') return '::bigint';
  if (type === 'integer' || type === 'smallint') return '::integer';
  if (type === 'numeric' || type.startsWith('numeric')) return '::numeric';
  if (type === 'date') return '::date';
  if (type === 'timestamp with time zone') return '::timestamptz';
  if (type === 'timestamp without time zone') return '::timestamp';
  if (type === 'boolean') return '::boolean';
  if (type === 'uuid') return '::uuid';
  if (type === 'double precision' || type === 'real') return '::float8';
  return '';
}

@Injectable()
export class YearDataCopyService implements OnModuleInit {
  private readonly log;

  constructor(
    private readonly bus: EventBus,
    private readonly db: Database,
    private readonly repo: ControlPlaneRepo,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('year-copy');
  }

  async onModuleInit(): Promise<void> {
    await this.bus.respond('core', 'copyAcademicYear', 1, (req) => this.handle(req));
    this.log.info('year-copy RPC responders registered', { operations: 1 });
  }

  /** Copy `groups` from sourceYearId into destinationYearId. Neither year is deleted. */
  async copy(tenantId: string, sourceYearId: string, destinationYearId: string, groups: readonly string[]): Promise<YearCopyResult> {
    const selected = expandYearCopyGroups(groups);
    if (sourceYearId === destinationYearId) throw new Error('The source and the destination are the same year');
    const splitSource = await this.db.yearSchemas.schemaFor(tenantId, sourceYearId);
    const split = splitSource !== null;
    if (split) await this.db.yearSchemas.schemaFor(tenantId, destinationYearId);

    const tables: YearCopyTableResult[] = [];
    await this.db.withTenantTxForTenant(tenantId, async (tx) => {
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`year-copy:${tenantId}`]);
      const found = await tx.query<{ id: string }>(
        `SELECT id::text AS id FROM scheduling__academic_year WHERE id::text = ANY($1::text[]) AND deleted_at IS NULL`,
        [[sourceYearId, destinationYearId]],
      );
      const ids = new Set(found.map((r) => r.id));
      if (!ids.has(sourceYearId)) throw new Error('Source academic year not found');
      if (!ids.has(destinationYearId)) throw new Error('Destination academic year not found');

      const maps: IdMap = new Map();
      const wanted = new Set(selected);
      for (const spec of TABLES) {
        if (!wanted.has(spec.group)) continue;
        const stats = await this.copyTable(tx, spec, split, sourceYearId, destinationYearId, maps);
        if (stats) tables.push(stats);
      }
    }, ALL_YEARS);

    this.log.info('academic year copied', { tenantId, sourceYearId, destinationYearId, groups: selected });
    return { sourceYearId, destinationYearId, groups: selected, tables };
  }

  private async handle(req: RequestEnvelope): Promise<ResponseEnvelope> {
    try {
      const userId = String(req.payload.userId ?? '');
      const member = userId ? await this.repo.getUserForTenant(userId, req.tenantId) : null;
      if (!member || member.role !== 'Admin' || member.is_suspended) throw new Error('Only an Admin can copy an academic year');
      const sourceYearId = String(req.payload.sourceYearId ?? '');
      const destinationYearId = String(req.payload.destinationYearId ?? '');
      const groups = Array.isArray(req.payload.groups) ? req.payload.groups.map((g) => String(g)) : [];
      const result = await this.copy(req.tenantId, sourceYearId, destinationYearId, groups);
      return { id: uuid(), correlationId: req.correlationId, ok: true, payload: { result } };
    } catch (err) {
      return { id: uuid(), correlationId: req.correlationId, ok: false, error: { code: 'YEAR_COPY_FAILED', message: (err as Error).message } };
    }
  }

  private async copyTable(
    tx: TenantTransaction,
    spec: TableSpec,
    split: boolean,
    sourceYearId: string,
    destinationYearId: string,
    maps: IdMap,
  ): Promise<YearCopyTableResult | null> {
    const visible = await tx.inYear(spec.shared ? ALL_YEARS : sourceYearId, async () => {
      const hit = await tx.query<{ o: string | null }>(`SELECT to_regclass($1) AS o`, [spec.table]);
      return Boolean(hit[0]?.o);
    });
    if (!visible) return null;

    const columns = await tx.inYear(spec.shared ? ALL_YEARS : destinationYearId, () => this.columns(tx, spec.table));
    if (columns.length === 0) return null;
    const byName = new Map(columns.map((c) => [c.name, c]));
    const rows = await this.loadRows(tx, spec, split, sourceYearId, maps, byName.has('academic_year_id'), byName.has('deleted_at'));
    const idMap = maps.get(spec.table) ?? new Map<string, string>();
    maps.set(spec.table, idMap);

    let copied = 0;
    let kept = 0;
    let skipped = 0;
    let nextId = 0;
    const idCol = byName.get('id');
    const serial = Boolean(idCol && (idCol.identity === 'a' || idCol.identity === 'd' || (idCol.dflt ?? '').includes('nextval')));
    if (idCol && !serial) {
      const max = await tx.inYear(ALL_YEARS, () => tx.query<{ n: string }>(`SELECT COALESCE(MAX(id), 0)::text AS n FROM ${qi(spec.table)}`));
      nextId = Number(max[0]?.n ?? 0);
    }

    for (const row of rows) {
      if (byName.has('deleted_at') && row.deleted_at != null) continue;
      const oldId = idCol ? text(row.id) : '';
      const draft = this.draft(spec, row, columns, maps, destinationYearId);
      if (!draft) { skipped += 1; continue; }

      if (spec.table === 'students__student') {
        const existing = await this.matchStudent(tx, draft, byName, split, destinationYearId);
        if (existing) { idMap.set(oldId, existing); kept += 1; continue; }
      } else if (spec.match && spec.match.length > 0) {
        const existing = await this.matchRow(tx, spec, draft, byName, split, destinationYearId);
        if (existing) {
          if (oldId) idMap.set(oldId, existing);
          kept += 1;
          continue;
        }
      }

      if (spec.skipIfNumberTaken && byName.has(spec.skipIfNumberTaken)) {
        const taken = await this.numberTaken(tx, spec.table, spec.skipIfNumberTaken, draft.get(spec.skipIfNumberTaken), split, destinationYearId);
        if (taken) { skipped += 1; continue; }
      }
      if (spec.blankIfNumberTaken && byName.has(spec.blankIfNumberTaken)) {
        const taken = await this.numberTaken(tx, spec.table, spec.blankIfNumberTaken, draft.get(spec.blankIfNumberTaken), split, destinationYearId);
        if (taken) draft.set(spec.blankIfNumberTaken, null);
      }

      if (spec.table === 'students__student' && byName.has('previous_student_id')) draft.set('previous_student_id', oldId);

      let assigned: string | null = null;
      if (idCol && !serial) {
        nextId += 1;
        assigned = String(nextId);
        draft.set('id', assigned);
      }

      const inserted = await this.insert(tx, spec, draft, columns, destinationYearId, spec.table === 'students__student');
      if (inserted) {
        if (oldId) idMap.set(oldId, inserted);
        copied += 1;
        continue;
      }
      if (spec.table === 'students__student') {
        const archived = await this.archiveSourceEmail(tx, oldId, draft, sourceYearId);
        if (archived) {
          const retry = await this.insert(tx, spec, draft, columns, destinationYearId, true);
          if (retry) { idMap.set(oldId, retry); copied += 1; continue; }
        }
      }
      const again = spec.match && spec.match.length > 0
        ? await this.matchRow(tx, spec, draft, byName, split, destinationYearId)
        : null;
      if (again) {
        if (oldId) idMap.set(oldId, again);
        kept += 1;
      } else {
        skipped += 1;
      }
    }
    return { table: spec.table, copied, kept, skipped };
  }

  /** Column list of the table search_path currently sees, including inherited columns. */
  private async columns(tx: TenantTransaction, table: string): Promise<ColumnInfo[]> {
    const rel = await tx.query<{ o: string | null }>(`SELECT to_regclass($1)::text AS o`, [table]);
    if (!rel[0]?.o) return [];
    return tx.query<ColumnInfo>(
      `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
              a.attnotnull AS notnull, pg_get_expr(d.adbin, d.adrelid) AS dflt,
              a.attidentity AS identity, a.attgenerated AS generated
         FROM pg_attribute a
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = to_regclass($1) AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY a.attnum`,
      [table],
    );
  }

  private async loadRows(
    tx: TenantTransaction,
    spec: TableSpec,
    split: boolean,
    sourceYearId: string,
    maps: IdMap,
    hasYear: boolean,
    hasDeleted: boolean,
  ): Promise<Row[]> {
    const deleted = hasDeleted ? 'deleted_at IS NULL' : 'TRUE';
    if (spec.shared && hasYear && !spec.parent) {
      return tx.inYear(ALL_YEARS, () => tx.query<Row>(
        `SELECT * FROM ${qi(spec.table)} WHERE ${deleted} AND academic_year_id::text = $1`,
        [sourceYearId],
      ));
    }
    if (spec.parent && (spec.shared || !split)) {
      const ids = this.sourceIds(maps, spec.parent.from);
      if (ids.length === 0) return [];
      return tx.inYear(ALL_YEARS, () => tx.query<Row>(
        `SELECT * FROM ${qi(spec.table)} WHERE ${deleted} AND ${qi(spec.parent!.column)}::text = ANY($1::text[])`,
        [ids],
      ));
    }
    if (!split && hasYear) {
      return tx.inYear(ALL_YEARS, () => tx.query<Row>(
        `SELECT * FROM ${qi(spec.table)} WHERE ${deleted} AND academic_year_id::text = $1`,
        [sourceYearId],
      ));
    }
    if (!split && !spec.parent && !hasYear) return [];
    return tx.inYear(spec.shared ? ALL_YEARS : sourceYearId, () => tx.query<Row>(
      `SELECT * FROM ${qi(spec.table)} WHERE ${deleted}`,
    ));
  }

  private sourceIds(maps: IdMap, tables: string[]): string[] {
    const ids = new Set<string>();
    for (const table of tables) for (const id of maps.get(table)?.keys() ?? []) ids.add(id);
    return [...ids];
  }

  /** Values to write, or null when a required parent was not copied. */
  private draft(spec: TableSpec, row: Row, columns: ColumnInfo[], maps: IdMap, destinationYearId: string): Map<string, unknown> | null {
    const out = new Map<string, unknown>();
    const names = new Set(columns.map((c) => c.name));
    for (const [key, value] of Object.entries(row)) if (names.has(key)) out.set(key, value);
    for (const rule of spec.remap) {
      if (!names.has(rule.column)) continue;
      const raw = out.get(rule.column);
      if (raw == null || raw === '') { out.set(rule.column, null); continue; }
      let mapped: string | undefined;
      for (const table of rule.from) {
        mapped = maps.get(table)?.get(text(raw));
        if (mapped) break;
      }
      if (!mapped) {
        if (rule.nullIfMissing) out.set(rule.column, null);
        else return null;
      } else {
        out.set(rule.column, mapped);
      }
    }
    if (names.has('academic_year_id')) out.set('academic_year_id', destinationYearId);
    for (const column of spec.clear ?? []) if (names.has(column)) out.set(column, null);
    for (const column of columns) {
      if (column.notnull && column.name !== 'id' && out.get(column.name) == null) return null;
    }
    return out;
  }

  private async matchStudent(
    tx: TenantTransaction,
    draft: Map<string, unknown>,
    columns: Map<string, ColumnInfo>,
    split: boolean,
    destinationYearId: string,
  ): Promise<string | null> {
    const person = text(draft.get('person_id'));
    const email = text(draft.get('email'));
    const year = !split && columns.has('academic_year_id') ? ` AND academic_year_id::text = $3` : '';
    const params: unknown[] = [person || null, email, ...(!split && columns.has('academic_year_id') ? [destinationYearId] : [])];
    const rows = await tx.inYear(split ? destinationYearId : ALL_YEARS, () => tx.query<{ id: string }>(
      `SELECT id::text AS id FROM students__student
        WHERE deleted_at IS NULL AND (
          ($1::text IS NOT NULL AND person_id::text = $1) OR lower(email) = lower($2)
        )${year} LIMIT 1`,
      params,
    ));
    return rows[0]?.id ?? null;
  }

  private async matchRow(
    tx: TenantTransaction,
    spec: TableSpec,
    draft: Map<string, unknown>,
    columns: Map<string, ColumnInfo>,
    split: boolean,
    destinationYearId: string,
  ): Promise<string | null> {
    const keys = (spec.match ?? []).filter((name) => columns.has(name));
    if (keys.length === 0 && !(spec.shared && columns.has('academic_year_id'))) return null;
    const params: unknown[] = [];
    const parts = keys.map((name) => {
      params.push(draft.get(name) ?? null);
      const cast = paramCast(columns.get(name)?.type ?? '');
      return `${qi(name)} IS NOT DISTINCT FROM $${params.length}${cast}`;
    });
    if ((spec.shared || !split) && columns.has('academic_year_id')) {
      params.push(destinationYearId);
      parts.push(`academic_year_id::text = $${params.length}`);
    }
    if (columns.has('deleted_at')) parts.push('deleted_at IS NULL');
    if (parts.length === 0) return null;
    const idSelect = columns.has('id') ? 'id::text' : '1';
    const rows = await tx.inYear(spec.shared || !split ? ALL_YEARS : destinationYearId, () => tx.query<{ id: string }>(
      `SELECT ${idSelect} AS id FROM ${qi(spec.table)} WHERE ${parts.join(' AND ')} LIMIT 1`,
      params,
    ));
    return rows[0]?.id ?? null;
  }

  private async numberTaken(
    tx: TenantTransaction,
    table: string,
    column: string,
    value: unknown,
    split: boolean,
    destinationYearId: string,
  ): Promise<boolean> {
    if (value == null || value === '') return false;
    const rows = await tx.inYear(split ? destinationYearId : ALL_YEARS, () => tx.query(
      `SELECT 1 FROM ${qi(table)} WHERE ${qi(column)}::text = $1 LIMIT 1`,
      [text(value)],
    ));
    return rows.length > 0;
  }

  /** Re-enrolment's rule: the new row keeps the real email, the source row keeps a recognisable archive. */
  private async archiveSourceEmail(tx: TenantTransaction, sourceId: string, draft: Map<string, unknown>, sourceYearId: string): Promise<boolean> {
    const email = text(draft.get('email'));
    if (!email || !sourceId) return false;
    const archived = `${email}+prev-${sourceId}@history.internal`;
    const updated = await tx.inYear(sourceYearId, () => tx.query(
      `UPDATE students__student SET email = $2 WHERE id::text = $1 AND deleted_at IS NULL RETURNING id`,
      [sourceId, archived],
    ));
    return updated.length > 0;
  }

  private async insert(
    tx: TenantTransaction,
    spec: TableSpec,
    draft: Map<string, unknown>,
    columns: ColumnInfo[],
    destinationYearId: string,
    plain: boolean,
  ): Promise<string | null> {
    const writing = columns.filter((c) => c.generated === '' && draft.has(c.name) && !(c.name === 'id' && (c.identity === 'a' || c.identity === 'd' || (c.dflt ?? '').includes('nextval'))));
    if (writing.length === 0) return null;
    const params = writing.map((c) => draft.get(c.name) ?? null);
    const placeholders = writing.map((c, i) => `$${i + 1}${paramCast(c.type)}`);
    const returning = columns.some((c) => c.name === 'id') ? 'id::text' : '1::text';
    const conflict = plain ? '' : ' ON CONFLICT DO NOTHING';
    const sql = `INSERT INTO ${qi(spec.table)} (${writing.map((c) => qi(c.name)).join(', ')}) VALUES (${placeholders.join(', ')})${conflict} RETURNING ${returning} AS id`;
    try {
      const rows = await tx.inYear(spec.shared ? ALL_YEARS : destinationYearId, () => tx.query<{ id: string }>(sql, params));
      return rows[0]?.id ?? null;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') return null;
      throw err;
    }
  }
}
