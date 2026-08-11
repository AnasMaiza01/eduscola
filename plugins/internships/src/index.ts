import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  InternshipResponse,
  InternshipStatus,
  CreateInternshipSchema,
  UpdateInternshipSchema,
  EvaluateInternshipSchema,
  AttachInternshipDocumentSchema,
  SignInternshipDocumentSchema,
  InternshipDocumentResponse,
  InternshipDocumentKind,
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
  report_filename: string | null;
  report_file_size: number | null;
  report_uploaded_at: string | null;
  evaluation_grade: number | null;
  validated: boolean;
  created_at: string;
  updated_at: string;
}

interface InternshipDocRow {
  id: string;
  internship_id: string;
  kind: string;
  filename: string;
  file_size: number;
  signed_by: string | null;
  signed_at: string | null;
  created_at: string;
}

const COLUMNS = `id, student_id, supervisor_teacher_id, company, subject, description,
  start_date::text AS start_date, end_date::text AS end_date,
  compensation::float8 AS compensation, status, report_submitted,
  report_filename, report_file_size::int4 AS report_file_size,
  report_uploaded_at::text AS report_uploaded_at,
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
      { type: 'internships.document.attached', version: 1 },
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
      { operation: 'attachDocument', version: 1 },
      { operation: 'listDocuments', version: 1 },
      { operation: 'getDocumentFile', version: 1 },
      { operation: 'getDocumentInternship', version: 1 },
      { operation: 'deleteDocument', version: 1 },
      { operation: 'signDocument', version: 1 },
      { operation: 'uploadReport', version: 1 },
      { operation: 'getReportFile', version: 1 },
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
      {
        id: '0002_documents',
        up: `
          CREATE TABLE IF NOT EXISTS internships__document (
            id            BIGSERIAL PRIMARY KEY,
            internship_id BIGINT NOT NULL,
            kind          TEXT NOT NULL,
            filename      TEXT NOT NULL,
            file_size     INTEGER NOT NULL,
            payload       BYTEA NOT NULL,
            signed_by     TEXT,
            signed_at     TIMESTAMPTZ,
            created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
          );`,
        down: 'DROP TABLE IF EXISTS internships__document;',
      },
      {
        id: '0003_report_file',
        up: `
          ALTER TABLE internships__internship
            ADD COLUMN IF NOT EXISTS report_filename    TEXT,
            ADD COLUMN IF NOT EXISTS report_file_size   INTEGER,
            ADD COLUMN IF NOT EXISTS report_payload     BYTEA,
            ADD COLUMN IF NOT EXISTS report_uploaded_at TIMESTAMPTZ;`,
        down: `
          ALTER TABLE internships__internship
            DROP COLUMN IF EXISTS report_filename,
            DROP COLUMN IF EXISTS report_file_size,
            DROP COLUMN IF EXISTS report_payload,
            DROP COLUMN IF EXISTS report_uploaded_at;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    /** BIGSERIAL ids are integers — a non-numeric id must not reach a `WHERE id = $1` query (pg errors on the cast). */
    const parseId = (v: unknown): string | null => {
      const s = String(v ?? '').trim();
      return /^\d+$/.test(s) ? s : null;
    };

    const fetchRow = async (ctx: PluginExecutionContext, id: string): Promise<InternshipRow | null> => {
      const safe = parseId(id);
      if (!safe) return null;
      return (await ctx.db.query<InternshipRow>(`SELECT ${COLUMNS} FROM internships__internship WHERE id = $1`, [safe]))[0] ?? null;
    };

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
        reportFilename: r.report_filename,
        reportFileSize: r.report_file_size,
        reportUploadedAt: r.report_uploaded_at,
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

    // ------------------------------------- internship documents (P3/E2) -- --
    // Uploaded paperwork per internship (signed convention, insurance, ...) +
    // parent/student e-signature. Mirrors the documents plugin's student-file
    // storage, scoped to an internship. Files travel base64 over the bus and
    // are stored as bytea (max 5 MB).

    const DOC_COLUMNS = `id, internship_id, kind, filename, file_size, signed_by, signed_at::text AS signed_at, created_at`;
    const fetchDoc = async (ctx: PluginExecutionContext, id: string): Promise<InternshipDocRow | null> => {
      const safe = parseId(id);
      if (!safe) return null;
      return (await ctx.db.query<InternshipDocRow>(`SELECT ${DOC_COLUMNS} FROM internships__document WHERE id = $1`, [safe]))[0] ?? null;
    };
    const mapDoc = (r: InternshipDocRow): InternshipDocumentResponse => ({
      id: r.id,
      internshipId: r.internship_id,
      kind: r.kind as InternshipDocumentKind,
      filename: r.filename,
      fileSize: r.file_size,
      signedBy: r.signed_by,
      signedAt: r.signed_at,
      createdAt: r.created_at,
    });

    reg.onRequest('attachDocument', 1, async (payload, ctx) => {
      const parsed = AttachInternshipDocumentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('internshipId, kind, filename and a base64 payload are required');
      const p = parsed.data;
      if (!(await fetchRow(ctx, p.internshipId))) throw new Error('internship not found');
      const bytes = Buffer.from(p.base64, 'base64');
      if (bytes.length > 5 * 1024 * 1024) throw new Error('file is too large (max 5 MB)');
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO internships__document (internship_id, kind, filename, file_size, payload) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [p.internshipId, p.kind, p.filename, bytes.length, bytes],
        );
        t.emit('internships.document.attached', 1, { id: rows[0].id, internshipId: p.internshipId, kind: p.kind });
        return rows[0].id;
      });
      ctx.logger.info('internship document attached', { id, internshipId: p.internshipId, kind: p.kind, size: bytes.length });
      return { document: mapDoc((await fetchDoc(ctx, id))!) };
    });

    reg.onRequest('listDocuments', 1, async (payload, ctx) => {
      const internshipId = parseId((payload ?? {}).internshipId);
      if (!internshipId) return { documents: [] };
      const rows = await ctx.db.query<InternshipDocRow>(
        `SELECT ${DOC_COLUMNS} FROM internships__document WHERE internship_id = $1 ORDER BY created_at ASC`,
        [internshipId],
      );
      return { documents: rows.map(mapDoc) };
    });

    reg.onRequest('getDocumentFile', 1, async (payload, ctx) => {
      const id = parseId((payload ?? {}).id);
      if (!id) return { file: null, mime: 'application/octet-stream' };
      const row = await ctx.db.query<{ payload: Buffer }>(`SELECT payload FROM internships__document WHERE id = $1`, [id]);
      return { file: row[0]?.payload ? row[0].payload.toString('base64') : null, mime: 'application/octet-stream' };
    });

    reg.onRequest('getDocumentInternship', 1, async (payload, ctx) => {
      const id = parseId((payload ?? {}).id);
      if (!id) return { internshipId: null };
      const row = await ctx.db.query<{ internship_id: string }>(`SELECT internship_id FROM internships__document WHERE id = $1`, [id]);
      return { internshipId: row[0]?.internship_id ?? null };
    });

    reg.onRequest('deleteDocument', 1, async (payload, ctx) => {
      const id = parseId((payload ?? {}).id);
      if (!id) throw new Error('document not found');
      await ctx.db.query(`DELETE FROM internships__document WHERE id = $1`, [id]);
      return { ok: true };
    });

    reg.onRequest('signDocument', 1, async (payload, ctx) => {
      const parsed = SignInternshipDocumentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('id and signedBy are required');
      const p = parsed.data;
      const doc = await fetchDoc(ctx, p.id);
      if (!doc) throw new Error('internship document not found');
      if (doc.signed_by) throw new Error('document already signed');
      await ctx.db.query(`UPDATE internships__document SET signed_by = $2, signed_at = now(), updated_at = now() WHERE id = $1`, [p.id, p.signedBy]);
      ctx.logger.info('internship document signed', { id: p.id, signedBy: p.signedBy });
      return { document: mapDoc((await fetchDoc(ctx, p.id))!) };
    });

    // ---------------------------------------- internship report upload (P4) --
    // The written report (mémoire de stage) is a single file per internship,
    // stored on the internship row and surfaced through the response shape.

    reg.onRequest('uploadReport', 1, async (payload, ctx) => {
      const id = parseId((payload ?? {}).id);
      if (!id) throw new Error('id is required');
      const filename = String((payload as { filename?: unknown }).filename ?? '').trim();
      const base64 = String((payload as { base64?: unknown }).base64 ?? '').trim();
      if (!filename || !base64) throw new Error('filename and a base64 payload are required');
      if (filename.length > 200) throw new Error('filename is too long');
      const bytes = Buffer.from(base64, 'base64');
      if (bytes.length > 10 * 1024 * 1024) throw new Error('file is too large (max 10 MB)');
      const internship = await fetchRow(ctx, id);
      if (!internship) throw new Error('internship not found');
      if (internship.status === 'cancelled') throw new Error('cannot upload a report for a cancelled internship');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE internships__internship
              SET report_filename = $2, report_file_size = $3, report_payload = $4, report_uploaded_at = now(),
                  report_submitted = true, updated_at = now()
            WHERE id = $1
          RETURNING id`,
          [id, filename, bytes.length, bytes],
        );
        if (!rows[0]) throw new Error('internship not found');
        t.emit('internships.report.submitted', 1, { id, filename, size: bytes.length });
      });
      ctx.logger.info('internship report uploaded', { id, filename, size: bytes.length });
      return { internship: await resolveOne(ctx, (await fetchRow(ctx, id))!) };
    });

    reg.onRequest('getReportFile', 1, async (payload, ctx) => {
      const id = parseId((payload ?? {}).id);
      if (!id) return { file: null, filename: null, mime: 'application/pdf' };
      const row = await ctx.db.query<{ payload: Buffer | null; filename: string | null }>(
        `SELECT report_payload AS payload, report_filename AS filename FROM internships__internship WHERE id = $1`,
        [id],
      );
      return {
        file: row[0]?.payload ? row[0].payload.toString('base64') : null,
        filename: row[0]?.filename ?? null,
        mime: 'application/octet-stream',
      };
    });
  },
};

export default internships;
