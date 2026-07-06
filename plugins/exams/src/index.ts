import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  PluginTransaction,
  ExamResponse,
  CreateExamSchema,
  UpdateExamSchema,
  GetExamsByClassSchema,
  GetExamsByDateSchema,
} from '@eduscola/contracts';

/**
 * Exams — scheduled assessments for a class.
 *
 * A CRUD module with two twists: cross-module resolution of class/course/teacher
 * names over the bus (classes.getById, deduped), and OVERLAP PREVENTION — no two
 * exams for the same class may share a time window on the same date (→ 409). It
 * imports no other plugin and holds no cross-plugin DB FK. Isolation is by
 * SCHEMA: rows live in t_<tenant>.exams__exam.
 */

interface ExamRow {
  id: string;
  class_id: string;
  name: string;
  date: string;
  start_time: string;
  end_time: string;
  room: string | null;
  coefficient: number;
  description: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS = `id, class_id, name, date::text AS date,
  to_char(start_time, 'HH24:MI') AS start_time, to_char(end_time, 'HH24:MI') AS end_time,
  room, coefficient::float8 AS coefficient, description, created_at, updated_at`;

/** Resolve class/course/teacher names for a set of exams (deduped per class). */
async function resolveExams(ctx: PluginExecutionContext, rows: ExamRow[]): Promise<ExamResponse[]> {
  const classInfo = new Map<string, { className: string | null; courseName: string | null; teacherName: string | null }>();
  for (const cid of new Set(rows.map((r) => r.class_id))) {
    const res = await ctx.request('classes', 'getById', 1, { id: cid });
    const cls = res.ok ? (res.payload as { class?: { name?: string; course_name?: string | null; teacher_name?: string | null } }).class : null;
    classInfo.set(cid, { className: cls?.name ?? null, courseName: cls?.course_name ?? null, teacherName: cls?.teacher_name ?? null });
  }
  return rows.map((r) => {
    const info = classInfo.get(r.class_id);
    return {
      id: r.id,
      classId: r.class_id,
      className: info?.className ?? null,
      courseName: info?.courseName ?? null,
      teacherName: info?.teacherName ?? null,
      name: r.name,
      date: r.date,
      startTime: r.start_time,
      endTime: r.end_time,
      room: r.room,
      coefficient: r.coefficient,
      description: r.description,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

const exams: PluginModule = {
  manifest: {
    id: 'exams',
    name: 'Exams',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'exams' },
    publishes: [
      { type: 'exams.exam.created', version: 1 },
      { type: 'exams.exam.updated', version: 1 },
      { type: 'exams.exam.deleted', version: 1 },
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
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchRow = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<ExamRow>(`SELECT ${COLUMNS} FROM exams__exam WHERE id = $1`, [id]).then((r) => r[0] ?? null);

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
            ${excludeId ? 'AND id <> $5' : ''}`,
        excludeId ? [classId, date, startTime, endTime, excludeId] : [classId, date, startTime, endTime],
      );
      return rows.length > 0;
    };

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateExamSchema.safeParse(payload);
      if (!parsed.success) throw new Error('classId, name, date, startTime and endTime are required (endTime after startTime)');
      const e = parsed.data;
      const id = await ctx.tx(async (t) => {
        if (await overlaps(t, e.classId, e.date, e.startTime, e.endTime)) {
          throw new Error('exam overlaps an existing exam for this class on this date');
        }
        const rows = await t.query<{ id: string }>(
          `INSERT INTO exams__exam (class_id, name, date, start_time, end_time, room, coefficient, description)
           VALUES ($1,$2,$3::date,$4::time,$5::time,$6,$7,$8) RETURNING id`,
          [e.classId, e.name.trim(), e.date, e.startTime, e.endTime, e.room?.trim() ?? null, e.coefficient, e.description?.trim() ?? null],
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
          ],
        );
        if (!rows[0]) throw new Error('exam not found');
        t.emit('exams.exam.updated', 1, { id });
      });
      const row = await fetchRow(ctx, id);
      ctx.logger.info('exam updated', { id });
      return { exam: (await resolveExams(ctx, [row]))[0] };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM exams__exam WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('exam not found');
        t.emit('exams.exam.deleted', 1, { id: rows[0].id });
        return rows[0].id;
      });
      ctx.logger.info('exam deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    // list (optionally filtered by classId / date range).
    reg.onRequest('list', 1, async (payload, ctx) => {
      const f = GetExamsByClassSchema.partial().safeParse(payload ?? {});
      const filters = f.success ? f.data : {};
      const where: string[] = [];
      const params: unknown[] = [];
      if (filters.classId) { params.push(filters.classId); where.push(`class_id = $${params.length}`); }
      if (filters.from) { params.push(filters.from); where.push(`date >= $${params.length}::date`); }
      if (filters.to) { params.push(filters.to); where.push(`date <= $${params.length}::date`); }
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
      const { classId, from, to } = parsed.data;
      const params: unknown[] = [classId];
      const extra: string[] = [];
      if (from) { params.push(from); extra.push(`AND date >= $${params.length}::date`); }
      if (to) { params.push(to); extra.push(`AND date <= $${params.length}::date`); }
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
        `SELECT ${COLUMNS} FROM exams__exam WHERE date = $1::date ORDER BY start_time ASC, id ASC`,
        [parsed.data.date],
      );
      return { exams: await resolveExams(ctx, rows) };
    });

    reg.onEvent('exams.exam.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: exam.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default exams;
