import {
  MAX_STUDENT_PHOTO_BATCH,
  PluginExecutionContext,
  PluginModule,
  PluginRegistration,
  SetStudentPhotoSchema,
  isStoredStudentPhoto,
  DEMO_MARKERS,
  StatsScopeSchema,
  withStatsTimeout,
  ALL_YEARS,
  ReEnrollPlanItem,
  levelNumber,
  levelKey,
  levelOfLabel,
  missingYearLabels,
  curriculumYears,
  resolveProgression,
  findProgressionCycle,
  SaveLevelProgressionsSchema,
  LevelAliasSchema,
  LevelAliasRemoveSchema,
  type LevelRef,
  type LevelProgressionRow,
  type ProgressionLevel,
  formatFirstName,
  formatFullName,
  formatLastName,
} from '@eduscola/contracts';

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
 *   - student requests (document / change / other) with an admin
 *     response loop — students__student_request
 *   - re-enrolment: enrollStudent copies a student's personal record into a NEW
 *     row for the target academic year, linked back via previous_student_id, so
 *     grades/attendance stay attached to the year they were earned in.
 */

/** Student request types and statuses (see packages/contracts for mirrors). */
export const STUDENT_REQUEST_TYPES = ['document', 'change', 'other'] as const;
export const STUDENT_REQUEST_STATUSES = ['pending', 'approved', 'rejected'] as const;

/**
 * What a re-enrolment (and the new-year copy) appends to the PREVIOUS year's row, so that the new
 * row can take the address while the old one stays live. It is bookkeeping, never an address: no
 * answer of this plugin may show it (feedback #746).
 */
const ARCHIVED_EMAIL = /(\+prev-\d+@history\.internal)+$/;
const realEmail = (value: string) => value.replace(ARCHIVED_EMAIL, '');

/** Restores the real address on every row of an answer: `{ student }`, `{ students }`, `{ requests }`… */
function withRealEmails<T extends Record<string, unknown>>(answer: T): T {
  for (const value of Object.values(answer)) {
    for (const row of (Array.isArray(value) ? value : [value]) as Array<Record<string, unknown> | null>) {
      if (!row || typeof row !== 'object') continue;
      for (const key of ['email', 'studentEmail']) {
        const email = row[key];
        if (typeof email === 'string') row[key] = realEmail(email);
      }
    }
  }
  return answer;
}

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
  'previous_school', 'previous_program', 'previous_level', 'previous_diploma', 'previous_diploma_year',
  // International-student extras (migration 0006) + re-enrolment link.
  'visa_type', 'visa_expiry::text AS visa_expiry', 'equivalence_assessment', 'language_proficiency',
  'previous_student_id', 'person_id',
  // Lifecycle (migration 0008 — Scolarité).
  'status', 'is_international', 'specialization',
].join(', ');

/**
 * SQL truth-test for "this student has a photo we can actually render".
 *
 * Not `photo IS NOT NULL`: the iTeam import left 21 rows holding legacy
 * `/uploads/photos/...` filesystem paths, which would render as a broken image.
 * Mirrors `isStoredStudentPhoto` in the contract.
 */
const HAS_PHOTO_SQL = `(s.photo LIKE 'data:image/%') AS has_photo`;

// Lists follow the school's name order setting (feedback #573; tenants.student_name_order, default surname first).
// `name` covers rows with no split columns. Both branches are fixed strings — never a caller's value.
const nameOrderSql = (order: unknown) =>
  order === 'first'
    ? `lower(COALESCE(NULLIF(s.first_name, ''), s.name)), lower(COALESCE(s.last_name, '')), s.id`
    : `lower(COALESCE(NULLIF(s.last_name, ''), s.name)), lower(COALESCE(s.first_name, '')), s.id`;

/**
 * The export projection: every column EXCEPT the photo bytes, which are
 * replaced by a boolean.
 *
 * `listFull` returns every row in the tenant — 2 032 of them in
 * iteam_university — so carrying a ~40 KB data URI per row would turn a
 * spreadsheet export into an 80 MB response, and a base64 blob is not
 * something a spreadsheet cell can use anyway. The bytes are reachable one
 * student at a time through `getPhoto`, or in bounded batches through
 * `listPhotos`.
 */
const EXPORT_COLUMNS = FULL_COLUMNS.split(', ')
  .filter((c) => c !== 'photo')
  .join(', ');

/** Lifecycle of a students__student row (migration 0008). */
export const STUDENT_STATUSES = ['pre_enrolled', 'registered', 'graduated', 'dropped_out'] as const;

/**
 * Columns an admin may patch. `id`, `created_at`, `applicant_id` and
 * `previous_student_id` are deliberately absent: identity, provenance and the
 * re-enrolment chain are not free-text fields. Anything not listed here is
 * dropped by `update`.
 *
 * `photo`/`photo_thumb` are absent for a different reason: they are now
 * rendered as an `<img src>` across the app, so they have to arrive through
 * `setPhoto`, which validates the format, the byte budget and the real pixel
 * dimensions. A generic PATCH would let any well-formed string reach that
 * attribute.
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
  'previous_school', 'previous_program', 'previous_level', 'previous_diploma', 'previous_diploma_year',
  'visa_type', 'visa_expiry', 'equivalence_assessment', 'language_proficiency',
  'status', 'is_international', 'specialization',
] as const;

/** NOT NULL in the schema — an empty string must not be written as NULL. */
const REQUIRED_COLUMNS = new Set<string>(['name', 'email']);

/**
 * Personal columns a re-enrolment COPIES forward (everything except identity,
 * provenance and money). Enrolment state resets per year; totals re-open.
 */
// --- level progression (contracts/reenrollment.ts) ------------------------------------------------

type Queryable = { query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]> };

/** The school's levels with the class labels attached to each, oldest first. */
async function readLevels(db: Queryable): Promise<ProgressionLevel[]> {
  const rows = await db.query<{ id: string; program_id: string; next_level_id: string | null; end_of_curriculum: boolean }>(
    'SELECT id::text AS id, program_id, next_level_id::text AS next_level_id, end_of_curriculum FROM students__level ORDER BY id',
  );
  const aliases = await db.query<{ level_id: string; label: string }>('SELECT level_id::text AS level_id, label FROM students__level_alias ORDER BY id');
  const levels = rows.map((r) => ({ id: r.id, programId: r.program_id, nextLevelId: r.next_level_id, end: r.end_of_curriculum, labels: [] as string[] }));
  const byId = new Map(levels.map((l) => [l.id, l]));
  for (const a of aliases) byId.get(a.level_id)?.labels.push(a.label);
  return levels;
}

/** Level labels in use per programme: on classes (any year), and on class-less students whose own `year` is a bare level. */
async function readClassLabels(ctx: PluginExecutionContext): Promise<Map<string, string[]>> {
  const res = await ctx.request('classes', 'listLevelLabels', 1, {});
  const fromClasses = res.ok ? ((res.payload as { labels?: Array<{ programId: string; level: string }> })?.labels ?? []) : [];
  const own = await ctx.db.allYears().query<{ programId: string; level: string }>(
    `SELECT DISTINCT program_id AS "programId", btrim(year) AS level FROM students__student
      WHERE deleted_at IS NULL AND coalesce(class_id::text, '') = '' AND program_id IS NOT NULL
        AND btrim(coalesce(year, '')) ~ '^[^0-9]*[0-9]{1,2}[^0-9]*$'`,
  );
  const out = new Map<string, string[]>();
  for (const r of [...fromClasses, ...own.filter((o) => levelNumber(o.level) != null)]) {
    const programId = String(r.programId ?? '').trim();
    const label = String(r.level ?? '').trim();
    if (!programId || !label) continue;
    const list = out.get(programId) ?? [];
    if (!list.some((x) => levelKey(x) === levelKey(label))) list.push(label);
    out.set(programId, list);
  }
  return out;
}

/** Programmes that exist and are not deleted. */
async function readPrograms(ctx: PluginExecutionContext): Promise<Map<string, { name: string | null; cycle: string | null; years: number }>> {
  const res = await ctx.request('programs', 'list', 1, {});
  if (!res.ok) throw new Error('the programmes could not be read');
  const list = (res.payload as { programs?: Array<{ id: unknown; name?: string | null; level?: string | null; durationYears?: number | null }> })?.programs ?? [];
  return new Map(list.map((p) => [String(p.id), { name: p.name ?? null, cycle: p.level ?? null, years: Number(p.durationYears) || 0 }]));
}

/** Serialises writers of the level tables for the transaction. */
const LOCK_LEVELS = 'LOCK TABLE students__level IN SHARE ROW EXCLUSIVE MODE';

const REENROLL_COLUMNS = [
  'name', 'email', 'program_id', 'class_id',
  'first_name', 'last_name', 'gender', 'nationality', 'date_of_birth', 'place_of_birth',
  // Both photo sizes follow the person across a re-enrolment — it is the same
  // human in the same school, and re-uploading a face every September is busywork.
  'cin', 'passport', 'photo', 'photo_thumb',
  'phone1', 'phone2', 'address', 'email_pro',
  'parent_phone', 'parent_email', 'mother_name', 'father_name',
  'arrival_date', 'pre_registration_date',
  'bac_type', 'bac_year', 'bac_mention',
  'previous_school', 'previous_program', 'previous_level', 'previous_diploma', 'previous_diploma_year',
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

/**
 * The handle a student READ runs on. A caller that names a year (payload) or is browsing one
 * (the SPA's X-Academic-Year) gets that year's schema. A caller that says nothing at all - an
 * import script de-duplicating against the roster - keeps what it always had: every year.
 */
function readDb(ctx: PluginExecutionContext, payloadYear: unknown): PluginExecutionContext['db'] {
  const named = payloadYear != null && String(payloadYear).trim() !== '';
  return named || ctx.academicYearId ? ctx.db : ctx.db.allYears();
}

/*
 * ---- Reading per-year academic state from students__enrollment ------------
 *
 * students__enrollment is the source of truth for what a person is doing in a
 * given academic year; students__student's equivalent columns are the legacy
 * copy that dual-write keeps in step. Reads therefore prefer the enrolment and
 * fall back to the student row.
 *
 * The join is on (person_id, academic_year_id), NOT student_id, and that is
 * load-bearing. Where a school holds TWO student rows for one person in one
 * year — 59 such people in iteam_university — the dedup in 0014 left a single
 * enrolment, whose student_id names only one of the two rows. Joining on
 * student_id would return nothing for the other row; joining on person_id
 * returns the shared enrolment for both, which is the point of the identity
 * layer.
 *
 * The fallback is NOT an edge case. A student with no academic year gets no
 * enrolment (0011 skips them — there is no year to key one on), and in the
 * `showcase` tenant that is ALL 120 students. Without COALESCE, reading via the
 * enrolment would blank that tenant entirely.
 *
 * Both tables belong to this plugin, so this is a plain LEFT JOIN — no bus hop,
 * and no second query per row.
 */
const ENROLLMENT_JOIN =
  `LEFT JOIN students__enrollment e
          ON e.person_id = s.person_id
         AND e.academic_year_id = s.academic_year_id
         AND e.deleted_at IS NULL`;

/** student column -> the enrolment column that overrides it. */
const ENROLLMENT_OVERRIDES: Record<string, string> = {
  program_id: 'program_id',
  class_id: 'cohort_id',
  year: 'level_year',
  status: 'status',
  is_definitive: 'is_definitive',
  is_scholarship: 'is_scholarship',
  is_redoublant: 'is_redoublant',
  is_cancelled: 'is_cancelled',
  is_complete: 'is_complete',
  has_professional_activity: 'has_professional_activity',
};

/**
 * Qualify a bare column list against `s`, swapping in COALESCE(e.…, s.…) for the
 * fields the enrolment owns. Keeps every output NAME identical — this is a
 * data-source swap, not a contract change — and preserves the `::text` casts the
 * date columns need.
 *
 * `academic_year_id` is deliberately NOT overridden: it is part of the join
 * predicate, so the two are equal by construction wherever a row matched.
 */
function withEnrollment(columns: string): string {
  return columns
    .split(',')
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((col) => {
      // "date_of_birth::text AS date_of_birth" -> name is the bit before :: or space
      const name = col.split('::')[0].split(/\s+/)[0];
      const override = ENROLLMENT_OVERRIDES[name];
      if (!override) return `s.${col}`;
      return `COALESCE(e.${override}, s.${name}) AS ${name}`;
    })
    .join(', ');
}

/** Columns of students__enrollment, ids rendered as text like every other id here. */
const ENROLLMENT_COLUMNS =
  'id::text AS id, student_id::text AS student_id, person_id::text AS person_id, academic_year_id, program_id, cohort_id, status, level_year, ' +
  'is_definitive, is_scholarship, is_redoublant, is_cancelled, is_complete, has_professional_activity, ' +
  'pre_registration_date, previous_enrollment_id::text AS previous_enrollment_id, source, created_at, updated_at';

/**
 * The per-year enrolment columns, derived from a student row. Shared verbatim by
 * the dual-write below and the 0011 backfill, so the two can never disagree
 * about what an enrolment is.
 *
 * `cohort_id` reads `students__student.class_id`: on tenants like
 * iteam_university that value points at `classes__cohort`, because
 * `classes__class` is empty and the classes plugin falls back to cohorts.
 */
const ENROLLMENT_FROM_STUDENT =
  's.id, s.person_id, s.academic_year_id, s.program_id, s.class_id, s.status, s.year, ' +
  's.is_definitive, s.is_scholarship, s.is_redoublant, s.is_cancelled, s.is_complete, ' +
  's.has_professional_activity, s.pre_registration_date';

const ENROLLMENT_TARGET =
  'student_id, person_id, academic_year_id, program_id, cohort_id, status, level_year, ' +
  'is_definitive, is_scholarship, is_redoublant, is_cancelled, is_complete, ' +
  'has_professional_activity, pre_registration_date';

/**
 * On re-write, the per-year state follows the student row; identity never moves.
 *
 * Conflicts on (person_id, academic_year_id) — the SAME key as the uniqueness
 * rule added in 0015, which it must. Where a person has two duplicate student
 * rows in one year (118 such rows in iteam_university), the merge in 0014 left
 * exactly one live enrolment; editing EITHER row must update that row rather
 * than insert a second one and violate the index. `student_id` therefore records
 * whichever row last wrote the enrolment.
 */
const ENROLLMENT_ON_CONFLICT = `
  ON CONFLICT (person_id, academic_year_id) WHERE deleted_at IS NULL DO UPDATE SET
    student_id                = EXCLUDED.student_id,
    program_id                = EXCLUDED.program_id,
    cohort_id                 = EXCLUDED.cohort_id,
    status                    = EXCLUDED.status,
    level_year                = EXCLUDED.level_year,
    is_definitive             = EXCLUDED.is_definitive,
    is_scholarship            = EXCLUDED.is_scholarship,
    is_redoublant             = EXCLUDED.is_redoublant,
    is_cancelled              = EXCLUDED.is_cancelled,
    is_complete               = EXCLUDED.is_complete,
    has_professional_activity = EXCLUDED.has_professional_activity,
    pre_registration_date     = EXCLUDED.pre_registration_date,
    updated_at                = now()`;

/**
 * Give a freshly-created student row an identity, in the caller's transaction.
 *
 * A CIN matches them to the person who already carries it — that is what makes a
 * returning student the SAME person rather than a new one. No CIN means nothing
 * to match on, so they get their own identity; two people who both lack a CIN are
 * never assumed to be the same.
 *
 * Matching is deliberately narrow. It does NOT fall back to name or email: names
 * repeat, and this tenant's students get a fresh address every year (0 emails are
 * shared across years), so either would merge unrelated people. The historical
 * ambiguity this cannot resolve is reported, not guessed — see
 * docs/db-audit/IDENTITY_RESOLUTION.md.
 */
async function resolvePersonForStudent(
  t: { query<T>(sql: string, params?: unknown[]): Promise<T[]> },
  studentId: string,
): Promise<void> {
  // Existing identity with the same national id.
  await t.query(
    `UPDATE students__student s SET person_id = p.id
       FROM students__person p
      WHERE s.id = $1 AND s.person_id IS NULL
        AND s.cin IS NOT NULL AND s.cin <> ''
        AND p.cin = s.cin AND p.deleted_at IS NULL`,
    [studentId],
  );
  // Otherwise a new identity, carrying the CIN when there is one.
  await t.query(
    `WITH created AS (
       INSERT INTO students__person (cin, name, email, first_student_id, match_method)
       SELECT NULLIF(btrim(coalesce(s.cin, '')), ''), s.name, s.email, s.id,
              CASE WHEN coalesce(btrim(s.cin), '') <> '' THEN 'cin' ELSE 'singleton' END
         FROM students__student s
        WHERE s.id = $1 AND s.person_id IS NULL
       RETURNING id, first_student_id
     )
     UPDATE students__student s SET person_id = c.id
       FROM created c WHERE s.id = c.first_student_id`,
    [studentId],
  );
}

/**
 * resolvePersonForStudent, plus the identity on any enrolment row that was written without one.
 * A row carried forward by `enrollStudent` used to be inserted with no person_id; the enrolment
 * upsert is keyed on (person_id, year), so editing that row then tried a second insert and hit
 * students__enrollment_student_year_active_key. Running this before the mirror makes such a row
 * heal itself on its next edit. A no-op for a row that already has its identity.
 */
async function linkPersonForStudent(
  t: { query<T>(sql: string, params?: unknown[]): Promise<T[]> },
  studentId: string,
): Promise<void> {
  await resolvePersonForStudent(t, studentId);
  await t.query(
    `UPDATE students__enrollment e SET person_id = s.person_id, updated_at = now()
       FROM students__student s
      WHERE s.id = $1 AND e.student_id = s.id AND e.person_id IS NULL
        AND s.person_id IS NOT NULL AND e.deleted_at IS NULL`,
    [studentId],
  );
}

/**
 * DUAL-WRITE: mirror one student's per-year state into students__enrollment.
 *
 * Runs INSIDE the caller's transaction, so the student row and its enrolment
 * commit together or not at all — there is no window in which the two disagree,
 * and therefore no reconciliation job and no feature flag to fail half-open.
 *
 * A student with no academic_year_id is skipped by the WHERE, not by an `if`:
 * there is no year to key an enrolment on. One such student exists in
 * iteam_university today.
 *
 * NOTE: this keys on the student ROW. Where a returning student is entered as a
 * NEW row each year (516 people in iteam_university are), each row gets its own
 * enrolment and the table mirrors students__student one-for-one. Making it a
 * genuine per-person history needs identity resolution first — see
 * docs/db-audit/ENROLLMENT_AUTHORITY.md.
 */
async function syncEnrollmentFromStudent(
  t: { query<T>(sql: string, params?: unknown[]): Promise<T[]> },
  studentId: string,
  source = 'sync',
): Promise<void> {
  await t.query(
    `INSERT INTO students__enrollment (${ENROLLMENT_TARGET}, source)
     SELECT ${ENROLLMENT_FROM_STUDENT}, $2
       FROM students__student s
      WHERE s.id = $1 AND s.academic_year_id IS NOT NULL AND s.deleted_at IS NULL
     ${ENROLLMENT_ON_CONFLICT}`,
    [studentId, source],
  );
}

/**
 * Mirror this student's class onto the class roster (`classes__class_student`).
 *
 * Membership has ONE write path and it lives in the classes plugin, which owns
 * the roster table, its capacity rule and the class/cohort distinction (see
 * `applyMembership` there). Everything in THIS plugin that sets `class_id` —
 * update, register, re-enrolment, creation — therefore reports the change to
 * it rather than deciding anything itself.
 *
 * `mirror: false` marks this as the inbound hop of a two-way sync: the classes
 * plugin will write the roster and will NOT call back here, so a write is
 * always exactly two hops and can never loop.
 *
 * Best-effort on purpose: the classes plugin may be disabled for a tenant, and
 * a student's record must stay editable when it is. A failure is logged and
 * caught by `scripts/class-membership-report.mjs`, not thrown at the user.
 */
async function syncClassMembership(ctx: PluginExecutionContext, studentId: string, classId: unknown): Promise<void> {
  const value = classId == null || String(classId).trim() === '' ? null : String(classId).trim();
  const res = await ctx.request('classes', 'setStudentClass', 1, { studentId, classId: value, mirror: false });
  if (!res.ok) {
    ctx.logger.warn('class membership: roster mirror failed', {
      studentId, classId: value, reason: res.error?.message ?? 'unknown',
    });
  }
}

/** Read a camelCase OR snake_case key (create payloads were historically camel). */
function pick(payload: Record<string, unknown>, camel: string, snake: string): unknown {
  return payload[camel] !== undefined ? payload[camel] : payload[snake];
}

/**
 * Turns a Postgres unique-violation on a student into a sentence a registrar can
 * act on. The raw text ("duplicate key value violates unique constraint
 * \"students__student_email_active_key\"", localised by the server) names an
 * index, which tells a non-technical user nothing. Anything else passes through.
 * The gateway maps "existe déjà" / "already exists" to a 409. Written in French because the schools using this are French-speaking and a runtime translation of an error banner is not guaranteed.
 */
const STUDENT_EMAIL_TAKEN = 'Un étudiant avec cette adresse e-mail existe déjà. Utilisez une autre adresse, ou ouvrez la fiche de l\'étudiant existant.';

function friendlyDbError(e: unknown): unknown {
  const msg = e instanceof Error ? e.message : String(e);
  if (msg.includes('students__student_email_active_key')) {
    return new Error(STUDENT_EMAIL_TAKEN);
  }
  return e;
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
      { type: 'students.student.class-changed', version: 1 },
    ],
    subscribes: ['students.student.created.v1'],
    rpc: [
      { operation: 'create', version: 1 },
      { operation: 'preEnroll', version: 1 },
      { operation: 'register', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'findByEmail', version: 1 },
      { operation: 'yearsByEmail', version: 1 },
      { operation: 'get', version: 1 },
      { operation: 'listFull', version: 1 },
      { operation: 'getPhoto', version: 1 },
      { operation: 'listPhotos', version: 1 },
      { operation: 'setPhoto', version: 1 },
      { operation: 'deletePhoto', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'getCountByProgram', version: 1 },
      { operation: 'getCountsByClass', version: 1 },
      { operation: 'getBasics', version: 1 },
      { operation: 'statsEnrollment', version: 1 },
      { operation: 'statsMeta', version: 1 },
      { operation: 'createFromApplicant', version: 1 },
      { operation: 'enrollStudent', version: 1 },
      { operation: 'planReEnroll', version: 1 },
      { operation: 'listLevelProgressions', version: 1 },
      { operation: 'saveLevelProgressions', version: 1 },
      { operation: 'setLevelAlias', version: 1 },
      { operation: 'removeLevelAlias', version: 1 },
      { operation: 'listEnrollments', version: 1 },
      { operation: 'getEnrollment', version: 1 },
      { operation: 'createEnrollment', version: 1 },
      { operation: 'updateEnrollment', version: 1 },
      { operation: 'deleteEnrollment', version: 1 },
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
      {
        /**
         * One row per student per academic year — the per-year ENROLMENT state,
         * separated from the student's identity.
         *
         * `students__student` currently mixes both: name/email/CIN (identity,
         * true for life) sit beside program_id/class_id/year/status (true only
         * for one year). Re-enrolment today copies the whole row and links the
         * copy back via `previous_student_id`, so a person who studies for three
         * years is three student rows. This table is the foundation for holding
         * that history explicitly instead.
         *
         * ADDITIVE AND EMPTY. Nothing reads it yet, nothing writes it, and no
         * column is removed from students__student — every existing query is
         * untouched. Backfill is deliberately a separate step.
         *
         * student_id is a REAL foreign key: students__enrollment is owned by the
         * same plugin, so the reference is intra-plugin and legal. academic_year_id,
         * program_id and cohort_id stay plain TEXT with no FK — they belong to the
         * scheduling, programs and classes plugins, which may not be installed.
         *
         * cohort_id mirrors students__student.class_id, which on tenants like
         * iteam_university points at classes__cohort (classes__class is empty and
         * the classes plugin falls back to cohorts). The name records what the
         * value actually is.
         *
         * The uniqueness rule is a PARTIAL index (WHERE deleted_at IS NULL), like
         * 0009 above, so a soft-deleted enrolment does not block re-enrolling the
         * same student into the same year. Partial indexes cannot be expressed in
         * the Prisma template — they live here and in migration.sql only.
         */
        id: '0010_student_enrollment',
        up: `
          CREATE TABLE IF NOT EXISTS students__enrollment (
            id                        BIGSERIAL PRIMARY KEY,
            student_id                BIGINT NOT NULL
                                        REFERENCES students__student(id) ON DELETE CASCADE,
            academic_year_id          TEXT,
            program_id                TEXT,
            cohort_id                 TEXT,
            status                    TEXT NOT NULL DEFAULT 'registered',
            level_year                TEXT,
            is_definitive             BOOLEAN,
            is_scholarship            BOOLEAN,
            is_redoublant             BOOLEAN,
            is_cancelled              BOOLEAN,
            is_complete               BOOLEAN,
            has_professional_activity BOOLEAN,
            pre_registration_date     DATE,
            previous_enrollment_id    BIGINT
                                        REFERENCES students__enrollment(id) ON DELETE SET NULL,
            source                    TEXT NOT NULL DEFAULT 'app',
            created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
            deleted_at                TIMESTAMPTZ
          );
          CREATE UNIQUE INDEX IF NOT EXISTS students__enrollment_student_year_active_key
            ON students__enrollment (student_id, academic_year_id) WHERE deleted_at IS NULL;
          CREATE INDEX IF NOT EXISTS idx_students__enrollment_student
            ON students__enrollment (student_id);
          CREATE INDEX IF NOT EXISTS idx_students__enrollment_academic_year
            ON students__enrollment (academic_year_id);
          CREATE INDEX IF NOT EXISTS idx_students__enrollment_cohort
            ON students__enrollment (cohort_id);
          CREATE INDEX IF NOT EXISTS idx_students__enrollment_program
            ON students__enrollment (program_id);
          CREATE INDEX IF NOT EXISTS idx_students__enrollment_status
            ON students__enrollment (status);`,
        down: `DROP TABLE IF EXISTS students__enrollment;`,
      },
      {
        /**
         * Backfill students__enrollment from the current student rows.
         *
         * Uses the SAME projection as the dual-write above
         * (`syncEnrollmentFromStudent`), so a backfilled row and a live-written
         * row are identical by construction. Idempotent: re-running updates in
         * place via the partial-index arbiter rather than duplicating, so this
         * replays safely on an already-migrated tenant.
         *
         * Rows are stamped `source = 'backfill_2026_09'`, which is what makes
         * the whole backfill reversible — `DELETE … WHERE source = …` removes
         * exactly what this added and nothing a user has since created. That is
         * also why `down` is safe to run.
         *
         * Students with no academic_year_id are skipped: there is no year to key
         * an enrolment on. One such student exists in iteam_university.
         *
         * IMPORTANT — what this does NOT do: it creates one enrolment per
         * student ROW, not per PERSON. Where a returning student was entered as
         * a new row each year (516 people in iteam_university, only 1 of them
         * linked by previous_student_id), this mirrors students__student
         * one-for-one rather than producing a per-person history. Resolving that
         * needs identity de-duplication first — see
         * docs/db-audit/ENROLLMENT_AUTHORITY.md.
         */
        id: '0011_backfill_student_enrollments',
        up: `
          INSERT INTO students__enrollment (
            student_id, academic_year_id, program_id, cohort_id, status, level_year,
            is_definitive, is_scholarship, is_redoublant, is_cancelled, is_complete,
            has_professional_activity, pre_registration_date, source, created_at
          )
          SELECT s.id, s.academic_year_id, s.program_id, s.class_id, s.status, s.year,
                 s.is_definitive, s.is_scholarship, s.is_redoublant, s.is_cancelled, s.is_complete,
                 s.has_professional_activity, s.pre_registration_date,
                 'backfill_2026_09', COALESCE(s.created_at, now())
            FROM students__student s
           WHERE s.deleted_at IS NULL AND s.academic_year_id IS NOT NULL
          ON CONFLICT (student_id, academic_year_id) WHERE deleted_at IS NULL DO NOTHING;`,
        down: `DELETE FROM students__enrollment WHERE source = 'backfill_2026_09';`,
      },
      {
        /**
         * PERSON — the identity a student row belongs to.
         *
         * `students__student` is one row per student PER YEAR: a returning
         * student is entered again, so 2,035 live rows in iteam_university are
         * about ~1,460 people, and only 1 row carries `previous_student_id`.
         * Without a stable identity, `students__enrollment` (0010/0011) can only
         * mirror the student table — it cannot express "this person's third year".
         * This table is what makes a per-person history possible.
         *
         * Named `students__person`, not `people`: every tenant table in this
         * platform is `<plugin>__<table>`, and this one is owned by the students
         * plugin. A bare `people` would sit outside the namespace the runtime
         * provisioner and the boundaries model are built on.
         *
         * ADDITIVE. `person_id` is NULLABLE on both tables and read by nothing:
         * every existing query is untouched, and the whole thing is reversible by
         * `down`.
         *
         * `cin` uniqueness is a PARTIAL index (WHERE deleted_at IS NULL AND cin
         * IS NOT NULL), not a UNIQUE constraint — Postgres has no partial UNIQUE
         * constraint, and a plain one would both reject the many NULL-CIN people
         * and block reusing a CIN after a soft delete.
         *
         * The FK from students__student is ON DELETE RESTRICT so a person cannot
         * be removed while rows still point at them; the enrolment FK CASCADEs,
         * matching how enrolments already follow their student.
         */
        id: '0012_student_person',
        up: `
          CREATE TABLE IF NOT EXISTS students__person (
            id                      BIGSERIAL PRIMARY KEY,
            cin                     TEXT,
            name                    TEXT,
            email                   TEXT,
            first_student_id        BIGINT,
            /* how this identity was decided — 'cin' merged rows sharing a
               national id; 'singleton' is one person per student row, used when
               there is no CIN or when the CIN is ambiguous (see 0013). */
            match_method            TEXT NOT NULL DEFAULT 'singleton',
            needs_review            BOOLEAN NOT NULL DEFAULT false,
            created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
            deleted_at              TIMESTAMPTZ
          );
          CREATE UNIQUE INDEX IF NOT EXISTS students__person_cin_active_key
            ON students__person (cin) WHERE deleted_at IS NULL AND cin IS NOT NULL;
          CREATE INDEX IF NOT EXISTS idx_students__person_email ON students__person (email);
          CREATE INDEX IF NOT EXISTS idx_students__person_first_student ON students__person (first_student_id);

          ALTER TABLE students__student
            ADD COLUMN IF NOT EXISTS person_id BIGINT
              REFERENCES students__person(id) ON DELETE RESTRICT;
          CREATE INDEX IF NOT EXISTS idx_students__student_person ON students__student (person_id);

          ALTER TABLE students__enrollment
            ADD COLUMN IF NOT EXISTS person_id BIGINT
              REFERENCES students__person(id) ON DELETE CASCADE;
          CREATE INDEX IF NOT EXISTS idx_students__enrollment_person ON students__enrollment (person_id);`,
        down: `
          ALTER TABLE students__enrollment DROP COLUMN IF EXISTS person_id;
          ALTER TABLE students__student DROP COLUMN IF EXISTS person_id;
          DROP TABLE IF EXISTS students__person;`,
      },
      {
        /**
         * Backfill identities, CONSERVATIVELY.
         *
         * Rows sharing a national id are the same person — but only where the
         * evidence is unambiguous. Two cases are deliberately NOT merged:
         *
         *  - A CIN carried by rows with DIFFERENT names (4 in iteam_university).
         *    That is either a mistyped id or two people, and merging them would
         *    fuse two students' records — grades, payments and documents all key
         *    on student_id and would end up under one identity. Each such row
         *    gets its own person, flagged `needs_review`.
         *  - Rows with no CIN (103). Nothing to match on; one person each.
         *
         * Everything is reversible: `down` clears the links and the rows.
         *
         * NOTE what this does NOT do: it does not add a
         * UNIQUE(person_id, academic_year_id) index on students__enrollment.
         * 59 enrolments would collide, because 59 people appear TWICE in the same
         * academic year — genuine duplicate records (identical names), which is a
         * data-quality problem for the school to resolve, not something a
         * migration should silently discard. See docs/db-audit/IDENTITY_RESOLUTION.md.
         */
        id: '0013_backfill_student_person',
        up: `
          -- 1. One person per unambiguous CIN (single distinct name across its rows).
          INSERT INTO students__person (cin, name, email, first_student_id, match_method)
          SELECT s.cin,
                 MIN(s.name), MIN(s.email), MIN(s.id), 'cin'
            FROM students__student s
           WHERE s.deleted_at IS NULL AND s.cin IS NOT NULL AND s.cin <> ''
           GROUP BY s.cin
          HAVING count(DISTINCT lower(btrim(coalesce(s.name, '')))) = 1
          ON CONFLICT (cin) WHERE deleted_at IS NULL AND cin IS NOT NULL DO NOTHING;

          -- 2. Link those rows to their person.
          UPDATE students__student s SET person_id = p.id
            FROM students__person p
           WHERE p.cin = s.cin AND p.match_method = 'cin'
             AND s.deleted_at IS NULL AND s.person_id IS NULL;

          -- 3. Everything still unlinked gets its own identity: no CIN, or a CIN
          --    whose rows disagree on the name (flagged for a human).
          INSERT INTO students__person (cin, name, email, first_student_id, match_method, needs_review)
          SELECT NULL, s.name, s.email, s.id, 'singleton',
                 (s.cin IS NOT NULL AND s.cin <> '')
            FROM students__student s
           WHERE s.deleted_at IS NULL AND s.person_id IS NULL;

          UPDATE students__student s SET person_id = p.id
            FROM students__person p
           WHERE p.first_student_id = s.id AND p.match_method = 'singleton'
             AND s.deleted_at IS NULL AND s.person_id IS NULL;

          -- 4. Collapse any enrolments that would land on the same (person, year)
          --    before carrying identity across. Required for replay-safety: this
          --    schema may already carry the person-year unique index from 0015,
          --    in which case the assignment below would violate it. Same tiebreak
          --    as 0014 — keep the most recently created, soft-delete the rest.
          UPDATE students__enrollment SET deleted_at = now(), updated_at = now()
           WHERE id IN (
             SELECT id FROM (
               SELECT e.id, row_number() OVER (
                        PARTITION BY s.person_id, e.academic_year_id
                        ORDER BY e.created_at DESC, e.id DESC) AS rn
                 FROM students__enrollment e
                 JOIN students__student s ON s.id = e.student_id
                WHERE e.deleted_at IS NULL AND s.person_id IS NOT NULL
             ) ranked WHERE rn > 1);

          -- 5. Carry the identity onto the enrolments already backfilled by 0011.
          UPDATE students__enrollment e SET person_id = s.person_id, updated_at = now()
            FROM students__student s
           WHERE s.id = e.student_id AND e.person_id IS DISTINCT FROM s.person_id;`,
        down: `
          UPDATE students__enrollment SET person_id = NULL;
          UPDATE students__student SET person_id = NULL;
          DELETE FROM students__person;`,
      },
      {
        /**
         * Merge duplicate enrolments: one person, one academic year, one row.
         *
         * 59 people in iteam_university hold two enrolments for the same year,
         * because the school has two student records for them that year
         * (identical names — genuine duplicate data entry). Keeping the most
         * recently created and soft-deleting the rest is what makes
         * UNIQUE(person_id, academic_year_id) possible in 0015.
         *
         * The tiebreak is fully deterministic — created_at, then id — because
         * every row in a pair was written by the same backfill and therefore
         * shares an updated_at: ordering on that alone would pick arbitrarily and
         * a re-run could pick differently.
         *
         * REVERSIBLE, and no backup table: the losing rows are still there with
         * deleted_at set, which IS the audit trail. `down` restores them.
         * (A backup table would be created in all 7 tenants, match no Prisma
         * model, and show as permanent drift.)
         *
         * WHAT THIS DOES NOT DO: it does not merge the duplicate STUDENT rows.
         * Both remain live, each with its own grades, payments and documents, and
         * the school still has two records for that person that year. This tidies
         * the enrolment table only — the underlying duplicates are a data-quality
         * problem for the school. See docs/db-audit/IDENTITY_RESOLUTION.md.
         */
        id: '0014_merge_duplicate_enrollments',
        up: `
          UPDATE students__enrollment SET deleted_at = now(), updated_at = now()
           WHERE id IN (
             SELECT id FROM (
               SELECT id, row_number() OVER (
                        PARTITION BY person_id, academic_year_id
                        ORDER BY created_at DESC, id DESC) AS rn
                 FROM students__enrollment
                WHERE deleted_at IS NULL AND person_id IS NOT NULL
             ) ranked WHERE rn > 1);`,
        down: `
          UPDATE students__enrollment SET deleted_at = NULL
           WHERE deleted_at IS NOT NULL AND person_id IS NOT NULL;`,
      },
      {
        /**
         * One enrolment per person per academic year, now that 0014 has made it
         * true. Partial (WHERE deleted_at IS NULL) so a soft-deleted enrolment
         * never blocks re-enrolling that person into that year.
         *
         * The older UNIQUE(student_id, academic_year_id) from 0010 is KEPT rather
         * than dropped: it is still a correct statement (a student row has at most
         * one enrolment per year), and dropping it would put a DROP into the
         * Prisma template align diff, which stalls deploys for ledger-less
         * tenants (prisma/README.md).
         *
         * The dual-write conflicts on THIS key from now on — see
         * `syncEnrollmentFromStudent`. It must, or updating either of two
         * duplicate student rows would try to INSERT a second enrolment for the
         * person-year and fail on this index. 118 student rows in
         * iteam_university are in exactly that position.
         */
        id: '0015_enrollment_person_year_unique',
        up: `
          CREATE UNIQUE INDEX IF NOT EXISTS students__enrollment_person_year_active_key
            ON students__enrollment (person_id, academic_year_id) WHERE deleted_at IS NULL;`,
        down: `DROP INDEX IF EXISTS students__enrollment_person_year_active_key;`,
      },
      {
        /**
         * Profile photos. `photo` (the display size) already existed from the
         * iTeam parity import; this adds the list-size copy beside it so a
         * roster or an attendance sheet can paint 30 faces without pulling 30
         * full-size images. Both are base64 data URIs — see
         * packages/contracts/src/student-photo.ts for why the bytes live here
         * rather than in object storage.
         *
         * The 21 pre-existing `photo` values in iteam_university are legacy
         * `/uploads/photos/...` paths from the old application, pointing at a
         * directory this one has never served. They are deliberately left
         * alone: every read path ignores a value that is not a data URI, and
         * scripts/import-legacy-student-photos.mjs converts the real files
         * behind them into stored photos.
         */
        id: '0016_student_photo_thumb',
        up: `ALTER TABLE students__student ADD COLUMN IF NOT EXISTS photo_thumb TEXT;`,
        down: `ALTER TABLE students__student DROP COLUMN IF EXISTS photo_thumb;`,
      },
      {
        // Prior education names the diploma obtained and its year (feedback
        // #450, "le diplôme + année d'obtention"), beside the previous
        // establishment. Free text + integer, like bac_type/bac_year.
        id: '0017_student_previous_diploma',
        up: `
          ALTER TABLE students__student ADD COLUMN IF NOT EXISTS previous_diploma TEXT;
          ALTER TABLE students__student ADD COLUMN IF NOT EXISTS previous_diploma_year INTEGER;`,
        down: `
          ALTER TABLE students__student DROP COLUMN IF EXISTS previous_diploma_year;
          ALTER TABLE students__student DROP COLUMN IF EXISTS previous_diploma;`,
      },
      {
        /**
         * Configured level progression (Scolarité › Réinscriptions, 2026-12-24). A LEVEL belongs
         * to one programme and leads to a next level or ends the curriculum; an ALIAS says that
         * a class label of that programme ("1A", "L1") names the level, one level per label.
         * Shared tables: the rules serve every academic year. No foreign key: programme ids are
         * plain text as everywhere, and a level's aliases are removed in code.
         * Twin: prisma/tenant 20261224170000_level_progression.
         */
        id: '0018_level_progression',
        up: `
          CREATE TABLE IF NOT EXISTS students__level (
            id                BIGSERIAL PRIMARY KEY,
            program_id        TEXT NOT NULL,
            next_level_id     BIGINT,
            end_of_curriculum BOOLEAN NOT NULL DEFAULT false,
            created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS students__level_program_id_idx ON students__level (program_id);
          CREATE TABLE IF NOT EXISTS students__level_alias (
            id         BIGSERIAL PRIMARY KEY,
            level_id   BIGINT NOT NULL,
            program_id TEXT NOT NULL,
            label      TEXT NOT NULL,
            label_key  TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE UNIQUE INDEX IF NOT EXISTS students__level_alias_program_label_key ON students__level_alias (program_id, label_key);
          CREATE INDEX IF NOT EXISTS students__level_alias_level_id_idx ON students__level_alias (level_id);`,
        down: `
          DROP TABLE IF EXISTS students__level_alias;
          DROP TABLE IF EXISTS students__level;`,
      },
    ],
  },

  register(rawReg: PluginRegistration): void {
    // Every handler's failure passes through friendlyDbError, so a unique-index
    // violation never reaches the user as raw database text (feedback #468/#469).
    const reg: PluginRegistration = {
      onEvent: (type, version, handler) => rawReg.onEvent(type, version, handler),
      onRequest: (operation, version, handler) =>
        rawReg.onRequest(operation, version, async (payload, ctx) => {
          try {
            return withRealEmails(await handler(payload, ctx));
          } catch (e) {
            throw friendlyDbError(e);
          }
        }),
    };
    // Create a student in the current tenant's schema, then announce it. Accepts
    // the full enrolment record: every optional personal column is bound only
    // when present in the payload.
    reg.onRequest('create', 1, async (payload, ctx) => {
      const body = (payload ?? {}) as Record<string, unknown>;
      const firstName = String(pick(body, 'firstName', 'first_name') ?? '').trim();
      const lastName = String(pick(body, 'lastName', 'last_name') ?? '').trim();
      const name = formatFullName(String(pick(body, 'name', 'name') ?? ''), firstName, lastName);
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
      bind('first_name', firstName && formatFirstName(firstName));
      bind('last_name', lastName && formatLastName(lastName));
      bind('gender', pick(body, 'gender', 'gender'));
      bind('nationality', pick(body, 'nationality', 'nationality'));
      bind('date_of_birth', pick(body, 'dateOfBirth', 'date_of_birth'));
      bind('place_of_birth', pick(body, 'placeOfBirth', 'place_of_birth'));
      bind('cin', pick(body, 'cin', 'cin'));
      bind('passport', pick(body, 'passport', 'passport'));
      // Validated gateway-side (SetStudentPhotoSchema); the thumbnail rides
      // along so a student created with a photo is not faceless in list views.
      bind('photo', pick(body, 'photoUrl', 'photo'));
      bind('photo_thumb', pick(body, 'photoThumbnail', 'photo_thumb'));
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
      bind('previous_diploma', pick(body, 'previousDiploma', 'previous_diploma'));
      bind('previous_diploma_year', pick(body, 'previousDiplomaYear', 'previous_diploma_year'));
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
        if (dup.length) throw new Error(STUDENT_EMAIL_TAKEN);
        const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');
        const rows = await t.query<{ id: string }>(
          `INSERT INTO students__student (${columns.join(', ')}) VALUES (${placeholders}) RETURNING id`,
          values,
        );
        const created = rows[0];
        // Identity first — the enrolment mirror copies person_id off the row.
        await resolvePersonForStudent(t, created.id);
        // Dual-write, same transaction: the enrolment cannot outlive a rolled-back student.
        await syncEnrollmentFromStudent(t, created.id);
        t.emit('students.student.created', 1, { id: created.id, name, email });
        return created.id;
      });
      ctx.logger.info('student created', { id: insertedId });
      // Return the FULL record (visa/equivalence/language fields included), the
      // same shape `get`/`update` return — not just the RETURNING subset.
      const row = (await ctx.db.query(`SELECT ${withEnrollment(FULL_COLUMNS)} FROM students__student s ${ENROLLMENT_JOIN} WHERE s.id = $1`, [insertedId]))[0];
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
      const firstName = formatFirstName(String(pick(body, 'firstName', 'first_name') ?? ''));
      const lastName = formatLastName(String(pick(body, 'lastName', 'last_name') ?? ''));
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
      bind('photo_thumb', pick(body, 'photoThumbnail', 'photo_thumb'));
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
      const row = (await ctx.db.query(`SELECT ${withEnrollment(FULL_COLUMNS)} FROM students__student s ${ENROLLMENT_JOIN} WHERE s.id = $1`, [insertedId]))[0];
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
        // Registration assigns the year, programme AND class — the three things
        // students__enrollment exists to record — but was the one writer that
        // never mirrored into it.
        await syncEnrollmentFromStudent(t, id, 'register');
      });
      await syncClassMembership(ctx, id, classId);
      ctx.logger.info('student registered', { id });
      const row = (await ctx.db.query(`SELECT ${withEnrollment(FULL_COLUMNS)} FROM students__student s ${ENROLLMENT_JOIN} WHERE s.id = $1`, [id]))[0];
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
      // Comma-separated statuses to leave OUT — the Scolarité list hides
      // archived (dropped_out) students by default (feedback #452).
      const excludeStatus = typeof p.excludeStatus === 'string'
        ? p.excludeStatus.split(',').map((x) => x.trim()).filter(Boolean)
        : [];
      const search = typeof p.search === 'string' ? p.search.trim() : '';
      const cols = 'id, name, email, program_id, created_at, first_name, last_name, class_id, year, academic_year_id, ' +
        'nationality, is_cancelled, is_definitive, is_scholarship, is_redoublant, gender, status, is_international, specialization';
      const where: string[] = [];
      const params: unknown[] = [];
      // Filters follow the same precedence as the projection: the enrolment
      // decides, the legacy column answers only where there is no enrolment.
      if (programId != null && String(programId).trim()) {
        params.push(String(programId));
        where.push(`COALESCE(e.program_id, s.program_id) = $${params.length}`);
      }
      if (academicYearId != null && String(academicYearId).trim()) {
        params.push(String(academicYearId));
        where.push(`s.academic_year_id = $${params.length}`);
      }
      if (classId != null && String(classId).trim()) {
        params.push(String(classId));
        where.push(`COALESCE(e.cohort_id, s.class_id) = $${params.length}`);
      }
      if (nationality != null && String(nationality).trim()) {
        params.push(String(nationality));
        where.push(`s.nationality ILIKE $${params.length}`);
      }
      if (status != null && String(status).trim()) {
        params.push(String(status));
        where.push(`COALESCE(e.status, s.status) = $${params.length}`);
      }
      if (excludeStatus.length) {
        params.push(excludeStatus);
        where.push(`NOT (COALESCE(e.status, s.status, '') = ANY($${params.length}::text[]))`);
      }
      if (search) {
        params.push(`%${search}%`);
        where.push(`(s.name ILIKE $${params.length} OR s.email ILIKE $${params.length} OR s.first_name ILIKE $${params.length} OR s.last_name ILIKE $${params.length})`);
      }
      // Optional id allow-list: the gateway passes a scoped caller's own students
      // so the plugin reads those rows instead of the whole school (it still
      // filters the answer itself). Absent = no restriction, as before.
      if (Array.isArray(p.ids)) {
        params.push(p.ids.map((x) => String(x)));
        where.push(`s.id::text = ANY($${params.length}::text[])`);
      }
      // `has_photo` rather than the bytes: this list is unbounded (2 032 rows in
      // iteam_university), so it tells a caller WHICH rows are worth asking
      // `listPhotos` for and leaves the transfer to that bounded call.
      const students = await readDb(ctx, academicYearId).query(
        `SELECT ${withEnrollment(cols)}, ${HAS_PHOTO_SQL} FROM students__student s ${ENROLLMENT_JOIN}
          ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${nameOrderSql(p.nameOrder)}`,
        params,
      );
      return { students };
    });

    /** The address re-enrolment gives a previous year's row (`enrollStudent`), for the address in $1. */
    const archivedAs = `$1::text || '+prev-' || s.id || '@history.internal'`;

    /**
     * The ONE student row whose e-mail matches (case-insensitive) — what the
     * gateway's ScopeService needs on every Student request. It used to call
     * `list` (every student of the school, enrolment join included: 2 000 rows
     * at iteam_university) and search it in JS. Same schema routing, join and
     * ordering as `list`, so the first match is the very row it would have
     * picked; only the id/email/name come back.
     */
    reg.onRequest('findByEmail', 1, async (payload, ctx) => {
      const email = String((payload as { email?: unknown })?.email ?? '').trim().toLowerCase();
      if (!email) return { student: null };
      const rows = await readDb(ctx, undefined).query(
        `SELECT ${withEnrollment('id, name, email, class_id')} FROM students__student s ${ENROLLMENT_JOIN}
          WHERE lower(s.email) = $1 ORDER BY ${nameOrderSql(undefined)} LIMIT 1`,
        [email],
      );
      if (rows[0]) return { student: rows[0] };
      // Re-enrolling renames the previous year's address (`archivedAs`): the student browsing that year is still its owner.
      const previous = await readDb(ctx, undefined).query(
        `SELECT ${withEnrollment('id, name, email, class_id')} FROM students__student s ${ENROLLMENT_JOIN}
          WHERE lower(s.email) = ${archivedAs} ORDER BY s.id DESC LIMIT 1`,
        [email],
      );
      return { student: previous[0] ? { ...previous[0], email } : null };
    });

    /** The academic years this student has a record in, whichever year is being browsed (feedback #770). */
    reg.onRequest('yearsByEmail', 1, async (payload, ctx) => {
      const email = String((payload as { email?: unknown })?.email ?? '').trim().toLowerCase();
      if (!email) return { yearIds: [] };
      const rows = await ctx.db.allYears().query<{ year_id: string }>(
        `SELECT DISTINCT s.academic_year_id::text AS year_id FROM students__student s
          WHERE s.academic_year_id IS NOT NULL AND (lower(s.email) = $1 OR lower(s.email) = ${archivedAs})`,
        [email],
      );
      return { yearIds: rows.map((r) => r.year_id) };
    });

    /**
     * id, name, email, first/last name and programme of the students ASKED FOR. The cross-plugin name lookups (grades,
     * attendance, exams, payments…) used to call `list {}` — every student of the school, ~2 000
     * rows — to read a handful of names; this is that read, bounded by the ids given. Same
     * columns and precedence as `list`, so a caller can swap one for the other.
     */
    reg.onRequest('getBasics', 1, async (payload, ctx) => {
      const ids = ((payload as { ids?: unknown }).ids ?? []) as unknown[];
      const numeric = [...new Set(ids.map((x) => String(x ?? '').trim()).filter((x) => /^\d+$/.test(x)))];
      if (!numeric.length) return { students: [] };
      const students = await ctx.db.allYears().query(
        `SELECT ${withEnrollment('id, name, email, first_name, last_name, program_id, class_id')} FROM students__student s ${ENROLLMENT_JOIN} WHERE s.id = ANY($1::bigint[])`,
        [numeric],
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
      const where = academicYearId != null && String(academicYearId).trim() ? ` WHERE s.academic_year_id = $1` : '';
      const params = where ? [String(academicYearId)] : [];
      const students = await readDb(ctx, academicYearId).query(
        `SELECT ${withEnrollment(EXPORT_COLUMNS)}, ${HAS_PHOTO_SQL} FROM students__student s ${ENROLLMENT_JOIN}${where} ORDER BY ${nameOrderSql((payload as { nameOrder?: unknown }).nameOrder)}`,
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
        `SELECT ${withEnrollment(FULL_COLUMNS)} FROM students__student s ${ENROLLMENT_JOIN} WHERE s.id = $1`,
        [id],
      );
      if (!rows[0]) throw new Error('student not found');
      return { student: rows[0] };
    });

    // ------------------------------------------------------------- photos ---
    /**
     * One student's photo, both sizes.
     *
     * Its own op rather than a read of `get` so that the surfaces which need a
     * face (the profile header, the student card, a portal) do not have to pull
     * CIN, passport, home address, parent contacts and fees to get one — and so
     * that the roles allowed to see a photo are not the roles allowed to see
     * that record. Authorisation is the gateway's, as everywhere in this plugin.
     */
    reg.onRequest('getPhoto', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{ photo: string | null; photo_thumb: string | null }>(
        'SELECT photo, photo_thumb FROM students__student WHERE id = $1',
        [id],
      );
      if (!rows[0]) throw new Error('student not found');
      // A legacy /uploads path is not a photo this app can serve — report it as
      // absent so callers render their placeholder instead of a broken image.
      const photo = isStoredStudentPhoto(rows[0].photo) ? rows[0].photo : null;
      return {
        photo: { studentId: id, photo, thumbnail: isStoredStudentPhoto(rows[0].photo_thumb) ? rows[0].photo_thumb : null },
      };
    });

    /**
     * Thumbnails for an explicit set of students — what a roster, a class list
     * or an attendance sheet calls once for the rows it is about to paint.
     *
     * Keyed on ids the caller names rather than on a filter, so the response
     * size is a function of what is on screen and can never become "every photo
     * in the tenant". Students with no photo are simply absent from the result.
     */
    reg.onRequest('listPhotos', 1, async (payload, ctx) => {
      const raw = (payload as { ids?: unknown }).ids;
      const ids = (Array.isArray(raw) ? raw : [])
        .map((v) => String(v ?? '').trim())
        .filter((v) => /^\d+$/.test(v))
        .slice(0, MAX_STUDENT_PHOTO_BATCH);
      if (ids.length === 0) return { photos: [] };
      const rows = await ctx.db.query<{ id: string; photo_thumb: string | null }>(
        `SELECT id::text AS id, photo_thumb FROM students__student
          WHERE id = ANY($1::bigint[]) AND photo_thumb LIKE 'data:image/%'`,
        [ids],
      );
      return { photos: rows.map((r) => ({ studentId: r.id, thumbnail: r.photo_thumb as string })) };
    });

    /**
     * Store both sizes of a student's photo. The caller has already validated
     * the format, byte budget and pixel dimensions (SetStudentPhotoSchema plus
     * validateStudentPhotoBytes at the gateway) — the plugin re-checks the shape
     * anyway, because "the gateway checked it" is not an invariant a table can
     * rely on when the bus has other callers.
     */
    reg.onRequest('setPhoto', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as Record<string, unknown>;
      const id = String(p.id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = SetStudentPhotoSchema.safeParse(p);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'invalid photo payload');
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE students__student SET photo = $2, photo_thumb = $3, updated_at = now()
          WHERE id = $1 RETURNING id::text AS id`,
        [id, parsed.data.photo, parsed.data.thumbnail],
      );
      if (!rows[0]) throw new Error('student not found');
      ctx.logger.info('student photo set', { id, bytes: parsed.data.photo.length });
      return { photo: { studentId: id, photo: parsed.data.photo, thumbnail: parsed.data.thumbnail } };
    });

    /**
     * Clear a student's photo. Also clears a legacy `/uploads/...` path, which
     * is the only way to get rid of one — nothing else ever writes that column
     * now, and a value no reader accepts is worth removing when asked.
     */
    reg.onRequest('deletePhoto', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE students__student SET photo = NULL, photo_thumb = NULL, updated_at = now()
          WHERE id = $1 RETURNING id::text AS id`,
        [id],
      );
      if (!rows[0]) throw new Error('student not found');
      ctx.logger.info('student photo deleted', { id });
      return { deleted: true };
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

      const sent = (camel: string, snake: string) => String(pick(body, camel, snake) ?? '');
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
        values.push(typeof value !== 'string' ? value
          : key === 'first_name' ? formatFirstName(value)
          : key === 'last_name' ? formatLastName(value)
          : key === 'name' ? formatFullName(value, sent('firstName', 'first_name'), sent('lastName', 'last_name'))
          : value);
        if (key === 'email') {
          // A previous year's row is shown without its archive suffix, and saved back that way.
          values.push(ARCHIVED_EMAIL.source);
          sets.push(`email = CASE WHEN regexp_replace(email, $${values.length}, '') = $${values.length - 1} THEN email ELSE $${values.length - 1} END`);
          continue;
        }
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
        const composed = [formatFirstName(f), formatLastName(l)].filter(Boolean).join(' ');
        if (composed) {
          values.push(composed);
          sets.push(`name = $${values.length}`);
        }
      }

      values.push(id);
      // Wrapped in a transaction so the dual-write below commits with the row.
      const touchedClass = 'class_id' in body || 'classId' in body;
      const rows = await ctx.tx(async (t) => {
        const before = touchedClass
          ? (await t.query<{ class_id: string | null }>('SELECT class_id FROM students__student WHERE id = $1 FOR UPDATE', [id]))[0]?.class_id ?? null
          : null;
        const updated = await t.query<Record<string, unknown>>(
          `UPDATE students__student SET ${sets.join(', ')}, updated_at = now()
             WHERE id = $${values.length} RETURNING ${FULL_COLUMNS}`,
          values,
        );
        if (!updated[0]) throw new Error('student not found');
        // A row without an identity (carried forward before enrollStudent linked one) gets it here,
        // else the mirror below collides with its identity-less enrolment row.
        await linkPersonForStudent(t, id);
        // Dual-write: the per-year state follows the row it was edited on.
        await syncEnrollmentFromStudent(t, id);
        // Every class move ends here, whichever door it came through (the classes plugin mirrors
        // back into this handler). A first class is not a move, nor is leaving one.
        const to = (updated[0].class_id as string | null) ?? null;
        if (before && to && before !== to) t.emit('students.student.class-changed', 1, { studentId: id, from: before, to });
        return updated;
      });
      // The roster follows the record — unless this update IS the roster's own
      // mirror hop (`syncMembership: false`), which would otherwise bounce
      // straight back into the classes plugin.
      if (touchedClass && body.syncMembership !== false) {
        await syncClassMembership(ctx, id, pick(body, 'classId', 'class_id'));
      }
      ctx.logger.info('student updated', { id, fields: sets.length });
      return { student: rows[0] };
    });

    // Create a student FROM an accepted admissions applicant, linking back via
    // applicant_id. Called by the Admissions plugin over the bus (convertToStudent).
    // Emits the same students.student.created event as a normal create.
    reg.onRequest('createFromApplicant', 1, async (payload, ctx) => {
      const body = (payload ?? {}) as Record<string, unknown>;
      const firstName = String(pick(body, 'firstName', 'first_name') ?? '').trim();
      const lastName = String(pick(body, 'lastName', 'last_name') ?? '').trim();
      const name = formatFullName(String(pick(body, 'name', 'name') ?? ''), firstName, lastName);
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
      bind('first_name', firstName && formatFirstName(firstName));
      bind('last_name', lastName && formatLastName(lastName));
      bind('gender', pick(body, 'gender', 'gender'));
      bind('nationality', pick(body, 'nationality', 'nationality'));
      bind('date_of_birth', pick(body, 'dateOfBirth', 'date_of_birth'));
      bind('place_of_birth', pick(body, 'placeOfBirth', 'place_of_birth'));
      bind('cin', pick(body, 'cin', 'cin'));
      bind('phone1', pick(body, 'phone1', 'phone1'));
      bind('phone2', pick(body, 'phone2', 'phone2'));
      bind('address', pick(body, 'address', 'address'));

      // The email is unique among active students (students__student_email_active_key).
      // An accepted applicant who is ALREADY a student (a returning student, or a
      // second application) used to hit that raw constraint error. Link the
      // application to the existing record instead of inserting a duplicate — unless
      // that record is already tied to a different application, which is a genuine
      // conflict staff must look at.
      const existing = await ctx.db.query<{ id: string; name: string; email: string; program_id: string | null; applicant_id: string | null; created_at: string }>(
        `SELECT id, name, email, program_id, applicant_id, created_at FROM students__student
          WHERE email = $1 AND deleted_at IS NULL`,
        [email],
      );
      if (existing[0]) {
        const found = existing[0];
        if (found.applicant_id && found.applicant_id !== applicantId) {
          throw new Error(`a student with the email ${email} already exists and is linked to another application`);
        }
        if (!found.applicant_id && applicantId) {
          await ctx.tx(async (t) => {
            await t.query(
              'UPDATE students__student SET applicant_id = $2, updated_at = now() WHERE id = $1',
              [found.id, applicantId],
            );
          });
          found.applicant_id = String(applicantId);
        }
        ctx.logger.info('applicant linked to existing student', { id: found.id, applicantId });
        return { student: found, alreadyStudent: true };
      }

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
        `SELECT count(*)::int AS count FROM students__student s ${ENROLLMENT_JOIN}
          WHERE COALESCE(e.program_id, s.program_id) = $1`,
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
              `SELECT COALESCE(e.cohort_id, s.class_id)::text AS class_id, count(*)::int AS count
                 FROM students__student s ${ENROLLMENT_JOIN}
                WHERE COALESCE(e.cohort_id, s.class_id)::text = ANY($1::text[])
                GROUP BY COALESCE(e.cohort_id, s.class_id)`,
              [ids],
            )
          : [] // an explicit empty list asks for nothing — don't scan the table
        : await ctx.db.query<{ class_id: string; count: number }>(
            `SELECT COALESCE(e.cohort_id, s.class_id)::text AS class_id, count(*)::int AS count
               FROM students__student s ${ENROLLMENT_JOIN}
              WHERE COALESCE(e.cohort_id, s.class_id) IS NOT NULL
              GROUP BY COALESCE(e.cohort_id, s.class_id)`,
          );
      const counts: Record<string, number> = {};
      for (const r of rows) counts[String(r.class_id)] = r.count;
      return { counts };
    });

    /**
     * Statistics: enrolment aggregates for one academic year (and the previous
     * one, for the comparison and re-enrolment) — every figure a GROUP BY here,
     * nothing listed. Same projection precedence as `list`: the enrolment row
     * decides programme / cohort / status, the legacy column answers where
     * there is none.
     *
     * "Enrolled" = a student row of the year that is not soft-deleted, not
     * cancelled and past pre-enrolment. People, not rows: a person is
     * `person_id` (a row without one counts as its own person), so a student
     * with two rows in a year counts once. Demo-world rows (seed markers, or a
     * demo programme / group passed in `exclude`) never count.
     */
    // allYears: this year's figures and last year's (re-enrolment) come from one query over both.
    reg.onRequest('statsEnrollment', 1, async (payload, ctx) => withStatsTimeout(ctx, async (db) => {
      const scope = StatsScopeSchema.parse(payload ?? {});
      const years = [scope.academicYearId, ...(scope.previousAcademicYearId ? [scope.previousAcademicYearId] : [])];
      const params: unknown[] = [
        years,
        `%@${DEMO_MARKERS.emailDomain}`,
        `${DEMO_MARKERS.namePrefix}%`,
        scope.exclude.programIds,
        scope.exclude.groupIds,
        scope.exclude.studentIds,
      ];
      const base = `WITH base AS (
          SELECT s.academic_year_id AS year,
                 s.person_id,
                 COALESCE(s.person_id::text, 'row:' || s.id::text) AS person,
                 COALESCE(e.program_id, s.program_id) AS program_id,
                 COALESCE(e.cohort_id, s.class_id) AS group_id,
                 s.gender, s.nationality
            FROM students__student s ${ENROLLMENT_JOIN}
           WHERE s.academic_year_id = ANY($1::text[])
             AND s.deleted_at IS NULL
             AND COALESCE(e.is_cancelled, s.is_cancelled, false) = false
             AND COALESCE(e.status, s.status, 'registered') <> 'pre_enrolled'
             AND lower(COALESCE(s.email, '')) NOT LIKE $2
             AND COALESCE(s.name, '') NOT LIKE $3
             AND NOT (COALESCE(e.program_id, s.program_id, '') = ANY($4::text[]))
             AND NOT (COALESCE(e.cohort_id, s.class_id, '') = ANY($5::text[]))
             AND NOT (s.id::text = ANY($6::text[]))
        )`;
      const perYear = await db.query<{ year: string; rows: number; people: number }>(
        `${base} SELECT year, count(*)::int AS rows, count(DISTINCT person)::int AS people FROM base GROUP BY year`,
        params,
      );
      const cur = perYear.find((r) => r.year === scope.academicYearId);
      const prev = scope.previousAcademicYearId ? perYear.find((r) => r.year === scope.previousAcademicYearId) : undefined;

      // Re-enrolment can only be traced through person_id: a previous-year row
      // without one cannot be matched, so it is left out of the denominator.
      let reEnrollment: { eligible: number; returned: number } | null = null;
      if (scope.previousAcademicYearId) {
        const rows = await db.query<{ eligible: number; returned: number }>(
          `${base}, prev AS (SELECT DISTINCT person_id FROM base WHERE year = $7 AND person_id IS NOT NULL),
                   cur AS (SELECT DISTINCT person_id FROM base WHERE year = $8 AND person_id IS NOT NULL)
           SELECT (SELECT count(*) FROM prev)::int AS eligible,
                  (SELECT count(*) FROM prev JOIN cur USING (person_id))::int AS returned`,
          [...params, scope.previousAcademicYearId, scope.academicYearId],
        );
        reEnrollment = rows[0] ?? { eligible: 0, returned: 0 };
      }

      const yearParams = [...params, scope.academicYearId];
      const byProgram = await db.query<{ id: string | null; count: number }>(
        `${base} SELECT program_id AS id, count(DISTINCT person)::int AS count FROM base WHERE year = $7 GROUP BY program_id ORDER BY count DESC`,
        yearParams,
      );
      const byGroup = await db.query<{ id: string | null; count: number }>(
        `${base} SELECT group_id AS id, count(DISTINCT person)::int AS count FROM base WHERE year = $7 GROUP BY group_id ORDER BY count DESC`,
        yearParams,
      );
      // Free-text gender as imported (M / F / Femme / blank…) folded onto four keys.
      const gender = await db.query<{ key: string; count: number }>(
        `${base} SELECT CASE
             WHEN NULLIF(trim(gender), '') IS NULL THEN 'unspecified'
             WHEN upper(trim(gender)) IN ('F', 'FEMALE', 'FEMME', 'FÉMININ', 'FEMININ', 'FILLE') THEN 'female'
             WHEN upper(trim(gender)) IN ('M', 'MALE', 'H', 'HOMME', 'MASCULIN', 'GARÇON', 'GARCON') THEN 'male'
             ELSE 'other' END AS key,
           count(DISTINCT person)::int AS count
           FROM base WHERE year = $7 GROUP BY 1 ORDER BY count DESC`,
        yearParams,
      );
      const nationality = await db.query<{ key: string | null; count: number }>(
        `${base} SELECT initcap(lower(NULLIF(trim(nationality), ''))) AS key, count(DISTINCT person)::int AS count
           FROM base WHERE year = $7 GROUP BY 1 ORDER BY count DESC`,
        yearParams,
      );
      return {
        enrolled: cur?.people ?? 0,
        enrollmentRows: cur?.rows ?? 0,
        previousEnrolled: scope.previousAcademicYearId ? prev?.people ?? 0 : null,
        reEnrollment,
        byProgram,
        byGroup,
        gender,
        nationality,
      };
    }, { allYears: true }));

    /**
     * Statistics: the demo world's student ids (seed markers only — never a
     * resemblance), so other plugins can leave their rows out. `names` stays
     * empty on purpose: statistics never carry a student's name.
     */
    reg.onRequest('statsMeta', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<{ id: string }>(
        `SELECT id::text AS id FROM students__student
          WHERE lower(COALESCE(email, '')) LIKE $1 OR COALESCE(name, '') LIKE $2`,
        [`%@${DEMO_MARKERS.emailDomain}`, `${DEMO_MARKERS.namePrefix}%`],
      );
      return { names: {}, demoIds: rows.map((r) => r.id) };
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
      /**
       * Optional class override for the new year. The gateway's bulk
       * re-enrolment has always SENT this ("move this whole group into 1B")
       * and this handler silently ignored it, so every re-enrolled student
       * kept last year's class no matter what the operator chose.
       */
      const rawClass = (payload as { classId?: unknown }).classId;
      // `classId: null` = enrol with NO class (a re-enrolment whose target
      // class is placed later); absent = keep last year's class, as before.
      const noClass = rawClass === null;
      const classOverride = noClass ? null : String(rawClass ?? '').trim() || null;
      // From planReEnroll (feedback #677): the filière and niveau of the new
      // year. The level lands in `year`, which the enrolment mirror keeps as
      // `level_year`. Neither given = the old copy-forward, unchanged.
      const programOverride = String((payload as { programId?: unknown }).programId ?? '').trim() || null;
      const levelOverride = String((payload as { level?: unknown }).level ?? '').trim() || null;
      // Repeating the year is a decision, not a side effect of re-enrolling:
      // every re-enrolled student used to come out flagged "Repeating".
      const isRedoublant = (payload as { isRedoublant?: unknown }).isRedoublant === true;
      if (!id) throw new Error('id is required');
      if (!academicYearId) throw new Error('academicYearId is required');

      // The source row lives in ANOTHER academic year than the target this request is scoped to.
      const src = (await ctx.db.allYears().query(`SELECT ${FULL_COLUMNS} FROM students__student WHERE id = $1`, [id]))[0];
      if (!src) throw new Error('student not found');
      if (String(src.academic_year_id ?? '') === academicYearId) {
        throw new Error(`this student is already enrolled in academic year #${academicYearId}`);
      }
      const email = realEmail(String(src.email ?? ''));
      const dup = await ctx.db.query<{ id: string }>(
        `SELECT id FROM students__student
          WHERE academic_year_id = $1 AND (previous_student_id = $2 OR (email = $3 AND previous_student_id IS NOT NULL)) LIMIT 1`,
        [academicYearId, id, email],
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
        await t.inYear(String(src.academic_year_id ?? ALL_YEARS), () =>
          t.query('UPDATE students__student SET email = $2 WHERE id = $1', [id, `${email}+prev-${id}@history.internal`]),
        );
        const cols: string[] = [...REENROLL_COLUMNS, 'year', 'academic_year_id', 'previous_student_id', 'is_redoublant'];
        const vals: unknown[] = [
          src.name, email, programOverride ?? src.program_id, noClass ? null : classOverride ?? src.class_id,
          src.first_name, src.last_name, src.gender, src.nationality, src.date_of_birth, src.place_of_birth,
          src.cin, src.passport, src.photo, src.photo_thumb,
          src.phone1, src.phone2, src.address, src.email_pro,
          src.parent_phone, src.parent_email, src.mother_name, src.father_name,
          src.arrival_date, src.pre_registration_date,
          src.bac_type, src.bac_year, src.bac_mention,
          src.previous_school, src.previous_program, src.previous_level, src.previous_diploma, src.previous_diploma_year,
          src.visa_type, src.visa_expiry, src.equivalence_assessment, src.language_proficiency,
          src.is_international, src.specialization,
          levelOverride ?? yearLabel, academicYearId, id, isRedoublant,
        ];
        const placeholders = vals.map((_, i) => `$${i + 1}`).join(', ');
        const rows = await t.query<{ id: string }>(
          `INSERT INTO students__student (${cols.join(', ')}) VALUES (${placeholders}) RETURNING id`,
          vals,
        );
        // Identity first, as in create — the enrolment mirror copies person_id off the row, and a CIN
        // match makes this year's row the same person as last year's.
        await linkPersonForStudent(t, rows[0].id);
        // The new row is a new enrolment year — mirror it like create/update do.
        await syncEnrollmentFromStudent(t, rows[0].id, 'reenroll');
        t.emit('students.student.enrolled', 1, { id: rows[0].id, fromId: id, academicYearId });
        return rows[0].id;
      });
      // The new row carries a class, so it needs its own roster entry; the
      // PREVIOUS row keeps its own, because last year's roster is history.
      await syncClassMembership(ctx, student, noClass ? null : classOverride ?? src.class_id);
      ctx.logger.info('student re-enrolled', { from: id, to: academicYearId, newId: student });
      const row = (await ctx.db.query(`SELECT ${withEnrollment(FULL_COLUMNS)} FROM students__student s ${ENROLLMENT_JOIN} WHERE s.id = $1`, [student]))[0];
      return { student: row, previous: src, reenrolled: true };
    });

    /**
     * Where each selected student goes when re-enrolled, WITHOUT writing
     * anything: the Réinscriptions tab shows this before the operator confirms,
     * and the gateway's batch route enrols exactly the `ready` items, from this
     * same plan. Rule and data shapes: contracts/reenrollment.ts.
     *
     * The level comes from the student's class (falling back to the student's
     * own `year` when it holds a bare level like `2`). The next level is the
     * one the school CONFIGURED for it (`resolveProgression`) — never read from
     * the label; `same` (repeating) keeps the level. The target class is set
     * only when ONE class of the target year is at that programme and level
     * (iTeam's groups G1…G10 are placed in Affectation aux classes instead).
     */
    reg.onRequest('planReEnroll', 1, async (payload, ctx) => {
      const p = payload as Record<string, unknown>;
      const ids = [...new Set((Array.isArray(p.studentIds) ? p.studentIds : []).map((v) => String(v).trim()).filter(Boolean))];
      const target = String(p.targetAcademicYearId ?? '').trim();
      if (!ids.length) throw new Error('studentIds is required');
      if (!target) throw new Error('targetAcademicYearId is required');
      if (p.levelMode != null && p.levelMode !== 'next' && p.levelMode !== 'same') throw new Error('levelMode must be next or same');
      const mode = p.levelMode === 'same' ? 'same' : 'next';
      const programOverride = String(p.programId ?? '').trim() || null;
      const classOverride = String(p.classId ?? '').trim() || null;

      // Source rows sit in other academic years than the target.
      const db = ctx.db.allYears();
      const rows = await db.query<{ id: string; name: string | null; program_id: string | null; class_id: string | null; year: string | null; academic_year_id: string | null }>(
        `SELECT id::text AS id, name, program_id, class_id, year, academic_year_id
           FROM students__student WHERE id::text = ANY($1::text[]) AND deleted_at IS NULL`,
        [ids],
      );
      const already = new Set(
        (await db.query<{ prev: string }>(
          `SELECT previous_student_id::text AS prev FROM students__student
            WHERE academic_year_id = $1 AND previous_student_id::text = ANY($2::text[]) AND deleted_at IS NULL`,
          [target, ids],
        )).map((r) => r.prev),
      );

      type ClassLite = { id: string; name: string | null; program_id: string | null; level: string | null };
      const classes = new Map<string, ClassLite | null>();
      await Promise.all(
        [...new Set(rows.map((r) => r.class_id).filter((v): v is string => !!v))].map(async (cid) => {
          const res = await ctx.request('classes', 'getById', 1, { id: cid });
          classes.set(cid, res.ok ? ((res.payload as { class?: ClassLite | null })?.class ?? null) : null);
        }),
      );
      const targetRes = await ctx.request('classes', 'list', 1, { academicYearId: target });
      const targetClasses = targetRes.ok ? ((targetRes.payload as { classes?: ClassLite[] })?.classes ?? []) : [];

      const [levels, classLabels, active] = await Promise.all([readLevels(db), readClassLabels(ctx), readPrograms(ctx)]);
      const data = { levels, classLabels, activePrograms: new Set(active.keys()) };
      const programNames = new Map<string, string | null>([...active].map(([id, prog]) => [id, prog.name]));
      const fromProgramOf = (r: (typeof rows)[number]) => {
        const cls = r.class_id ? classes.get(r.class_id) : null;
        return r.program_id || (cls?.program_id ? String(cls.program_id) : null);
      };
      // A student may still point at a deleted programme: name it rather than show a bare id.
      await Promise.all(
        [...new Set(rows.map(fromProgramOf).filter((v): v is string => !!v && !programNames.has(v)))].map(async (pid) => {
          const res = await ctx.request('programs', 'getById', 1, { id: pid, includeDeleted: true });
          programNames.set(pid, res.ok ? (res.payload as { program?: { name?: string } | null })?.program?.name ?? null : null);
        }),
      );

      const byId = new Map(rows.map((r) => [r.id, r]));
      const items: ReEnrollPlanItem[] = ids.map((sid) => {
        const r = byId.get(sid);
        if (!r) {
          return { studentId: sid, name: null, status: 'not_found', from: { programId: null, programName: null, level: null, classId: null, className: null }, to: null };
        }
        const cls = r.class_id ? classes.get(r.class_id) ?? null : null;
        const fromProgramId = fromProgramOf(r);
        const ownYear = String(r.year ?? '').trim();
        const fromLevel = cls?.level?.trim() || (levelNumber(ownYear) != null ? ownYear : null);
        const from = {
          programId: fromProgramId,
          programName: fromProgramId ? programNames.get(fromProgramId) ?? null : null,
          level: fromLevel,
          classId: r.class_id || null,
          className: cls?.name ?? null,
        };
        const base = { studentId: sid, name: r.name, from };
        if (String(r.academic_year_id ?? '') === target || already.has(sid)) return { ...base, status: 'already_enrolled', to: null };

        let dest: { programId: string | null; levelId: string | null; labels: string[] };
        if (mode === 'same') {
          const programId = programOverride ?? fromProgramId;
          dest = { programId, levelId: levelOfLabel(levels, programId, fromLevel)?.id ?? null, labels: fromLevel ? [fromLevel] : [] };
        } else {
          const outcome = resolveProgression({ programId: fromProgramId, level: fromLevel, programOverride }, data);
          if (outcome.status !== 'ready') return { ...base, status: outcome.status, to: null };
          dest = outcome.target;
        }

        const keys = new Set(dest.labels.map(levelKey));
        const matches = dest.programId
          ? targetClasses.filter((c) =>
              String(c.program_id ?? '') === dest.programId
              && (dest.levelId ? levelOfLabel(levels, dest.programId, c.level)?.id === dest.levelId : keys.has(levelKey(c.level))))
          : [];
        // The label written on the new enrolment: the target year's own spelling when its classes agree on one.
        const spellings = new Set(matches.map((c) => levelKey(c.level)));
        const toLevel = mode === 'same' ? fromLevel : spellings.size === 1 ? String(matches[0].level).trim() : dest.labels[0] ?? null;
        const chosen = classOverride
          ? targetClasses.find((c) => String(c.id) === classOverride) ?? { id: classOverride, name: null, program_id: null, level: null }
          : matches.length === 1 ? matches[0] : null;
        return {
          ...base,
          status: 'ready',
          to: {
            programId: dest.programId,
            programName: dest.programId ? programNames.get(dest.programId) ?? null : null,
            level: toLevel,
            classId: chosen ? String(chosen.id) : null,
            className: chosen?.name ?? null,
            matchingClasses: matches.length,
            isRedoublant: mode === 'same' && dest.programId === fromProgramId,
          },
        };
      });
      return { targetAcademicYearId: target, items };
    });

    /**
     * Scolarité › level progression: every level the school has, with its rule. A class label
     * nobody attached to a level yet is listed too (id null), so it can be configured.
     */
    reg.onRequest('listLevelProgressions', 1, async (_payload, ctx) => {
      const [levels, classLabels, programs] = await Promise.all([readLevels(ctx.db), readClassLabels(ctx), readPrograms(ctx)]);
      const byId = new Map(levels.map((l) => [l.id, l]));
      const goneNames = new Map<string, string | null>();
      await Promise.all(
        [...new Set(levels.map((l) => l.programId).filter((id) => !programs.has(id)))].map(async (id) => {
          const res = await ctx.request('programs', 'getById', 1, { id, includeDeleted: true });
          goneNames.set(id, res.ok ? (res.payload as { program?: { name?: string } | null })?.program?.name ?? null : null);
        }),
      );
      const out: LevelProgressionRow[] = levels.map((l) => {
        const next = l.nextLevelId ? byId.get(l.nextLevelId) : null;
        const status = !programs.has(l.programId) ? 'unavailable'
          : l.end ? 'end'
          : !l.nextLevelId ? 'unconfigured'
          : next && next.labels.length && programs.has(next.programId) ? 'configured' : 'unavailable';
        return {
          id: l.id, programId: l.programId,
          programName: programs.get(l.programId)?.name ?? goneNames.get(l.programId) ?? null,
          cycle: programs.get(l.programId)?.cycle ?? null,
          labels: l.labels, hasClasses: (classLabels.get(l.programId) ?? []).some((x) => levelOfLabel([l], l.programId, x)),
          implied: false, nextLevelId: l.nextLevelId, end: l.end, status,
        };
      });
      for (const [programId, labels] of classLabels) {
        const prog = programs.get(programId);
        if (!prog) continue;
        for (const label of labels) {
          if (levelOfLabel(levels, programId, label)) continue;
          out.push({ id: null, programId, programName: prog.name, cycle: prog.cycle, labels: [label], hasClasses: true, implied: false, nextLevelId: null, end: false, status: 'unconfigured' });
        }
      }
      const school = [...classLabels.values()].flat();
      for (const [programId, labels] of classLabels) {
        const prog = programs.get(programId);
        if (!prog) continue;
        const rows = out.filter((r) => r.programId === programId);
        const last = curriculumYears(labels, prog.years);
        for (const r of rows) r.implied = !r.hasClasses && r.labels.some((l) => (levelNumber(l) ?? Infinity) <= last);
        for (const label of missingYearLabels(labels, rows.flatMap((r) => r.labels), school, prog.years)) {
          out.push({ id: null, programId, programName: prog.name, cycle: prog.cycle, labels: [label], hasClasses: false, implied: true, nextLevelId: null, end: false, status: 'unconfigured' });
        }
      }
      out.sort((a, b) => String(a.programName ?? '').localeCompare(String(b.programName ?? '')) || a.programId.localeCompare(b.programId)
        || String(a.labels[0] ?? '').localeCompare(String(b.labels[0] ?? ''), undefined, { numeric: true }));
      return { levels: out };
    });

    /**
     * Saves several rules at once, all or nothing. A source or destination given as a class
     * label gets its level created here. A destination may be a label only OTHER programmes'
     * classes carry (a common core's last year → the specialisations' next one). Refused: a level
     * or programme that does not exist, a label no class carries, a level leading to itself, and
     * any loop the rules would form.
     */
    reg.onRequest('saveLevelProgressions', 1, async (payload, ctx) => {
      const parsed = SaveLevelProgressionsSchema.safeParse(payload ?? {});
      if (!parsed.success) throw new Error(`invalid level progression: ${parsed.error.issues[0]?.message ?? 'bad request'}`);
      const [classLabels, programs] = await Promise.all([readClassLabels(ctx), readPrograms(ctx)]);
      await ctx.tx(async (t) => {
        await t.query(LOCK_LEVELS);
        const levels = await readLevels(t);
        const byId = new Map(levels.map((l) => [l.id, l]));
        const resolve = async (ref: LevelRef, asTarget = false): Promise<ProgressionLevel> => {
          if ('levelId' in ref) {
            const level = byId.get(ref.levelId);
            if (!level) throw new Error('level not found');
            return level;
          }
          const found = levelOfLabel(levels, ref.programId, ref.label);
          if (found) return found;
          if (!programs.has(ref.programId)) throw new Error('invalid level: its programme does not exist');
          const school = [...classLabels.values()].flat();
          const own = classLabels.get(ref.programId) ?? [];
          const offered = [...own, ...missingYearLabels(own, [], school, programs.get(ref.programId)?.years)];
          const labels = asTarget ? [...offered, ...school] : offered;
          const label = labels.find((x) => levelKey(x) === levelKey(ref.label));
          if (!label) throw new Error(`invalid level: no class of ${asTarget ? 'any' : 'this'} programme is at level "${ref.label}"`);
          const row = (await t.query<{ id: string }>('INSERT INTO students__level (program_id) VALUES ($1) RETURNING id::text AS id', [ref.programId]))[0];
          await t.query('INSERT INTO students__level_alias (level_id, program_id, label, label_key) VALUES ($1, $2, $3, $4)', [row.id, ref.programId, label, levelKey(label)]);
          const level: ProgressionLevel = { id: row.id, programId: ref.programId, nextLevelId: null, end: false, labels: [label] };
          levels.push(level);
          byId.set(level.id, level);
          return level;
        };
        const changed = new Set<string>();
        for (const rule of parsed.data.rules) {
          const source = await resolve(rule.source);
          if (changed.has(source.id)) throw new Error('invalid level progression: the same level is given two rules');
          changed.add(source.id);
          if (rule.end) {
            source.end = true;
            source.nextLevelId = null;
          } else if (rule.target) {
            const next = await resolve(rule.target, true);
            if (next.id === source.id) throw new Error('invalid level progression: a level cannot lead to itself');
            if (!programs.has(source.programId) || !programs.has(next.programId)) throw new Error('invalid level progression: the programme no longer exists');
            source.end = false;
            source.nextLevelId = next.id;
          } else {
            source.end = false;
            source.nextLevelId = null;
          }
        }
        const cycle = findProgressionCycle(new Map(levels.map((l) => [l.id, l.nextLevelId])));
        if (cycle) {
          throw new Error(`invalid level progression: these levels lead back to themselves (${cycle.map((id) => byId.get(id)?.labels[0] ?? id).join(' → ')})`);
        }
        for (const id of changed) {
          const level = byId.get(id)!;
          await t.query('UPDATE students__level SET next_level_id = $2, end_of_curriculum = $3, updated_at = now() WHERE id = $1', [level.id, level.nextLevelId, level.end]);
        }
      });
      ctx.logger.info('level progression saved', { rules: parsed.data.rules.length });
      return { saved: parsed.data.rules.length };
    });

    /**
     * The school says that a class label names an existing level of the same programme ("1" is
     * "1A"). Never automatic. A label that already carries its own rule is not moved.
     */
    reg.onRequest('setLevelAlias', 1, async (payload, ctx) => {
      const parsed = LevelAliasSchema.safeParse(payload ?? {});
      if (!parsed.success) throw new Error(`invalid alias: ${parsed.error.issues[0]?.message ?? 'bad request'}`);
      const { programId, label, levelId } = parsed.data;
      const key = levelKey(label);
      const classLabels = await readClassLabels(ctx);
      await ctx.tx(async (t) => {
        await t.query(LOCK_LEVELS);
        const levels = await readLevels(t);
        const level = levels.find((l) => l.id === levelId);
        if (!level) throw new Error('level not found');
        if (level.programId !== programId) throw new Error('invalid alias: a label can only name a level of its own programme');
        const current = levelOfLabel(levels, programId, label);
        if (current?.id === level.id) return;
        if (current) {
          const alone = current.labels.length === 1;
          const used = current.end || !!current.nextLevelId || levels.some((l) => l.nextLevelId === current.id);
          if (alone && used) throw new Error('invalid alias: this label has its own progression rule, or is the next level of another; remove that first');
          await t.query('UPDATE students__level_alias SET level_id = $1 WHERE program_id = $2 AND label_key = $3', [level.id, programId, key]);
          if (alone) await t.query('DELETE FROM students__level WHERE id = $1', [current.id]);
          return;
        }
        const known = (classLabels.get(programId) ?? []).find((x) => levelKey(x) === key);
        if (!known) throw new Error(`invalid alias: no class of this programme is at level "${label}"`);
        await t.query('INSERT INTO students__level_alias (level_id, program_id, label, label_key) VALUES ($1, $2, $3, $4)', [level.id, programId, known, key]);
      });
      return { ok: true };
    });

    /** Detaches a label from its level; the label is then unconfigured again. A level keeps at least one label. */
    reg.onRequest('removeLevelAlias', 1, async (payload, ctx) => {
      const parsed = LevelAliasRemoveSchema.safeParse(payload ?? {});
      if (!parsed.success) throw new Error(`invalid alias: ${parsed.error.issues[0]?.message ?? 'bad request'}`);
      const { programId, label } = parsed.data;
      await ctx.tx(async (t) => {
        await t.query(LOCK_LEVELS);
        const current = levelOfLabel(await readLevels(t), programId, label);
        if (!current) throw new Error('label not found');
        if (current.labels.length === 1) throw new Error('invalid alias: a level must keep at least one label');
        await t.query('DELETE FROM students__level_alias WHERE program_id = $1 AND label_key = $2', [programId, levelKey(label)]);
      });
      return { ok: true };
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
      // The chain crosses academic years by construction.
      const rows = await ctx.db.allYears().query(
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

    // A student submits a request (document / change / other). The row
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
        const before = (await t.query<{ status: string; admin_response: string | null }>(
          'SELECT status, admin_response FROM students__student_request WHERE id = $1 FOR UPDATE', [id]))[0];
        const rows = await t.query<{ id: string; student_id: string; status: string; admin_response: string | null }>(
          `UPDATE students__student_request
              SET status = COALESCE(NULLIF($2, ''), status),
                  admin_response = CASE WHEN $3::boolean THEN $4 ELSE admin_response END,
                  approved_by = CASE WHEN $5::boolean THEN $6 ELSE approved_by END,
                  updated_at = now()
            WHERE id = $1
          RETURNING id, student_id::text AS student_id, status, admin_response`,
          [id, status || null, adminResponse !== null, adminResponse, approvedBy !== null, approvedBy],
        );
        if (!rows[0]) throw new Error('request not found');
        const now = rows[0];
        t.emit('students.request.updated', 1, {
          id, status: status || null, studentId: now.student_id,
          answered: !!now.admin_response?.trim() && now.admin_response !== before?.admin_response,
          statusChanged: now.status !== before?.status,
        });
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

    /*
     * ---- Enrolments (students__enrollment) --------------------------------
     *
     * The per-year academic state of a student, separate from their identity.
     * The table is EMPTY and nothing writes it as part of the ordinary student
     * flows yet: these operations exist so a backfill and dual-write can be
     * built against a real, tested surface rather than inventing one later.
     *
     * `listEnrollments` is deliberately filtered rather than "select all": the
     * table is expected to grow to one row per student per year, so an
     * unfiltered read would be the largest query in the plugin.
     */
    reg.onRequest('listEnrollments', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as Record<string, unknown>;
      const where: string[] = ['deleted_at IS NULL'];
      const params: unknown[] = [];
      for (const [key, col] of [
        ['studentId', 'student_id'],
        ['academicYearId', 'academic_year_id'],
        ['programId', 'program_id'],
        ['cohortId', 'cohort_id'],
        ['status', 'status'],
      ] as const) {
        const v = pick(p, key, col);
        if (v == null || String(v).trim() === '') continue;
        params.push(String(v).trim());
        // student_id is a BIGINT column; compare as text so a string id binds.
        where.push(col === 'student_id' ? `student_id::text = $${params.length}` : `${col} = $${params.length}`);
      }
      const rows = await ctx.db.query<Record<string, unknown>>(
        `SELECT ${ENROLLMENT_COLUMNS} FROM students__enrollment
          WHERE ${where.join(' AND ')} ORDER BY academic_year_id DESC NULLS LAST, id DESC`,
        params,
      );
      return { enrollments: rows };
    });

    reg.onRequest('getEnrollment', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<Record<string, unknown>>(
        `SELECT ${ENROLLMENT_COLUMNS} FROM students__enrollment WHERE id = $1 AND deleted_at IS NULL`,
        [id],
      );
      return { enrollment: rows[0] ?? null };
    });

    /**
     * Create (or revive) one student-year enrolment.
     *
     * Idempotent on (student_id, academic_year_id) via the partial unique index,
     * so a backfill can be re-run: `ON CONFLICT … WHERE deleted_at IS NULL` must
     * name the index's predicate, or Postgres cannot match the arbiter.
     */
    reg.onRequest('createEnrollment', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as Record<string, unknown>;
      const studentId = String(pick(p, 'studentId', 'student_id') ?? '').trim();
      if (!studentId) throw new Error('studentId is required');
      const academicYearId = pick(p, 'academicYearId', 'academic_year_id') != null
        ? String(pick(p, 'academicYearId', 'academic_year_id')).trim() || null
        : await resolveActiveYearId(ctx);

      const row = await ctx.tx(async (t) => {
        const rows = await t.query<Record<string, unknown>>(
          `INSERT INTO students__enrollment (
             student_id, academic_year_id, program_id, cohort_id, status, level_year,
             is_definitive, is_scholarship, is_redoublant, is_cancelled, is_complete,
             has_professional_activity, pre_registration_date, previous_enrollment_id, source
           ) VALUES ($1,$2,$3,$4,COALESCE($5,'registered'),$6,$7,$8,$9,$10,$11,$12,$13,$14,COALESCE($15,'app'))
           ON CONFLICT (student_id, academic_year_id) WHERE deleted_at IS NULL
             DO UPDATE SET updated_at = now()
           RETURNING ${ENROLLMENT_COLUMNS}`,
          [
            studentId, academicYearId,
            toNullable(pick(p, 'programId', 'program_id')),
            toNullable(pick(p, 'cohortId', 'cohort_id')),
            toNullable(pick(p, 'status', 'status')),
            toNullable(pick(p, 'levelYear', 'level_year')),
            toNullable(pick(p, 'isDefinitive', 'is_definitive')),
            toNullable(pick(p, 'isScholarship', 'is_scholarship')),
            toNullable(pick(p, 'isRedoublant', 'is_redoublant')),
            toNullable(pick(p, 'isCancelled', 'is_cancelled')),
            toNullable(pick(p, 'isComplete', 'is_complete')),
            toNullable(pick(p, 'hasProfessionalActivity', 'has_professional_activity')),
            toNullable(pick(p, 'preRegistrationDate', 'pre_registration_date')),
            toNullable(pick(p, 'previousEnrollmentId', 'previous_enrollment_id')),
            toNullable(pick(p, 'source', 'source')),
          ],
        );
        return rows[0];
      });
      ctx.logger.info('enrollment created', { id: row.id, student_id: row.student_id });
      return { enrollment: row };
    });

    /** Patch one enrolment; only the columns present in the payload are written. */
    reg.onRequest('updateEnrollment', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as Record<string, unknown>;
      const id = String(p.id ?? '').trim();
      if (!id) throw new Error('id is required');
      const sets: string[] = [];
      const params: unknown[] = [id];
      for (const [key, col] of [
        ['academicYearId', 'academic_year_id'], ['programId', 'program_id'], ['cohortId', 'cohort_id'],
        ['status', 'status'], ['levelYear', 'level_year'], ['isDefinitive', 'is_definitive'],
        ['isScholarship', 'is_scholarship'], ['isRedoublant', 'is_redoublant'],
        ['isCancelled', 'is_cancelled'], ['isComplete', 'is_complete'],
        ['hasProfessionalActivity', 'has_professional_activity'],
        ['preRegistrationDate', 'pre_registration_date'],
      ] as const) {
        if (!(key in p) && !(col in p)) continue;
        params.push(toNullable(pick(p, key, col)));
        sets.push(`${col} = $${params.length}`);
      }
      if (!sets.length) throw new Error('at least one field is required');
      const rows = await ctx.db.query<Record<string, unknown>>(
        `UPDATE students__enrollment SET ${sets.join(', ')}, updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL RETURNING ${ENROLLMENT_COLUMNS}`,
        params,
      );
      if (!rows[0]) throw new Error('enrollment not found');
      return { enrollment: rows[0] };
    });

    /** Soft delete, matching every other entity in this plugin. */
    reg.onRequest('deleteEnrollment', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{ id: string }>(
        'UPDATE students__enrollment SET deleted_at = now(), updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id',
        [id],
      );
      if (!rows[0]) throw new Error('enrollment not found');
      return { id: rows[0].id, deleted: true };
    });

    // Consume our own event — proof the backbone delivers it.
    reg.onEvent('students.student.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: student.created', { id: payload.id });
    });
  },
};

export default students;
