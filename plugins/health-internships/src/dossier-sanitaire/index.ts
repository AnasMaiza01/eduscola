import {
  HEALTH_CLEARANCE_DOCUMENT_KINDS,
  HEALTH_CLEARANCE_STATUSES,
  HealthApprovalDocumentSchema,
  HealthClearanceDocument,
  HealthClearanceDocumentKind,
  HealthClearanceFile,
  HealthClearanceMissing,
  HealthClearanceStatus,
  PluginExecutionContext,
  PluginRegistration,
  ReviewHealthClearanceSchema,
  SubmitHealthClearanceSchema,
  decryptField,
  encryptField,
  healthApprovalDocumentMimeType,
} from '@eduscola/contracts';
import { actorOf, documentBuffer, studentIdOf, studentNames } from '../shared';

/**
 * Dossier sanitaire: the student files three proofs (civil-liability insurance,
 * vaccination record, medical fitness certificate) plus the policy number and
 * expiry; staff verifies or sends it back. Only a VERIFIED file opens the
 * application gate (stages-sante/availability.ts), and any change by the student
 * after that takes the verification away again.
 */

interface ClearanceRow {
  student_id: string;
  status: string;
  rc_policy_number: string | null;
  rc_doc_url: string | null;
  rc_expires_at: Date | string | null;
  has_vaccination_clearance: boolean;
  medical_fitness_doc_url: string | null;
  review_note: string | null;
  submitted_at: Date | string | null;
  verified_at: Date | string | null;
}

interface DocumentRow {
  student_id: string;
  kind: HealthClearanceDocumentKind;
  filename: string;
  size_bytes: number;
  uploaded_at: Date | string;
}

const CLEARANCE_COLUMNS = `student_id, status, rc_policy_number, rc_doc_url, rc_expires_at,
  has_vaccination_clearance, medical_fitness_doc_url, review_note, submitted_at, verified_at`;

const iso = (value: Date | string | null): string | null => (value ? new Date(value).toISOString() : null);

function statusOf(value: string): HealthClearanceStatus {
  return (HEALTH_CLEARANCE_STATUSES as readonly string[]).includes(value) ? (value as HealthClearanceStatus) : 'draft';
}

function kindOf(value: unknown): HealthClearanceDocumentKind {
  if (!(HEALTH_CLEARANCE_DOCUMENT_KINDS as readonly unknown[]).includes(value)) throw new Error('document kind is invalid');
  return value as HealthClearanceDocumentKind;
}

/** What still stands between this file and a verification. Legacy URL proofs (set by staff before uploads existed) count. */
function missingOf(row: ClearanceRow | undefined, kinds: Set<string>, now: Date): HealthClearanceMissing[] {
  const missing: HealthClearanceMissing[] = [];
  if (!row?.rc_policy_number) missing.push('rc_policy_number');
  if (!row?.rc_expires_at) missing.push('rc_expiry');
  else if (new Date(row.rc_expires_at).getTime() <= now.getTime()) missing.push('rc_expired');
  if (!kinds.has('rc_insurance') && !row?.rc_doc_url) missing.push('rc_insurance');
  if (!kinds.has('vaccination') && !row?.has_vaccination_clearance) missing.push('vaccination');
  if (!kinds.has('medical_fitness') && !row?.medical_fitness_doc_url) missing.push('medical_fitness');
  return missing;
}

function fileOf(studentId: string, row: ClearanceRow | undefined, documents: DocumentRow[], name: string | null): HealthClearanceFile {
  return {
    studentId,
    studentName: name,
    status: row ? statusOf(row.status) : 'draft',
    rcPolicyNumber: decryptField(row?.rc_policy_number) ?? null,
    rcExpiresAt: iso(row?.rc_expires_at ?? null),
    reviewNote: row?.review_note ?? null,
    submittedAt: iso(row?.submitted_at ?? null),
    verifiedAt: iso(row?.verified_at ?? null),
    documents: documents.map((doc): HealthClearanceDocument => ({
      kind: doc.kind,
      filename: doc.filename,
      sizeBytes: Number(doc.size_bytes),
      uploadedAt: new Date(doc.uploaded_at).toISOString(),
    })),
    missing: missingOf(row, new Set(documents.map((doc) => doc.kind)), new Date()),
  };
}

async function readFile(ctx: PluginExecutionContext, studentId: string, withName = false): Promise<HealthClearanceFile> {
  const rows = await ctx.db.query<ClearanceRow>(
    `SELECT ${CLEARANCE_COLUMNS} FROM health_internships__student_clearance WHERE student_id = $1`,
    [studentId],
  );
  const documents = await ctx.db.query<DocumentRow>(
    `SELECT student_id, kind, filename, size_bytes, uploaded_at
       FROM health_internships__clearance_document WHERE student_id = $1 ORDER BY kind`,
    [studentId],
  );
  const name = withName ? (await studentNames(ctx, [studentId])).get(studentId) ?? null : null;
  return fileOf(studentId, rows[0], documents, name);
}

/** Any change of evidence sends the file back to draft: what staff verified is no longer what is on file. */
const RESET_VERIFICATION = `is_verified = FALSE, status = 'draft', verified_at = NULL, verified_by = NULL, updated_at = now()`;

export function registerDossierSanitaire(reg: PluginRegistration): void {
  reg.onRequest('clearance.get', 1, async (payload, ctx) => {
    const studentId = studentIdOf((payload as { studentId?: unknown }).studentId);
    return { file: await readFile(ctx, studentId, true) };
  });

  reg.onRequest('clearance.list', 1, async (_payload, ctx) => {
    const rows = await ctx.db.query<ClearanceRow>(
      `SELECT ${CLEARANCE_COLUMNS} FROM health_internships__student_clearance
        ORDER BY (status = 'submitted') DESC, submitted_at DESC NULLS LAST, student_id`,
    );
    const documents = await ctx.db.query<DocumentRow>(
      `SELECT student_id, kind, filename, size_bytes, uploaded_at FROM health_internships__clearance_document ORDER BY kind`,
    );
    const byStudent = new Map<string, DocumentRow[]>();
    for (const doc of documents) byStudent.set(doc.student_id, [...(byStudent.get(doc.student_id) ?? []), doc]);
    const names = await studentNames(ctx, rows.map((row) => row.student_id));
    return {
      files: rows.map((row) => fileOf(row.student_id, row, byStudent.get(row.student_id) ?? [], names.get(row.student_id) ?? null)),
    };
  });

  reg.onRequest('clearance.save', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const studentId = studentIdOf(input.studentId);
    const parsed = SubmitHealthClearanceSchema.safeParse(input);
    if (!parsed.success) throw new Error('health file fields are invalid');
    const policy = parsed.data.rcPolicyNumber === undefined ? undefined : encryptField(parsed.data.rcPolicyNumber || null) ?? null;
    const expires = parsed.data.rcExpiresAt === undefined ? undefined : parsed.data.rcExpiresAt || null;
    await ctx.db.query(
      `INSERT INTO health_internships__student_clearance (student_id, rc_policy_number, rc_expires_at)
       VALUES ($1, $2, $3::timestamptz)
       ON CONFLICT (student_id) DO UPDATE SET
         rc_policy_number = CASE WHEN $4 THEN EXCLUDED.rc_policy_number ELSE health_internships__student_clearance.rc_policy_number END,
         rc_expires_at = CASE WHEN $5 THEN EXCLUDED.rc_expires_at ELSE health_internships__student_clearance.rc_expires_at END,
         ${RESET_VERIFICATION}`,
      [studentId, policy ?? null, expires ?? null, policy !== undefined, expires !== undefined],
    );
    return { file: await readFile(ctx, studentId) };
  });

  reg.onRequest('clearance.uploadDocument', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const studentId = studentIdOf(input.studentId);
    const kind = kindOf(input.kind);
    const parsed = HealthApprovalDocumentSchema.safeParse(input);
    if (!parsed.success) throw new Error('document file is invalid');
    const data = documentBuffer(parsed.data.dataBase64);
    const mimeType = healthApprovalDocumentMimeType(parsed.data.filename) ?? 'application/octet-stream';
    await ctx.tx(async (tx) => {
      await tx.query(
        `INSERT INTO health_internships__student_clearance (student_id) VALUES ($1)
         ON CONFLICT (student_id) DO UPDATE SET ${RESET_VERIFICATION}`,
        [studentId],
      );
      await tx.query(
        `INSERT INTO health_internships__clearance_document (student_id, kind, filename, mime_type, size_bytes, data)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (student_id, kind) DO UPDATE SET
           filename = EXCLUDED.filename, mime_type = EXCLUDED.mime_type,
           size_bytes = EXCLUDED.size_bytes, data = EXCLUDED.data, uploaded_at = now()`,
        [studentId, kind, parsed.data.filename, mimeType, data.length, data],
      );
    });
    return { file: await readFile(ctx, studentId) };
  });

  reg.onRequest('clearance.getDocument', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const studentId = studentIdOf(input.studentId);
    const kind = kindOf(input.kind);
    const rows = await ctx.db.query<{ filename: string; mime_type: string; data: Buffer }>(
      `SELECT filename, mime_type, data FROM health_internships__clearance_document WHERE student_id = $1 AND kind = $2`,
      [studentId, kind],
    );
    if (!rows[0]) throw new Error('document not found');
    return { filename: rows[0].filename, mimeType: rows[0].mime_type, dataBase64: rows[0].data.toString('base64') };
  });

  reg.onRequest('clearance.submit', 1, async (payload, ctx) => {
    const studentId = studentIdOf((payload as { studentId?: unknown }).studentId);
    const file = await readFile(ctx, studentId);
    if (file.missing.length) throw new Error(`health file is incomplete and required items are missing: ${file.missing.join(', ')}`);
    if (file.status === 'verified') return { file };
    await ctx.db.query(
      `UPDATE health_internships__student_clearance
          SET status = 'submitted', submitted_at = now(), review_note = NULL, updated_at = now()
        WHERE student_id = $1`,
      [studentId],
    );
    return { file: await readFile(ctx, studentId) };
  });

  reg.onRequest('clearance.review', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const studentId = studentIdOf(input.studentId);
    const parsed = ReviewHealthClearanceSchema.safeParse(input);
    if (!parsed.success) throw new Error('review decision is invalid');
    const file = await readFile(ctx, studentId);
    if (parsed.data.decision === 'verify') {
      if (file.missing.length) throw new Error(`health file is incomplete and required items are missing: ${file.missing.join(', ')}`);
      // The two flags mirror the proofs just checked, so the application gate reads one consistent row.
      await ctx.tx(async (t) => {
        await t.query(
        `UPDATE health_internships__student_clearance
            SET is_verified = TRUE, has_rc_insurance = TRUE, has_vaccination_clearance = TRUE,
                status = 'verified', review_note = NULL, verified_at = now(), verified_by = $2, updated_at = now()
          WHERE student_id = $1`,
        [studentId, actorOf(payload).id],
        );
        t.emit('health-internships.clearance.reviewed', 1, { studentId, decision: 'verify' });
      });
    } else {
      const note = parsed.data.note?.trim();
      if (!note) throw new Error('a reason is required to send a health file back');
      await ctx.tx(async (t) => {
        const rows = await t.query(
        `UPDATE health_internships__student_clearance
            SET is_verified = FALSE, status = 'rejected', review_note = $2,
                verified_at = NULL, verified_by = NULL, updated_at = now()
          WHERE student_id = $1 RETURNING student_id`,
        [studentId, note],
        );
        if (!rows.length) throw new Error('health file not found');
        // The reason stays in the file: it may speak of the student's health.
        t.emit('health-internships.clearance.reviewed', 1, { studentId, decision: 'reject' });
      });
    }
    ctx.logger.info('health file reviewed', { studentId, decision: parsed.data.decision });
    return { file: await readFile(ctx, studentId, true) };
  });
}
