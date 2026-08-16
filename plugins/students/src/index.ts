import { PluginExecutionContext, PluginModule, PluginRegistration } from '@eduscola/contracts';

/**
 * Students — the first real business plugin.
 *
 *   RPC  create : insert a student into THIS tenant's schema, emit an event, return it
 *   RPC  list   : return this tenant's students
 *   event students.student.created : emitted on create (and self-consumed here to
 *                 prove the event backbone really carries it)
 *
 * It owns only its namespaced tables (students__student, students__student_request)
 * inside each tenant's schema, and depends only on @eduscola/contracts — no core
 * internals, no other plugin. Tenant isolation is automatic: ctx.db runs inside
 * the caller's schema.
 *
 * Beyond the core CRUD this plugin now also owns:
 *   - the full enrolment record (migration 0004 — every column the iTeam import
 *     uses, and the fields the task brief adds: international-student extras)
 *   - student requests (leave / document / change / other) with an admin
 *     response loop — students__student_request
 *   - re-enrolment: enrollStudent copies a student's personal record into a NEW
 *     row for the target academic year, linked back via previous_student_id, so
 *     grades/attendance stay attached to the year they were earned in.
 */

/** Student request types and statuses (see packages/contracts for mirrors). */
export const STUDENT_REQUEST_TYPES = ['leave', 'document', 'change', 'other'] as const;
export const STUDENT_REQUEST_STATUSES = ['pending', 'approved', 'rejected'] as const;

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
  // International-student extras (migration 0006) + re-enrolment link.
  'visa_type', 'visa_expiry::text AS visa_expiry', 'equivalence_assessment', 'language_proficiency',
  'previous_student_id',
  // Lifecycle (migration 0008 — Scolarité).
  'status', 'is_international', 'specialization',
].join(', ');

/** Lifecycle of a students__student row (migration 0008). */
export const STUDENT_STATUSES = ['pre_enrolled', 'registered', 'graduated', 'dropped_out'] as const;

/**
 * Columns an admin may patch. `id`, `created_at`, `applicant_id` and
 * `previous_student_id` are deliberately absent: identity, provenance and the
 * re-enrolment chain are not free-text fields. Anything not listed here is
 * dropped by `update`.
 */
const EDITABLE_COLUMNS = [
  'name', 'email', 'program_id', 'class_id',
  'first_name', 'last_name', 'gender', 'nationality', 'date_of_birth', 'place_of_birth',
  'cin', 'passport', 'photo', 'year',
  'is_definitive', 'is_scholarship', 'is_redoublant', 'has_professional_activity',
  'is_complete', 'is_cancelled',
  'phone1', 'phone2', 'address', 'email_pro',
  'parent_phone', 'parent_email', 'mother_name', 'father_name',
  'arrival_date', 'pre_registration_date',
  'bac_type', 'bac_year', 'bac_mention',
  'total_due', 'total_paid', 'academic_year_id',
  'previous_school', 'previous_program', 'previous_level',
  'visa_type', 'visa_expiry', 'equivalence_assessment', 'language_proficiency',
  'status', 'is_international', 'specialization',
] as const;

/** NOT NULL in the schema — an empty string must not be written as NULL. */
const REQUIRED_COLUMNS = new Set<string>(['name', 'email']);

/**
 * Personal columns a re-enrolment COPIES forward (everything except identity,
 * provenance and money). Enrolment state resets per year; totals re-open.
 */
const REENROLL_COLUMNS = [
  'name', 'email', 'program_id', 'class_id',
  'first_name', 'last_name', 'gender', 'nationality', 'date_of_birth', 'place_of_birth',
  'cin', 'passport', 'photo',
  'phone1', 'phone2', 'address', 'email_pro',
  'parent_phone', 'parent_email', 'mother_name', 'father_name',
  'arrival_date', 'pre_registration_date',
  'bac_type', 'bac_year', 'bac_mention',
  'previous_school', 'previous_program', 'previous_level',
  'visa_type', 'visa_expiry', 'equivalence_assessment', 'language_proficiency',
  'is_international', 'specialization',
] as const;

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

/** Read a camelCase OR snake_case key (create payloads were historically camel). */
function pick(payload: Record<string, unknown>, camel: string, snake: string): unknown {
  return payload[camel] !== undefined ? payload[camel] : payload[snake];
}

/** `program_id` -> `programId`. Lets `update` accept either casing per column, like `create` already does via `pick`. */
function toCamel(snake: string): string {
  return snake.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
}

/** Empty string and null become NULL; dates/numbers pass through as-is. */
function toNullable(v: unknown): unknown {
  return v === '' || v == null ? null : v;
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
      { type: 'students.student.enrolled', version: 1 },
      { type: 'students.request.created', version: 1 },
      { type: 'students.request.updated', version: 1 },
    ],
    subscribes: ['students.student.created.v1'],
    rpc: [
      { operation: 'create', version: 1 },
      { operation: 'preEnroll', version: 1 },
      { operation: 'register', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'get', version: 1 },
      { operation: 'listFull', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'getCountByProgram', version: 1 },
      { operation: 'getCountsByClass', version: 1 },
      { operation: 'createFromApplicant', version: 1 },
      { operation: 'enrollStudent', version: 1 },
      { operation: 'getEnrollments', version: 1 },
      { operation: 'createRequest', version: 1 },
      { operation: 'listRequests', version: 1 },
      { operation: 'updateRequest', version: 1 },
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
      {
        /**
         * International-student extras + the re-enrolment chain. Additive and
         * idempotent (IF NOT EXISTS) so it coexists with Prisma-migrated tenants.
         * `previous_student_id` links an enrollment to the row it was copied from
         * in the prior academic year.
         */
        id: '0006_student_extras',
        up: `
          ALTER TABLE students__student
            ADD COLUMN IF NOT EXISTS visa_type                 TEXT,
            ADD COLUMN IF NOT EXISTS visa_expiry               DATE,
            ADD COLUMN IF NOT EXISTS equivalence_assessment    TEXT,
            ADD COLUMN IF NOT EXISTS language_proficiency      TEXT,
            ADD COLUMN IF NOT EXISTS previous_student_id       TEXT;
          CREATE INDEX IF NOT EXISTS idx_students__student_previous
            ON students__student (previous_student_id);`,
        down: `
          ALTER TABLE students__student
            DROP COLUMN IF EXISTS previous_student_id,
            DROP COLUMN IF EXISTS language_proficiency,
            DROP COLUMN IF EXISTS equivalence_assessment,
            DROP COLUMN IF EXISTS visa_expiry,
            DROP COLUMN IF EXISTS visa_type;`,
      },
      {
        /**
         * Student requests — a per-student channel to ask for leaves, documents,
         * administrative changes or anything else, answered by an Admin/Manager
         * with a free-text response. In-plugin (students) schema, so the student
         * name is resolved by a self-join, not over the bus.
         */
        id: '0007_student_request',
        up: `
          CREATE TABLE IF NOT EXISTS students__student_request (
            id             BIGSERIAL PRIMARY KEY,
            student_id     TEXT NOT NULL,
            type           TEXT NOT NULL,
            status         TEXT NOT NULL DEFAULT 'pending',
            message        TEXT,
            admin_response TEXT,
            created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_students__student_request_student ON students__student_request (student_id);
          CREATE INDEX IF NOT EXISTS idx_students__student_request_status ON students__student_request (status);`,
        down: `DROP TABLE IF EXISTS students__student_request;`,
      },
      {
        /**
         * Scolarité (Phase 29): a lifecycle status so pre-enrollment/registration
         * are real states instead of inferring completeness from is_complete.
         * Every EXISTING row backfills to 'registered' — they already carry a
         * program/class/login, so 'pre_enrolled' would be wrong for them; only
         * NEW rows created via preEnroll start at 'pre_enrolled'. is_international
         * makes "show visa/language/equivalence fields" an explicit flag instead
         * of inferring it from visa_type being non-null (0006). specialization is
         * a plain column on the existing per-year row (same model enrollStudent
         * already uses — NOT a parallel enrollments table), so a mid-year change
         * only affects future reads of this column; grades/attendance reference
         * class_id/course_id at the time they were recorded and never re-derive
         * from it, so past academic history is untouched by construction.
         * approved_by records who actioned a student request (0007 had none).
         */
        id: '0008_student_lifecycle',
        up: `
          ALTER TABLE students__student
            ADD COLUMN IF NOT EXISTS status           TEXT NOT NULL DEFAULT 'registered',
            ADD COLUMN IF NOT EXISTS is_international  BOOLEAN NOT NULL DEFAULT false,
            ADD COLUMN IF NOT EXISTS specialization    TEXT;
          CREATE INDEX IF NOT EXISTS idx_students__student_status ON students__student (status);
          ALTER TABLE students__student_request
            ADD COLUMN IF NOT EXISTS approved_by TEXT;`,
        down: `
          ALTER TABLE students__student_request DROP COLUMN IF EXISTS approved_by;
          ALTER TABLE students__student
            DROP COLUMN IF EXISTS specialization,
            DROP COLUMN IF EXISTS is_international,
            DROP COLUMN IF EXISTS status;`,
      },
      {
        // iteam parity (database-parity-report.md §D/F): iTeam enforces email
        // uniqueness via a PARTIAL unique index (WHERE deleted_at IS NULL) so
        // a soft-deleted student's email can be reused — not a plain UNIQUE
        // constraint, which this table never had at all until now.
        id: '0009_email_active_unique_index',
        up: `
          CREATE UNIQUE INDEX IF NOT EXISTS students__student_email_active_key
            ON students__student (email) WHERE deleted_at IS NULL;`,
        down: `DROP INDEX IF EXISTS students__student_email_active_key;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    // Create a student in the current tenant's schema, then announce it. Accepts
    // the full enrolment record: every optional personal column is bound only
    // when present in the payload.
    reg.onRequest('create', 1, async (payload, ctx) => {
      const body = (payload ?? {}) as Record<string, unknown>;
      const name = String(pick(body, 'name', 'name') ?? '').trim();
      const email = String(pick(body, 'email', 'email') ?? '').trim();
      if (!name || !email) throw new Error('name and email are required');
      const programId = toNullable(String(pick(body, 'programId', 'program_id') ?? '').trim() || null);
      const academicYearId = body.academicYearId != null && String(body.academicYearId).trim()
        ? String(body.academicYearId).trim()
        : await resolveActiveYearId(ctx);

      const columns: string[] = ['name', 'email', 'program_id', 'academic_year_id'];
      const values: unknown[] = [name, email, programId, academicYearId];
      const bind = (col: string, raw: unknown) => {
        const v = toNullable(raw);
        if (v !== null) { columns.push(col); values.push(v); }
      };
      bind('first_name', pick(body, 'firstName', 'first_name'));
      bind('last_name', pick(body, 'lastName', 'last_name'));
      bind('gender', pick(body, 'gender', 'gender'));
      bind('nationality', pick(body, 'nationality', 'nationality'));
      bind('date_of_birth', pick(body, 'dateOfBirth', 'date_of_birth'));
      bind('place_of_birth', pick(body, 'placeOfBirth', 'place_of_birth'));
      bind('cin', pick(body, 'cin', 'cin'));
      bind('passport', pick(body, 'passport', 'passport'));
      bind('photo', pick(body, 'photoUrl', 'photo'));
      bind('phone1', pick(body, 'phone1', 'phone1'));
      bind('phone2', pick(body, 'phone2', 'phone2'));
      bind('address', pick(body, 'address', 'address'));
      bind('email_pro', pick(body, 'emailPro', 'email_pro'));
      bind('parent_phone', pick(body, 'parentPhone', 'parent_phone'));
      bind('parent_email', pick(body, 'parentEmail', 'parent_email'));
      bind('mother_name', pick(body, 'motherName', 'mother_name'));
      bind('father_name', pick(body, 'fatherName', 'father_name'));
      bind('arrival_date', pick(body, 'arrivalDate', 'arrival_date'));
      bind('pre_registration_date', pick(body, 'preRegistrationDate', 'pre_registration_date'));
      bind('bac_type', pick(body, 'bacType', 'bac_type'));
      bind('bac_year', pick(body, 'bacYear', 'bac_year'));
      bind('bac_mention', pick(body, 'bacMention', 'bac_mention'));
      bind('year', pick(body, 'year', 'year'));
      bind('previous_school', pick(body, 'previousSchool', 'previous_school'));
      bind('previous_program', pick(body, 'previousProgram', 'previous_program'));
      bind('previous_level', pick(body, 'previousLevel', 'previous_level'));
      bind('visa_type', pick(body, 'visaType', 'visa_type'));
      bind('visa_expiry', pick(body, 'visaExpiry', 'visa_expiry'));
      bind('equivalence_assessment', pick(body, 'equivalenceAssessment', 'equivalence_assessment'));
      bind('language_proficiency', pick(body, 'languageProficiency', 'language_proficiency'));
      bind('status', pick(body, 'status', 'status'));
      bind('is_international', pick(body, 'isInternational', 'is_international'));
      bind('specialization', pick(body, 'specialization', 'specialization'));

      // Insert + event emit in ONE tenant transaction: if the row commits, the
      // student.created event is written to the outbox in the same commit and
      // delivered at least once (no lost events on a crash after the insert).
      const insertedId = await ctx.tx(async (t) => {
        // Pre-check rather than letting the (email) WHERE deleted_at IS NULL
        // unique index reject the insert — a raw pg constraint-violation
        // message is meaningless to whoever is looking at a bulk-import
        // failure row.
        const dup = await t.query('SELECT 1 FROM students__student WHERE email = $1 AND deleted_at IS NULL', [email]);
        if (dup.length) throw new Error('a student with that email already exists');
        const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');
        const rows = await t.query<{ id: string }>(
          `INSERT INTO students__student (${columns.join(', ')}) VALUES (${placeholders}) RETURNING id`,
          values,
        );
        const created = rows[0];
        t.emit('students.student.created', 1, { id: created.id, name, email });
        return created.id;
      });
      ctx.logger.info('student created', { id: insertedId });
      // Return the FULL record (visa/equivalence/language fields included), the
      // same shape `get`/`update` return — not just the RETURNING subset.
      const row = (await ctx.db.query(`SELECT ${FULL_COLUMNS} FROM students__student WHERE id = $1`, [insertedId]))[0];
      return { student: row };
    });

    /**
     * Public pre-enrollment (Scolarité) — a NARROW, deliberately separate op
     * from `create`: an unauthenticated visitor may only ever set the handful
     * of fields a pre-enrollment form asks for, never program/class/money/status
     * (which `create`'s full field set would otherwise allow). Always lands as
     * status='pre_enrolled' with no program/class/academic-year assignment —
     * those are decided at registration (`register`, below), not here.
     */
    reg.onRequest('preEnroll', 1, async (payload, ctx) => {
      const body = (payload ?? {}) as Record<string, unknown>;
      const firstName = String(pick(body, 'firstName', 'first_name') ?? '').trim();
      const lastName = String(pick(body, 'lastName', 'last_name') ?? '').trim();
      const email = String(pick(body, 'email', 'email') ?? '').trim();
      if (!firstName || !lastName || !email) throw new Error('firstName, lastName and email are required');
      const name = `${firstName} ${lastName}`.trim();

      const columns: string[] = ['name', 'email', 'first_name', 'last_name', 'status'];
      const values: unknown[] = [name, email, firstName, lastName, 'pre_enrolled'];
      const bind = (col: string, raw: unknown) => {
        const v = toNullable(raw);
        if (v !== null) { columns.push(col); values.push(v); }
      };
      bind('date_of_birth', pick(body, 'dateOfBirth', 'date_of_birth'));
      bind('place_of_birth', pick(body, 'placeOfBirth', 'place_of_birth'));
      bind('cin', pick(body, 'cin', 'cin'));
      bind('gender', pick(body, 'gender', 'gender'));
      bind('photo', pick(body, 'photo', 'photo'));
      bind('phone1', pick(body, 'phone', 'phone1'));
      bind('bac_type', pick(body, 'bacType', 'bac_type'));
      bind('bac_year', pick(body, 'bacYear', 'bac_year'));
      bind('previous_school', pick(body, 'previousInstitution', 'previous_school'));

      const insertedId = await ctx.tx(async (t) => {
        const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');
        const rows = await t.query<{ id: string }>(
          `INSERT INTO students__student (${columns.join(', ')}) VALUES (${placeholders}) RETURNING id`,
          values,
        );
        const created = rows[0];
        t.emit('students.student.created', 1, { id: created.id, name, email });
        return created.id;
      });
      ctx.logger.info('student pre-enrolled', { id: insertedId });
      const row = (await ctx.db.query(`SELECT ${FULL_COLUMNS} FROM students__student WHERE id = $1`, [insertedId]))[0];
      return { student: row };
    });

    /**
     * Registration (Scolarité) — converts a pre_enrolled row to registered by
     * assigning the fields a pre-enrollment form can't know yet (program/class/
     * academic year). Credential provisioning + the welcome email are the
     * gateway's job (StudentsController already owns that flow); this op only
     * touches the student row.
     */
    reg.onRequest('register', 1, async (payload, ctx) => {
      const body = (payload ?? {}) as Record<string, unknown>;
      const id = String(pick(body, 'id', 'id') ?? '').trim();
      if (!id) throw new Error('id is required');
      const programId = toNullable(String(pick(body, 'programId', 'program_id') ?? '').trim() || null);
      const classId = toNullable(String(pick(body, 'classId', 'class_id') ?? '').trim() || null);
      const academicYearId = body.academicYearId != null && String(body.academicYearId).trim()
        ? String(body.academicYearId).trim()
        : await resolveActiveYearId(ctx);
      if (!programId) throw new Error('programId is required to register a student');

      const existing = (await ctx.db.query('SELECT id FROM students__student WHERE id = $1', [id]))[0];
      if (!existing) throw new Error('student not found');

      await ctx.tx(async (t) => {
        await t.query(
          `UPDATE students__student SET program_id = $1, class_id = $2, academic_year_id = $3, status = 'registered', updated_at = now() WHERE id = $4`,
          [programId, classId, academicYearId, id],
        );
      });
      ctx.logger.info('student registered', { id });
      const row = (await ctx.db.query(`SELECT ${FULL_COLUMNS} FROM students__student WHERE id = $1`, [id]))[0];
      return { student: row };
    });

    // List this tenant's students (newest first), optionally filtered by
    // program / academic year / class / nationality / free-text search.
    //
    // The list stays deliberately NARROW. It is the one op scoped roles reach
    // (a Teacher gets their class roster through it), so it carries only what a
    // roster table renders — never CIN, passport, address, parent contacts or
    // money. Those live on `get`, which the gateway restricts to Admin/Manager.
    // Status-ish booleans are included so the UI can badge cancelled/repeating
    // rows without a second round-trip.
    reg.onRequest('list', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as Record<string, unknown>;
      const programId = p.programId;
      const academicYearId = p.academicYearId;
      const classId = p.classId;
      const nationality = p.nationality;
      const status = p.status;
      const search = typeof p.search === 'string' ? p.search.trim() : '';
      const cols = 'id, name, email, program_id, created_at, first_name, last_name, class_id, year, academic_year_id, ' +
        'nationality, is_cancelled, is_definitive, is_scholarship, is_redoublant, gender, status, is_international, specialization';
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
      if (classId != null && String(classId).trim()) {
        params.push(String(classId));
        where.push(`class_id = $${params.length}`);
      }
      if (nationality != null && String(nationality).trim()) {
        params.push(String(nationality));
        where.push(`nationality ILIKE $${params.length}`);
      }
      if (status != null && String(status).trim()) {
        params.push(String(status));
        where.push(`status = $${params.length}`);
      }
      if (search) {
        params.push(`%${search}%`);
        where.push(`(name ILIKE $${params.length} OR email ILIKE $${params.length} OR first_name ILIKE $${params.length} OR last_name ILIKE $${params.length})`);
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
        const camel = toCamel(key);
        // Absent in EITHER casing = leave untouched (PATCH semantics). Accepting
        // both matters here specifically: the frontend's StudentDetail type (and
        // every camelCase caller, e.g. the Scolarité profile form / batch
        // assignment) sends camelCase, but this loop used to check ONLY the raw
        // snake_case key — so program_id/class_id/first_name/is_international/
        // visa_type/… were silently dropped on every save (200 OK, no error,
        // just never written) while same-cased keys like name/email/status
        // happened to still work and masked it.
        if (!(key in body) && !(camel in body)) continue;
        const raw = pick(body, camel, key);
        // '' clears an optional column; name/email are NOT NULL so they must stay set.
        const value = raw === '' || raw === undefined ? (REQUIRED_COLUMNS.has(key) ? undefined : null) : raw;
        if (value === undefined) continue;
        values.push(value);
        sets.push(`${key} = $${values.length}`);
      }
      if (sets.length === 0) throw new Error('no editable fields supplied');

      // Keep `name` consistent with the parts an admin actually edits, so the
      // list (which renders `name`) never drifts from the detail page.
      const first = pick(body, 'firstName', 'first_name');
      const last = pick(body, 'lastName', 'last_name');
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
      const body = (payload ?? {}) as Record<string, unknown>;
      const name = String(pick(body, 'name', 'name') ?? '').trim();
      const email = String(pick(body, 'email', 'email') ?? '').trim();
      if (!name || !email) throw new Error('name and email are required');
      const programId = toNullable(String(pick(body, 'programId', 'program_id') ?? '').trim() || null);
      const applicantId = toNullable(String(pick(body, 'applicantId', 'applicant_id') ?? '').trim() || null);
      const academicYearId = body.academicYearId != null && String(body.academicYearId).trim()
        ? String(body.academicYearId).trim()
        : await resolveActiveYearId(ctx);

      const columns: string[] = ['name', 'email', 'program_id', 'applicant_id', 'academic_year_id'];
      const values: unknown[] = [name, email, programId, applicantId, academicYearId];
      const bind = (col: string, raw: unknown) => {
        const v = toNullable(raw);
        if (v !== null) { columns.push(col); values.push(v); }
      };
      bind('first_name', pick(body, 'firstName', 'first_name'));
      bind('last_name', pick(body, 'lastName', 'last_name'));
      bind('gender', pick(body, 'gender', 'gender'));
      bind('nationality', pick(body, 'nationality', 'nationality'));
      bind('date_of_birth', pick(body, 'dateOfBirth', 'date_of_birth'));
      bind('place_of_birth', pick(body, 'placeOfBirth', 'place_of_birth'));
      bind('cin', pick(body, 'cin', 'cin'));
      bind('phone1', pick(body, 'phone1', 'phone1'));
      bind('phone2', pick(body, 'phone2', 'phone2'));
      bind('address', pick(body, 'address', 'address'));

      const student = await ctx.tx(async (t) => {
        const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');
        const rows = await t.query<{ id: string; name: string; email: string; program_id: string | null; applicant_id: string | null; created_at: string }>(
          `INSERT INTO students__student (${columns.join(', ')}) VALUES (${placeholders}) RETURNING id, name, email, program_id, applicant_id, created_at`,
          values,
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

    /**
     * Re-enrol a student for a NEW academic year.
     *
     * Copies the personal record (identity, contact, prior education,
     * international-student fields, program + class) into a fresh row scoped to
     * the target year, linked back via previous_student_id. Year-scoped state
     * resets (definitive/complete/cancelled → false; fees re-open at 0) and
     * `is_redoublant` is set true so the new year's roster marks it as a
     * re-enrolment. Grades, attendance and payments stay attached to the year
     * they were recorded in — nothing is moved or deleted.
     *
     * Refuses when the student already has an enrollment in the target year
     * (either the same row, or a prior re-enrolment), so a double click cannot
     * fork the record.
     */
    reg.onRequest('enrollStudent', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      const academicYearId = String((payload as { academicYearId?: unknown }).academicYearId ?? '').trim();
      const yearLabel = String((payload as { year?: unknown }).year ?? '').trim() || null;
      if (!id) throw new Error('id is required');
      if (!academicYearId) throw new Error('academicYearId is required');

      const src = (await ctx.db.query(`SELECT ${FULL_COLUMNS} FROM students__student WHERE id = $1`, [id]))[0];
      if (!src) throw new Error('student not found');
      if (String(src.academic_year_id ?? '') === academicYearId) {
        throw new Error(`this student is already enrolled in academic year #${academicYearId}`);
      }
      const dup = await ctx.db.query<{ id: string }>(
        `SELECT id FROM students__student
          WHERE academic_year_id = $1 AND (previous_student_id = $2 OR (email = $3 AND previous_student_id IS NOT NULL)) LIMIT 1`,
        [academicYearId, id, src.email],
      );
      if (dup[0]) throw new Error(`this student already has an enrollment in academic year #${academicYearId}`);

      const student = await ctx.tx(async (t) => {
        // `email` is UNIQUE among active (deleted_at IS NULL) rows (migration
        // 0009), but re-enrolment intentionally keeps the PRIOR year's row
        // live too (grades/attendance/payments stay attached to it, and
        // getEnrollments walks both rows via previous_student_id) — so
        // inserting a second active row with the same email always violated
        // the index and 100% of re-enrolments failed. Archive the old row's
        // email first (still unique, still recognisable, never re-collides)
        // so the new row can take over the real address.
        await t.query('UPDATE students__student SET email = $2 WHERE id = $1', [id, `${src.email}+prev-${id}@history.internal`]);
        const cols: string[] = [...REENROLL_COLUMNS, 'year', 'academic_year_id', 'previous_student_id', 'is_redoublant'];
        const vals: unknown[] = [
          src.name, src.email, src.program_id, src.class_id,
          src.first_name, src.last_name, src.gender, src.nationality, src.date_of_birth, src.place_of_birth,
          src.cin, src.passport, src.photo,
          src.phone1, src.phone2, src.address, src.email_pro,
          src.parent_phone, src.parent_email, src.mother_name, src.father_name,
          src.arrival_date, src.pre_registration_date,
          src.bac_type, src.bac_year, src.bac_mention,
          src.previous_school, src.previous_program, src.previous_level,
          src.visa_type, src.visa_expiry, src.equivalence_assessment, src.language_proficiency,
          src.is_international, src.specialization,
          yearLabel, academicYearId, id, true,
        ];
        const placeholders = vals.map((_, i) => `$${i + 1}`).join(', ');
        const rows = await t.query<{ id: string }>(
          `INSERT INTO students__student (${cols.join(', ')}) VALUES (${placeholders}) RETURNING id`,
          vals,
        );
        t.emit('students.student.enrolled', 1, { id: rows[0].id, fromId: id, academicYearId });
        return rows[0].id;
      });
      ctx.logger.info('student re-enrolled', { from: id, to: academicYearId, newId: student });
      const row = (await ctx.db.query(`SELECT ${FULL_COLUMNS} FROM students__student WHERE id = $1`, [student]))[0];
      return { student: row, previous: src, reenrolled: true };
    });

    /**
     * The whole re-enrolment chain for one student row: every enrollment that
     * IS this row, came before it (previous_student_id walk) or came after it
     * (rows whose previous_student_id reaches it). Returned oldest-first so the
     * UI can render "Year 1 → Year 2 → Year 3".
     */
    reg.onRequest('getEnrollments', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query(
        `WITH RECURSIVE older AS (
           SELECT * FROM students__student WHERE id::text = $1
           UNION ALL
           SELECT s.* FROM students__student s
             JOIN older c ON s.previous_student_id::text = c.id::text
         ), newer AS (
           SELECT * FROM students__student WHERE id::text = $1
           UNION ALL
           SELECT s.* FROM students__student s
             JOIN newer c ON s.id::text = c.previous_student_id::text
         )
         SELECT ${FULL_COLUMNS} FROM older
         UNION
         SELECT ${FULL_COLUMNS} FROM newer
         ORDER BY academic_year_id NULLS LAST, id`,
        [id],
      );
      return { enrollments: rows };
    });

    // ------------------------------------------------------- requests --------
    const REQUEST_COLUMNS = `r.id, r.student_id, r.type, r.status, r.message, r.admin_response, r.approved_by,
      r.created_at, r.updated_at, s.name AS student_name, s.email AS student_email`;
    const REQUEST_FROM = `FROM students__student_request r
      LEFT JOIN students__student s ON s.id::text = r.student_id`;

    const resolveRequests = (rows: Array<Record<string, unknown>>) =>
      rows.map((r) => ({
        id: r.id,
        studentId: r.student_id,
        studentName: r.student_name ?? null,
        studentEmail: r.student_email ?? null,
        type: r.type,
        status: r.status,
        message: r.message ?? null,
        adminResponse: r.admin_response ?? null,
        approvedBy: r.approved_by ?? null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

    // A student submits a request (leave / document / change / other). The row
    // is validated against the SAME schema (self-join), so no bus round-trip.
    reg.onRequest('createRequest', 1, async (payload, ctx) => {
      const studentId = String((payload as { studentId?: unknown }).studentId ?? '').trim();
      const type = String((payload as { type?: unknown }).type ?? '').trim();
      const message = String((payload as { message?: unknown }).message ?? '').trim();
      if (!studentId) throw new Error('studentId is required');
      if (!STUDENT_REQUEST_TYPES.includes(type as never)) {
        throw new Error(`type must be one of: ${STUDENT_REQUEST_TYPES.join(', ')}`);
      }
      if (!message) throw new Error('message is required');
      const found = await ctx.db.query('SELECT 1 FROM students__student WHERE id = $1', [studentId]);
      if (!found[0]) throw new Error('student not found');

      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO students__student_request (student_id, type, message) VALUES ($1, $2, $3) RETURNING id`,
          [studentId, type, message],
        );
        t.emit('students.request.created', 1, { id: rows[0].id, studentId, type });
        return rows[0].id;
      });
      ctx.logger.info('student request created', { id, studentId, type });
      const row = (await ctx.db.query(`SELECT ${REQUEST_COLUMNS} ${REQUEST_FROM} WHERE r.id = $1`, [id]))[0];
      return { request: resolveRequests([row])[0] };
    });

    // List requests, filterable by status / student / type (admin queue + the
    // per-student tab both come through here).
    reg.onRequest('listRequests', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as Record<string, unknown>;
      const params: unknown[] = [];
      const conds: string[] = [];
      for (const [col, key] of [['r.status', 'status'], ['r.student_id', 'studentId'], ['r.type', 'type']] as const) {
        const v = p[key];
        if (typeof v === 'string' && v.trim()) {
          params.push(v.trim());
          conds.push(`${col} = $${params.length}`);
        }
      }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const rows = await ctx.db.query<Record<string, unknown>>(
        `SELECT ${REQUEST_COLUMNS} ${REQUEST_FROM} ${where} ORDER BY r.id DESC`,
        params,
      );
      return { requests: resolveRequests(rows) };
    });

    // Admin answers a request: new status (pending|approved|rejected) + response.
    reg.onRequest('updateRequest', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      const status = String((payload as { status?: unknown }).status ?? '').trim();
      const adminResponse = String((payload as { adminResponse?: unknown }).adminResponse ?? '').trim() || null;
      const approvedBy = String((payload as { approvedBy?: unknown }).approvedBy ?? '').trim() || null;
      if (!id) throw new Error('id is required');
      if (status && !STUDENT_REQUEST_STATUSES.includes(status as never)) {
        throw new Error(`status must be one of: ${STUDENT_REQUEST_STATUSES.join(', ')}`);
      }
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE students__student_request
              SET status = COALESCE(NULLIF($2, ''), status),
                  admin_response = CASE WHEN $3::boolean THEN $4 ELSE admin_response END,
                  approved_by = CASE WHEN $5::boolean THEN $6 ELSE approved_by END,
                  updated_at = now()
            WHERE id = $1
          RETURNING id`,
          [id, status || null, adminResponse !== null, adminResponse, approvedBy !== null, approvedBy],
        );
        if (!rows[0]) throw new Error('request not found');
        t.emit('students.request.updated', 1, { id, status: status || null });
      });
      ctx.logger.info('student request updated', { id, status: status || null });
      const row = (await ctx.db.query(`SELECT ${REQUEST_COLUMNS} ${REQUEST_FROM} WHERE r.id = $1`, [id]))[0];
      return { request: resolveRequests([row])[0] };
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
