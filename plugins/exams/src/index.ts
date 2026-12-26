import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  PluginTransaction,
  ExamResponse,
  ExamAbsenceResponse,
  CreateExamSchema,
  UpdateExamSchema,
  GetExamsSchema,
  GetExamsByClassSchema,
  GetExamsByDateSchema,
  AssignRoomsSchema,
  AssignInvigilatorsSchema,
  MarkExamAbsenceSchema,
  RemoveExamAbsenceSchema,
} from '@eduscola/contracts';
import { GROUP_ASSIGNMENT_MIGRATION, GROUP_ASSIGNMENT_RPC, registerGroupAssignments } from './group-assignments';

/**
 * Exams — scheduled assessments for a class.
 *
 * A CRUD module with two twists: cross-module resolution of class/course/teacher
 * names over the bus (classes.getById, deduped), and OVERLAP PREVENTION — no two
 * exams for the same class may share a time window on the same date (→ 409). It
 * imports no other plugin and holds no cross-plugin DB FK. Isolation is by
 * SCHEMA: rows live in t_<tenant>.exams__exam.
 *
 * Since migration 0004 an exam also carries its COURSE (resolved from the class
 * at create time so course-scoped lists need no join), a semester (S1/S2), a
 * SESSION ('normal' | 'retake' — retakes drive grade recalculation) and a
 * STATUS lifecycle ('scheduled' → 'in_progress' → 'completed' | 'cancelled').
 * Deleting is a SOFT delete (deleted_at); absences live in exams__absence.
 */

interface ExamRow {
  id: string;
  class_id: string;
  course_id: string | null;
  name: string;
  date: string;
  start_time: string;
  end_time: string;
  room: string | null;
  room_id: string | null;
  invigilators: string[];
  coefficient: number;
  description: string | null;
  academic_year_id: string | null;
  semester: string | null;
  session: string;
  status: string;
  exam_type: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS = `id, class_id, course_id, name, date::text AS date,
  to_char(start_time, 'HH24:MI') AS start_time, to_char(end_time, 'HH24:MI') AS end_time,
  room, room_id, invigilators, coefficient::float8 AS coefficient, description,
  academic_year_id::text AS academic_year_id, semester, session, status, exam_type, created_at, updated_at`;

/** The tenant's active academic year, best-effort over the bus (see students). */
async function resolveActiveYearId(ctx: PluginExecutionContext): Promise<string | null> {
  const res = await ctx.request('scheduling', 'getActiveYear', 1, {});
  const year = res.ok ? (res.payload as { year?: { id?: unknown } }).year : null;
  return year?.id != null ? String(year.id) : null;
}

/** Resolve the class's course id (used to denormalize course_id at create time). */
async function resolveCourseId(ctx: PluginExecutionContext, classId: string): Promise<string | null> {
  const res = await ctx.request('classes', 'getById', 1, { id: classId });
  const cls = res.ok ? (res.payload as { class?: { course_id?: string } }).class : null;
  return cls?.course_id ?? null;
}

/** Resolve class/course/teacher/invigilator/room names for a set of exams (deduped). */
async function resolveExams(ctx: PluginExecutionContext, rows: ExamRow[]): Promise<ExamResponse[]> {
  const classInfo = new Map<string, { className: string | null; courseName: string | null; teacherName: string | null }>();
  for (const cid of new Set(rows.map((r) => r.class_id))) {
    const res = await ctx.request('classes', 'getById', 1, { id: cid });
    const cls = res.ok ? (res.payload as { class?: { name?: string; course_name?: string | null; teacher_name?: string | null } }).class : null;
    classInfo.set(cid, { className: cls?.name ?? null, courseName: cls?.course_name ?? null, teacherName: cls?.teacher_name ?? null });
  }
  const invigilatorNames = new Map<string, string>();
  for (const tid of new Set(rows.flatMap((r) => (Array.isArray(r.invigilators) ? r.invigilators : [])))) {
    const res = await ctx.request('teachers', 'getById', 1, { id: tid });
    const t = res.ok ? (res.payload as { teacher?: { name?: string } }).teacher : null;
    if (t?.name) invigilatorNames.set(tid, t.name);
  }
  const roomNames = new Map<string, string>();
  for (const rid of new Set(rows.map((r) => r.room_id).filter((x): x is string => !!x))) {
    const res = await ctx.request('scheduling', 'getRoom', 1, { id: rid });
    const room = res.ok ? (res.payload as { room?: { name?: string } }).room : null;
    if (room?.name) roomNames.set(rid, room.name);
  }
  return rows.map((r) => {
    const info = classInfo.get(r.class_id);
    const invigilators = Array.isArray(r.invigilators) ? r.invigilators : [];
    return {
      id: r.id,
      classId: r.class_id,
      className: info?.className ?? null,
      courseId: r.course_id ?? null,
      courseName: info?.courseName ?? null,
      teacherName: info?.teacherName ?? null,
      name: r.name,
      date: r.date,
      startTime: r.start_time,
      endTime: r.end_time,
      room: r.room,
      roomId: r.room_id,
      roomName: r.room_id ? (roomNames.get(r.room_id) ?? null) : null,
      invigilators,
      invigilatorNames: invigilators.map((tid) => invigilatorNames.get(tid)).filter((n): n is string => !!n),
      coefficient: r.coefficient,
      description: r.description,
      academicYearId: r.academic_year_id ?? null,
      semester: r.semester ?? null,
      session: r.session ?? 'normal',
      status: r.status ?? 'scheduled',
      examType: r.exam_type ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

/** Resolve student names for a set of absence rows (students.list once). */
async function resolveAbsences(ctx: PluginExecutionContext, rows: Array<{ exam_id: string; student_id: string; reason: string | null; marked_at: string }>): Promise<ExamAbsenceResponse[]> {
  const names = new Map<string, string>();
  if (rows.length) {
    const sres = await ctx.request('students', 'getBasics', 1, { ids: rows.map((r) => r.student_id) });
    if (sres.ok) {
      for (const s of ((sres.payload as { students?: Array<{ id: string; name: string }> }).students ?? [])) {
        names.set(String(s.id), s.name);
      }
    }
  }
  return rows.map((r) => ({
    examId: r.exam_id,
    studentId: r.student_id,
    studentName: names.get(String(r.student_id)) ?? null,
    reason: r.reason,
    markedAt: r.marked_at,
  }));
}

const exams: PluginModule = {
  manifest: {
    id: 'exams',
    name: 'Exams',
    version: '0.2.0',
    dependencies: [],
    data: { namespace: 'exams' },
    publishes: [
      { type: 'exams.exam.created', version: 1 },
      { type: 'exams.exam.updated', version: 1 },
      { type: 'exams.exam.deleted', version: 1 },
      { type: 'exams.seating.generated', version: 1 },
      { type: 'exams.absence.marked', version: 1 },
      { type: 'exams.group.assigned', version: 1 },
    ],
    subscribes: ['exams.exam.created.v1'],
    rpc: [
      { operation: 'list', version: 1 },
      { operation: 'create', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'getByClass', version: 1 },
      { operation: 'getByDate', version: 1 },
      { operation: 'generateSeating', version: 1 },
      { operation: 'getSeating', version: 1 },
      { operation: 'assignRooms', version: 1 },
      { operation: 'assignInvigilators', version: 1 },
      { operation: 'markAbsence', version: 1 },
      { operation: 'listAbsences', version: 1 },
      { operation: 'removeAbsence', version: 1 },
      ...GROUP_ASSIGNMENT_RPC,
    ],
    entitlement: 'exams',
    migrations: [
      {
        id: '0001_exam',
        up: `CREATE TABLE IF NOT EXISTS exams__exam (
               id          BIGSERIAL PRIMARY KEY,
               class_id    TEXT NOT NULL,
               name        TEXT NOT NULL,
               date        DATE NOT NULL,
               start_time  TIME NOT NULL,
               end_time    TIME NOT NULL,
               room        TEXT,
               coefficient NUMERIC NOT NULL DEFAULT 1,
               description TEXT,
               created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
               updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
             );`,
      },
      // ADDITIVE (iteam parity): invigilators, an optional scheduling-room link,
      // and the generated seating plan (in-plugin FK, cascades with the exam).
      {
        id: '0002_exam_v2',
        up: `
          ALTER TABLE exams__exam ADD COLUMN IF NOT EXISTS room_id TEXT;
          ALTER TABLE exams__exam ADD COLUMN IF NOT EXISTS invigilators JSONB NOT NULL DEFAULT '[]';
          CREATE TABLE IF NOT EXISTS exams__seating (
            exam_id     BIGINT NOT NULL REFERENCES exams__exam(id) ON DELETE CASCADE,
            student_id  TEXT NOT NULL,
            seat_number INTEGER NOT NULL,
            created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (exam_id, student_id)
          );`,
        down: `DROP TABLE IF EXISTS exams__seating;
               ALTER TABLE exams__exam DROP COLUMN IF EXISTS invigilators;
               ALTER TABLE exams__exam DROP COLUMN IF EXISTS room_id;`,
      },
      {
        // The academic year an exam belongs to (matches scheduling__academic_year
        // ids). Already present on Prisma-migrated tenants; declared here for
        // runtime-provisioned ones. Indexed because year-scoped lists scan it.
        id: '0003_exam_academic_year',
        up: `
          ALTER TABLE exams__exam ADD COLUMN IF NOT EXISTS academic_year_id TEXT;
          CREATE INDEX IF NOT EXISTS idx_exams__exam_academic_year ON exams__exam (academic_year_id);`,
        down: `ALTER TABLE exams__exam DROP COLUMN IF EXISTS academic_year_id;`,
      },
      {
        // iteam fidelity: course link (denormalized from the class), semester,
        // session ('normal'|'retake'), a status lifecycle, soft delete, and the
        // per-exam ABSENCE ledger. All idempotent (runtime provisioner friendly).
        id: '0004_exam_details',
        up: `
          ALTER TABLE exams__exam ADD COLUMN IF NOT EXISTS course_id TEXT;
          ALTER TABLE exams__exam ADD COLUMN IF NOT EXISTS semester TEXT;
          ALTER TABLE exams__exam ADD COLUMN IF NOT EXISTS session TEXT NOT NULL DEFAULT 'normal';
          ALTER TABLE exams__exam ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'scheduled';
          ALTER TABLE exams__exam ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
          CREATE INDEX IF NOT EXISTS idx_exams__exam_course ON exams__exam (course_id);
          CREATE INDEX IF NOT EXISTS idx_exams__exam_status ON exams__exam (status);
          CREATE TABLE IF NOT EXISTS exams__absence (
            exam_id    BIGINT NOT NULL REFERENCES exams__exam(id) ON DELETE CASCADE,
            student_id TEXT NOT NULL,
            reason     TEXT,
            marked_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (exam_id, student_id)
          );`,
        down: `DROP TABLE IF EXISTS exams__absence;
               ALTER TABLE exams__exam DROP COLUMN IF EXISTS course_id;
               ALTER TABLE exams__exam DROP COLUMN IF EXISTS semester;
               ALTER TABLE exams__exam DROP COLUMN IF EXISTS session;
               ALTER TABLE exams__exam DROP COLUMN IF EXISTS status;
               ALTER TABLE exams__exam DROP COLUMN IF EXISTS deleted_at;`,
      },
      // Affectations de groupes (feedback #505).
      GROUP_ASSIGNMENT_MIGRATION,
      // DS or exam (feedback #773). Nullable: exams scheduled before have none.
      {
        id: '0006_exam_type',
        up: `ALTER TABLE exams__exam ADD COLUMN IF NOT EXISTS exam_type TEXT;`,
        down: `ALTER TABLE exams__exam DROP COLUMN IF EXISTS exam_type;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    registerGroupAssignments(reg);
    const fetchRow = (ctx: PluginExecutionContext, id: string) =>
      ctx.db
        .query<ExamRow>(`SELECT ${COLUMNS} FROM exams__exam WHERE id = $1 AND deleted_at IS NULL`, [id])
        .then((r) => r[0] ?? null);

    // Two exams for the same class + date overlap iff existing.start < new.end AND existing.end > new.start.
    const overlaps = async (
      t: PluginTransaction,
      classId: string,
      date: string,
      startTime: string,
      endTime: string,
      excludeId?: string,
    ): Promise<boolean> => {
      const rows = await t.query(
        `SELECT 1 FROM exams__exam
          WHERE class_id = $1 AND date = $2::date AND start_time < $4::time AND end_time > $3::time
            AND deleted_at IS NULL
            ${excludeId ? 'AND id <> $5' : ''}`,
        excludeId ? [classId, date, startTime, endTime, excludeId] : [classId, date, startTime, endTime],
      );
      return rows.length > 0;
    };

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateExamSchema.safeParse(payload);
      if (!parsed.success) throw new Error('classId, name, date, startTime, endTime and examType (ds or exam) are required (endTime after startTime)');
      const e = parsed.data;
      const academicYearId = e.academicYearId != null ? String(e.academicYearId).trim() || null : await resolveActiveYearId(ctx);
      // Denormalize the class's course id so course-scoped lists need no join.
      const courseId = e.courseId != null ? String(e.courseId).trim() || null : await resolveCourseId(ctx, e.classId);
      const id = await ctx.tx(async (t) => {
        if (await overlaps(t, e.classId, e.date, e.startTime, e.endTime)) {
          throw new Error('exam overlaps an existing exam for this class on this date');
        }
        const rows = await t.query<{ id: string }>(
          `INSERT INTO exams__exam (class_id, course_id, name, date, start_time, end_time, room, room_id, invigilators, coefficient, description, academic_year_id, semester, session, status, exam_type)
           VALUES ($1,$2,$3,$4::date,$5::time,$6::time,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
          [
            e.classId,
            courseId,
            e.name.trim(),
            e.date,
            e.startTime,
            e.endTime,
            e.room?.trim() ?? null,
            e.roomId ?? null,
            JSON.stringify(e.invigilators ?? []),
            e.coefficient,
            e.description?.trim() ?? null,
            academicYearId,
            e.semester ?? null,
            e.session ?? 'normal',
            e.status ?? 'scheduled',
            e.examType,
          ],
        );
        t.emit('exams.exam.created', 1, { id: rows[0].id, classId: e.classId, name: e.name });
        return rows[0].id;
      });
      const row = await fetchRow(ctx, id);
      ctx.logger.info('exam created', { id, classId: e.classId });
      return { exam: (await resolveExams(ctx, [row]))[0] };
    });

    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateExamSchema.safeParse(payload);
      if (!parsed.success) throw new Error('invalid update (at least one field; endTime after startTime)');
      const p = parsed.data;
      const cur = await fetchRow(ctx, id);
      if (!cur) throw new Error('exam not found');

      // Effective values after the patch, for the overlap + ordering checks.
      const classId = p.classId ?? cur.class_id;
      const date = p.date ?? cur.date;
      const startTime = p.startTime ?? cur.start_time;
      const endTime = p.endTime ?? cur.end_time;
      if (startTime >= endTime) throw new Error('endTime must be after startTime');
      // What the class must be told about: when and where, or a cancellation. A new coefficient,
      // description or invigilator is not a change for the students.
      const moved =
        classId !== cur.class_id || date !== cur.date || startTime !== cur.start_time || endTime !== cur.end_time ||
        (p.room !== undefined && (p.room || null) !== (cur.room || null)) || (p.roomId !== undefined && (p.roomId || null) !== (cur.room_id || null));
      const status = p.status ?? cur.status;

      await ctx.tx(async (t) => {
        if (await overlaps(t, classId, date, startTime, endTime, id)) {
          throw new Error('exam overlaps an existing exam for this class on this date');
        }
        const rows = await t.query<{ id: string }>(
          `UPDATE exams__exam
              SET class_id    = COALESCE($2, class_id),
                  name        = COALESCE($3, name),
                  date        = COALESCE($4::date, date),
                  start_time  = COALESCE($5::time, start_time),
                  end_time    = COALESCE($6::time, end_time),
                  room        = CASE WHEN $7::boolean THEN $8 ELSE room END,
                  coefficient = COALESCE($9, coefficient),
                  description = CASE WHEN $10::boolean THEN $11 ELSE description END,
                  room_id     = CASE WHEN $12::boolean THEN $13 ELSE room_id END,
                  invigilators = COALESCE($14::jsonb, invigilators),
                  semester    = CASE WHEN $15::boolean THEN $16 ELSE semester END,
                  session     = COALESCE($17, session),
                  status      = COALESCE($18, status),
                  course_id   = CASE WHEN $19::boolean THEN $20 ELSE course_id END,
                  exam_type   = COALESCE($21, exam_type),
                  updated_at  = now()
            WHERE id = $1
          RETURNING id`,
          [
            id,
            p.classId ?? null,
            p.name ?? null,
            p.date ?? null,
            p.startTime ?? null,
            p.endTime ?? null,
            p.room !== undefined,
            p.room ?? null,
            p.coefficient ?? null,
            p.description !== undefined,
            p.description ?? null,
            p.roomId !== undefined,
            p.roomId ?? null,
            p.invigilators !== undefined ? JSON.stringify(p.invigilators) : null,
            p.semester !== undefined,
            p.semester ?? null,
            p.session ?? null,
            p.status ?? null,
            p.courseId !== undefined,
            p.courseId ?? null,
            p.examType ?? null,
          ],
        );
        if (!rows[0]) throw new Error('exam not found');
        t.emit('exams.exam.updated', 1, {
          id, classId, previousClassId: cur.class_id, moved,
          cancelled: status === 'cancelled' && cur.status !== 'cancelled',
          reinstated: status === 'scheduled' && cur.status === 'cancelled',
        });
      });
      const row = await fetchRow(ctx, id);
      ctx.logger.info('exam updated', { id });
      return { exam: (await resolveExams(ctx, [row]))[0] };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      // SOFT delete: the row survives for audit, but no read path returns it.
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string; class_id: string; name: string; date: string; start_time: string; status: string | null }>(
          `UPDATE exams__exam SET deleted_at = now(), updated_at = now() WHERE id = $1 AND deleted_at IS NULL
           RETURNING id, class_id, name, date::text AS date, to_char(start_time, 'HH24:MI') AS start_time, status`,
          [id],
        );
        if (!rows[0]) throw new Error('exam not found');
        const gone = rows[0]; // the row is no longer readable: the event carries what the class needs
        t.emit('exams.exam.deleted', 1, { id: gone.id, classId: gone.class_id, name: gone.name, date: gone.date, startTime: gone.start_time, status: gone.status ?? 'scheduled' });
        return rows[0].id;
      });
      ctx.logger.info('exam deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    // list (optionally filtered by class/course/date range/status/semester/
    // session/academic year — all AND-ed).
    reg.onRequest('list', 1, async (payload, ctx) => {
      const f = GetExamsSchema.safeParse(payload ?? {});
      const filters = f.success ? f.data : {};
      const where: string[] = ['deleted_at IS NULL'];
      const params: unknown[] = [];
      if (filters.classId) { params.push(filters.classId); where.push(`class_id = $${params.length}`); }
      if (filters.courseId) { params.push(filters.courseId); where.push(`course_id = $${params.length}`); }
      if (filters.from) { params.push(filters.from); where.push(`date >= $${params.length}::date`); }
      if (filters.to) { params.push(filters.to); where.push(`date <= $${params.length}::date`); }
      if (filters.status) { params.push(filters.status); where.push(`status = $${params.length}`); }
      if (filters.semester) { params.push(filters.semester); where.push(`semester = $${params.length}`); }
      if (filters.session) { params.push(filters.session); where.push(`session = $${params.length}`); }
      if (filters.academicYearId) { params.push(filters.academicYearId); where.push(`academic_year_id = $${params.length}`); }
      const sql = `SELECT ${COLUMNS} FROM exams__exam ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY date DESC, start_time DESC, id DESC`;
      return { exams: await resolveExams(ctx, await ctx.db.query<ExamRow>(sql, params)) };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchRow(ctx, id);
      if (!row) return { exam: null };
      return { exam: (await resolveExams(ctx, [row]))[0] };
    });

    reg.onRequest('getByClass', 1, async (payload, ctx) => {
      const parsed = GetExamsByClassSchema.safeParse(payload);
      if (!parsed.success) throw new Error('classId is required');
      const { classId, from, to, academicYearId } = parsed.data;
      const params: unknown[] = [classId];
      const extra: string[] = ['AND deleted_at IS NULL'];
      if (from) { params.push(from); extra.push(`AND date >= $${params.length}::date`); }
      if (to) { params.push(to); extra.push(`AND date <= $${params.length}::date`); }
      if (academicYearId) { params.push(academicYearId); extra.push(`AND academic_year_id = $${params.length}`); }
      const rows = await ctx.db.query<ExamRow>(
        `SELECT ${COLUMNS} FROM exams__exam WHERE class_id = $1 ${extra.join(' ')} ORDER BY date DESC, start_time DESC, id DESC`,
        params,
      );
      return { exams: await resolveExams(ctx, rows) };
    });

    reg.onRequest('getByDate', 1, async (payload, ctx) => {
      const parsed = GetExamsByDateSchema.safeParse(payload);
      if (!parsed.success) throw new Error('date is required');
      const rows = await ctx.db.query<ExamRow>(
        `SELECT ${COLUMNS} FROM exams__exam WHERE date = $1::date AND deleted_at IS NULL ORDER BY start_time ASC, id ASC`,
        [parsed.data.date],
      );
      return { exams: await resolveExams(ctx, rows) };
    });

    // ------------------------------------------------------------------ absences

    reg.onRequest('markAbsence', 1, async (payload, ctx) => {
      const parsed = MarkExamAbsenceSchema.safeParse(payload);
      if (!parsed.success) throw new Error('examId and studentId are required');
      const { examId, studentId, reason } = parsed.data;
      const exam = await fetchRow(ctx, examId);
      if (!exam) throw new Error('exam not found');
      await ctx.tx(async (t) => {
        await t.query(
          `INSERT INTO exams__absence (exam_id, student_id, reason, marked_at)
           VALUES ($1,$2,$3, now())
           ON CONFLICT (exam_id, student_id) DO UPDATE SET reason = EXCLUDED.reason, marked_at = now()`,
          [examId, studentId, reason ?? null],
        );
        t.emit('exams.absence.marked', 1, { examId, studentId });
      });
      ctx.logger.info('exam absence marked', { examId, studentId });
      return { absence: (await this_listAbsences(ctx, examId)).absences.find((a) => a.studentId === studentId) ?? null };
    });

    reg.onRequest('listAbsences', 1, async (payload, ctx) => {
      const examId = String((payload as { examId?: unknown }).examId ?? '').trim();
      if (!examId) throw new Error('examId is required');
      return this_listAbsences(ctx, examId);
    });

    reg.onRequest('removeAbsence', 1, async (payload, ctx) => {
      const parsed = RemoveExamAbsenceSchema.safeParse(payload);
      if (!parsed.success) throw new Error('examId and studentId are required');
      const { examId, studentId } = parsed.data;
      await ctx.tx(async (t) => {
        await t.query('DELETE FROM exams__absence WHERE exam_id = $1 AND student_id = $2', [examId, studentId]);
      });
      ctx.logger.info('exam absence removed', { examId, studentId });
      return { removed: true };
    });

    async function this_listAbsences(ctx: PluginExecutionContext, examId: string): Promise<{ absences: ExamAbsenceResponse[] }> {
      const rows = await ctx.db.query<{ exam_id: string; student_id: string; reason: string | null; marked_at: string }>(
        `SELECT exam_id::text AS exam_id, student_id, reason, marked_at::text AS marked_at
           FROM exams__absence WHERE exam_id = $1 ORDER BY marked_at DESC`,
        [examId],
      );
      return { absences: await resolveAbsences(ctx, rows) };
    }

    // ---------------------------------------------------- room / invigilator ops

    /** Batch room assignment: each exam gets its scheduling-room link (and/or free-text). */
    reg.onRequest('assignRooms', 1, async (payload, ctx) => {
      const parsed = AssignRoomsSchema.safeParse(payload);
      if (!parsed.success) throw new Error('assignments must be a non-empty array of { examId, roomId?, room? }');
      const ids = new Set<string>();
      for (const a of parsed.data.assignments) {
        if (ids.has(a.examId)) continue;
        ids.add(a.examId);
        const exam = await fetchRow(ctx, a.examId);
        if (!exam) throw new Error('exam not found');
        await ctx.tx(async (t) => {
          await t.query(
            `UPDATE exams__exam
                SET room_id = CASE WHEN $2::boolean THEN $3 ELSE room_id END,
                    room    = CASE WHEN $4::boolean THEN $5 ELSE room END,
                    updated_at = now()
              WHERE id = $1`,
            [a.examId, a.roomId !== undefined, a.roomId ?? null, a.room !== undefined, a.room ?? null],
          );
          const moved = (a.roomId !== undefined && (a.roomId || null) !== (exam.room_id || null)) || (a.room !== undefined && (a.room || null) !== (exam.room || null));
          t.emit('exams.exam.updated', 1, { id: a.examId, classId: exam.class_id, previousClassId: exam.class_id, moved, cancelled: false, reinstated: false });
        });
      }
      ctx.logger.info('exam rooms assigned', { exams: ids.size });
      const rows = (await Promise.all([...ids].map((id) => fetchRow(ctx, id)))).filter((r): r is ExamRow => !!r);
      return { exams: await resolveExams(ctx, rows) };
    });

    /** Set an exam's invigilators (replaces the current list). */
    reg.onRequest('assignInvigilators', 1, async (payload, ctx) => {
      const parsed = AssignInvigilatorsSchema.safeParse(payload);
      if (!parsed.success) throw new Error('examId and invigilators are required');
      const { examId, invigilators } = parsed.data;
      if (!(await fetchRow(ctx, examId))) throw new Error('exam not found');
      await ctx.tx(async (t) => {
        await t.query('UPDATE exams__exam SET invigilators = $2::jsonb, updated_at = now() WHERE id = $1', [
          examId,
          JSON.stringify(invigilators),
        ]);
        t.emit('exams.exam.updated', 1, { id: examId });
      });
      ctx.logger.info('exam invigilators assigned', { examId, invigilators: invigilators.length });
      const row = await fetchRow(ctx, examId);
      return { exam: (await resolveExams(ctx, [row]))[0] };
    });

    // Deterministic seating plan: the class roster (over the bus) shuffled with
    // a seeded LCG (same seed → same plan), seat numbers 1..N. If the exam is
    // linked to a scheduling room, the roster must fit its capacity.
    reg.onRequest('generateSeating', 1, async (payload, ctx) => {
      const examId = String((payload as { examId?: unknown }).examId ?? '').trim();
      if (!examId) throw new Error('examId is required');
      const seedRaw = Number((payload as { seed?: unknown }).seed);
      const exam = await fetchRow(ctx, examId);
      if (!exam) throw new Error('exam not found');

      const rosterRes = await ctx.request('classes', 'getStudents', 1, { id: exam.class_id });
      const roster = rosterRes.ok
        ? (((rosterRes.payload as { students?: Array<{ id: string }> }).students) ?? [])
        : [];
      if (!roster.length) throw new Error('the class has no enrolled students');

      if (exam.room_id) {
        const roomRes = await ctx.request('scheduling', 'getRoom', 1, { id: exam.room_id });
        const capacity = roomRes.ok ? Number((roomRes.payload as { room?: { capacity?: number } }).room?.capacity ?? 0) : 0;
        if (capacity > 0 && roster.length > capacity) {
          throw new Error(`the roster (${roster.length}) exceeds the room capacity (${capacity})`);
        }
      }

      // Seeded LCG shuffle — reproducible for a given (exam, seed).
      let state = (Number.isFinite(seedRaw) && seedRaw > 0 ? seedRaw : Number(examId)) >>> 0 || 1;
      const rand = () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 0x100000000;
      };
      const shuffled = roster.map((s) => String(s.id));
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }

      await ctx.tx(async (t) => {
        await t.query('DELETE FROM exams__seating WHERE exam_id = $1', [examId]);
        for (let i = 0; i < shuffled.length; i++) {
          await t.query(
            'INSERT INTO exams__seating (exam_id, student_id, seat_number) VALUES ($1,$2,$3)',
            [examId, shuffled[i], i + 1],
          );
        }
        t.emit('exams.seating.generated', 1, { examId, seats: shuffled.length });
      });
      ctx.logger.info('exam seating generated', { examId, seats: shuffled.length });
      return reg_getSeating(ctx, examId);
    });

    reg.onRequest('getSeating', 1, async (payload, ctx) => {
      const examId = String((payload as { examId?: unknown }).examId ?? '').trim();
      if (!examId) throw new Error('examId is required');
      const exam = await fetchRow(ctx, examId);
      if (!exam) throw new Error('exam not found');
      return reg_getSeating(ctx, examId);
    });

    /** Seating rows with student names (students.list once). */
    async function reg_getSeating(ctx: PluginExecutionContext, examId: string) {
      const rows = await ctx.db.query<{ exam_id: string; student_id: string; seat_number: number }>(
        'SELECT exam_id, student_id, seat_number::int AS seat_number FROM exams__seating WHERE exam_id = $1 ORDER BY seat_number',
        [examId],
      );
      const names = new Map<string, string>();
      if (rows.length) {
        const sres = await ctx.request('students', 'getBasics', 1, { ids: rows.map((r) => r.student_id) });
        if (sres.ok) {
          for (const s of ((sres.payload as { students?: Array<{ id: string; name: string }> }).students ?? [])) {
            names.set(String(s.id), s.name);
          }
        }
      }
      return {
        seating: rows.map((r) => ({
          examId: r.exam_id,
          studentId: r.student_id,
          studentName: names.get(String(r.student_id)) ?? null,
          seatNumber: r.seat_number,
        })),
      };
    }

    reg.onEvent('exams.exam.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: exam.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default exams;
