import { PluginExecutionContext, PluginModule, PluginRegistration } from '@eduscola/contracts';

/**
 * Students — the first real business plugin.
 *
 *   RPC  create : insert a student into THIS tenant's schema, emit an event, return it
 *   RPC  list   : return this tenant's students
 *   event students.student.created : emitted on create (and self-consumed here to
 *                 prove the event backbone really carries it)
 *
 * It owns only its namespaced table (students__student) inside each tenant's
 * schema, and depends only on @eduscola/contracts — no core internals, no other
 * plugin. Tenant isolation is automatic: ctx.db runs inside the caller's schema.
 */
/**
 * Every column of students__student, in a stable order. Used by `get`/`update`
 * so the API surface is explicit rather than a `SELECT *` that silently changes
 * shape when a migration lands.
 */
const FULL_COLUMNS = [
  'id', 'name', 'email', 'created_at', 'updated_at', 'program_id', 'applicant_id', 'class_id',
  'first_name', 'last_name', 'gender', 'nationality',
  // DATE columns are cast to text on the way out. Left as `date`, node-postgres
  // builds a JS Date at LOCAL midnight, which JSON-serialises to the previous
  // day in any timezone east of UTC — every birthday would render a day early.
  // Same trick the classes plugin uses for start_date/end_date.
  'date_of_birth::text AS date_of_birth', 'place_of_birth',
  'cin', 'passport', 'photo', 'year',
  'is_definitive', 'is_scholarship', 'is_redoublant', 'has_professional_activity',
  'is_complete', 'is_cancelled',
  'phone1', 'phone2', 'address', 'email_pro',
  'parent_phone', 'parent_email', 'mother_name', 'father_name',
  'arrival_date::text AS arrival_date', 'pre_registration_date::text AS pre_registration_date',
  'bac_type', 'bac_year', 'bac_mention',
  'total_due', 'total_paid', 'academic_year_id',
  'previous_school', 'previous_program', 'previous_level',
].join(', ');

/**
 * Columns an admin may patch. `id`, `created_at`, `applicant_id` and `photo`
 * are deliberately absent: identity, provenance and the upload path are not
 * free-text fields. Anything not listed here is dropped by `update`.
 */
const EDITABLE_COLUMNS = [
  'name', 'email', 'program_id', 'class_id',
  'first_name', 'last_name', 'gender', 'nationality', 'date_of_birth', 'place_of_birth',
  'cin', 'passport', 'year',
  'is_definitive', 'is_scholarship', 'is_redoublant', 'has_professional_activity',
  'is_complete', 'is_cancelled',
  'phone1', 'phone2', 'address', 'email_pro',
  'parent_phone', 'parent_email', 'mother_name', 'father_name',
  'arrival_date', 'pre_registration_date',
  'bac_type', 'bac_year', 'bac_mention',
  'total_due', 'total_paid', 'academic_year_id',
  'previous_school', 'previous_program', 'previous_level',
] as const;

/** NOT NULL in the schema — an empty string must not be written as NULL. */
const REQUIRED_COLUMNS = new Set<string>(['name', 'email']);

/** The tenant's active academic year, best-effort over the bus. Used as the
 * default year when a create payload omits academicYearId. A missing scheduling
 * plugin (or a tenant with no years) yields null — the row is created
 * un-scoped rather than failing.
 */
async function resolveActiveYearId(ctx: PluginExecutionContext): Promise<string | null> {
  const res = await ctx.request('scheduling', 'getActiveYear', 1, {});
  const year = res.ok ? (res.payload as { year?: { id?: unknown } }).year : null;
  return year?.id != null ? String(year.id) : null;
}

const students: PluginModule = {
  manifest: {
    id: 'students',
    name: 'Students',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'students' },
    publishes: [
      { type: 'students.student.created', version: 1 },
      { type: 'students.student.deleted', version: 1 },
    ],
    subscribes: ['students.student.created.v1'],
    rpc: [
      { operation: 'create', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'get', version: 1 },
      { operation: 'listFull', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'getCountByProgram', version: 1 },
      { operation: 'getCountsByClass', version: 1 },
      { operation: 'createFromApplicant', version: 1 },
    ],
    entitlement: 'students',
    migrations: [
      {
        id: '0001_student',
        up: `CREATE TABLE IF NOT EXISTS students__student (
               id         BIGSERIAL PRIMARY KEY,
               name       TEXT NOT NULL,
               email      TEXT NOT NULL,
               created_at TIMESTAMPTZ NOT NULL DEFAULT now()
             );`,
      },
      {
        // Optional link to a Program (Filière). No DB FK — cross-plugin reference.
        id: '0002_student_program',
        up: `ALTER TABLE students__student ADD COLUMN IF NOT EXISTS program_id TEXT;`,
      },
      {
        // Optional link back to the Admissions applicant this student was converted
        // from. Additive & non-breaking: existing students have NULL. No DB FK.
        id: '0003_student_applicant',
        up: `ALTER TABLE students__student ADD COLUMN IF NOT EXISTS applicant_id TEXT;`,
      },
      {
        /**
         * The full enrolment record. These columns already exist in
         * `prisma/tenant/schema.prisma` (added by the 20260714120000_iteam_full_fidelity
         * migration when ~2k iTeam students were imported), but the plugin manifest
         * never declared them — so the plugin, the gateway and the UI could not see
         * 38 of the table's 44 columns. Declaring them here closes that gap and
         * makes a freshly provisioned tenant match a Prisma-migrated one.
         *
         * Every statement is IF NOT EXISTS, so this is a no-op on any tenant that
         * already went through Prisma (prod included).
         */
        id: '0004_student_full_record',
        up: `
          ALTER TABLE students__student
            ADD COLUMN IF NOT EXISTS class_id                  TEXT,
            ADD COLUMN IF NOT EXISTS first_name                TEXT,
            ADD COLUMN IF NOT EXISTS last_name                 TEXT,
            ADD COLUMN IF NOT EXISTS gender                    TEXT,
            ADD COLUMN IF NOT EXISTS nationality               TEXT,
            ADD COLUMN IF NOT EXISTS date_of_birth             DATE,
            ADD COLUMN IF NOT EXISTS place_of_birth            TEXT,
            ADD COLUMN IF NOT EXISTS cin                       TEXT,
            ADD COLUMN IF NOT EXISTS passport                  TEXT,
            ADD COLUMN IF NOT EXISTS photo                     TEXT,
            ADD COLUMN IF NOT EXISTS year                      TEXT,
            ADD COLUMN IF NOT EXISTS is_definitive             BOOLEAN,
            ADD COLUMN IF NOT EXISTS is_scholarship            BOOLEAN,
            ADD COLUMN IF NOT EXISTS is_redoublant             BOOLEAN,
            ADD COLUMN IF NOT EXISTS has_professional_activity BOOLEAN,
            ADD COLUMN IF NOT EXISTS is_complete               BOOLEAN,
            ADD COLUMN IF NOT EXISTS phone1                    TEXT,
            ADD COLUMN IF NOT EXISTS phone2                    TEXT,
            ADD COLUMN IF NOT EXISTS address                   TEXT,
            ADD COLUMN IF NOT EXISTS parent_phone              TEXT,
            ADD COLUMN IF NOT EXISTS parent_email              TEXT,
            ADD COLUMN IF NOT EXISTS mother_name               TEXT,
            ADD COLUMN IF NOT EXISTS father_name               TEXT,
            ADD COLUMN IF NOT EXISTS arrival_date              DATE,
            ADD COLUMN IF NOT EXISTS pre_registration_date     DATE,
            ADD COLUMN IF NOT EXISTS bac_type                  TEXT,
            ADD COLUMN IF NOT EXISTS bac_year                  INTEGER,
            ADD COLUMN IF NOT EXISTS bac_mention               TEXT,
            ADD COLUMN IF NOT EXISTS total_due                 NUMERIC,
            ADD COLUMN IF NOT EXISTS total_paid                NUMERIC,
            ADD COLUMN IF NOT EXISTS academic_year_id          TEXT,
            ADD COLUMN IF NOT EXISTS email_pro                 TEXT,
            ADD COLUMN IF NOT EXISTS previous_school           TEXT,
            ADD COLUMN IF NOT EXISTS previous_program          TEXT,
            ADD COLUMN IF NOT EXISTS previous_level            TEXT,
            ADD COLUMN IF NOT EXISTS is_cancelled              BOOLEAN,
            ADD COLUMN IF NOT EXISTS updated_at                TIMESTAMPTZ DEFAULT now(),
            ADD COLUMN IF NOT EXISTS deleted_at                TIMESTAMPTZ;`,
      },
      {
        // Year-scoped lists (Students/Grades/Exams/…) filter on academic_year_id —
        // an index keeps the per-year scan cheap even with thousands of rows.
        id: '0005_student_academic_year_index',
        up: `CREATE INDEX IF NOT EXISTS idx_students__student_academic_year ON students__student (academic_year_id);`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    // Create a student in the current tenant's schema, then announce it.
    reg.onRequest('create', 1, async (payload, ctx) => {
      const name = String(payload.name ?? '').trim();
      const email = String(payload.email ?? '').trim();
      if (!name || !email) throw new Error('name and email are required');
      const programId = payload.programId != null ? String(payload.programId).trim() || null : null;
      const academicYearId = payload.academicYearId != null ? String(payload.academicYearId).trim() || null : await resolveActiveYearId(ctx);

      // Insert + event emit in ONE tenant transaction: if the row commits, the
      // student.created event is written to the outbox in the same commit and
      // delivered at least once (no lost events on a crash after the insert).
      const student = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string; name: string; email: string; program_id: string | null; created_at: string }>(
          'INSERT INTO students__student (name, email, program_id, academic_year_id) VALUES ($1, $2, $3, $4) RETURNING id, name, email, program_id, created_at',
          [name, email, programId, academicYearId],
        );
        const created = rows[0];
        t.emit('students.student.created', 1, { id: created.id, name, email });
        return created;
      });
      ctx.logger.info('student created', { id: student.id });
      return { student };
    });

    // List this tenant's students (newest first), optionally filtered by program.
    //
    // The list stays deliberately NARROW. It is the one op scoped roles reach
    // (a Teacher gets their class roster through it), so it carries only what a
    // roster table renders — never CIN, passport, address, parent contacts or
    // money. Those live on `get`, which the gateway restricts to Admin/Manager.
    reg.onRequest('list', 1, async (payload, ctx) => {
      const programId = (payload as { programId?: unknown }).programId;
      const academicYearId = (payload as { academicYearId?: unknown }).academicYearId;
      const cols = 'id, name, email, program_id, created_at, first_name, last_name, class_id, year, academic_year_id';
      const where: string[] = [];
      const params: unknown[] = [];
      if (programId != null && String(programId).trim()) {
        params.push(String(programId));
        where.push(`program_id = $${params.length}`);
      }
      if (academicYearId != null && String(academicYearId).trim()) {
        params.push(String(academicYearId));
        where.push(`academic_year_id = $${params.length}`);
      }
      const students = await ctx.db.query(
        `SELECT ${cols} FROM students__student ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC`,
        params,
      );
      return { students };
    });

    /**
     * Every column for EVERY student — the data source for the Admin export.
     *
     * Deliberately a SEPARATE op from `list`: `list` is the one scoped roles
     * reach (a teacher gets their roster through it) and is kept free of CIN,
     * passport, address, parent contacts and fees. Widening `list` to serve the
     * export would have leaked all of that to every teacher.
     */
    reg.onRequest('listFull', 1, async (payload, ctx) => {
      const academicYearId = (payload as { academicYearId?: unknown }).academicYearId;
      const where = academicYearId != null && String(academicYearId).trim() ? ` WHERE academic_year_id = $1` : '';
      const params = where ? [String(academicYearId)] : [];
      const students = await ctx.db.query(
        `SELECT ${FULL_COLUMNS} FROM students__student${where} ORDER BY id`,
        params,
      );
      return { students };
    });

    // Full record for ONE student — every column the table holds. The gateway
    // gates this to Admin/Manager; the plugin itself stays policy-free.
    reg.onRequest('get', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query(
        `SELECT ${FULL_COLUMNS} FROM students__student WHERE id = $1`,
        [id],
      );
      if (!rows[0]) throw new Error('student not found');
      return { student: rows[0] };
    });

    /**
     * Patch a student. Only keys in EDITABLE_COLUMNS are honoured — the column
     * name is looked up in that allow-list and never interpolated from caller
     * input, so an unknown or hostile key is dropped rather than reaching SQL.
     * Values are always bound as parameters.
     */
    reg.onRequest('update', 1, async (payload, ctx) => {
      const body = (payload ?? {}) as Record<string, unknown>;
      const id = String(body.id ?? '').trim();
      if (!id) throw new Error('id is required');

      const sets: string[] = [];
      const values: unknown[] = [];
      for (const key of EDITABLE_COLUMNS) {
        if (!(key in body)) continue; // absent = leave untouched (PATCH semantics)
        const raw = body[key];
        // '' clears an optional column; name/email are NOT NULL so they must stay set.
        const value = raw === '' || raw === undefined ? (REQUIRED_COLUMNS.has(key) ? undefined : null) : raw;
        if (value === undefined) continue;
        values.push(value);
        sets.push(`${key} = $${values.length}`);
      }
      if (sets.length === 0) throw new Error('no editable fields supplied');

      // Keep `name` consistent with the parts an admin actually edits, so the
      // list (which renders `name`) never drifts from the detail page.
      const first = body.first_name;
      const last = body.last_name;
      if ((first !== undefined || last !== undefined) && body.name === undefined) {
        const current = await ctx.db.query<{ first_name: string | null; last_name: string | null }>(
          'SELECT first_name, last_name FROM students__student WHERE id = $1',
          [id],
        );
        const f = String((first !== undefined ? first : current[0]?.first_name) ?? '').trim();
        const l = String((last !== undefined ? last : current[0]?.last_name) ?? '').trim();
        const composed = [f, l].filter(Boolean).join(' ');
        if (composed) {
          values.push(composed);
          sets.push(`name = $${values.length}`);
        }
      }

      values.push(id);
      const rows = await ctx.db.query(
        `UPDATE students__student SET ${sets.join(', ')}, updated_at = now()
           WHERE id = $${values.length} RETURNING ${FULL_COLUMNS}`,
        values,
      );
      if (!rows[0]) throw new Error('student not found');
      ctx.logger.info('student updated', { id, fields: sets.length });
      return { student: rows[0] };
    });

    // Create a student FROM an accepted admissions applicant, linking back via
    // applicant_id. Called by the Admissions plugin over the bus (convertToStudent).
    // Emits the same students.student.created event as a normal create.
    reg.onRequest('createFromApplicant', 1, async (payload, ctx) => {
      const name = String((payload as { name?: unknown }).name ?? '').trim();
      const email = String((payload as { email?: unknown }).email ?? '').trim();
      if (!name || !email) throw new Error('name and email are required');
      const programId = payload.programId != null ? String(payload.programId).trim() || null : null;
      const applicantId = payload.applicantId != null ? String(payload.applicantId).trim() || null : null;
      const academicYearId = payload.academicYearId != null ? String(payload.academicYearId).trim() || null : await resolveActiveYearId(ctx);

      const student = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string; name: string; email: string; program_id: string | null; applicant_id: string | null; created_at: string }>(
          'INSERT INTO students__student (name, email, program_id, applicant_id, academic_year_id) VALUES ($1, $2, $3, $4, $5) RETURNING id, name, email, program_id, applicant_id, created_at',
          [name, email, programId, applicantId, academicYearId],
        );
        const created = rows[0];
        t.emit('students.student.created', 1, { id: created.id, name, email });
        return created;
      });
      ctx.logger.info('student created from applicant', { id: student.id, applicantId });
      return { student };
    });

    // Count students linked to a given program (used by the Programs plugin over the bus).
    reg.onRequest('getCountByProgram', 1, async (payload, ctx) => {
      const programId = String((payload as { programId?: unknown }).programId ?? '').trim();
      if (!programId) return { count: 0 };
      const rows = await ctx.db.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM students__student WHERE program_id = $1',
        [programId],
      );
      return { count: rows[0]?.count ?? 0 };
    });

    /**
     * Roster sizes keyed by `class_id`, in ONE query.
     *
     * Exists for the Classes plugin's cohort fallback: when a tenant tracks
     * groups as cohorts rather than classes__class rows, enrollment is not in
     * classes__class_student — it is the students' own `class_id`. Counting that
     * is the students plugin's business, hence an RPC rather than Classes
     * reaching into students__student (which it must never do).
     *
     * Grouped server-side and returned as a map so the caller makes one bus call
     * for any number of classes, not one per class.
     */
    reg.onRequest('getCountsByClass', 1, async (payload, ctx) => {
      const raw = (payload as { classIds?: unknown }).classIds;
      const ids = Array.isArray(raw) ? raw.map((x) => String(x)).filter(Boolean) : null;
      const rows = ids
        ? ids.length
          ? await ctx.db.query<{ class_id: string; count: number }>(
              `SELECT class_id::text AS class_id, count(*)::int AS count
                 FROM students__student WHERE class_id::text = ANY($1::text[]) GROUP BY class_id`,
              [ids],
            )
          : [] // an explicit empty list asks for nothing — don't scan the table
        : await ctx.db.query<{ class_id: string; count: number }>(
            `SELECT class_id::text AS class_id, count(*)::int AS count
               FROM students__student WHERE class_id IS NOT NULL GROUP BY class_id`,
          );
      const counts: Record<string, number> = {};
      for (const r of rows) counts[String(r.class_id)] = r.count;
      return { counts };
    });

    // Delete a student, then announce it. Hard delete, matching every other
    // plugin (teachers, modules, payments…): the row is gone, so lists, counts
    // and detail reads need no deleted_at filter.
    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM students__student WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('student not found');
        t.emit('students.student.deleted', 1, { id: rows[0].id });
        return rows[0].id;
      });
      ctx.logger.info('student deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    // Consume our own event — proof the backbone delivers it.
    reg.onEvent('students.student.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: student.created', { id: payload.id });
    });
  },
};

export default students;
