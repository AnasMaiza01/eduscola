import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  InternshipResponse,
  InternshipStatus,
  CreateInternshipSchema,
  UpdateInternshipSchema,
  EvaluateInternshipSchema,
} from '@eduscola/contracts';

/**
 * Internships — student internships/stages (iteam/Audexy parity).
 *
 * studentId is a REQUIRED cross-plugin reference: its existence is validated
 * over the bus (students.list — students has no getById) BEFORE the write tx,
 * which also gives tenant isolation for free. supervisorTeacherId is OPTIONAL
 * and validated only when provided. Names are resolved at read time over the
 * bus (dedup once per unique id). No cross-plugin DB FK; isolation is by
 * SCHEMA: rows live in t_<tenant>.internships__internship.
 */

interface InternshipRow {
  id: string;
  student_id: string;
  supervisor_teacher_id: string | null;
  company: string;
  subject: string;
  description: string | null;
  start_date: string;
  end_date: string;
  compensation: number | null;
  status: InternshipStatus;
  report_submitted: boolean;
  evaluation_grade: number | null;
  validated: boolean;
  created_at: string;
  updated_at: string;
}

const COLUMNS = `id, student_id, supervisor_teacher_id, company, subject, description,
  start_date::text AS start_date, end_date::text AS end_date,
  compensation::float8 AS compensation, status, report_submitted,
  evaluation_grade::float8 AS evaluation_grade, validated, created_at, updated_at`;

const internships: PluginModule = {
  manifest: {
    id: 'internships',
    name: 'Internships',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'internships' },
    publishes: [
      { type: 'internships.internship.created', version: 1 },
      { type: 'internships.internship.updated', version: 1 },
      { type: 'internships.internship.deleted', version: 1 },
      { type: 'internships.internship.evaluated', version: 1 },
      { type: 'internships.report.submitted', version: 1 },
    ],
    subscribes: [],
    rpc: [
      { operation: 'create', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'getByStudent', version: 1 },
      { operation: 'getByTeacher', version: 1 },
      { operation: 'submitReport', version: 1 },
      { operation: 'evaluate', version: 1 },
      { operation: 'getStats', version: 1 },
    ],
    entitlement: 'internships',
    migrations: [
      {
        id: '0001_internship',
        up: `
          CREATE TABLE IF NOT EXISTS internships__internship (
            id                    BIGSERIAL PRIMARY KEY,
            student_id            TEXT NOT NULL,
            supervisor_teacher_id TEXT,
            company               TEXT NOT NULL,
            subject               TEXT NOT NULL,
            description           TEXT,
            start_date            DATE NOT NULL,
            end_date              DATE NOT NULL,
            compensation          NUMERIC,
            status                TEXT NOT NULL DEFAULT 'planned',
            report_submitted      BOOLEAN NOT NULL DEFAULT false,
            evaluation_grade      NUMERIC,
            validated             BOOLEAN NOT NULL DEFAULT false,
            created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
          );`,
        down: 'DROP TABLE IF EXISTS internships__internship;',
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchRow = async (ctx: PluginExecutionContext, id: string): Promise<InternshipRow | null> =>
      (await ctx.db.query<InternshipRow>(`SELECT ${COLUMNS} FROM internships__internship WHERE id = $1`, [id]))[0] ?? null;

    /** Resolve student + teacher display names over the bus, deduped per unique id. */
    const resolve = async (ctx: PluginExecutionContext, rows: InternshipRow[]): Promise<InternshipResponse[]> => {
      const studentsById = new Map<string, { name?: string }>();
      if (rows.length) {
        const sres = await ctx.request('students', 'list', 1, {});
        if (sres.ok) {
          for (const s of ((sres.payload as { students?: Array<{ id: string; name: string }> }).students ?? [])) {
            studentsById.set(String(s.id), s);
          }
        }
      }
      const teacherIds = [...new Set(rows.map((r) => r.supervisor_teacher_id).filter(Boolean))] as string[];
      const teachersById = new Map<string, { name?: string }>();
      for (const tid of teacherIds) {
        const tres = await ctx.request('teachers', 'getById', 1, { id: tid });
        if (tres.ok && (tres.payload as { teacher?: { name?: string } }).teacher) {
          teachersById.set(tid, (tres.payload as { teacher: { name?: string } }).teacher);
        }
      }
      return rows.map((r) => ({
        id: r.id,
        studentId: r.student_id,
        studentName: studentsById.get(String(r.student_id))?.name ?? null,
        supervisorTeacherId: r.supervisor_teacher_id,
        supervisorTeacherName: r.supervisor_teacher_id ? (teachersById.get(r.supervisor_teacher_id)?.name ?? null) : null,
        company: r.company,
        subject: r.subject,
        description: r.description,
        startDate: r.start_date,
        endDate: r.end_date,
        compensation: r.compensation,
        status: r.status,
        reportSubmitted: r.report_submitted,
        evaluationGrade: r.evaluation_grade,
        validated: r.validated,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    };
    const resolveOne = async (ctx: PluginExecutionContext, row: InternshipRow) => (await resolve(ctx, [row]))[0];

    /** studentId must exist in THIS tenant (bus validation BEFORE any tx). */
    const assertStudent = async (ctx: PluginExecutionContext, studentId: string): Promise<void> => {
      const res = await ctx.request('students', 'list', 1, {});
      const found =
        res.ok && ((res.payload as { students?: Array<{ id: string }> }).students ?? []).some((s) => String(s.id) === String(studentId));
      if (!found) throw new Error('student not found');
    };
    const assertTeacher = async (ctx: PluginExecutionContext, teacherId: string): Promise<void> => {
      const res = await ctx.request('teachers', 'getById', 1, { id: teacherId });
      if (!res.ok || !(res.payload as { teacher?: unknown }).teacher) throw new Error('teacher not found');
    };

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateInternshipSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId, company, subject, startDate and endDate are required');
      const p = parsed.data;
      if (p.endDate < p.startDate) throw new Error('endDate must be on or after startDate');
      await assertStudent(ctx, p.studentId);
      if (p.supervisorTeacherId) await assertTeacher(ctx, p.supervisorTeacherId);
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO internships__internship
             (student_id, supervisor_teacher_id, company, subject, description, start_date, end_date, compensation, status)
           VALUES ($1,$2,$3,$4,$5,$6::date,$7::date,$8,$9)
           RETURNING id`,
          [
            p.studentId,
            p.supervisorTeacherId ?? null,
            p.company.trim(),
            p.subject.trim(),
            p.description?.trim() ?? null,
            p.startDate,
            p.endDate,
            p.compensation ?? null,
            p.status,
          ],
        );
        t.emit('internships.internship.created', 1, { id: rows[0].id, studentId: p.studentId });
        return rows[0].id;
      });
      ctx.logger.info('internship created', { id });
      return { internship: await resolveOne(ctx, (await fetchRow(ctx, id))!) };
    });

    reg.onRequest('list', 1, async (payload, ctx) => {
      const status = (payload as { status?: unknown }).status;
      const params: unknown[] = [];
      let where = '';
      if (typeof status === 'string' && status.trim()) {
        params.push(status.trim());
        where = 'WHERE status = $1';
      }
      const rows = await ctx.db.query<InternshipRow>(`SELECT ${COLUMNS} FROM internships__internship ${where} ORDER BY id DESC`, params);
      return { internships: await resolve(ctx, rows) };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchRow(ctx, id);
      if (!row) throw new Error('internship not found');
      return { internship: await resolveOne(ctx, row) };
    });

    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateInternshipSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      if (p.supervisorTeacherId) await assertTeacher(ctx, p.supervisorTeacherId);
      await ctx.tx(async (t) => {
        const current = await t.query<{ start_date: string; end_date: string }>(
          'SELECT start_date::text AS start_date, end_date::text AS end_date FROM internships__internship WHERE id = $1',
          [id],
        );
        if (!current[0]) throw new Error('internship not found');
        const effStart = p.startDate ?? current[0].start_date;
        const effEnd = p.endDate ?? current[0].end_date;
        if (effEnd < effStart) throw new Error('endDate must be on or after startDate');
        const rows = await t.query<{ id: string }>(
          `UPDATE internships__internship
              SET supervisor_teacher_id = CASE WHEN $2::boolean THEN $3 ELSE supervisor_teacher_id END,
                  company      = COALESCE($4, company),
                  subject      = COALESCE($5, subject),
                  description  = CASE WHEN $6::boolean THEN $7 ELSE description END,
                  start_date   = COALESCE($8::date, start_date),
                  end_date     = COALESCE($9::date, end_date),
                  compensation = CASE WHEN $10::boolean THEN $11::numeric ELSE compensation END,
                  status       = COALESCE($12, status),
                  updated_at   = now()
            WHERE id = $1
          RETURNING id`,
          [
            id,
            p.supervisorTeacherId !== undefined,
            p.supervisorTeacherId ?? null,
            p.company?.trim() ?? null,
            p.subject?.trim() ?? null,
            p.description !== undefined,
            p.description?.trim() ?? null,
            p.startDate ?? null,
            p.endDate ?? null,
            p.compensation !== undefined,
            p.compensation ?? null,
            p.status ?? null,
          ],
        );
        if (!rows[0]) throw new Error('internship not found');
        t.emit('internships.internship.updated', 1, { id });
      });
      ctx.logger.info('internship updated', { id });
      return { internship: await resolveOne(ctx, (await fetchRow(ctx, id))!) };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM internships__internship WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('internship not found');
        t.emit('internships.internship.deleted', 1, { id });
      });
      ctx.logger.info('internship deleted', { id });
      return { id, deleted: true };
    });

    reg.onRequest('getByStudent', 1, async (payload, ctx) => {
      const studentId = String((payload as { studentId?: unknown }).studentId ?? '').trim();
      if (!studentId) throw new Error('studentId is required');
      const rows = await ctx.db.query<InternshipRow>(
        `SELECT ${COLUMNS} FROM internships__internship WHERE student_id = $1 ORDER BY id DESC`,
        [studentId],
      );
      return { internships: await resolve(ctx, rows) };
    });

    reg.onRequest('getByTeacher', 1, async (payload, ctx) => {
      const teacherId = String((payload as { teacherId?: unknown }).teacherId ?? '').trim();
      if (!teacherId) throw new Error('teacherId is required');
      const rows = await ctx.db.query<InternshipRow>(
        `SELECT ${COLUMNS} FROM internships__internship WHERE supervisor_teacher_id = $1 ORDER BY id DESC`,
        [teacherId],
      );
      return { internships: await resolve(ctx, rows) };
    });

    reg.onRequest('submitReport', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE internships__internship SET report_submitted = true, updated_at = now() WHERE id = $1 RETURNING id`,
          [id],
        );
        if (!rows[0]) throw new Error('internship not found');
        t.emit('internships.report.submitted', 1, { id });
      });
      ctx.logger.info('internship report submitted', { id });
      return { internship: await resolveOne(ctx, (await fetchRow(ctx, id))!) };
    });

    reg.onRequest('evaluate', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = EvaluateInternshipSchema.safeParse(payload);
      if (!parsed.success) throw new Error('evaluationGrade between 0 and 20 is required');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE internships__internship
              SET evaluation_grade = $2, validated = $3, status = 'completed', updated_at = now()
            WHERE id = $1
          RETURNING id`,
          [id, p.evaluationGrade, p.validated],
        );
        if (!rows[0]) throw new Error('internship not found');
        t.emit('internships.internship.evaluated', 1, { id, evaluationGrade: p.evaluationGrade, validated: p.validated });
      });
      ctx.logger.info('internship evaluated', { id });
      return { internship: await resolveOne(ctx, (await fetchRow(ctx, id))!) };
    });

    reg.onRequest('getStats', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<{ total: number; planned: number; in_progress: number; completed: number; cancelled: number; validated: number }>(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE status = 'planned')::int     AS planned,
                count(*) FILTER (WHERE status = 'in-progress')::int AS in_progress,
                count(*) FILTER (WHERE status = 'completed')::int   AS completed,
                count(*) FILTER (WHERE status = 'cancelled')::int   AS cancelled,
                count(*) FILTER (WHERE validated)::int              AS validated
           FROM internships__internship`,
      );
      const r = rows[0];
      return {
        stats: {
          total: r?.total ?? 0,
          byStatus: {
            planned: r?.planned ?? 0,
            inProgress: r?.in_progress ?? 0,
            completed: r?.completed ?? 0,
            cancelled: r?.cancelled ?? 0,
          },
          validated: r?.validated ?? 0,
        },
      };
    });
  },
};

export default internships;
