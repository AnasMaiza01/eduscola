import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  CreateTeacherSchema,
  TeacherListQuerySchema,
  EnrollTeachersInYearSchema,
  DEMO_MARKERS,
  StatsScopeSchema,
  StatsMetaSchema,
  withStatsTimeout,
  formatFirstName,
  formatFullName,
  formatLastName,
} from '@eduscola/contracts';

/**
 * Teachers — a full-CRUD business plugin, built on the exact Students pattern.
 *
 *   RPC  create  : insert a teacher into THIS tenant's schema, emit created, return it
 *   RPC  list    : return this tenant's teachers (newest first)
 *   RPC  getById : return one teacher (or null)
 *   RPC  update  : patch a teacher, emit updated, return it
 *   RPC  delete  : remove a teacher, emit deleted
 *
 * Tenant isolation is by SCHEMA, exactly like Students: ctx.db / ctx.tx run
 * inside the caller's tenant schema, so a teacher row physically lives in
 * t_<tenant>.teachers__teacher and no tenant_id column is needed. The plugin
 * owns only its namespaced table and depends only on @eduscola/contracts.
 */

/**
 * Every column of a teacher record, for the detail page.
 *
 * `list` deliberately stays narrow (id/name/email/subject): it is the op scoped
 * roles reach, and it feeds pickers all over the app. Phone, professional email
 * and qualification belong on a single-record read that ScopeService has already
 * authorised — the same split the students plugin makes between `list` and the
 * full record.
 */
const FULL_COLUMNS = [
  'id', 'name', 'email', 'subject', 'created_at', 'updated_at',
  'first_name', 'last_name', 'phone', 'specialization', 'photo',
  'is_active', 'type', 'title', 'email_pro', 'qualification', 'program_id', 'deleted_at',
].join(', ');

/**
 * What an Admin may patch. `photo` is absent on purpose (it needs an uploader,
 * not a text box) and so are id/created_at/updated_at/deleted_at. Anything not
 * listed here is ignored rather than rejected, so a stale client cannot write a
 * column by guessing its name.
 */
const EDITABLE_COLUMNS = [
  'name', 'email', 'subject',
  'first_name', 'last_name', 'phone', 'specialization',
  'is_active', 'type', 'title', 'email_pro', 'qualification', 'program_id',
];

/** NOT NULL in the table — an empty value must leave them untouched, not null them. */
const REQUIRED_COLUMNS = new Set<string>(['name', 'email']);

// Lists follow the school's name order setting (feedback #573; tenants.student_name_order, default surname first).
// `name` covers rows with no split columns. Both branches are fixed strings — never a caller's value.
const nameOrderSql = (order: unknown) =>
  order === 'first'
    ? `lower(COALESCE(NULLIF(first_name, ''), name)), lower(COALESCE(last_name, '')), id`
    : `lower(COALESCE(NULLIF(last_name, ''), name)), lower(COALESCE(first_name, '')), id`;

/** The years a teacher is on file for, as a column expression over the membership table. */
const YEAR_IDS_SQL =
  `COALESCE((SELECT array_agg(ty.academic_year_id ORDER BY ty.academic_year_id) FROM teachers__teacher_year ty WHERE ty.teacher_id = teachers__teacher.id), '{}') AS academic_year_ids`;

async function resolveActiveYearId(ctx: PluginExecutionContext): Promise<string | null> {
  const res = await ctx.request('scheduling', 'getActiveYear', 1, {});
  const year = res.ok ? (res.payload as { year?: { id?: unknown } }).year : null;
  return year?.id != null ? String(year.id) : null;
}

/**
 * Three-state like planning's assertExists: a FAILED bus call (scheduling
 * disabled/absent) lets the write through; only a successful "no such year"
 * refuses — one module being unavailable must not make teachers unenrollable.
 */
async function assertYearExists(ctx: PluginExecutionContext, academicYearId: string): Promise<void> {
  const res = await ctx.request('scheduling', 'getYear', 1, { id: academicYearId });
  if (res.ok && !(res.payload as { year?: unknown } | undefined)?.year) throw new Error('academic year not found');
}

const teachers: PluginModule = {
  manifest: {
    id: 'teachers',
    name: 'Teachers',
    version: '0.3.0',
    dependencies: [],
    data: { namespace: 'teachers' },
    publishes: [
      { type: 'teachers.teacher.created', version: 1 },
      { type: 'teachers.teacher.updated', version: 1 },
      { type: 'teachers.teacher.deleted', version: 1 },
    ],
    subscribes: ['teachers.teacher.created.v1'],
    rpc: [
      { operation: 'list', version: 1 },
      { operation: 'listFull', version: 1 },
      { operation: 'create', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'findByEmail', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'enrollInYear', version: 1 },
      { operation: 'unenrollFromYear', version: 1 },
      { operation: 'statsByYear', version: 1 },
      { operation: 'statsMeta', version: 1 },
      { operation: 'listFiles', version: 1 },
      { operation: 'addFile', version: 1 },
      { operation: 'getFile', version: 1 },
      { operation: 'deleteFile', version: 1 },
      { operation: 'setFileKind', version: 1 },
    ],
    entitlement: 'teachers',
    migrations: [
      {
        id: '0001_teacher',
        up: `CREATE TABLE IF NOT EXISTS teachers__teacher (
               id         BIGSERIAL PRIMARY KEY,
               name       TEXT NOT NULL,
               email      TEXT NOT NULL,
               subject    TEXT,
               created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
               updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
             );`,
      },
      {
        /**
         * The full teacher record (iteam fidelity).
         *
         * These columns already exist in `prisma/tenant/schema.prisma` and in
         * the imported iTeam schema, but NOT in tenants created by the runtime
         * provisioner from `0001_teacher` — so `first_name`/`phone`/… were
         * unreachable there. Idempotent (`IF NOT EXISTS`) precisely because both
         * paths may have already created them.
         */
        id: '0002_teacher_full_record',
        up: `
          ALTER TABLE teachers__teacher
            ADD COLUMN IF NOT EXISTS first_name     TEXT,
            ADD COLUMN IF NOT EXISTS last_name      TEXT,
            ADD COLUMN IF NOT EXISTS phone          TEXT,
            ADD COLUMN IF NOT EXISTS specialization TEXT,
            ADD COLUMN IF NOT EXISTS photo          TEXT,
            ADD COLUMN IF NOT EXISTS is_active      BOOLEAN,
            ADD COLUMN IF NOT EXISTS type           TEXT,
            ADD COLUMN IF NOT EXISTS title          TEXT,
            ADD COLUMN IF NOT EXISTS email_pro      TEXT,
            ADD COLUMN IF NOT EXISTS qualification  TEXT,
            ADD COLUMN IF NOT EXISTS program_id     TEXT,
            ADD COLUMN IF NOT EXISTS deleted_at     TIMESTAMPTZ;`,
      },
      {
        /**
         * Teachers per academic year — as MEMBERSHIP, not a column on the row.
         * A teacher's id must stay stable across years (courses, séances,
         * payments and the scope resolver key on it), so what is per-year is
         * "on file for this year". Backfill: every existing teacher is on file
         * for the active year and every earlier one; a LATER year (already
         * created, not yet started) stays empty and is filled by carry-over —
         * the same shape as student re-enrolment. `scheduling__academic_year`
         * belongs to another plugin, so it is only read if it exists (a fresh
         * tenant may migrate teachers first — it has no teachers to backfill).
         * Idempotent: re-runs on top of the Prisma twin.
         */
        id: '0003_teacher_year',
        up: `
          CREATE TABLE IF NOT EXISTS teachers__teacher_year (
            teacher_id       BIGINT NOT NULL REFERENCES teachers__teacher(id) ON DELETE CASCADE,
            academic_year_id TEXT NOT NULL,
            created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (teacher_id, academic_year_id)
          );
          CREATE INDEX IF NOT EXISTS idx_teachers__teacher_year_year ON teachers__teacher_year (academic_year_id);
          DO $$
          DECLARE has_deleted boolean;
          BEGIN
            IF to_regclass('scheduling__academic_year') IS NULL THEN RETURN; END IF;
            IF EXISTS (SELECT 1 FROM teachers__teacher_year) THEN RETURN; END IF;
            SELECT EXISTS (
              SELECT 1 FROM information_schema.columns
              WHERE table_schema = current_schema() AND table_name = 'scheduling__academic_year' AND column_name = 'deleted_at'
            ) INTO has_deleted;
            EXECUTE format($q$
              INSERT INTO teachers__teacher_year (teacher_id, academic_year_id)
              SELECT t.id, y.id::text
                FROM teachers__teacher t
                CROSS JOIN scheduling__academic_year y
               WHERE t.deleted_at IS NULL %s
                 AND y.start_date <= COALESCE(
                   (SELECT MAX(start_date) FROM scheduling__academic_year WHERE is_active %s),
                   y.start_date)
              ON CONFLICT DO NOTHING
            $q$,
              CASE WHEN has_deleted THEN 'AND y.deleted_at IS NULL' ELSE '' END,
              CASE WHEN has_deleted THEN 'AND deleted_at IS NULL' ELSE '' END);
          END $$;`,
        down: `DROP TABLE IF EXISTS teachers__teacher_year;`,
      },
      {
        // Files linked to a teacher, including the CV (feedback #734). Shared table.
        // Twin: prisma/tenant 20261211130000_teacher_files.
        id: '0004_teacher_files',
        up: `
          CREATE TABLE IF NOT EXISTS teachers__file (
            id          BIGSERIAL PRIMARY KEY,
            teacher_id  BIGINT NOT NULL,
            title       TEXT,
            kind        TEXT NOT NULL DEFAULT 'file',
            filename    TEXT NOT NULL,
            mime        TEXT NOT NULL,
            size        INTEGER NOT NULL DEFAULT 0,
            data        BYTEA NOT NULL,
            uploaded_by TEXT,
            created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS teachers__file_teacher_id_idx ON teachers__file (teacher_id);
          DO $$ BEGIN
            IF NOT EXISTS (
              SELECT 1 FROM pg_constraint
              WHERE conname = 'teachers__file_teacher_id_fkey' AND connamespace = current_schema()::regnamespace
            ) THEN
              ALTER TABLE teachers__file
                ADD CONSTRAINT teachers__file_teacher_id_fkey
                FOREIGN KEY (teacher_id) REFERENCES teachers__teacher (id) ON DELETE CASCADE ON UPDATE NO ACTION;
            END IF;
          END $$;`,
        down: `DROP TABLE IF EXISTS teachers__file;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    /**
     * Statistics: distinct teachers who are MEMBERS of the year (and of the
     * previous one) — membership is teachers__teacher_year, the same rule the
     * year-scoped `list` applies. `is_active` is deliberately not used: it is
     * NULL for most imported rows and NULL is not "inactive". Demo teachers
     * (seed markers) never count.
     */
    reg.onRequest('statsByYear', 1, async (payload, ctx) => withStatsTimeout(ctx, async (db) => {
      const scope = StatsScopeSchema.parse(payload ?? {});
      const years = [scope.academicYearId, ...(scope.previousAcademicYearId ? [scope.previousAcademicYearId] : [])];
      const rows = await db.query<{ year: string; teachers: number }>(
        `SELECT ty.academic_year_id AS year, count(DISTINCT ty.teacher_id)::int AS teachers
           FROM teachers__teacher_year ty JOIN teachers__teacher t ON t.id = ty.teacher_id
          WHERE ty.academic_year_id = ANY($1::text[])
            AND lower(COALESCE(t.email, '')) NOT LIKE $2
            AND COALESCE(t.name, '') NOT LIKE $3
          GROUP BY ty.academic_year_id`,
        [years, `%@${DEMO_MARKERS.emailDomain}`, `${DEMO_MARKERS.namePrefix}%`],
      );
      const of = (y: string) => rows.find((r) => r.year === y)?.teachers ?? 0;
      return {
        teachers: of(scope.academicYearId),
        previousTeachers: scope.previousAcademicYearId ? of(scope.previousAcademicYearId) : null,
      };
    }));

    /** Statistics: names for the given teacher ids, plus the demo world's teacher ids. */
    reg.onRequest('statsMeta', 1, async (payload, ctx) => {
      const { ids } = StatsMetaSchema.parse(payload ?? {});
      const named = ids.length
        ? await ctx.db.query<{ id: string; name: string }>(
            'SELECT id::text AS id, name FROM teachers__teacher WHERE id::text = ANY($1::text[])',
            [ids],
          )
        : [];
      const demo = await ctx.db.query<{ id: string }>(
        `SELECT id::text AS id FROM teachers__teacher WHERE lower(COALESCE(email, '')) LIKE $1 OR COALESCE(name, '') LIKE $2`,
        [`%@${DEMO_MARKERS.emailDomain}`, `${DEMO_MARKERS.namePrefix}%`],
      );
      return { names: Object.fromEntries(named.map((r) => [r.id, r.name])), demoIds: demo.map((r) => r.id) };
    });

    // Create a teacher in the current tenant's schema, then announce it.
    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateTeacherSchema.safeParse(payload);
      if (!parsed.success) throw new Error('name and email are required');
      const { name, email, subject, type } = parsed.data;
      // On file for the requested year, else the active one; a tenant with no
      // years gets no membership (and its unfiltered lists are unaffected).
      const academicYearId = parsed.data.academicYearId ?? (await resolveActiveYearId(ctx));

      // Insert + event emit in ONE tenant transaction (atomic, durable outbox).
      const teacher = await ctx.tx(async (t) => {
        const rows = await t.query<{
          id: string;
          name: string;
          email: string;
          subject: string | null;
          created_at: string;
          updated_at: string;
        }>(
          `INSERT INTO teachers__teacher (name, email, subject, type) VALUES ($1, $2, $3, $4)
           RETURNING id, name, email, subject, created_at, updated_at`,
          [formatFullName(name), email.trim(), subject?.trim() ?? null, type ?? null],
        );
        const created = rows[0];
        if (academicYearId) {
          await t.query(
            'INSERT INTO teachers__teacher_year (teacher_id, academic_year_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [created.id, academicYearId],
          );
        }
        t.emit('teachers.teacher.created', 1, { id: created.id, name: created.name, email: created.email });
        return created;
      });
      ctx.logger.info('teacher created', { id: teacher.id });
      return { teacher: { ...teacher, academic_year_ids: academicYearId ? [academicYearId] : [] } };
    });

    // List this tenant's teachers (newest first), optionally narrowed by
    // server-side filters (name/type/specialization/is_active). The returned
    // columns stay narrow — filters belong in the WHERE clause, never widen what
    // scoped roles reach.
    reg.onRequest('list', 1, async (payload, ctx) => {
      const parsed = TeacherListQuerySchema.safeParse(payload ?? {});
      // Was `parsed.success ? parsed.data : {}` — an out-of-enum `type` (or
      // any other bad filter value) silently discarded EVERY filter (name,
      // type, specialization, isActive alike) and returned the full,
      // unfiltered list instead of refusing the bad input.
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'invalid filter');
      const f = parsed.data;
      const where: string[] = [];
      const params: unknown[] = [];
      if (typeof f.name === 'string' && f.name.trim()) {
        params.push(`%${f.name.trim()}%`);
        where.push(`name ILIKE $${params.length}`);
      }
      if (f.type) {
        // Case-insensitive: imported rows carry 'Permanent'/'Vacataire'
        // (capitalized) against this enum's lowercase values, so an exact
        // match returned zero rows for every valid filter.
        params.push(f.type);
        where.push(`LOWER(type) = LOWER($${params.length})`);
      }
      if (typeof f.specialization === 'string' && f.specialization.trim()) {
        params.push(`%${f.specialization.trim()}%`);
        where.push(`specialization ILIKE $${params.length}`);
      }
      if (f.isActive !== undefined) {
        params.push(f.isActive);
        where.push(`is_active = $${params.length}`);
      }
      if (f.academicYearId) {
        // Strict membership — no NULL-matches-everything rule here, unlike
        // modules: a year the teacher was never carried into shows nobody,
        // which is what "each year is its own database" means for staff too.
        params.push(f.academicYearId);
        where.push(`id IN (SELECT teacher_id FROM teachers__teacher_year WHERE academic_year_id = $${params.length})`);
      }
      const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
      const teachers = await ctx.db.query(
        `SELECT id, name, email, subject, created_at, updated_at, ${YEAR_IDS_SQL} FROM teachers__teacher ${whereSql} ORDER BY ${nameOrderSql((payload as { nameOrder?: unknown })?.nameOrder)}`,
        params,
      );
      return { teachers };
    });

    /**
     * Carry teachers into a year (batch, idempotent). Unknown ids are skipped
     * rather than failing the batch — the count tells the caller what landed.
     */
    reg.onRequest('enrollInYear', 1, async (payload, ctx) => {
      const parsed = EnrollTeachersInYearSchema.safeParse(payload);
      if (!parsed.success) throw new Error('teacherIds (non-empty) and academicYearId are required');
      const { teacherIds, academicYearId } = parsed.data;
      await assertYearExists(ctx, academicYearId);
      const rows = await ctx.db.query<{ teacher_id: string }>(
        `INSERT INTO teachers__teacher_year (teacher_id, academic_year_id)
         SELECT id, $2 FROM teachers__teacher WHERE id = ANY($1::bigint[]) AND deleted_at IS NULL
         ON CONFLICT DO NOTHING
         RETURNING teacher_id`,
        [teacherIds, academicYearId],
      );
      ctx.logger.info('teachers enrolled in year', { academicYearId, enrolled: rows.length });
      return { enrolled: rows.length, alreadyEnrolled: teacherIds.length - rows.length };
    });

    reg.onRequest('unenrollFromYear', 1, async (payload, ctx) => {
      const body = (payload ?? {}) as { teacherId?: unknown; academicYearId?: unknown };
      const teacherId = String(body.teacherId ?? '').trim();
      const academicYearId = String(body.academicYearId ?? '').trim();
      if (!teacherId || !academicYearId) throw new Error('teacherId and academicYearId are required');
      const rows = await ctx.db.query<{ teacher_id: string }>(
        'DELETE FROM teachers__teacher_year WHERE teacher_id = $1 AND academic_year_id = $2 RETURNING teacher_id',
        [teacherId, academicYearId],
      );
      if (!rows.length) throw new Error('teacher not found in that academic year');
      return { teacherId, academicYearId, removed: true };
    });

    /**
     * Every column for EVERY teacher — the data source for the Admin export
     * (parity with students' `listFull`). Admin/Manager-gated at the gateway
     * because it is the whole PII surface at once; the narrow `list` above is
     * what scoped roles and pickers reach.
     */
    reg.onRequest('listFull', 1, async (payload, ctx) => {
      const teachers = await ctx.db.query(
        `SELECT ${FULL_COLUMNS} FROM teachers__teacher ORDER BY ${nameOrderSql((payload as { nameOrder?: unknown })?.nameOrder)}`,
      );
      return { teachers };
    });

    // Fetch one teacher by id (or null if it isn't in this tenant).
    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      // Returns the FULL record: this is a single-row read the gateway has
      // already scope-checked (a teacher may read themselves; a student/parent
      // never reaches it). Widening is additive — callers reading name/email/
      // subject are unaffected.
      const rows = await ctx.db.query(
        `SELECT ${FULL_COLUMNS} FROM teachers__teacher WHERE id = $1`,
        [id],
      );
      return { teacher: rows[0] ?? null };
    });

    /**
     * The full record of the teacher whose e-mail matches (case-insensitive), in
     * `list`'s order — what ScopeService resolves on every Teacher request. It
     * replaces `list` (every teacher) + a JS search + `getById`: one query, one
     * bus round trip instead of two.
     */
    reg.onRequest('findByEmail', 1, async (payload, ctx) => {
      const email = String((payload as { email?: unknown })?.email ?? '').trim().toLowerCase();
      if (!email) return { teacher: null };
      const rows = await ctx.db.query(
        `SELECT ${FULL_COLUMNS} FROM teachers__teacher WHERE lower(email) = $1 ORDER BY ${nameOrderSql(undefined)} LIMIT 1`,
        [email],
      );
      return { teacher: rows[0] ?? null };
    });

    // Patch a teacher (only the provided fields), then announce it.
    reg.onRequest('update', 1, async (payload, ctx) => {
      const body = (payload ?? {}) as Record<string, unknown>;
      const id = String(body.id ?? '').trim();
      if (!id) throw new Error('id is required');

      /**
       * Column-driven partial update over EDITABLE_COLUMNS (the students-plugin
       * pattern), which replaces the old three-field COALESCE statement.
       *
       * Absent key = leave untouched (PATCH semantics). '' clears an optional
       * column, but is IGNORED for name/email, which are NOT NULL — blanking the
       * name field in a form must not violate the constraint.
       */
      const sets: string[] = [];
      const values: unknown[] = [id];
      for (const key of EDITABLE_COLUMNS) {
        if (!(key in body)) continue;
        const raw = body[key];
        const value = raw === '' || raw === undefined ? (REQUIRED_COLUMNS.has(key) ? undefined : null) : raw;
        if (value === undefined) continue;
        values.push(typeof value !== 'string' ? value
          : key === 'first_name' ? formatFirstName(value)
          : key === 'last_name' ? formatLastName(value)
          : key === 'name' ? formatFullName(value, String(body.first_name ?? ''), String(body.last_name ?? ''))
          : value);
        sets.push(`${key} = $${values.length}`);
      }
      // Message unchanged for the three original fields — existing clients that
      // send an empty patch still get the error they were written against.
      if (!sets.length) throw new Error('at least one field (name, email, subject) is required');

      // Keep `name` consistent with the parts an admin actually edits, so the
      // teachers LIST (which renders `name`) never drifts from the detail page.
      if ((body.first_name !== undefined || body.last_name !== undefined) && body.name === undefined) {
        const cur = await ctx.db.query<{ first_name: string | null; last_name: string | null }>(
          'SELECT first_name, last_name FROM teachers__teacher WHERE id = $1',
          [id],
        );
        const f = String((body.first_name !== undefined ? body.first_name : cur[0]?.first_name) ?? '').trim();
        const l = String((body.last_name !== undefined ? body.last_name : cur[0]?.last_name) ?? '').trim();
        const composed = [formatFirstName(f), formatLastName(l)].filter(Boolean).join(' ');
        if (composed) {
          values.push(composed);
          sets.push(`name = $${values.length}`);
        }
      }

      const teacher = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string; name: string; email: string }>(
          `UPDATE teachers__teacher SET ${sets.join(', ')}, updated_at = now()
            WHERE id = $1
          RETURNING ${FULL_COLUMNS}`,
          values,
        );
        const updated = rows[0];
        if (!updated) throw new Error('teacher not found');
        t.emit('teachers.teacher.updated', 1, { id: updated.id, name: updated.name, email: updated.email });
        return updated;
      });
      ctx.logger.info('teacher updated', { id: teacher.id });
      return { teacher };
    });

    // Delete a teacher, then announce it.
    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');

      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          'DELETE FROM teachers__teacher WHERE id = $1 RETURNING id',
          [id],
        );
        const row = rows[0];
        if (!row) throw new Error('teacher not found');
        t.emit('teachers.teacher.deleted', 1, { id: row.id });
        return row.id;
      });
      ctx.logger.info('teacher deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    // Files linked to the teacher (CV and others). Bytes stay out of the list.
    const FILE_MAX = 10 * 1024 * 1024;
    const FILE_CAP = 30;
    const teacherFileId = (payload: { teacherId?: unknown; fileId?: unknown }) => {
      const teacherId = String(payload.teacherId ?? '').trim();
      const fileId = String(payload.fileId ?? '').trim();
      if (!/^\d+$/.test(teacherId)) throw new Error('teacherId is required');
      return { teacherId, fileId };
    };

    reg.onRequest('listFiles', 1, async (payload, ctx) => {
      const { teacherId } = teacherFileId(payload as { teacherId?: unknown });
      const exists = await ctx.db.query<{ id: string }>(`SELECT id::text AS id FROM teachers__teacher WHERE id = $1`, [teacherId]);
      if (!exists[0]) throw new Error('teacher not found');
      const files = await ctx.db.query(
        `SELECT id::text AS id, title, kind, filename, mime, size, uploaded_by AS "uploadedBy", created_at AS "createdAt"
           FROM teachers__file WHERE teacher_id = $1
          ORDER BY (kind = 'cv') DESC, id DESC`,
        [teacherId],
      );
      return { files };
    });

    reg.onRequest('addFile', 1, async (payload, ctx) => {
      const p = payload as { teacherId?: unknown; title?: unknown; kind?: unknown; filename?: unknown; mime?: unknown; base64?: unknown; uploadedBy?: unknown };
      const { teacherId } = teacherFileId(p);
      const kind = p.kind === 'cv' ? 'cv' : 'file';
      const filename = String(p.filename ?? '').trim();
      const mime = String(p.mime ?? '').trim();
      const title = String(p.title ?? '').trim().slice(0, 200) || null;
      const bytes = Buffer.from(String(p.base64 ?? ''), 'base64');
      if (!filename || !mime || !bytes.length) throw new Error('filename, mime and base64 are required');
      if (bytes.length > FILE_MAX) throw new Error('the file is larger than 10 MB');
      const exists = await ctx.db.query<{ id: string }>(`SELECT id::text AS id FROM teachers__teacher WHERE id = $1`, [teacherId]);
      if (!exists[0]) throw new Error('teacher not found');
      const count = await ctx.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM teachers__file WHERE teacher_id = $1`, [teacherId]);
      if ((count[0]?.n ?? 0) >= FILE_CAP) throw new Error('this teacher already has the maximum number of files');
      const uploadedBy = p.uploadedBy == null ? null : String(p.uploadedBy);
      const file = await ctx.tx(async (t) => {
        if (kind === 'cv') await t.query(`UPDATE teachers__file SET kind = 'file' WHERE teacher_id = $1 AND kind = 'cv'`, [teacherId]);
        const rows = await t.query(
          `INSERT INTO teachers__file (teacher_id, title, kind, filename, mime, size, data, uploaded_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id::text AS id, title, kind, filename, mime, size, uploaded_by AS "uploadedBy", created_at AS "createdAt"`,
          [teacherId, title, kind, filename, mime, bytes.length, bytes, uploadedBy],
        );
        return rows[0];
      });
      return { file };
    });

    reg.onRequest('getFile', 1, async (payload, ctx) => {
      const { teacherId, fileId } = teacherFileId(payload as { teacherId?: unknown; fileId?: unknown });
      if (!/^\d+$/.test(fileId)) throw new Error('file not found');
      const rows = await ctx.db.query<{ filename: string; mime: string; data: Buffer }>(
        `SELECT filename, mime, data FROM teachers__file WHERE id = $1 AND teacher_id = $2`,
        [fileId, teacherId],
      );
      if (!rows[0]) throw new Error('file not found');
      return { filename: rows[0].filename, mime: rows[0].mime, base64: Buffer.from(rows[0].data).toString('base64') };
    });

    reg.onRequest('deleteFile', 1, async (payload, ctx) => {
      const { teacherId, fileId } = teacherFileId(payload as { teacherId?: unknown; fileId?: unknown });
      if (!/^\d+$/.test(fileId)) throw new Error('file not found');
      const rows = await ctx.db.query<{ id: string }>(
        `DELETE FROM teachers__file WHERE id = $1 AND teacher_id = $2 RETURNING id::text AS id`,
        [fileId, teacherId],
      );
      if (!rows[0]) throw new Error('file not found');
      return { id: rows[0].id, deleted: true };
    });

    reg.onRequest('setFileKind', 1, async (payload, ctx) => {
      const p = payload as { teacherId?: unknown; fileId?: unknown; kind?: unknown };
      const { teacherId, fileId } = teacherFileId(p);
      if (!/^\d+$/.test(fileId)) throw new Error('file not found');
      const kind = p.kind === 'cv' ? 'cv' : p.kind === 'file' ? 'file' : '';
      if (!kind) throw new Error('kind must be cv or file');
      const file = await ctx.tx(async (t) => {
        if (kind === 'cv') await t.query(`UPDATE teachers__file SET kind = 'file' WHERE teacher_id = $1 AND kind = 'cv' AND id <> $2`, [teacherId, fileId]);
        const rows = await t.query(
          `UPDATE teachers__file SET kind = $3 WHERE id = $1 AND teacher_id = $2
           RETURNING id::text AS id, title, kind, filename, mime, size, uploaded_by AS "uploadedBy", created_at AS "createdAt"`,
          [fileId, teacherId, kind],
        );
        if (!rows[0]) throw new Error('file not found');
        return rows[0];
      });
      return { file };
    });

    // Consume our own created event — proof the backbone delivers it (like Students).
    reg.onEvent('teachers.teacher.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: teacher.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default teachers;
