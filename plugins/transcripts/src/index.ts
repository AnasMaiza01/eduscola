import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  TranscriptData,
  TranscriptClassEntry,
  TranscriptSubject,
  TranscriptResponse,
  GenerateTranscriptSchema,
} from '@eduscola/contracts';

/**
 * Transcripts — a reporting/aggregation module (not plain CRUD).
 *
 * `generate` pulls the student's grades over the bus (grades.getByStudent — which
 * already carries resolved class/course/teacher names), groups them by class,
 * computes weighted class averages + an overall average, resolves course credits
 * (class → course) for a credit total, and stores the whole computed payload as a
 * JSONB snapshot so the transcript stays stable if grades later change.
 *
 * It imports no other plugin and holds no cross-plugin DB FK. Isolation is by
 * SCHEMA: rows live in t_<tenant>.transcripts__transcript.
 */

interface ResolvedGrade {
  class_id: string;
  class_name: string | null;
  course_name: string | null;
  teacher_name: string | null;
  student_name: string | null;
  value: number;
  coefficient: number;
  type: string | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Weighted average of value·coefficient over Σcoefficient. */
function weighted(grades: { value: number; coefficient: number }[]): number {
  const totalCoef = grades.reduce((s, g) => s + g.coefficient, 0);
  if (totalCoef === 0) return 0;
  return grades.reduce((s, g) => s + g.value * g.coefficient, 0) / totalCoef;
}

/** The slice of Grades' `getStudentSubjectMarks` a transcript reads. */
interface SubjectMarks {
  classId: string;
  courseName: string | null;
  coefficient: number | null;
  principale: number | null;
  final: number | null;
}

/** Coefficient-weighted mean of the subjects that have a mark; a subject with no coefficient
 *  weighs 1, as on the PV. Null when none has a mark. */
function subjectsAverage(subjects: TranscriptSubject[]): number | null {
  let sum = 0;
  let den = 0;
  for (const s of subjects) {
    const weight = s.coefficient ?? 1;
    if (s.average === null || !(weight > 0)) continue;
    sum += s.average * weight;
    den += weight;
  }
  return den > 0 ? round2(sum / den) : null;
}

const toResponse = (row: {
  id: string;
  student_id: string;
  data: TranscriptData;
  generated_at: string;
}): TranscriptResponse => ({
  id: row.id,
  studentId: row.student_id,
  studentName: row.data?.student?.name ?? null,
  generatedAt: row.generated_at,
  data: row.data,
  downloadUrl: null,
});

const transcripts: PluginModule = {
  manifest: {
    id: 'transcripts',
    name: 'Transcripts',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'transcripts' },
    publishes: [
      { type: 'transcripts.transcript.generated', version: 1 },
      { type: 'transcripts.transcript.deleted', version: 1 },
    ],
    subscribes: ['transcripts.transcript.generated.v1'],
    rpc: [
      { operation: 'generate', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'delete', version: 1 },
    ],
    entitlement: 'transcripts',
    migrations: [
      {
        id: '0001_transcript',
        up: `CREATE TABLE IF NOT EXISTS transcripts__transcript (
               id           BIGSERIAL PRIMARY KEY,
               student_id   TEXT NOT NULL,
               data         JSONB NOT NULL,
               generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
               created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
               updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
             );`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    // Resolve the student's identity (name + email), robust even with no grades.
    async function resolveStudent(
      ctx: PluginExecutionContext,
      studentId: string,
      fallbackName: string | null,
    ): Promise<{ id: string; name: string | null; email: string | null }> {
      const res = await ctx.request('students', 'getBasics', 1, { ids: [studentId] });
      if (res.ok) {
        const list = (res.payload as { students?: Array<{ id: string; name: string; email: string }> }).students ?? [];
        const s = list.find((x) => String(x.id) === String(studentId));
        if (s) return { id: studentId, name: s.name, email: s.email };
      }
      return { id: studentId, name: fallbackName, email: null };
    }

    reg.onRequest('generate', 1, async (payload, ctx) => {
      const parsed = GenerateTranscriptSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId is required');
      const { studentId, classIds, includeDetails } = parsed.data;
      const withDetails = includeDetails !== false;

      // 1. Pull the student's grades (already carry resolved names) over the bus.
      const gradesRes = await ctx.request('grades', 'getByStudent', 1, { studentId });
      const all = (gradesRes.ok ? (gradesRes.payload as { grades?: ResolvedGrade[] }).grades ?? [] : []) as ResolvedGrade[];
      const filter = classIds && classIds.length ? new Set(classIds.map(String)) : null;
      const grades = filter ? all.filter((g) => filter.has(String(g.class_id))) : all;

      // 2. Group by class.
      const byClass = new Map<string, ResolvedGrade[]>();
      for (const g of grades) {
        const arr = byClass.get(String(g.class_id)) ?? [];
        arr.push(g);
        byClass.set(String(g.class_id), arr);
      }

      // 3. Resolve each unique class ONCE — its name, its course name, the CLASS's
      //    teacher (who teaches it, independent of who entered each grade), and its
      //    course id for credits. Classes already resolves Courses internally.
      const classInfo = new Map<string, { className: string | null; courseName: string | null; teacherName: string | null; courseId: string | null }>();
      for (const cid of byClass.keys()) {
        const res = await ctx.request('classes', 'getById', 1, { id: cid });
        const cls = res.ok
          ? (res.payload as { class?: { name?: string; course_name?: string | null; teacher_name?: string | null; course_id?: string } }).class
          : null;
        classInfo.set(cid, {
          className: cls?.name ?? null,
          courseName: cls?.course_name ?? null,
          teacherName: cls?.teacher_name ?? null,
          courseId: cls?.course_id ?? null,
        });
      }
      const creditByCourse = new Map<string, number>();
      for (const courseId of new Set([...classInfo.values()].map((c) => c.courseId).filter((x): x is string => !!x))) {
        const res = await ctx.request('courses', 'getById', 1, { id: courseId });
        const course = res.ok ? (res.payload as { course?: { credits?: number } }).course : null;
        if (course && typeof course.credits === 'number') creditByCourse.set(courseId, course.credits);
      }

      // 4. Build class entries. An average is the PV's (feedback #717): the coefficient-weighted
      //    mean of the SUBJECTS' final marks, each computed by Grades exactly as on its subject
      //    sheet. The mean of the raw marks — CC, exam and resit rows alike, whatever their
      //    subject — is kept only when the subjects cannot be computed.
      const marksRes = byClass.size
        ? await ctx.request('grades', 'getStudentSubjectMarks', 1, { studentId, classIds: [...byClass.keys()] })
        : null;
      const subjectMarks = marksRes?.ok ? ((marksRes.payload as { subjects?: SubjectMarks[] }).subjects ?? []) : [];
      const subjectsOf = (classId: string): TranscriptSubject[] =>
        subjectMarks
          .filter((x) => String(x.classId) === classId)
          .map((x) => ({ courseName: x.courseName ?? null, coefficient: x.coefficient ?? null, average: x.final ?? x.principale ?? null }));
      const classEntries: TranscriptClassEntry[] = [...byClass.entries()].map(([classId, gs]) => {
        const info = classInfo.get(classId);
        const subjects = subjectsOf(classId);
        return {
          classId,
          className: info?.className ?? gs[0].class_name,
          courseName: info?.courseName ?? gs[0].course_name,
          teacherName: info?.teacherName ?? gs[0].teacher_name,
          grades: withDetails ? gs.map((g) => ({ value: g.value, coefficient: g.coefficient, type: g.type, courseName: g.course_name ?? null })) : [],
          average: subjectsAverage(subjects) ?? round2(weighted(gs)),
          ...(subjects.length ? { subjects } : {}),
        };
      });

      // 5. Overall average = the same rule over every subject of the transcript (mean of the
      //    class averages when no subject could be computed); credit total; student identity.
      const overallAverage =
        classEntries.length === 0
          ? null
          : subjectsAverage(classEntries.flatMap((c) => c.subjects ?? [])) ??
            round2(classEntries.reduce((s, c) => s + c.average, 0) / classEntries.length);
      let creditTotal = 0;
      let hasCredits = false;
      for (const classId of byClass.keys()) {
        const courseId = classInfo.get(classId)?.courseId;
        if (courseId && creditByCourse.has(courseId)) {
          creditTotal += creditByCourse.get(courseId)!;
          hasCredits = true;
        }
      }
      const totalCredits = hasCredits ? round2(creditTotal) : undefined;
      const student = await resolveStudent(ctx, studentId, grades[0]?.student_name ?? null);

      const data: TranscriptData = { student, classes: classEntries, overallAverage, ...(totalCredits !== undefined ? { totalCredits } : {}) };

      // 5. Persist the snapshot + announce (atomic).
      const row = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string; student_id: string; generated_at: string }>(
          `INSERT INTO transcripts__transcript (student_id, data) VALUES ($1, $2::jsonb)
           RETURNING id, student_id, generated_at`,
          [studentId, JSON.stringify(data)],
        );
        t.emit('transcripts.transcript.generated', 1, { id: rows[0].id, studentId });
        return rows[0];
      });
      ctx.logger.info('transcript generated', { id: row.id, studentId, classes: classEntries.length });
      return { transcript: toResponse({ ...row, data }) };
    });

    reg.onRequest('list', 1, async (payload, ctx) => {
      const studentId = String((payload as { studentId?: unknown }).studentId ?? '').trim();
      const rows = studentId
        ? await ctx.db.query<{ id: string; student_id: string; data: TranscriptData; generated_at: string }>(
            'SELECT id, student_id, data, generated_at::text AS generated_at FROM transcripts__transcript WHERE student_id = $1 ORDER BY id DESC',
            [studentId],
          )
        : await ctx.db.query<{ id: string; student_id: string; data: TranscriptData; generated_at: string }>(
            'SELECT id, student_id, data, generated_at::text AS generated_at FROM transcripts__transcript ORDER BY id DESC',
          );
      // studentName comes straight from the stored snapshot — no bus calls needed.
      return { transcripts: rows.map(toResponse) };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{ id: string; student_id: string; data: TranscriptData; generated_at: string }>(
        'SELECT id, student_id, data, generated_at::text AS generated_at FROM transcripts__transcript WHERE id = $1',
        [id],
      );
      if (!rows[0]) return { transcript: null };
      return { transcript: toResponse(rows[0]) };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM transcripts__transcript WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('transcript not found');
        t.emit('transcripts.transcript.deleted', 1, { id: rows[0].id });
        return rows[0].id;
      });
      ctx.logger.info('transcript deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    reg.onEvent('transcripts.transcript.generated', 1, async (payload, ctx) => {
      ctx.logger.info('event received: transcript.generated', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default transcripts;
