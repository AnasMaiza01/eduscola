import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  ComplaintResponse,
  CreateComplaintSchema,
  UpdateComplaintSchema,
  GetComplaintsSchema,
} from '@eduscola/contracts';

/**
 * Complaints (Réclamations) — a student raises an issue about a course,
 * teacher or facility; Admin/Manager/Teacher respond and resolve it. Isolation
 * is by SCHEMA (t_<tenant>.complaints__complaint), like every other business
 * plugin. Names are resolved over the bus at read time, best-effort.
 */

interface ComplaintRow {
  id: string;
  student_id: string;
  type: string;
  subject: string;
  message: string;
  course_id: string | null;
  teacher_id: string | null;
  recipient: string;
  status: string;
  response: string | null;
  responded_by: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS = `id, student_id, type, subject, message, course_id, teacher_id, recipient, status, response, responded_by, created_at, updated_at`;

async function resolveName(ctx: PluginExecutionContext, plugin: string, op: string, id: string | null): Promise<string | null> {
  if (!id) return null;
  try {
    const res = await ctx.request(plugin, op, 1, { id });
    if (!res.ok) return null;
    const payload = res.payload as Record<string, unknown>;
    const entity = (payload.student ?? payload.course ?? payload.teacher) as { name?: string } | null | undefined;
    return entity?.name ?? null;
  } catch {
    return null;
  }
}

async function toComplaint(ctx: PluginExecutionContext, r: ComplaintRow): Promise<ComplaintResponse> {
  const [studentName, courseName, teacherName] = await Promise.all([
    resolveName(ctx, 'students', 'get', r.student_id),
    resolveName(ctx, 'courses', 'getById', r.course_id),
    resolveName(ctx, 'teachers', 'getById', r.teacher_id),
  ]);
  return {
    id: r.id,
    studentId: r.student_id,
    studentName,
    type: r.type as ComplaintResponse['type'],
    subject: r.subject,
    message: r.message,
    courseId: r.course_id,
    courseName,
    teacherId: r.teacher_id,
    teacherName,
    recipient: (r.recipient === 'administration' ? 'administration' : 'pedagogique') as ComplaintResponse['recipient'],
    status: r.status as ComplaintResponse['status'],
    response: r.response,
    respondedBy: r.responded_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const complaints: PluginModule = {
  manifest: {
    id: 'complaints',
    name: 'Complaints',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'complaints' },
    publishes: [
      { type: 'complaints.complaint.created', version: 1 },
      { type: 'complaints.complaint.updated', version: 1 },
    ],
    subscribes: [],
    rpc: [
      { operation: 'create', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'update', version: 1 },
    ],
    entitlement: 'complaints',
    migrations: [
      {
        id: '0001_complaint',
        up: `CREATE TABLE IF NOT EXISTS complaints__complaint (
               id            BIGSERIAL PRIMARY KEY,
               student_id    TEXT NOT NULL,
               type          TEXT NOT NULL DEFAULT 'other',
               subject       TEXT NOT NULL,
               message       TEXT NOT NULL,
               course_id     TEXT,
               teacher_id    TEXT,
               status        TEXT NOT NULL DEFAULT 'open',
               response      TEXT,
               responded_by  TEXT,
               created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
               updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
             );
             CREATE INDEX IF NOT EXISTS idx_complaints__complaint_student ON complaints__complaint (student_id);
             CREATE INDEX IF NOT EXISTS idx_complaints__complaint_status ON complaints__complaint (status);`,
        down: `DROP TABLE IF EXISTS complaints__complaint;`,
      },
      {
        // Feedback #474: a complaint says who it is addressed to. Existing rows
        // were all filed through Pédagogiques, hence the default.
        id: '0002_complaint_recipient',
        up: `ALTER TABLE complaints__complaint ADD COLUMN IF NOT EXISTS recipient TEXT NOT NULL DEFAULT 'pedagogique';
             CREATE INDEX IF NOT EXISTS idx_complaints__complaint_recipient ON complaints__complaint (recipient);`,
        down: `DROP INDEX IF EXISTS idx_complaints__complaint_recipient;
               ALTER TABLE complaints__complaint DROP COLUMN IF EXISTS recipient;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchById = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<ComplaintRow>(`SELECT ${COLUMNS} FROM complaints__complaint WHERE id = $1`, [id]).then((r) => r[0] ?? null);

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateComplaintSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId, type, subject and message are required');
      const c = parsed.data;
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO complaints__complaint (student_id, type, subject, message, course_id, teacher_id, recipient)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [c.studentId, c.type, c.subject.trim(), c.message.trim(), c.courseId ?? null, c.teacherId ?? null, c.recipient ?? 'pedagogique'],
        );
        t.emit('complaints.complaint.created', 1, { id: rows[0].id, studentId: c.studentId });
        return rows[0].id;
      });
      ctx.logger.info('complaint created', { id });
      return { complaint: await toComplaint(ctx, (await fetchById(ctx, id))!) };
    });

    reg.onRequest('list', 1, async (payload, ctx) => {
      const parsed = GetComplaintsSchema.safeParse(payload ?? {});
      const f = parsed.success ? parsed.data : {};
      const where: string[] = [];
      const params: unknown[] = [];
      if (f.status) { params.push(f.status); where.push(`status = $${params.length}`); }
      if (f.studentId) { params.push(f.studentId); where.push(`student_id = $${params.length}`); }
      if (f.type) { params.push(f.type); where.push(`type = $${params.length}`); }
      if (f.recipient) { params.push(f.recipient); where.push(`recipient = $${params.length}`); }
      const rows = await ctx.db.query<ComplaintRow>(
        `SELECT ${COLUMNS} FROM complaints__complaint ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC, id DESC`,
        params,
      );
      return { complaints: await Promise.all(rows.map((r) => toComplaint(ctx, r))) };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchById(ctx, id);
      return { complaint: row ? await toComplaint(ctx, row) : null };
    });

    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateComplaintSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        const before = (await t.query<{ status: string; response: string | null }>(
          'SELECT status, response FROM complaints__complaint WHERE id = $1 FOR UPDATE', [id]))[0];
        const rows = await t.query<{ id: string; student_id: string; status: string; response: string | null }>(
          `UPDATE complaints__complaint
              SET status = COALESCE($2, status),
                  response = CASE WHEN $3::boolean THEN $4 ELSE response END,
                  responded_by = CASE WHEN $5::boolean THEN $6 ELSE responded_by END,
                  recipient = COALESCE($7, recipient),
                  updated_at = now()
            WHERE id = $1 RETURNING id, student_id, status, response`,
          [id, p.status ?? null, p.response !== undefined, p.response ?? null, p.respondedBy !== undefined, p.respondedBy ?? null, p.recipient ?? null],
        );
        if (!rows[0]) throw new Error('complaint not found');
        const now = rows[0];
        t.emit('complaints.complaint.updated', 1, {
          id, status: p.status ?? null, studentId: now.student_id,
          answered: !!now.response?.trim() && now.response !== before?.response,
          statusChanged: now.status !== before?.status,
        });
      });
      return { complaint: await toComplaint(ctx, (await fetchById(ctx, id))!) };
    });
  },
};

export default complaints;
