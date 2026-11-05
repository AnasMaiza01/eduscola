import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  ApplicantResponse,
  ApplicantDocument,
  ApplicantStatus,
  DocumentStatus,
  CreateApplicantSchema,
  UpdateApplicantSchema,
  VerifyDocumentSchema,
  ConvertApplicantSchema,
  isValidApplicantTransition,
} from '@eduscola/contracts';

/**
 * Admissions — the applicant lifecycle.
 *
 * Public submission → admin review (submitted → under_review → accepted/rejected)
 * → document verification → conversion into an enrolled Student. programName is
 * resolved at read time over the bus (programs.getById, deduped); conversion
 * calls students.createFromApplicant over the bus. NO other plugin is imported
 * and there is NO cross-plugin DB FK.
 *
 * Isolation is by SCHEMA: rows live in t_<tenant>.admissions__applicant.
 * Documents are a JSONB array of { name, url, status }.
 */

interface ApplicantRow {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  program_id: string;
  converted_student_id: string | null;
  preferred_start_date: string | null;
  status: ApplicantStatus;
  documents: ApplicantDocument[] | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS = `id, first_name, last_name, email, phone, program_id, converted_student_id,
  preferred_start_date::text AS preferred_start_date, status, documents, notes, created_at, updated_at`;

/** Resolve programName for a set of applicants (one programs.getById per unique program). */
async function resolveApplicants(ctx: PluginExecutionContext, rows: ApplicantRow[]): Promise<ApplicantResponse[]> {
  const programNames = new Map<string, string | null>();
  for (const pid of new Set(rows.map((r) => r.program_id).filter((x) => !!x))) {
    const res = await ctx.request('programs', 'getById', 1, { id: pid });
    programNames.set(pid, res.ok ? ((res.payload as { program?: { name?: string } }).program?.name ?? null) : null);
  }
  return rows.map((r) => ({
    id: r.id,
    firstName: r.first_name,
    lastName: r.last_name,
    email: r.email,
    phone: r.phone,
    programId: r.program_id,
    programName: programNames.get(r.program_id) ?? null,
    studentId: r.converted_student_id,
    preferredStartDate: r.preferred_start_date,
    status: r.status,
    documents: r.documents ?? [],
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

const admissions: PluginModule = {
  manifest: {
    id: 'admissions',
    name: 'Admissions',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'admissions' },
    publishes: [
      { type: 'admissions.applicant.created', version: 1 },
      { type: 'admissions.applicant.updated', version: 1 },
      { type: 'admissions.applicant.converted', version: 1 },
      { type: 'admissions.document.verified', version: 1 },
    ],
    subscribes: ['admissions.applicant.created.v1'],
    rpc: [
      { operation: 'list', version: 1 },
      { operation: 'create', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'verifyDocument', version: 1 },
      { operation: 'convertToStudent', version: 1 },
      { operation: 'getStats', version: 1 },
    ],
    entitlement: 'admissions',
    migrations: [
      {
        id: '0001_applicant',
        up: `CREATE TABLE IF NOT EXISTS admissions__applicant (
               id                  BIGSERIAL PRIMARY KEY,
               first_name          TEXT NOT NULL,
               last_name           TEXT NOT NULL,
               email               TEXT NOT NULL,
               phone               TEXT,
               program_id          TEXT NOT NULL,
               preferred_start_date DATE,
               status              TEXT NOT NULL DEFAULT 'submitted',
               documents           JSONB NOT NULL DEFAULT '[]'::jsonb,
               notes               TEXT,
               created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
               updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
               UNIQUE (email)
             );`,
      },
      {
        // iteam parity (database-parity-report.md §D): `document_verification`
        // is the per-document verification status, distinct from `documents`
        // above (that checklist already exists).
        id: '0002_applicant_details',
        up: `
          ALTER TABLE admissions__applicant
            ADD COLUMN IF NOT EXISTS level VARCHAR,
            ADD COLUMN IF NOT EXISTS bac_type VARCHAR,
            ADD COLUMN IF NOT EXISTS bac_year INTEGER,
            ADD COLUMN IF NOT EXISTS bac_mention VARCHAR,
            ADD COLUMN IF NOT EXISTS document_verification JSONB,
            ADD COLUMN IF NOT EXISTS previous_education VARCHAR,
            ADD COLUMN IF NOT EXISTS academic_year_id VARCHAR,
            ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;`,
        down: `
          ALTER TABLE admissions__applicant
            DROP COLUMN IF EXISTS level,
            DROP COLUMN IF EXISTS bac_type,
            DROP COLUMN IF EXISTS bac_year,
            DROP COLUMN IF EXISTS bac_mention,
            DROP COLUMN IF EXISTS document_verification,
            DROP COLUMN IF EXISTS previous_education,
            DROP COLUMN IF EXISTS academic_year_id,
            DROP COLUMN IF EXISTS deleted_at;`,
      },
      {
        id: '0003_converted_student',
        up: 'ALTER TABLE admissions__applicant ADD COLUMN IF NOT EXISTS converted_student_id TEXT;',
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchRow = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<ApplicantRow>(`SELECT ${COLUMNS} FROM admissions__applicant WHERE id = $1`, [id]).then((r) => r[0] ?? null);

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateApplicantSchema.safeParse(payload);
      if (!parsed.success) throw new Error('firstName, lastName, a valid email and programId are required');
      const a = parsed.data;
      const documents: ApplicantDocument[] = (a.documents ?? []).map((d) => ({
        name: d.name,
        url: d.url,
        status: (d.status ?? 'pending') as DocumentStatus,
      }));
      const id = await ctx.tx(async (t) => {
        const dup = await t.query('SELECT 1 FROM admissions__applicant WHERE email = $1', [a.email.trim().toLowerCase()]);
        if (dup.length) throw new Error('an applicant with that email already exists');
        const rows = await t.query<{ id: string }>(
          `INSERT INTO admissions__applicant (first_name, last_name, email, phone, program_id, preferred_start_date, documents, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8) RETURNING id`,
          [
            a.firstName.trim(),
            a.lastName.trim(),
            a.email.trim().toLowerCase(),
            a.phone?.trim() ?? null,
            a.programId,
            a.preferredStartDate ?? null,
            JSON.stringify(documents),
            a.notes?.trim() ?? null,
          ],
        );
        t.emit('admissions.applicant.created', 1, { id: rows[0].id, email: a.email, programId: a.programId });
        return rows[0].id;
      });
      const row = await fetchRow(ctx, id);
      ctx.logger.info('applicant created', { id });
      return { applicant: (await resolveApplicants(ctx, [row!]))[0] };
    });

    reg.onRequest('list', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as { search?: unknown; programId?: unknown; status?: unknown; limit?: unknown; offset?: unknown };
      const where: string[] = [];
      const params: unknown[] = [];
      if (typeof p.search === 'string' && p.search.trim()) {
        params.push(`%${p.search.trim()}%`);
        const i = params.length;
        where.push(`(first_name ILIKE $${i} OR last_name ILIKE $${i} OR email ILIKE $${i})`);
      }
      if (typeof p.programId === 'string' && p.programId) { params.push(p.programId); where.push(`program_id = $${params.length}`); }
      if (typeof p.status === 'string' && p.status) { params.push(p.status); where.push(`status = $${params.length}`); }
      const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
      const total = Number((await ctx.db.query<{ c: string }>(`SELECT count(*)::int AS c FROM admissions__applicant ${whereSql}`, params))[0]?.c ?? 0);

      let limitSql = '';
      if (typeof p.limit === 'number' && p.limit > 0) { params.push(p.limit); limitSql += ` LIMIT $${params.length}`; }
      if (typeof p.offset === 'number' && p.offset > 0) { params.push(p.offset); limitSql += ` OFFSET $${params.length}`; }
      const rows = await ctx.db.query<ApplicantRow>(
        `SELECT ${COLUMNS} FROM admissions__applicant ${whereSql} ORDER BY created_at DESC, id DESC ${limitSql}`,
        params,
      );
      return { applicants: await resolveApplicants(ctx, rows), total };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchRow(ctx, id);
      if (!row) return { applicant: null };
      return { applicant: (await resolveApplicants(ctx, [row]))[0] };
    });

    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateApplicantSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one valid field is required');
      const p = parsed.data;

      const cur = await fetchRow(ctx, id);
      if (!cur) throw new Error('applicant not found');
      // Enforce a legal status transition when status is being changed.
      if (p.status !== undefined && !isValidApplicantTransition(cur.status, p.status)) {
        throw new Error(`invalid status transition: ${cur.status} → ${p.status}`);
      }
      const documentsJson = p.documents !== undefined
        ? JSON.stringify(p.documents.map((d) => ({ name: d.name, url: d.url, status: (d.status ?? 'pending') as DocumentStatus })))
        : null;

      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE admissions__applicant
              SET first_name           = COALESCE($2, first_name),
                  last_name            = COALESCE($3, last_name),
                  email                = COALESCE($4, email),
                  phone                = CASE WHEN $5::boolean THEN $6 ELSE phone END,
                  program_id           = COALESCE($7, program_id),
                  preferred_start_date = CASE WHEN $8::boolean THEN $9::date ELSE preferred_start_date END,
                  notes                = CASE WHEN $10::boolean THEN $11 ELSE notes END,
                  status               = COALESCE($12, status),
                  documents            = COALESCE($13::jsonb, documents),
                  updated_at           = now()
            WHERE id = $1
          RETURNING id`,
          [
            id,
            p.firstName ?? null,
            p.lastName ?? null,
            p.email ?? null,
            p.phone !== undefined,
            p.phone ?? null,
            p.programId ?? null,
            p.preferredStartDate !== undefined,
            p.preferredStartDate ?? null,
            p.notes !== undefined,
            p.notes ?? null,
            p.status ?? null,
            documentsJson,
          ],
        );
        if (!rows[0]) throw new Error('applicant not found');
        t.emit('admissions.applicant.updated', 1, { id, status: p.status });
      });
      const row = await fetchRow(ctx, id);
      ctx.logger.info('applicant updated', { id });
      return { applicant: (await resolveApplicants(ctx, [row!]))[0] };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM admissions__applicant WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('applicant not found');
        return rows[0].id;
      });
      ctx.logger.info('applicant deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    // Set one document's verification status (matched by name) inside the JSONB array.
    reg.onRequest('verifyDocument', 1, async (payload, ctx) => {
      const parsed = VerifyDocumentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('applicantId, documentName and a valid status are required');
      const { applicantId, documentName, status } = parsed.data;
      const cur = await fetchRow(ctx, applicantId);
      if (!cur) throw new Error('applicant not found');
      const docs = cur.documents ?? [];
      const idx = docs.findIndex((d) => d.name === documentName);
      if (idx < 0) throw new Error('document not found');
      docs[idx] = { ...docs[idx], status };

      await ctx.tx(async (t) => {
        await t.query('UPDATE admissions__applicant SET documents = $2::jsonb, updated_at = now() WHERE id = $1', [applicantId, JSON.stringify(docs)]);
        t.emit('admissions.document.verified', 1, { id: applicantId, documentName, status });
      });
      const row = await fetchRow(ctx, applicantId);
      ctx.logger.info('document verified', { applicantId, documentName, status });
      return { applicant: (await resolveApplicants(ctx, [row!]))[0] };
    });

    // Convert an ACCEPTED applicant into a Student (over the bus) and link it back.
    reg.onRequest('convertToStudent', 1, async (payload, ctx) => {
      const parsed = ConvertApplicantSchema.safeParse(payload);
      if (!parsed.success) throw new Error('applicantId is required');
      const { applicantId } = parsed.data;
      const applicant = await fetchRow(ctx, applicantId);
      if (!applicant) throw new Error('applicant not found');
      if (applicant.status !== 'accepted') throw new Error('applicant must be accepted before conversion');

      const name = `${applicant.first_name} ${applicant.last_name}`.trim();
      const res = await ctx.request('students', 'createFromApplicant', 1, {
        name,
        email: applicant.email,
        programId: applicant.program_id,
        applicantId,
      });
      if (!res.ok) throw new Error(res.error?.message ?? 'failed to create student');
      const student = (res.payload as { student?: { id?: string } }).student;
      const studentId = student?.id;
      if (!studentId) throw new Error('student conversion returned no student id');
      // True when the email already belonged to a student and the application was
      // linked to that record rather than creating a new one.
      const alreadyStudent = (res.payload as { alreadyStudent?: boolean }).alreadyStudent === true;

      await ctx.tx(async (t) => {
        await t.query(
          'UPDATE admissions__applicant SET converted_student_id = $2, updated_at = now() WHERE id = $1',
          [applicantId, studentId],
        );
        t.emit('admissions.applicant.converted', 1, { id: applicantId, studentId });
      });
      ctx.logger.info('applicant converted to student', { applicantId });
      return { student, alreadyStudent, applicant: (await resolveApplicants(ctx, [(await fetchRow(ctx, applicantId))!]))[0] };
    });

    reg.onRequest('getStats', 1, async (_payload, ctx) => {
      const statusRows = await ctx.db.query<{ status: ApplicantStatus; c: number }>(
        `SELECT status, count(*)::int AS c FROM admissions__applicant GROUP BY status`,
      );
      const byStatus = { submitted: 0, underReview: 0, accepted: 0, rejected: 0 };
      let total = 0;
      for (const r of statusRows) {
        total += r.c;
        if (r.status === 'submitted') byStatus.submitted = r.c;
        else if (r.status === 'under_review') byStatus.underReview = r.c;
        else if (r.status === 'accepted') byStatus.accepted = r.c;
        else if (r.status === 'rejected') byStatus.rejected = r.c;
      }
      const programRows = await ctx.db.query<{ program_id: string; c: number }>(
        `SELECT program_id, count(*)::int AS c FROM admissions__applicant GROUP BY program_id ORDER BY c DESC`,
      );
      const programNames = new Map<string, string | null>();
      for (const pid of new Set(programRows.map((r) => r.program_id).filter((x) => !!x))) {
        const res = await ctx.request('programs', 'getById', 1, { id: pid });
        programNames.set(pid, res.ok ? ((res.payload as { program?: { name?: string } }).program?.name ?? null) : null);
      }
      const byProgram = programRows.map((r) => ({ programId: r.program_id, programName: programNames.get(r.program_id) ?? null, count: r.c }));
      return { stats: { total, byStatus, byProgram } };
    });

    reg.onEvent('admissions.applicant.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: applicant.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default admissions;
