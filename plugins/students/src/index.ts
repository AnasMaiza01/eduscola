import { PluginModule, PluginRegistration } from '@eduscola/contracts';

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
const students: PluginModule = {
  manifest: {
    id: 'students',
    name: 'Students',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'students' },
    publishes: [{ type: 'students.student.created', version: 1 }],
    subscribes: ['students.student.created.v1'],
    rpc: [
      { operation: 'create', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'getCountByProgram', version: 1 },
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
    ],
  },

  register(reg: PluginRegistration): void {
    // Create a student in the current tenant's schema, then announce it.
    reg.onRequest('create', 1, async (payload, ctx) => {
      const name = String(payload.name ?? '').trim();
      const email = String(payload.email ?? '').trim();
      if (!name || !email) throw new Error('name and email are required');
      const programId = payload.programId != null ? String(payload.programId).trim() || null : null;

      // Insert + event emit in ONE tenant transaction: if the row commits, the
      // student.created event is written to the outbox in the same commit and
      // delivered at least once (no lost events on a crash after the insert).
      const student = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string; name: string; email: string; program_id: string | null; created_at: string }>(
          'INSERT INTO students__student (name, email, program_id) VALUES ($1, $2, $3) RETURNING id, name, email, program_id, created_at',
          [name, email, programId],
        );
        const created = rows[0];
        t.emit('students.student.created', 1, { id: created.id, name, email });
        return created;
      });
      ctx.logger.info('student created', { id: student.id });
      return { student };
    });

    // List this tenant's students (newest first), optionally filtered by program.
    reg.onRequest('list', 1, async (payload, ctx) => {
      const programId = (payload as { programId?: unknown }).programId;
      const students = programId
        ? await ctx.db.query(
            'SELECT id, name, email, program_id, created_at FROM students__student WHERE program_id = $1 ORDER BY id DESC',
            [String(programId)],
          )
        : await ctx.db.query('SELECT id, name, email, program_id, created_at FROM students__student ORDER BY id DESC');
      return { students };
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

      const student = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string; name: string; email: string; program_id: string | null; applicant_id: string | null; created_at: string }>(
          'INSERT INTO students__student (name, email, program_id, applicant_id) VALUES ($1, $2, $3, $4) RETURNING id, name, email, program_id, applicant_id, created_at',
          [name, email, programId, applicantId],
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

    // Consume our own event — proof the backbone delivers it.
    reg.onEvent('students.student.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: student.created', { id: payload.id });
    });
  },
};

export default students;
