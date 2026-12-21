import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  CreateSeanceSchema,
  UpdateSeanceSchema,
  GetSeancesSchema,
  WeekPlanningSchema,
  DuplicateSeanceSchema,
  CheckSeanceConflictsSchema,
  CancelSeanceOccurrenceSchema,
  RestoreSeanceOccurrenceSchema,
  SetSeanceSlotsSchema,
  DEFAULT_SEANCE_SLOTS,
  SeanceSlotResponse,
  SeanceResponse,
  SeanceConflict,
  SeanceConflictKind,
  SeanceOccurrence,
  WeekPlanningDay,
  WeekPlanningResponse,
  WeekParity,
  WEEK_PARITIES,
  seanceDayOfWeek,
  ONLINE_SEANCE_LABEL,
} from '@eduscola/contracts';

/**
 * Planning — weekly class sessions ("séances").
 *
 * A séance is a RECURRING WEEKLY TEMPLATE (day-of-week + start/end time), bound
 * to an academic year. `weekPlanning` expands the templates onto the concrete
 * dates of one week, which is where holidays and per-date cancellations apply.
 * See packages/contracts/src/planning.ts for the model rationale.
 *
 * Owns two tables in each tenant schema:
 *  - planning__seance           : the weekly templates (soft-deleted).
 *  - planning__seance_exception : one cancelled DATE of one séance.
 *
 * Every reference to another module (matière/professeur/classe/salle) is a
 * plain TEXT column with NO database foreign key — those rows belong to the
 * courses/teachers/classes/scheduling plugins and are resolved over the bus.
 * A DB-level FK would couple two plugins' schemas, which the boundaries gate
 * forbids and which would break any tenant that has one plugin but not another.
 *
 * `dayOfWeek` is 1 = Monday … 7 = Sunday here, NOT the 0-6 that
 * scheduling__timetable_slot uses. Nothing copies a day number between the two.
 */

// ------------------------------------------------------------------- rows ----

interface SeanceRow {
  id: string;
  matiere_id: string | null;
  matiere_label: string | null;
  professeur_id: string | null;
  classe_id: string;
  academic_year_id: string;
  salle_id: string | null;
  is_online: boolean;
  day_of_week: number;
  start_time: string;
  end_time: string;
  week_parity: WeekParity;
  valid_from: string | null;
  valid_to: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * TIME renders as 'HH:MM' and DATE as 'YYYY-MM-DD' so the whole module compares
 * them as plain strings — lexicographic order matches chronological order for
 * both formats, which is what makes the overlap test below a simple `<`.
 *
 * Exception: "00:00" as an END time means midnight = end of day.  Treat it as
 * "24:00" for ordering so that a late session like 21:00–00:00 is valid.
 */
function timeOrderOk(start: string, end: string): boolean {
  const normalEnd = end === '00:00' ? '24:00' : end;
  return normalEnd > start;
}
const SEANCE_COLUMNS = `id, matiere_id, matiere_label, professeur_id, classe_id,
  academic_year_id, salle_id, is_online,
  day_of_week,
  to_char(start_time, 'HH24:MI') AS start_time,
  to_char(end_time, 'HH24:MI') AS end_time,
  week_parity,
  valid_from::text AS valid_from,
  valid_to::text AS valid_to,
  notes, created_at, updated_at`;

// -------------------------------------------------------- name resolution ----

/**
 * Resolve display names for a set of ids from another plugin, deduped and
 * best-effort: a plugin that is down or does not know an id yields no entry and
 * the séance renders with a null name, rather than the whole grid failing.
 */
async function resolveNames(
  ctx: PluginExecutionContext,
  targetPlugin: string,
  operation: string,
  envelopeKey: string,
  ids: Array<string | null>,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const id of new Set(ids.filter((x): x is string => !!x))) {
    const res = await ctx.request(targetPlugin, operation, 1, { id });
    if (!res.ok) continue;
    const entity = (res.payload as Record<string, { name?: unknown } | null | undefined>)[envelopeKey];
    if (entity && entity.name != null) map.set(id, String(entity.name));
  }
  return map;
}

/** Attach matière/professeur/classe/salle names to a batch of rows. */
async function toSeances(ctx: PluginExecutionContext, rows: SeanceRow[]): Promise<SeanceResponse[]> {
  if (!rows.length) return [];
  const matieres = await resolveNames(ctx, 'courses', 'getById', 'course', rows.map((r) => r.matiere_id));
  const profs = await resolveNames(ctx, 'teachers', 'getById', 'teacher', rows.map((r) => r.professeur_id));
  const classes = await resolveNames(ctx, 'classes', 'getById', 'class', rows.map((r) => r.classe_id));
  const salles = await resolveNames(ctx, 'scheduling', 'getRoom', 'room', rows.map((r) => r.salle_id));
  return rows.map((r) => ({
    id: String(r.id),
    matiereId: r.matiere_id ?? null,
    matiereLabel: r.matiere_label ?? null,
    matiereName: r.matiere_label ?? (r.matiere_id ? matieres.get(r.matiere_id) ?? null : null),
    professeurId: r.professeur_id ?? null,
    professeurName: r.professeur_id ? profs.get(r.professeur_id) ?? null : null,
    classeId: r.classe_id,
    classeName: classes.get(r.classe_id) ?? null,
    academicYearId: r.academic_year_id,
    salleId: r.is_online ? null : r.salle_id,
    salleName: r.is_online ? ONLINE_SEANCE_LABEL : r.salle_id ? salles.get(r.salle_id) ?? null : null,
    online: !!r.is_online,
    dayOfWeek: r.day_of_week,
    startTime: r.start_time,
    endTime: r.end_time,
    weekParity: (WEEK_PARITIES as readonly string[]).includes(r.week_parity) ? r.week_parity : 'all',
    validFrom: r.valid_from,
    validTo: r.valid_to,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

/**
 * Refuse a reference the owning plugin actively reports as unknown.
 *
 * Deliberately three-state: a FAILED bus call (plugin disabled, down, or the
 * tenant does not run it) is NOT treated as "does not exist" — only a
 * successful reply carrying a null entity is. Otherwise one module being
 * unavailable would make every séance unsaveable.
 */
async function assertExists(
  ctx: PluginExecutionContext,
  targetPlugin: string,
  operation: string,
  envelopeKey: string,
  id: string,
  label: string,
): Promise<void> {
  const res = await ctx.request(targetPlugin, operation, 1, { id });
  if (!res.ok) return; // cannot tell — let the write through
  const entity = (res.payload as Record<string, unknown>)[envelopeKey];
  if (entity === null || entity === undefined) throw new Error(`${label} introuvable`);
}

// ------------------------------------------------------------ date helpers ---

const pad2 = (n: number) => String(n).padStart(2, '0');
const isoDate = (d: Date) => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;

// Weekday derivation lives in @eduscola/contracts (day-of-week.ts), shared
// with the scheduling plugin's timetable slots — see that file for why.
const dayOfWeekFor = seanceDayOfWeek;

/** The Monday of the week containing `date`, as YYYY-MM-DD. */
function mondayOf(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return isoDate(d);
}

/** `date` shifted by `days`, as YYYY-MM-DD. */
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return isoDate(d);
}

/**
 * ISO 8601 week number — the week owning the Thursday. This is what makes
 * "semaine paire / impaire" agree with the printed French academic calendar;
 * a naive "days since 1 Jan / 7" does not.
 */
function isoWeekOf(date: string): number {
  const d = new Date(`${date}T00:00:00Z`);
  const target = new Date(d);
  target.setUTCDate(target.getUTCDate() + 3 - ((target.getUTCDay() + 6) % 7));
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  firstThursday.setUTCDate(firstThursday.getUTCDate() + 3 - ((firstThursday.getUTCDay() + 6) % 7));
  return 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 24 * 3600 * 1000));
}

const parityOfWeek = (date: string): 'even' | 'odd' => (isoWeekOf(date) % 2 === 0 ? 'even' : 'odd');

/** Do two week-parities ever land in the same physical week? */
const parityMeets = (a: WeekParity, b: WeekParity): boolean => a === 'all' || b === 'all' || a === b;

/** Does a séance's validity window (NULL = unbounded) overlap another's? */
function windowsOverlap(
  aFrom: string | null,
  aTo: string | null,
  bFrom: string | null,
  bTo: string | null,
): boolean {
  if (aTo && bFrom && aTo < bFrom) return false;
  if (bTo && aFrom && bTo < aFrom) return false;
  return true;
}

// ---------------------------------------------------------------- conflicts --

interface ConflictArgs {
  academicYearId: string;
  professeurId?: string | null;
  classeId?: string | null;
  salleId?: string | null;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  weekParity: WeekParity;
  validFrom?: string | null;
  validTo?: string | null;
  excludeSeanceId?: string | null;
}

/**
 * Séances that clash with a proposed one.
 *
 * Scoped to the SAME academic year on purpose: two séances on Monday 09:00 in
 * 2025/26 and 2026/27 describe different school years and never coexist, so
 * comparing across years would make every year-rollover look fully booked.
 */
async function findConflicts(ctx: PluginExecutionContext, args: ConflictArgs): Promise<Array<{ kind: SeanceConflictKind; row: SeanceRow }>> {
  const params: unknown[] = [args.academicYearId, args.dayOfWeek, args.startTime, args.endTime];
  let sql = `SELECT ${SEANCE_COLUMNS} FROM planning__seance
              WHERE deleted_at IS NULL
                AND academic_year_id = $1
                AND day_of_week = $2
                AND (start_time - time '00:00') < (CASE WHEN $4::text = '00:00' THEN interval '24 hours' ELSE $4::time - time '00:00' END)
                AND (CASE WHEN end_time = '00:00'::time THEN interval '24 hours' ELSE end_time - time '00:00' END) > ($3::time - time '00:00')`;
  if (args.excludeSeanceId) {
    params.push(args.excludeSeanceId);
    sql += ` AND id <> $${params.length}`;
  }
  const candidates = await ctx.db.query<SeanceRow>(sql, params);

  const out: Array<{ kind: SeanceConflictKind; row: SeanceRow }> = [];
  for (const c of candidates) {
    if (!parityMeets(args.weekParity, c.week_parity)) continue;
    if (!windowsOverlap(args.validFrom ?? null, args.validTo ?? null, c.valid_from, c.valid_to)) continue;
    // A person cannot be in two rooms; a class cannot sit two lessons; a room
    // cannot hold two groups. Reported in that order — the professeur is the
    // constraint a scheduler most often has to work around.
    if (args.professeurId && c.professeur_id && c.professeur_id === args.professeurId) out.push({ kind: 'professeur', row: c });
    else if (args.classeId && c.classe_id === args.classeId) out.push({ kind: 'classe', row: c });
    else if (args.salleId && c.salle_id && c.salle_id === args.salleId) out.push({ kind: 'salle', row: c });
  }
  return out;
}

async function conflictsFor(ctx: PluginExecutionContext, args: ConflictArgs): Promise<SeanceConflict[]> {
  const found = await findConflicts(ctx, args);
  if (!found.length) return [];
  const seances = await toSeances(ctx, found.map((f) => f.row));
  return found.map((f, i) => ({ kind: f.kind, seance: seances[i] }));
}

const fetchRow = (ctx: PluginExecutionContext, id: string) =>
  ctx.db
    .query<SeanceRow>(`SELECT ${SEANCE_COLUMNS} FROM planning__seance WHERE id = $1 AND deleted_at IS NULL`, [id])
    .then((r) => r[0] ?? null);

// ----------------------------------------------------------------- plugin ----

const planning: PluginModule = {
  manifest: {
    id: 'planning',
    name: 'Planning',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'planning' },
    publishes: [
      { type: 'planning.seance.created', version: 1 },
      { type: 'planning.seance.updated', version: 1 },
      { type: 'planning.seance.deleted', version: 1 },
      // 3-segment rule: 'seance-occurrence', not dotted 'seance.occurrence'.
      { type: 'planning.seance-occurrence.cancelled', version: 1 },
      { type: 'planning.seance-occurrence.restored', version: 1 },
    ],
    subscribes: [],
    rpc: [
      { operation: 'createSeance', version: 1 },
      { operation: 'listSeances', version: 1 },
      { operation: 'getSeance', version: 1 },
      { operation: 'updateSeance', version: 1 },
      { operation: 'deleteSeance', version: 1 },
      { operation: 'duplicateSeance', version: 1 },
      { operation: 'checkConflicts', version: 1 },
      { operation: 'weekPlanning', version: 1 },
      { operation: 'cancelOccurrence', version: 1 },
      { operation: 'restoreOccurrence', version: 1 },
      { operation: 'listSlots', version: 1 },
      { operation: 'setSlots', version: 1 },
    ],
    entitlement: 'planning',
    marketplace: {
      displayName: 'Timetable Planning',
      description: 'Create and manage recurring timetables, slots and planning conflicts.',
      category: 'academic',
      subscriptionFeature: 'timetabling',
    },
    migrations: [
      {
        // matiere_id/professeur_id/classe_id/academic_year_id/salle_id are plain
        // TEXT references into the courses/teachers/classes/scheduling plugins,
        // resolved over the bus. No DB FK — those tables belong to other plugins.
        //
        // Note there is deliberately NO unique index on (classe_id, start_time)
        // or its siblings: a séance is a weekly template with a DURATION, so two
        // sessions clash when their intervals OVERLAP, which an equality-based
        // unique index cannot express (09:00-10:30 and 09:30-11:00 would both
        // pass). Overlap is enforced in findConflicts() instead, which is also
        // what lets an Admin knowingly force one through.
        id: '0001_planning_seance',
        up: `
          CREATE TABLE IF NOT EXISTS planning__seance (
            id               BIGSERIAL PRIMARY KEY,
            matiere_id       TEXT NOT NULL,
            professeur_id    TEXT,
            classe_id        TEXT NOT NULL,
            academic_year_id TEXT NOT NULL,
            salle_id         TEXT,
            day_of_week      INTEGER NOT NULL,
            start_time       TIME NOT NULL,
            end_time         TIME NOT NULL,
            week_parity      TEXT NOT NULL DEFAULT 'all',
            valid_from       DATE,
            valid_to         DATE,
            notes            TEXT,
            deleted_at       TIMESTAMPTZ,
            created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_planning__seance_year ON planning__seance (academic_year_id);
          CREATE INDEX IF NOT EXISTS idx_planning__seance_classe ON planning__seance (classe_id);
          CREATE INDEX IF NOT EXISTS idx_planning__seance_professeur ON planning__seance (professeur_id);
          CREATE INDEX IF NOT EXISTS idx_planning__seance_salle ON planning__seance (salle_id);
          CREATE INDEX IF NOT EXISTS idx_planning__seance_day ON planning__seance (day_of_week, start_time);
          CREATE TABLE IF NOT EXISTS planning__seance_exception (
            id         BIGSERIAL PRIMARY KEY,
            seance_id  BIGINT NOT NULL REFERENCES planning__seance(id) ON DELETE CASCADE,
            date       DATE NOT NULL,
            reason     TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (seance_id, date)
          );
          CREATE INDEX IF NOT EXISTS idx_planning__seance_exception_date ON planning__seance_exception (date);`,
        down: `
          DROP TABLE IF EXISTS planning__seance_exception;
          DROP TABLE IF EXISTS planning__seance;`,
      },
      {
        // Feedback #481: the school's named time slots ("Séance 1 · 08:30–10:00").
        // A shortcut for the séance form's start/end — a séance stores plain times
        // and never references a slot, so editing a slot rewrites no séance.
        id: '0002_planning_slot',
        up: `
          CREATE TABLE IF NOT EXISTS planning__slot (
            id         BIGSERIAL PRIMARY KEY,
            label      TEXT NOT NULL,
            day_group  TEXT NOT NULL,
            start_time TIME NOT NULL,
            end_time   TIME NOT NULL,
            position   INTEGER NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_planning__slot_group ON planning__slot (day_group, position);`,
        down: `DROP TABLE IF EXISTS planning__slot;`,
      },
      {
        // An online séance (Teams) sits in no room. Kept as a flag, not a pseudo-room id,
        // so it never takes part in room-conflict checks and a room list never has to
        // carry a fake entry.
        id: '0003_seance_online',
        up: `ALTER TABLE planning__seance ADD COLUMN IF NOT EXISTS is_online BOOLEAN NOT NULL DEFAULT false;`,
        down: `ALTER TABLE planning__seance DROP COLUMN IF EXISTS is_online;`,
      },
      {
        // Feedback #27: allow séances without a teacher assigned yet.
        id: '0004_seance_teacher_optional',
        up: `ALTER TABLE planning__seance ALTER COLUMN professeur_id DROP NOT NULL;`,
        down: `ALTER TABLE planning__seance ALTER COLUMN professeur_id SET NOT NULL;`,
      },
      {
        // A séance may teach a PERSONALISED subject that has no course record
        // ("Matière personnalisée"): `matiere_label` holds its name and
        // `matiere_id` stays NULL. An ordinary séance keeps its course id.
        id: '0005_seance_custom_subject',
        up: `
          ALTER TABLE planning__seance ALTER COLUMN matiere_id DROP NOT NULL;
          ALTER TABLE planning__seance ADD COLUMN IF NOT EXISTS matiere_label TEXT;`,
        down: `ALTER TABLE planning__seance DROP COLUMN IF EXISTS matiere_label;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    // =====================================================================
    // Create
    // =====================================================================
    reg.onRequest('createSeance', 1, async (payload, ctx) => {
      const parsed = CreateSeanceSchema.safeParse(payload);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'séance invalide');
      const s = parsed.data;
      // Online → no room, so it can never clash on one.
      const online = s.online === true;
      const salleId = online ? null : s.salleId ?? null;

      if (s.matiereId) await assertExists(ctx, 'courses', 'getById', 'course', s.matiereId, 'Matière');
      if (s.professeurId) await assertExists(ctx, 'teachers', 'getById', 'teacher', s.professeurId, 'Professeur');
      await assertExists(ctx, 'classes', 'getById', 'class', s.classeId, 'Classe');

      const conflicts = await conflictsFor(ctx, {
        academicYearId: s.academicYearId,
        professeurId: s.professeurId ?? null,
        classeId: s.classeId,
        salleId,
        dayOfWeek: s.dayOfWeek,
        startTime: s.startTime,
        endTime: s.endTime,
        weekParity: s.weekParity,
        validFrom: s.validFrom ?? null,
        validTo: s.validTo ?? null,
      });
      // Blocked, not thrown: the caller needs the clashing séances themselves to
      // show them, and an Error only carries a message.
      if (conflicts.length && !s.force) return { seance: null, conflicts };

      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO planning__seance
             (matiere_id, matiere_label, professeur_id, classe_id, academic_year_id, salle_id, is_online,
              day_of_week, start_time, end_time, week_parity, valid_from, valid_to, notes)
           VALUES ($1, $14, $2, $3, $4, $5, $13, $6, $7::time, $8::time, $9, $10::date, $11::date, $12)
           RETURNING id`,
          [
            s.matiereId ?? null,
            s.professeurId ?? null,
            s.classeId,
            s.academicYearId,
            salleId,
            s.dayOfWeek,
            s.startTime,
            s.endTime,
            s.weekParity,
            s.validFrom ?? null,
            s.validTo ?? null,
            s.notes ?? null,
            online,
            s.matiereLabel ?? null,
          ],
        );
        const newId = String(rows[0].id);
        t.emit('planning.seance.created', 1, { id: newId, classeId: s.classeId, professeurId: s.professeurId ?? null });
        return newId;
      });

      const row = await fetchRow(ctx, id);
      const [seance] = await toSeances(ctx, row ? [row] : []);
      return { seance: seance ?? null, conflicts };
    });

    // =====================================================================
    // Read
    // =====================================================================
    reg.onRequest('listSeances', 1, async (payload, ctx) => {
      const parsed = GetSeancesSchema.safeParse(payload ?? {});
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'filtre invalide');
      const f = parsed.data;
      const where: string[] = ['deleted_at IS NULL'];
      const params: unknown[] = [];
      const eq = (column: string, value: string | number | undefined) => {
        if (value === undefined) return;
        params.push(value);
        where.push(`${column} = $${params.length}`);
      };
      eq('academic_year_id', f.academicYearId);
      eq('classe_id', f.classeId);
      eq('professeur_id', f.professeurId);
      eq('matiere_id', f.matiereId);
      eq('salle_id', f.salleId);
      eq('day_of_week', f.dayOfWeek);
      const rows = await ctx.db.query<SeanceRow>(
        `SELECT ${SEANCE_COLUMNS} FROM planning__seance
          WHERE ${where.join(' AND ')}
          ORDER BY day_of_week ASC, start_time ASC, id ASC`,
        params,
      );
      return { seances: await toSeances(ctx, rows) };
    });

    reg.onRequest('getSeance', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchRow(ctx, id);
      if (!row) return { seance: null };
      const [seance] = await toSeances(ctx, [row]);
      return { seance };
    });

    // =====================================================================
    // Update
    // =====================================================================
    reg.onRequest('updateSeance', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const { id: _ignored, ...rest } = payload as Record<string, unknown>;
      const parsed = UpdateSeanceSchema.safeParse(rest);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'mise à jour invalide');
      const p = parsed.data;

      const current = await fetchRow(ctx, id);
      if (!current) throw new Error('séance not found');

      // Conflicts are evaluated against the séance as it WILL BE, so a patch that
      // only moves the time is still checked against the unchanged teacher/room.
      // `online` wins over a room; choosing a room (without saying otherwise) ends 'online'.
      const online = p.online !== undefined ? p.online : p.salleId ? false : undefined;
      const nextSalle = online === true ? null : p.salleId === undefined ? current.salle_id : p.salleId;
      const next = {
        academicYearId: p.academicYearId ?? current.academic_year_id,
        professeurId: p.professeurId === undefined ? current.professeur_id : p.professeurId,
        classeId: p.classeId ?? current.classe_id,
        salleId: nextSalle,
        dayOfWeek: p.dayOfWeek ?? current.day_of_week,
        startTime: p.startTime ?? current.start_time,
        endTime: p.endTime ?? current.end_time,
        weekParity: p.weekParity ?? current.week_parity,
        validFrom: p.validFrom === undefined ? current.valid_from : p.validFrom,
        validTo: p.validTo === undefined ? current.valid_to : p.validTo,
      };
      if (!timeOrderOk(next.startTime, next.endTime)) throw new Error("l'heure de fin doit suivre l'heure de début");

      if (p.professeurId) await assertExists(ctx, 'teachers', 'getById', 'teacher', p.professeurId, 'Professeur');
      if (p.matiereId) await assertExists(ctx, 'courses', 'getById', 'course', p.matiereId, 'Matière');
      if (p.classeId) await assertExists(ctx, 'classes', 'getById', 'class', p.classeId, 'Classe');

      const conflicts = await conflictsFor(ctx, { ...next, excludeSeanceId: id });
      if (conflicts.length && !p.force) return { seance: null, conflicts };

      const sets: string[] = [];
      const params: unknown[] = [];
      const set = (column: string, value: unknown, cast = '') => {
        if (value === undefined) return;
        params.push(value);
        sets.push(`${column} = $${params.length}${cast}`);
      };
      set('matiere_id', p.matiereId);
      set('matiere_label', p.matiereLabel);
      set('professeur_id', p.professeurId);
      set('classe_id', p.classeId);
      set('academic_year_id', p.academicYearId);
      set('salle_id', online === true ? null : p.salleId);
      set('is_online', online);
      set('day_of_week', p.dayOfWeek);
      set('start_time', p.startTime, '::time');
      set('end_time', p.endTime, '::time');
      set('week_parity', p.weekParity);
      set('valid_from', p.validFrom, '::date');
      set('valid_to', p.validTo, '::date');
      set('notes', p.notes);
      if (!sets.length) throw new Error('au moins un champ est requis');
      // Visible to the class: another day, time, room, subject, teacher or period. Not the notes.
      const visible =
        next.dayOfWeek !== current.day_of_week || next.startTime !== current.start_time || next.endTime !== current.end_time ||
        next.weekParity !== current.week_parity || next.classeId !== current.classe_id || next.professeurId !== current.professeur_id ||
        next.validFrom !== current.valid_from || next.validTo !== current.valid_to ||
        (online ?? current.is_online) !== current.is_online || next.salleId !== current.salle_id ||
        (p.matiereId !== undefined && p.matiereId !== current.matiere_id) ||
        (p.matiereLabel !== undefined && p.matiereLabel !== current.matiere_label);
      sets.push('updated_at = now()');
      params.push(id);

      await ctx.tx(async (t) => {
        await t.query(`UPDATE planning__seance SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
        t.emit('planning.seance.updated', 1, { id, classeId: next.classeId, previousClasseId: current.classe_id, visible });
      });

      const row = await fetchRow(ctx, id);
      const [seance] = await toSeances(ctx, row ? [row] : []);
      return { seance: seance ?? null, conflicts };
    });

    // =====================================================================
    // Delete — soft, so an occurrence already reported on stays explicable
    // =====================================================================
    reg.onRequest('deleteSeance', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<Pick<SeanceRow, 'id' | 'classe_id' | 'matiere_id' | 'matiere_label' | 'valid_to'>>(
          `UPDATE planning__seance SET deleted_at = now(), updated_at = now()
            WHERE id = $1 AND deleted_at IS NULL
            RETURNING id, classe_id, matiere_id, matiere_label, to_char(valid_to, 'YYYY-MM-DD') AS valid_to`,
          [id],
        );
        if (!rows[0]) throw new Error('séance not found');
        const gone = rows[0]; // no longer readable: the event carries what the class needs
        t.emit('planning.seance.deleted', 1, { id, classeId: gone.classe_id, matiereId: gone.matiere_id, matiereLabel: gone.matiere_label, validTo: gone.valid_to });
      });
      return { id, deleted: true };
    });

    // =====================================================================
    // Duplicate — the intended way to build a term out of one good séance
    // =====================================================================
    reg.onRequest('duplicateSeance', 1, async (payload, ctx) => {
      const parsed = DuplicateSeanceSchema.safeParse(payload);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'duplication invalide');
      const d = parsed.data;
      const src = await fetchRow(ctx, d.id);
      if (!src) throw new Error('séance not found');

      const dayOfWeek = d.dayOfWeek ?? src.day_of_week;
      const startTime = d.startTime ?? src.start_time;
      const endTime = d.endTime ?? src.end_time;
      const weekParity = d.weekParity ?? src.week_parity;
      if (!timeOrderOk(startTime, endTime)) throw new Error("l'heure de fin doit suivre l'heure de début");

      const conflicts = await conflictsFor(ctx, {
        academicYearId: src.academic_year_id,
        professeurId: src.professeur_id ?? null,
        classeId: src.classe_id,
        salleId: src.is_online ? null : src.salle_id,
        dayOfWeek,
        startTime,
        endTime,
        weekParity,
        validFrom: src.valid_from,
        validTo: src.valid_to,
      });
      if (conflicts.length && !d.force) return { seance: null, conflicts };

      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO planning__seance
             (matiere_id, matiere_label, professeur_id, classe_id, academic_year_id, salle_id, is_online,
              day_of_week, start_time, end_time, week_parity, valid_from, valid_to, notes)
           VALUES ($1, $14, $2, $3, $4, $5, $13, $6, $7::time, $8::time, $9, $10::date, $11::date, $12)
           RETURNING id`,
          [
            src.matiere_id,
            src.professeur_id,
            src.classe_id,
            src.academic_year_id,
            src.salle_id,
            dayOfWeek,
            startTime,
            endTime,
            weekParity,
            src.valid_from,
            src.valid_to,
            src.notes,
            !!src.is_online,
            src.matiere_label,
          ],
        );
        const newId = String(rows[0].id);
        t.emit('planning.seance.created', 1, { id: newId, duplicatedFrom: d.id });
        return newId;
      });

      const row = await fetchRow(ctx, id);
      const [seance] = await toSeances(ctx, row ? [row] : []);
      return { seance: seance ?? null, conflicts };
    });

    // =====================================================================
    // Conflict preview (no write)
    // =====================================================================
    reg.onRequest('checkConflicts', 1, async (payload, ctx) => {
      const parsed = CheckSeanceConflictsSchema.safeParse(payload);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'vérification invalide');
      const c = parsed.data;
      if (!timeOrderOk(c.startTime, c.endTime)) throw new Error("l'heure de fin doit suivre l'heure de début");
      const conflicts = await conflictsFor(ctx, {
        academicYearId: c.academicYearId,
        professeurId: c.professeurId ?? null,
        classeId: c.classeId ?? null,
        salleId: c.salleId ?? null,
        dayOfWeek: c.dayOfWeek,
        startTime: c.startTime,
        endTime: c.endTime,
        weekParity: c.weekParity,
        validFrom: c.validFrom ?? null,
        validTo: c.validTo ?? null,
        excludeSeanceId: c.excludeSeanceId ?? null,
      });
      return { hasConflict: conflicts.length > 0, conflicts };
    });

    // =====================================================================
    // Week expansion — the weekly grid's data source
    // =====================================================================
    reg.onRequest('weekPlanning', 1, async (payload, ctx) => {
      const parsed = WeekPlanningSchema.safeParse(payload);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'semaine invalide');
      const q = parsed.data;
      const weekStart = mondayOf(q.weekStart);
      const dayCount = q.includeWeekend ? 7 : 5;
      const weekEnd = addDays(weekStart, dayCount - 1);
      const weekParity = parityOfWeek(weekStart);

      const where: string[] = ['deleted_at IS NULL'];
      const params: unknown[] = [];
      const eq = (column: string, value: string | number | undefined) => {
        if (value === undefined) return;
        params.push(value);
        where.push(`${column} = $${params.length}`);
      };
      eq('academic_year_id', q.academicYearId);
      eq('classe_id', q.classeId);
      eq('professeur_id', q.professeurId);
      eq('matiere_id', q.matiereId);
      eq('salle_id', q.salleId);
      eq('day_of_week', q.dayOfWeek);
      // Only séances that ever run this week: parity must meet, and the validity
      // window must reach it. Narrowing here keeps the name-resolution below
      // proportional to what is actually displayed.
      params.push(weekParity);
      where.push(`(week_parity = 'all' OR week_parity = $${params.length})`);
      params.push(weekEnd);
      where.push(`(valid_from IS NULL OR valid_from <= $${params.length}::date)`);
      params.push(weekStart);
      where.push(`(valid_to IS NULL OR valid_to >= $${params.length}::date)`);

      const rows = await ctx.db.query<SeanceRow>(
        `SELECT ${SEANCE_COLUMNS} FROM planning__seance
          WHERE ${where.join(' AND ')}
          ORDER BY start_time ASC, id ASC`,
        params,
      );
      const seances = await toSeances(ctx, rows);

      // Holidays come from the scheduling plugin's calendar — best-effort, so a
      // tenant without it simply sees no holiday suppression.
      const holidays = new Map<string, { id: string; title: string; type: string }>();
      const eventsRes = await ctx.request('scheduling', 'listEvents', 1, { from: weekStart, to: weekEnd });
      if (eventsRes.ok) {
        const events = (eventsRes.payload as { events?: Array<{ id?: unknown; title?: unknown; date?: unknown; endDate?: unknown; type?: unknown }> }).events ?? [];
        for (const e of events) {
          const type = String(e.type ?? '');
          if (type !== 'holiday' && type !== 'break') continue;
          const date = String(e.date ?? '').slice(0, 10);
          if (!date) continue;
          // A multi-day holiday/break (feedback #504) closes every day of its period inside the window.
          const last = String(e.endDate ?? '').slice(0, 10) || date;
          for (let d = date < weekStart ? weekStart : date; d <= last && d <= weekEnd; d = addDays(d, 1)) {
            if (!holidays.has(d)) holidays.set(d, { id: String(e.id ?? ''), title: String(e.title ?? ''), type });
          }
        }
      }

      const exceptions = new Map<string, string | null>();
      if (rows.length) {
        const exRows = await ctx.db.query<{ seance_id: string; date: string; reason: string | null }>(
          `SELECT seance_id::text AS seance_id, date::text AS date, reason
             FROM planning__seance_exception
            WHERE date BETWEEN $1::date AND $2::date
              AND seance_id::text = ANY($3::text[])`,
          [weekStart, weekEnd, rows.map((r) => String(r.id))],
        );
        for (const e of exRows) exceptions.set(`${e.seance_id}|${e.date}`, e.reason);
      }

      const days: WeekPlanningDay[] = [];
      for (let i = 0; i < dayCount; i++) {
        const date = addDays(weekStart, i);
        const dayOfWeek = dayOfWeekFor(date);
        const holiday = holidays.get(date) ?? null;
        // A holiday empties the day rather than striking each session through:
        // the school is closed, so nothing ran, and listing sessions would
        // invite someone to mark attendance for them.
        const occurrences: SeanceOccurrence[] = holiday
          ? []
          : seances
              .filter((s) => s.dayOfWeek === dayOfWeek)
              .filter((s) => (!s.validFrom || s.validFrom <= date) && (!s.validTo || s.validTo >= date))
              .map((s) => {
                const key = `${s.id}|${date}`;
                const cancelled = exceptions.has(key);
                return { seance: s, date, cancelled, cancelReason: cancelled ? exceptions.get(key) ?? null : null };
              });
        days.push({ date, dayOfWeek, holiday, occurrences });
      }

      const result: WeekPlanningResponse = {
        weekStart,
        weekEnd,
        isoWeek: isoWeekOf(weekStart),
        weekParity,
        days,
      };
      // Spread into a fresh literal: an interface without an index signature is
      // not assignable to the handler's Record<string, unknown> return type.
      return { ...result };
    });

    // =====================================================================
    // Time slots (feedback #481)
    // =====================================================================
    const slotsOf = async (ctx: PluginExecutionContext): Promise<{ slots: SeanceSlotResponse[]; isDefault: boolean }> => {
      const rows = await ctx.db.query<{ label: string; day_group: string; start_time: string; end_time: string; position: number }>(
        `SELECT label, day_group, to_char(start_time, 'HH24:MI') AS start_time, to_char(end_time, 'HH24:MI') AS end_time, position
           FROM planning__slot ORDER BY CASE day_group WHEN 'weekdays' THEN 0 ELSE 1 END, position, id`,
      );
      if (rows.length === 0) {
        // Nothing defined yet: offer the built-in defaults (editable; saving stores them).
        const count: Record<string, number> = {};
        return {
          isDefault: true,
          slots: DEFAULT_SEANCE_SLOTS.map((s) => ({ ...s, position: (count[s.dayGroup] = (count[s.dayGroup] ?? 0) + 1) })),
        };
      }
      return {
        isDefault: false,
        slots: rows.map((r) => ({
          label: r.label,
          dayGroup: r.day_group as SeanceSlotResponse['dayGroup'],
          startTime: r.start_time,
          endTime: r.end_time,
          position: r.position,
        })),
      };
    };

    reg.onRequest('listSlots', 1, async (_payload, ctx) => slotsOf(ctx));

    reg.onRequest('setSlots', 1, async (payload, ctx) => {
      const parsed = SetSeanceSlotsSchema.safeParse(payload);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'invalid slots');
      const { slots } = parsed.data;
      // Two slots of one group may not overlap: a slot is a teaching period.
      for (const group of ['weekdays', 'saturday'] as const) {
        const mine = slots.filter((s) => s.dayGroup === group).sort((a, b) => a.startTime.localeCompare(b.startTime));
        for (let i = 1; i < mine.length; i++) {
          if (mine[i].startTime < mine[i - 1].endTime) throw new Error(`invalid slots: "${mine[i - 1].label}" and "${mine[i].label}" overlap`);
        }
      }
      await ctx.tx(async (t) => {
        await t.query('DELETE FROM planning__slot');
        const position: Record<string, number> = {};
        for (const s of [...slots].sort((a, b) => a.dayGroup.localeCompare(b.dayGroup) || a.startTime.localeCompare(b.startTime))) {
          position[s.dayGroup] = (position[s.dayGroup] ?? 0) + 1;
          await t.query(
            `INSERT INTO planning__slot (label, day_group, start_time, end_time, position) VALUES ($1, $2, $3::time, $4::time, $5)`,
            [s.label, s.dayGroup, s.startTime, s.endTime, position[s.dayGroup]],
          );
        }
      });
      return slotsOf(ctx);
    });

    // =====================================================================
    // Per-date cancellation
    // =====================================================================
    reg.onRequest('cancelOccurrence', 1, async (payload, ctx) => {
      const parsed = CancelSeanceOccurrenceSchema.safeParse(payload);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'annulation invalide');
      const { seanceId, date, reason } = parsed.data;
      const seance = await fetchRow(ctx, seanceId);
      if (!seance) throw new Error('séance not found');
      if (dayOfWeekFor(date) !== seance.day_of_week) throw new Error('cette séance n’a pas lieu ce jour-là');

      await ctx.tx(async (t) => {
        await t.query(
          `INSERT INTO planning__seance_exception (seance_id, date, reason)
           VALUES ($1, $2::date, $3)
           ON CONFLICT (seance_id, date) DO UPDATE SET reason = EXCLUDED.reason`,
          [seanceId, date, reason ?? null],
        );
        t.emit('planning.seance-occurrence.cancelled', 1, { seanceId, date, reason: reason ?? null });
      });
      return { seanceId, date, cancelled: true };
    });

    reg.onRequest('restoreOccurrence', 1, async (payload, ctx) => {
      const parsed = RestoreSeanceOccurrenceSchema.safeParse(payload);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'restauration invalide');
      const { seanceId, date } = parsed.data;
      await ctx.tx(async (t) => {
        const undone = await t.query(`DELETE FROM planning__seance_exception WHERE seance_id = $1 AND date = $2::date RETURNING seance_id`, [seanceId, date]);
        t.emit('planning.seance-occurrence.restored', 1, { seanceId, date, wasCancelled: undone.length > 0 });
      });
      return { seanceId, date, cancelled: false };
    });
  },
};

export default planning;
