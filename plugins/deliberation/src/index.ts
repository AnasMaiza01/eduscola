import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  ComputeDeliberationSchema,
  DeliberationData,
  DeliberationResponse,
  DeliberationStudentResult,
  ModuleDebt,
  parseGradeFormula,
  deliberationDecision,
  deliberationMention,
  PV_STATUSES,
  PvStatus,
  UpdatePvStatusSchema,
} from '@eduscola/contracts';

/**
 * Deliberation — jury deliberation + module debts (iteam/Audexy parity).
 *
 * compute() aggregates ENTIRELY over the bus: class roster (classes), grades
 * by category (grades), each student's program formula (students → programs).
 * Per student: CC average (categories cc+project) and exam average, weighted
 * by the program's 'CC_40_EX_60' formula; a rattrapage average REPLACES the
 * exam component when better. Decisions: ≥10 admis, ≥8 rattrapage, <8 ajourné;
 * mentions Passable/AB/B/TB. save() stores the whole result as a JSONB
 * snapshot (like transcripts) so the PV stays stable; validatePV flags it.
 * moduleDebts() = per-student per-module averages < 10 (class → course →
 * module mapping over the bus). All bus calls happen BEFORE any tx.
 */

interface DelibRow {
  id: string;
  class_id: string;
  data: DeliberationData;
  pv_validated: boolean;
  status: PvStatus;
  created_at: string;
}

const toResponse = (r: DelibRow): DeliberationResponse => ({
  id: r.id,
  classId: r.class_id,
  data: r.data,
  pvValidated: r.pv_validated,
  status: r.status,
  createdAt: r.created_at,
});

const wavg = (grades: Array<{ value: number; coefficient: number }>): number | null => {
  if (!grades.length) return null;
  const den = grades.reduce((s, g) => s + g.coefficient, 0);
  if (den === 0) return null;
  return grades.reduce((s, g) => s + g.value * g.coefficient, 0) / den;
};
const round2 = (n: number | null): number | null => (n === null ? null : Math.round(n * 100) / 100);

const deliberation: PluginModule = {
  manifest: {
    id: 'deliberation',
    name: 'Deliberation',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'deliberation' },
    publishes: [
      { type: 'deliberation.deliberation.saved', version: 1 },
      { type: 'deliberation.pv.validated', version: 1 },
      { type: 'deliberation.pv.status-changed', version: 1 },
    ],
    subscribes: [],
    rpc: [
      { operation: 'compute', version: 1 },
      { operation: 'save', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'validatePV', version: 1 },
      { operation: 'updatePvStatus', version: 1 },
      { operation: 'moduleDebts', version: 1 },
    ],
    entitlement: 'deliberation',
    migrations: [
      {
        id: '0001_deliberation',
        up: `
          CREATE TABLE IF NOT EXISTS deliberation__deliberation (
            id           BIGSERIAL PRIMARY KEY,
            class_id     TEXT NOT NULL,
            data         JSONB NOT NULL,
            pv_validated BOOLEAN NOT NULL DEFAULT false,
            created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
          );`,
        down: 'DROP TABLE IF EXISTS deliberation__deliberation;',
      },
      {
        id: '0002_pv_status',
        // Additive: a full draft→submitted→reviewed→validated→published
        // workflow layered on the pre-existing binary `pv_validated` flag,
        // which stays as-is for back-compat. Any PV already validated under
        // the old flag starts at 'validated' rather than 'draft', so an
        // in-progress school year doesn't regress every existing PV.
        up: `
          ALTER TABLE deliberation__deliberation ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'draft';
          UPDATE deliberation__deliberation SET status = 'validated' WHERE pv_validated = true AND status = 'draft';`,
        down: 'ALTER TABLE deliberation__deliberation DROP COLUMN IF EXISTS status;',
      },
    ],
  },

  register(reg: PluginRegistration): void {
    /** The full deliberation computation — pure bus aggregation, no writes. */
    const compute = async (ctx: PluginExecutionContext, classId: string): Promise<DeliberationData> => {
      const clsRes = await ctx.request('classes', 'getById', 1, { id: classId });
      const cls = clsRes.ok ? (clsRes.payload as { class?: { name?: string } }).class : null;
      if (!cls) throw new Error('class not found');

      const rosterRes = await ctx.request('classes', 'getStudents', 1, { id: classId });
      const roster = rosterRes.ok
        ? (((rosterRes.payload as { students?: Array<{ id: string; name?: string }> }).students) ?? [])
        : [];

      const gradesRes = await ctx.request('grades', 'getByClass', 1, { classId });
      const grades = gradesRes.ok
        ? (((gradesRes.payload as { grades?: Array<{ student_id: string; value: number; coefficient: number; category?: string }> }).grades) ?? [])
        : [];

      /**
       * Class-level override, if the class carries one. This is looked up ONCE
       * for the whole deliberation because the weights belong to the class, not
       * the student — every student on this roster is graded by the same rule.
       * Null means no override, and the program formula stands.
       */
      const cfRes = await ctx.request('classes', 'getGradingFormula', 1, { id: classId });
      const cf = cfRes.ok ? (cfRes.payload as { ccWeight?: number | null; examWeight?: number | null }) : null;
      const classWeights =
        cf && cf.ccWeight !== null && cf.ccWeight !== undefined && cf.examWeight !== null && cf.examWeight !== undefined
          ? { cc: Number(cf.ccWeight), exam: Number(cf.examWeight) }
          : null;

      // Program formula per student (program_id from students.list, deduped).
      const studentsRes = await ctx.request('students', 'list', 1, {});
      const programByStudent = new Map<string, string | null>();
      if (studentsRes.ok) {
        for (const s of ((studentsRes.payload as { students?: Array<{ id: string; program_id?: string | null }> }).students ?? [])) {
          programByStudent.set(String(s.id), s.program_id ?? null);
        }
      }
      const formulaByProgram = new Map<string, string>();
      for (const pid of new Set([...programByStudent.values()].filter(Boolean) as string[])) {
        const res = await ctx.request('programs', 'getById', 1, { id: pid });
        const program = res.ok ? (res.payload as { program?: { gradeFormula?: string } }).program : null;
        if (program?.gradeFormula) formulaByProgram.set(pid, program.gradeFormula);
      }

      const byStudent = new Map<string, Array<{ value: number; coefficient: number; category: string }>>();
      for (const g of grades) {
        const key = String(g.student_id);
        if (!byStudent.has(key)) byStudent.set(key, []);
        byStudent.get(key)!.push({ value: g.value, coefficient: g.coefficient, category: g.category ?? 'cc' });
      }

      const results: DeliberationStudentResult[] = roster.map((student) => {
        const sid = String(student.id);
        const mine = byStudent.get(sid) ?? [];
        const cc = wavg(mine.filter((g) => g.category === 'cc' || g.category === 'project'));
        const exam = wavg(mine.filter((g) => g.category === 'exam'));
        const ratt = wavg(mine.filter((g) => g.category === 'rattrapage'));
        const programId = programByStudent.get(sid) ?? null;
        const programFormula = (programId && formulaByProgram.get(programId)) || 'CC_40_EX_60';
        // Class override wins; otherwise the student's program decides.
        const { cc: ccW, exam: exW } = classWeights ?? parseGradeFormula(programFormula);
        const formulaStr = classWeights ? `CC_${classWeights.cc}_EX_${classWeights.exam}` : programFormula;

        // Rattrapage replaces the exam component when better (or when no exam exists).
        const examComponent = ratt !== null ? Math.max(exam ?? 0, ratt) : exam;
        let final: number | null;
        if (cc === null && examComponent === null) final = null;
        else if (cc === null) final = examComponent;
        else if (examComponent === null) final = cc;
        else final = (cc * ccW + examComponent * exW) / 100;

        return {
          studentId: sid,
          studentName: student.name ?? null,
          gradeFormula: formulaStr,
          ccAverage: round2(cc),
          examAverage: round2(exam),
          rattrapageAverage: round2(ratt),
          finalAverage: round2(final),
          decision: final === null ? null : deliberationDecision(final),
          mention: final === null ? null : deliberationMention(final),
        };
      });

      const graded = results.filter((r) => r.finalAverage !== null);
      return {
        classId,
        className: cls.name ?? null,
        results,
        summary: {
          total: results.length,
          admis: results.filter((r) => r.decision === 'admis').length,
          rattrapage: results.filter((r) => r.decision === 'rattrapage').length,
          ajourne: results.filter((r) => r.decision === 'ajourne').length,
          ungraded: results.length - graded.length,
          classAverage: round2(graded.length ? graded.reduce((s, r) => s + (r.finalAverage as number), 0) / graded.length : null),
        },
      };
    };

    reg.onRequest('compute', 1, async (payload, ctx) => {
      const parsed = ComputeDeliberationSchema.safeParse(payload);
      if (!parsed.success) throw new Error('classId is required');
      return { deliberation: await compute(ctx, parsed.data.classId) };
    });

    reg.onRequest('save', 1, async (payload, ctx) => {
      const parsed = ComputeDeliberationSchema.safeParse(payload);
      if (!parsed.success) throw new Error('classId is required');
      const data = await compute(ctx, parsed.data.classId); // bus work BEFORE the tx
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO deliberation__deliberation (class_id, data) VALUES ($1, $2::jsonb) RETURNING id`,
          [parsed.data.classId, JSON.stringify(data)],
        );
        t.emit('deliberation.deliberation.saved', 1, { id: rows[0].id, classId: parsed.data.classId });
        return rows[0].id;
      });
      ctx.logger.info('deliberation saved', { id });
      const row = (await ctx.db.query<DelibRow>('SELECT * FROM deliberation__deliberation WHERE id = $1', [id]))[0];
      return { deliberation: toResponse(row) };
    });

    reg.onRequest('list', 1, async (payload, ctx) => {
      const classId = String((payload as { classId?: unknown }).classId ?? '').trim();
      const rows = classId
        ? await ctx.db.query<DelibRow>('SELECT * FROM deliberation__deliberation WHERE class_id = $1 ORDER BY id DESC', [classId])
        : await ctx.db.query<DelibRow>('SELECT * FROM deliberation__deliberation ORDER BY id DESC');
      return { deliberations: rows.map(toResponse) };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<DelibRow>('SELECT * FROM deliberation__deliberation WHERE id = $1', [id]);
      if (!rows[0]) throw new Error('deliberation not found');
      return { deliberation: toResponse(rows[0]) };
    });

    reg.onRequest('validatePV', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        // Kept for back-compat with the original one-button "Validate PV" UI.
        // Also advances `status` to 'validated' (unless it's already past that
        // stage) so the flag and the workflow never disagree.
        const rows = await t.query<{ id: string }>(
          `UPDATE deliberation__deliberation
             SET pv_validated = true,
                 status = CASE WHEN status IN ('draft','submitted','reviewed') THEN 'validated' ELSE status END
           WHERE id = $1 RETURNING id`,
          [id],
        );
        if (!rows[0]) throw new Error('deliberation not found');
        t.emit('deliberation.pv.validated', 1, { id });
      });
      const row = (await ctx.db.query<DelibRow>('SELECT * FROM deliberation__deliberation WHERE id = $1', [id]))[0];
      return { deliberation: toResponse(row) };
    });

    reg.onRequest('updatePvStatus', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdatePvStatusSchema.safeParse(payload);
      if (!parsed.success) throw new Error('a valid status is required');
      const next = parsed.data.status;

      const row = (await ctx.db.query<DelibRow>('SELECT * FROM deliberation__deliberation WHERE id = $1', [id]))[0];
      if (!row) throw new Error('deliberation not found');

      // Sequential workflow: only the very next stage is a valid move, except a
      // reset to 'draft' (a correction), which is allowed from anywhere.
      const currentIdx = PV_STATUSES.indexOf(row.status ?? 'draft');
      const nextIdx = PV_STATUSES.indexOf(next);
      const isReset = next === 'draft';
      if (!isReset && nextIdx !== currentIdx + 1) {
        throw new Error(`invalid transition: cannot move from '${row.status}' to '${next}'`);
      }

      await ctx.tx(async (t) => {
        await t.query(
          `UPDATE deliberation__deliberation
             SET status = $2,
                 pv_validated = pv_validated OR $2 = 'validated'
           WHERE id = $1`,
          [id, next],
        );
        t.emit('deliberation.pv.status-changed', 1, { id, status: next });
      });
      const updated = (await ctx.db.query<DelibRow>('SELECT * FROM deliberation__deliberation WHERE id = $1', [id]))[0];
      return { deliberation: toResponse(updated) };
    });

    // Students whose per-MODULE average (across all classes of the module's
    // courses) is below 10 — the "dettes de modules" list.
    reg.onRequest('moduleDebts', 1, async (_payload, ctx) => {
      const modulesRes = await ctx.request('modules', 'list', 1, {});
      const modules = modulesRes.ok ? (((modulesRes.payload as { modules?: Array<{ id: string; name?: string }> }).modules) ?? []) : [];
      const moduleName = new Map(modules.map((m) => [String(m.id), m.name ?? null] as const));

      const coursesRes = await ctx.request('courses', 'list', 1, {});
      const courses = coursesRes.ok ? (((coursesRes.payload as { courses?: Array<{ id: string; module_id?: string | null }> }).courses) ?? []) : [];
      const moduleByCourse = new Map(courses.map((c) => [String(c.id), c.module_id ? String(c.module_id) : null] as const));

      const classesRes = await ctx.request('classes', 'list', 1, {});
      const classes = classesRes.ok ? (((classesRes.payload as { classes?: Array<{ id: string; course_id?: string }> }).classes) ?? []) : [];

      const studentsRes = await ctx.request('students', 'list', 1, {});
      const studentName = new Map<string, string | null>();
      if (studentsRes.ok) {
        for (const s of ((studentsRes.payload as { students?: Array<{ id: string; name?: string }> }).students ?? [])) {
          studentName.set(String(s.id), s.name ?? null);
        }
      }

      // (studentId, moduleId) → grades. Rattrapage counts like any other grade here.
      const buckets = new Map<string, Array<{ value: number; coefficient: number }>>();
      for (const cls of classes) {
        const moduleId = moduleByCourse.get(String(cls.course_id ?? '')) ?? null;
        if (!moduleId) continue;
        const gradesRes = await ctx.request('grades', 'getByClass', 1, { classId: cls.id });
        if (!gradesRes.ok) continue;
        for (const g of (((gradesRes.payload as { grades?: Array<{ student_id: string; value: number; coefficient: number }> }).grades) ?? [])) {
          const key = `${g.student_id}::${moduleId}`;
          if (!buckets.has(key)) buckets.set(key, []);
          buckets.get(key)!.push({ value: g.value, coefficient: g.coefficient });
        }
      }

      const debts: ModuleDebt[] = [];
      for (const [key, grades] of buckets) {
        const avg = wavg(grades);
        if (avg === null || avg >= 10) continue;
        const [studentId, moduleId] = key.split('::');
        debts.push({
          studentId,
          studentName: studentName.get(studentId) ?? null,
          moduleId,
          moduleName: moduleName.get(moduleId) ?? null,
          average: Math.round(avg * 100) / 100,
        });
      }
      debts.sort((a, b) => a.average - b.average);
      return { debts };
    });
  },
};

export default deliberation;
