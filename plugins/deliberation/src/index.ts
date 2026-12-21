import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  ComputeDeliberationSchema,
  ComputeStudentDeliberationSchema,
  DeliberationData,
  DeliberationSession,
  DeliberationResponse,
  DeliberationStudentResult,
  DeliberationStudentSemester,
  DeliberationYear,
  CurriculumResponse,
  ModuleDebt,
  parseGradeFormula,
  computeGradeAverages,
  deliberationDecision,
  deliberationMention,
  compareStudentNames,
  engineeringDecision,
  engineeringResitDecision,
  ENGINEERING_UE_FLOOR,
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
 * exam component when better. Decisions (2026-12-02): ≥10 admis, otherwise ajourné (who sits the
 * resit); mentions Passable/AB/B/TB. An engineering programme (level 'Ingénieur') instead follows
 * engineeringDecision() — admis when the year is ≥ 10 and no UE < 8, otherwise ajourné, in the main
 * session; in the resit, engineeringResitDecision() (≥ 10 once the resit is sat, UE floor not applied, feedback #728) — and the `session` (principale | rattrapage) picks which marks the module averages come from (#559). save() stores the whole result as a JSONB
 * snapshot (like transcripts) so the PV stays stable; validatePV flags it.
 * The PV is also broken down by UE → module for one study year of the class's programme, both
 * semesters side by side (yearBreakdown): each module's final average is the grades plugin's own
 * subject sheet, so it matches Saisie des notes; a UE / a semester / the year is the
 * coefficient-weighted mean of its graded modules. When a student has a year average it IS the
 * jury's average, as on the school's PV (feedback #557): the final average, decision and mention
 * follow it; the category average above only stands for a class with no programme breakdown.
 * moduleDebts() = per-student UE averages < 10, a UE-less module on its own (class → course →
 * module → UE mapping over the bus). All bus calls happen BEFORE any tx.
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

/**
 * A PV saved before the name parts existed holds only `studentName`, so a reader cannot order it by
 * the school's name order (feedback #575). Fill the parts in from the students — names only, the
 * frozen figures and the stored `studentName` stay exactly as saved.
 */
async function withNameParts(ctx: PluginExecutionContext, rows: DelibRow[]): Promise<DeliberationResponse[]> {
  const missing = new Set<string>();
  for (const r of rows) {
    for (const s of r.data?.results ?? []) {
      if (s.firstName === undefined && s.lastName === undefined) missing.add(String(s.studentId));
    }
  }
  const parts = new Map<string, { first_name?: string | null; last_name?: string | null }>();
  if (missing.size) {
    const res = await ctx.request('students', 'getBasics', 1, { ids: [...missing] });
    if (res.ok) {
      for (const s of (res.payload as { students?: Array<{ id: string; first_name?: string | null; last_name?: string | null }> }).students ?? []) {
        parts.set(String(s.id), s);
      }
    }
  }
  return rows.map((r) => {
    if (!missing.size) return toResponse(r);
    const results = (r.data?.results ?? []).map((s) => {
      const p = parts.get(String(s.studentId));
      return s.firstName === undefined && s.lastName === undefined && p ? { ...s, firstName: p.first_name ?? null, lastName: p.last_name ?? null } : s;
    });
    return toResponse({ ...r, data: { ...r.data, results } });
  });
}

const wavg = (grades: Array<{ value: number; coefficient: number }>): number | null => {
  if (!grades.length) return null;
  const den = grades.reduce((s, g) => s + g.coefficient, 0);
  if (den === 0) return null;
  return grades.reduce((s, g) => s + g.value * g.coefficient, 0) / den;
};
const round2 = (n: number | null): number | null => (n === null ? null : Math.round(n * 100) / 100);

/**
 * What the PV of the class's programme is broken down by — one semester (`pick.semester`, feedback
 * #568), every semester of that year with `pick.studyYear` alone, or the class's whole study year
 * when a session is selected — with every student's module, UE, semester and year averages
 * (`yearAverage` is the average over whatever the PV covers). Null when the class has no programme
 * or the programme has no modules. `pick` omitted = the latest semester with a mark for this class.
 */
async function yearBreakdown(
  ctx: PluginExecutionContext,
  classId: string,
  programId: string | null,
  studentIds: string[],
  pick: { studyYear?: number; semester?: number; session?: DeliberationSession },
  // The study year the class itself sits in (its stored level, « 3ème année » → 3), when the programme has it.
  classYear: number | undefined,
  // Which of the subject sheet's averages a module takes: 'final' (CC and DS kept, the better of the
  // two exams — what Saisie des notes shows) or 'principale' (the first session alone).
  field: 'final' | 'principale' = 'final',
  // One student's PV line (a relevé's jury decision): that student's own marks, subject by subject,
  // instead of one whole-class sheet per subject.
  ownMarks?: () => Promise<Map<string, { final: number | null; principale: number | null }>>,
): Promise<{ year: DeliberationYear; perStudent: Map<string, Pick<DeliberationStudentResult, 'moduleAverages' | 'semesters' | 'yearAverage' | 'creditsOwed' | 'creditsCapitalized' | 'creditsValidated'>> } | null> {
  if (!programId) return null;
  const curRes = await ctx.request('modules', 'getCurriculum', 1, { programId });
  if (!curRes.ok) return null;
  // module id → its courses (one fiche per module on the iTeam programme; several are averaged).
  const coursesByModule = new Map<string, string[]>();
  const coursesOf = async (moduleId: string): Promise<string[]> => {
    const hit = coursesByModule.get(moduleId);
    if (hit) return hit;
    const res = await ctx.request('courses', 'list', 1, { moduleId });
    const ids = res.ok ? (((res.payload as { courses?: Array<{ id: string }> }).courses) ?? []).map((c) => String(c.id)) : [];
    coursesByModule.set(moduleId, ids);
    return ids;
  };

  // A unit-less module with no course is a UE header the iTeam import stored as a module (U1.1
  // "Sciences Fondamentales I", coefficient = the UE's): it can never hold a mark, so it is not a
  // PV column — it only showed as an "Uncategorized" block of dashes (feedback #556).
  const curriculum = (curRes.payload as unknown as CurriculumResponse).semesters ?? [];
  const semesters: typeof curriculum = [];
  for (const sem of curriculum) {
    const units: typeof sem.units = [];
    for (const u of sem.units) {
      if (u.name === 'Uncategorized') {
        const has = await Promise.all(u.modules.map(async (m) => (await coursesOf(m.id)).length > 0));
        u.modules = u.modules.filter((_m, i) => has[i]);
        u.credits = u.modules.reduce((a, m) => a + m.credits, 0);
      }
      if (u.modules.length) units.push(u);
    }
    if (units.length) semesters.push({ ...sem, units, credits: units.reduce((a, u) => a + u.credits, 0) });
  }
  if (!semesters.length) return null;
  // The curriculum lists a UE's modules (and the UEs) alphabetically; the PV follows the
  // programme's own order instead — module codes (U1.1.1, U1.1.2, …), UEs by their first module.
  const byCode = (a: { code: string }, b: { code: string }) => a.code.localeCompare(b.code, undefined, { numeric: true });
  for (const sem of semesters) {
    for (const u of sem.units) u.modules = [...u.modules].sort(byCode);
    sem.units = [...sem.units].sort((a, b) => (a.modules[0] && b.modules[0] ? byCode(a.modules[0], b.modules[0]) : 0));
  }
  const years = [...new Set(semesters.map((x) => x.studyYear))].sort((a, b) => a - b);

  // Every module's final average per student, from the SAME subject sheet Saisie des notes shows.
  const finalsByCourse = new Map<string, Map<string, number | null>>();
  const finalsOf = async (courseId: string): Promise<Map<string, number | null>> => {
    const hit = finalsByCourse.get(courseId);
    if (hit) return hit;
    if (ownMarks) {
      const own = (await ownMarks()).get(courseId);
      const one = new Map(studentIds.map((sid) => [sid, own ? own[field] : null] as const));
      finalsByCourse.set(courseId, one);
      return one;
    }
    const res = await ctx.request('grades', 'getSubjectSheet', 1, { classId, courseId });
    const rows = res.ok ? (((res.payload as { sheet?: { students?: Array<{ studentId: string; final: number | null; principale: number | null }> } }).sheet?.students) ?? []) : [];
    const m = new Map(rows.map((r) => [String(r.studentId), r[field]] as const));
    finalsByCourse.set(courseId, m);
    return m;
  };
  const moduleFinals = async (moduleId: string): Promise<Map<string, number | null>> => {
    const perCourse = await Promise.all((await coursesOf(moduleId)).map(finalsOf));
    const out = new Map<string, number | null>();
    for (const sid of studentIds) {
      const vals = perCourse.map((m) => m.get(sid) ?? null).filter((v): v is number => v !== null);
      out.set(sid, vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null);
    }
    return out;
  };
  const finalsByYear = new Map<number, Map<string, Map<string, number | null>>>();
  const loadYear = async (studyYear: number) => {
    const hit = finalsByYear.get(studyYear);
    if (hit) return hit;
    const byModule = new Map<string, Map<string, number | null>>();
    for (const sem of semesters.filter((x) => x.studyYear === studyYear)) {
      for (const unit of sem.units) for (const mod of unit.modules) byModule.set(mod.id, await moduleFinals(mod.id));
    }
    finalsByYear.set(studyYear, byModule);
    return byModule;
  };

  const hasMark = (semester: { studyYear: number; semester: number }, byModule: Map<string, Map<string, number | null>>): boolean =>
    semesters
      .filter((x) => x.studyYear === semester.studyYear && x.semester === semester.semester)
      .some((sem) => sem.units.some((u) => u.modules.some((m) => [...(byModule.get(m.id)?.values() ?? [])].some((v) => v !== null))));

  let chosen = pick.studyYear;
  let chosenSemester = pick.semester;
  if (chosen === undefined && pick.session !== undefined) {
    chosen = classYear !== undefined && years.includes(classYear) ? classYear : years[years.length - 1];
  }
  if (chosen !== undefined && !years.includes(chosen)) throw new Error('study year not found for this class\'s programme');
  if (chosen === undefined && chosenSemester === undefined) {
    // Latest semester with at least one mark; the first one when the class has none yet.
    // A class is in ONE year of its programme: look there first, so a class with no marks yet opens on
    // its own Semester 1 and not on the programme's first year.
    const own = classYear !== undefined && years.includes(classYear) ? semesters.filter((x) => x.studyYear === classYear) : semesters;
    const ordered = [...own].sort((a, b) => a.studyYear - b.studyYear || a.semester - b.semester);
    for (const sem of [...ordered].reverse()) {
      if (hasMark(sem, await loadYear(sem.studyYear))) { chosen = sem.studyYear; chosenSemester = sem.semester; break; }
    }
    if (chosen === undefined) { chosen = ordered[0].studyYear; chosenSemester = ordered[0].semester; }
  }
  // A semester without a year means the programme's own numbering has no such pair: refuse it below.
  if (chosen === undefined) chosen = years[0];
  const byModule = await loadYear(chosen);
  const yearSemesters = semesters
    .filter((x) => x.studyYear === chosen && (chosenSemester === undefined || x.semester === chosenSemester))
    .sort((a, b) => a.semester - b.semester);
  if (!yearSemesters.length) throw new Error('semester not found for this class\'s programme');

  // coefficient ?? 1: a module with no coefficient set still counts, once.
  const weight = (c: number | null) => (c === null || c === undefined ? 1 : c);
  const mean = (parts: Array<{ v: number | null; w: number }>): number | null => {
    const got = parts.filter((p): p is { v: number; w: number } => p.v !== null && p.w > 0);
    const den = got.reduce((a, p) => a + p.w, 0);
    return den === 0 ? null : round2(got.reduce((a, p) => a + p.v * p.w, 0) / den);
  };

  const perStudent = new Map<string, Pick<DeliberationStudentResult, 'moduleAverages' | 'semesters' | 'yearAverage' | 'creditsOwed' | 'creditsCapitalized' | 'creditsValidated'>>();
  for (const sid of studentIds) {
    const moduleAverages: Record<string, number | null> = {};
    const semesterResults: DeliberationStudentSemester[] = [];
    const year: Array<{ v: number | null; w: number }> = [];
    let creditsOwed = 0;
    let creditsCapitalized = 0;
    let creditsValidated = 0;
    for (const sem of yearSemesters) {
      const unitAverages: Record<string, number | null> = {};
      const all: Array<{ v: number | null; w: number }> = [];
      for (const unit of sem.units) {
        const parts = unit.modules.map((mod) => {
          const v = byModule.get(mod.id)?.get(sid) ?? null;
          moduleAverages[mod.id] = round2(v);
          if (v !== null && v >= 10) creditsCapitalized += mod.credits;
          else if (v !== null) creditsOwed += mod.credits;
          return { v, w: weight(mod.coefficient) };
        });
        const unitAverage = mean(parts);
        unitAverages[unit.name] = unitAverage;
        if (unitAverage !== null && unitAverage >= 10) creditsValidated += unit.credits;
        all.push(...parts);
      }
      semesterResults.push({ semester: sem.semester, unitAverages, average: mean(all) });
      year.push(...all);
    }
    perStudent.set(sid, {
      moduleAverages,
      semesters: semesterResults,
      yearAverage: mean(year),
      creditsOwed,
      creditsCapitalized,
      creditsValidated,
    });
  }

  return {
    perStudent,
    year: {
      studyYear: chosen,
      credits: yearSemesters.reduce((a, x) => a + x.credits, 0),
      available: years,
      // The picker offers Semester 1 / Semester 2 of the class's own year (feedback #572), not every
      // semester of the programme.
      options: semesters
        .filter((x) => x.studyYear === (classYear !== undefined && years.includes(classYear) ? classYear : chosen))
        .sort((a, b) => a.studyYear - b.studyYear || a.semester - b.semester)
        .map((x) => ({ studyYear: x.studyYear, semester: x.semester })),
      ...(chosenSemester !== undefined ? { semester: chosenSemester } : {}),
      semesters: yearSemesters.map((sem) => ({
        semester: sem.semester,
        credits: sem.credits,
        units: sem.units.map((u) => ({
          name: u.name,
          coefficient: u.modules.reduce((a, m) => a + weight(m.coefficient), 0),
          credits: u.credits,
          modules: u.modules.map((m) => ({ moduleId: m.id, code: m.code, name: m.name, coefficient: m.coefficient, credits: m.credits, regime: m.regime })),
        })),
      })),
    },
  };
}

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
    marketplace: {
      displayName: 'Deliberations',
      description: 'Calculate and manage academic deliberation results.',
      category: 'academic',
      subscriptionFeature: 'grades',
    },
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
    const compute = async (
      ctx: PluginExecutionContext,
      classId: string,
      pick: { studyYear?: number; semester?: number; session?: DeliberationSession } = {},
      onlyStudent?: string,
    ): Promise<DeliberationData> => {
      const clsRes = await ctx.request('classes', 'getById', 1, { id: classId });
      const cls = clsRes.ok ? (clsRes.payload as { class?: { name?: string; program_id?: string | null; level?: string | null } }).class : null;
      if (!cls) throw new Error('class not found');

      const rosterRes = await ctx.request('classes', 'getStudents', 1, { id: classId });
      const roster = (rosterRes.ok
        ? (((rosterRes.payload as { students?: Array<{ id: string; name?: string; first_name?: string | null; last_name?: string | null }> }).students) ?? [])
        : []
      ).filter((s) => onlyStudent === undefined || String(s.id) === onlyStudent);
      // One student: their marks are read once, whichever of the session's averages is asked for.
      let ownMarksLookup: Promise<Map<string, { final: number | null; principale: number | null }>> | null = null;
      const ownMarks = onlyStudent === undefined ? undefined : () =>
        (ownMarksLookup ??= ctx.request('grades', 'getStudentSubjectMarks', 1, { studentId: onlyStudent, classIds: [classId] }).then((res) => {
          const subjects = res.ok ? (((res.payload as { subjects?: Array<{ courseId: string | null; final: number | null; principale: number | null }> }).subjects) ?? []) : [];
          return new Map(subjects.filter((x) => x.courseId).map((x) => [String(x.courseId), { final: x.final, principale: x.principale }] as const));
        }));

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
      const studentsRes = await ctx.request('students', 'getBasics', 1, { ids: roster.map((s) => s.id) });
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

      let results: DeliberationStudentResult[] = roster.map((student) => {
        const sid = String(student.id);
        const mine = byStudent.get(sid) ?? [];
        const programId = programByStudent.get(sid) ?? null;
        const programFormula = (programId && formulaByProgram.get(programId)) || 'CC_40_EX_60';
        // Class override wins (a CC/Exam split only); otherwise the student's program decides.
        const weights = classWeights ? { cc: classWeights.cc, tp: 0, ds: 0, exam: classWeights.exam } : parseGradeFormula(programFormula);
        const formulaStr = classWeights ? `CC_${classWeights.cc}_EX_${classWeights.exam}` : programFormula;

        // The shared computation (also behind the grades averages): CC / TP / DS / exam, with a
        // retake replacing the exam when better — so the PV and the sheet always agree.
        const { cc, exam, rattrapage: ratt, final } = computeGradeAverages(mine, weights);

        return {
          studentId: sid,
          studentName: student.name ?? null,
          firstName: student.first_name ?? null,
          lastName: student.last_name ?? null,
          gradeFormula: formulaStr,
          ccAverage: round2(cc),
          examAverage: round2(exam),
          rattrapageAverage: round2(ratt),
          finalAverage: round2(final),
          decision: final === null ? null : deliberationDecision(final),
          mention: final === null ? null : deliberationMention(final),
        };
      });

      // A PV lists the class alphabetically — last name, then first name (the default order; a reader
      // applying the school's own name order re-sorts from firstName / lastName) — not by enrolment.
      results.sort((a, b) =>
        compareStudentNames(
          { name: a.studentName, first_name: a.firstName, last_name: a.lastName },
          { name: b.studentName, first_name: b.firstName, last_name: b.lastName },
          'last',
        ));

      // The engineering cycle (programme level 'Ingénieur') has its own jury rules and a session
      // choice (feedback #559); every other programme keeps the one ≥ 10 rule.
      let engineering = false;
      if (cls.program_id) {
        const progRes = await ctx.request('programs', 'getById', 1, { id: cls.program_id });
        const level = progRes.ok ? (progRes.payload as { program?: { level?: string | null } }).program?.level : null;
        engineering = (level ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase() === 'ingenieur';
      }
      const session: DeliberationSession = pick.session ?? 'principale';

      const breakdown = await yearBreakdown(
        ctx, classId, cls.program_id ?? null, results.map((r) => r.studentId), pick,
        Number(/\d+/.exec(cls.level ?? '')?.[0]) || undefined,
        engineering && session === 'principale' ? 'principale' : 'final',
        ownMarks,
      );
      if (breakdown) {
        for (const r of results) {
          Object.assign(r, breakdown.perStudent.get(r.studentId));
          if (r.yearAverage !== null && r.yearAverage !== undefined) {
            r.finalAverage = r.yearAverage;
            if (engineering) {
              const ues = (r.semesters ?? []).flatMap((x) => Object.entries(x.unitAverages));
              r.ueBelowFloor = ues.filter(([, v]) => v !== null && v < ENGINEERING_UE_FLOOR).map(([name]) => name);
              r.decision = session === 'rattrapage'
                ? engineeringResitDecision(r.yearAverage, r.rattrapageAverage !== null)
                : engineeringDecision(r.yearAverage, ues.map(([, v]) => v));
              r.mention = r.decision === 'admis' ? deliberationMention(r.yearAverage) : null;
            } else {
              r.decision = deliberationDecision(r.yearAverage);
              r.mention = deliberationMention(r.yearAverage);
            }
          }
        }
      }
      // Failed BOTH sessions (rules of 2026-12-03): the student sat the resit and the decision that counts
      // it is still « ajourne » — their progression status is « redoublant » (`deliberationStatus`). The
      // engineering main-session PV decides on the first session alone, where a failure only sends the
      // student to the resit, so it flags nobody.
      if (!(engineering && breakdown && session === 'principale')) {
        for (const r of results) if (r.decision === 'ajourne' && r.rattrapageAverage !== null) r.failedResit = true;
      }
      // The class average is the whole class's, taken before the resit filter below: averaging only
      // the students sitting the resit is "the average of those N students", not the class (feedback #680).
      const classGraded = results.filter((r) => r.finalAverage !== null);
      const classAverage = round2(classGraded.length ? classGraded.reduce((s, r) => s + (r.finalAverage as number), 0) / classGraded.length : null);
      // Likewise the head count ("Étudiants", the PDF's "Inscrits") is the class's, whichever session's
      // list is shown below (feedback #685).
      const classTotal = results.length;
      // The resit session concerns only the students the main session did not admit (feedback #667):
      // whoever validated the year the first time is not on the resit PV, its counts or its ranking.
      // A student with no first-session result was not admitted either, so they stay listed.
      // How many the main session admitted, so the resit PV's "admis" (resit admissions only, 0 until
      // resit marks are in) is read next to them rather than as the class result (feedback #681).
      let admisPrincipale: number | null = null;
      if (engineering && breakdown && session === 'rattrapage') {
        const first = await yearBreakdown(
          ctx, classId, cls.program_id ?? null, results.map((r) => r.studentId), pick,
          Number(/\d+/.exec(cls.level ?? '')?.[0]) || undefined,
          'principale',
          ownMarks,
        );
        if (first) {
          const admittedFirst = new Set<string>();
          for (const r of results) {
            const main = first.perStudent.get(r.studentId);
            if (main?.yearAverage === null || main?.yearAverage === undefined) continue;
            const ues = (main.semesters ?? []).flatMap((x) => Object.values(x.unitAverages));
            if (engineeringDecision(main.yearAverage, ues) === 'admis') admittedFirst.add(r.studentId);
          }
          results = results.filter((r) => !admittedFirst.has(r.studentId));
          admisPrincipale = admittedFirst.size;
        }
      }
      // The main-session PV lists the whole class, each with their decision (feedback #711, which
      // reverses #684's admitted-only list); only the resit PV is narrowed, above.
      const ranked = results
        .filter((r) => r.finalAverage !== null)
        .sort((a, b) => (b.finalAverage as number) - (a.finalAverage as number));
      let previousAverage: number | null = null;
      let rank = 0;
      ranked.forEach((r, index) => {
        if (r.finalAverage !== previousAverage) rank = index + 1;
        r.rank = rank;
        previousAverage = r.finalAverage;
      });
      for (const r of results) if (r.finalAverage === null) r.rank = null;

      const rules = engineering && breakdown ? ({ rules: 'ingenieur', session } as const) : {};

      const graded = results.filter((r) => r.finalAverage !== null);
      return {
        classId,
        className: cls.name ?? null,
        results,
        summary: {
          total: classTotal,
          admis: results.filter((r) => r.decision === 'admis').length,
          rattrapage: results.filter((r) => r.decision === 'rattrapage').length,
          ajourne: results.filter((r) => r.decision === 'ajourne').length,
          ...(admisPrincipale !== null ? { admisPrincipale } : {}),
          ungraded: results.length - graded.length,
          classAverage,
        },
        ...rules,
        ...(breakdown ? { year: breakdown.year } : {}),
      };
    };

    reg.onRequest('compute', 1, async (payload, ctx) => {
      const parsed = ComputeStudentDeliberationSchema.safeParse(payload);
      if (!parsed.success) throw new Error('classId is required');
      const { classId, studentId, ...pick } = parsed.data;
      return { deliberation: await compute(ctx, classId, pick, studentId) };
    });

    reg.onRequest('save', 1, async (payload, ctx) => {
      const parsed = ComputeDeliberationSchema.safeParse(payload);
      if (!parsed.success) throw new Error('classId is required');
      const { classId: savedClassId, ...pick } = parsed.data;
      const data = await compute(ctx, savedClassId, pick); // bus work BEFORE the tx
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO deliberation__deliberation (class_id, data) VALUES ($1, $2::jsonb) RETURNING id`,
          [savedClassId, JSON.stringify(data)],
        );
        t.emit('deliberation.deliberation.saved', 1, { id: rows[0].id, classId: savedClassId });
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
      return { deliberations: await withNameParts(ctx, rows) };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<DelibRow>('SELECT * FROM deliberation__deliberation WHERE id = $1', [id]);
      if (!rows[0]) throw new Error('deliberation not found');
      return { deliberation: (await withNameParts(ctx, [rows[0]]))[0] };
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
      return { deliberation: (await withNameParts(ctx, [row]))[0] };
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
        t.emit('deliberation.pv.status-changed', 1, { id, status: next, classId: row.class_id });
      });
      const updated = (await ctx.db.query<DelibRow>('SELECT * FROM deliberation__deliberation WHERE id = $1', [id]))[0];
      return { deliberation: (await withNameParts(ctx, [updated]))[0] };
    });

    // Students who owe a UE — the school's "module" (feedback #726): the UE's average is its
    // modules' averages weighted by their coefficient, as on the PV, so a module below 10 that the
    // UE compensates is no debt. A module that sits in no UE stays a line of its own. Each module's
    // average spans all classes of its courses — the "dettes de modules" list.
    reg.onRequest('moduleDebts', 1, async (_payload, ctx) => {
      type ModuleInfo = { id: string; name?: string; programId?: string; studyYear?: number; semester?: number; unit?: string | null; coefficient?: number | null };
      const modulesRes = await ctx.request('modules', 'list', 1, {});
      const modules = modulesRes.ok ? (((modulesRes.payload as { modules?: ModuleInfo[] }).modules) ?? []) : [];
      const moduleById = new Map(modules.map((m) => [String(m.id), m] as const));
      // A UE is named per programme, study year and semester: "Sciences Fondamentales I" of two
      // programmes are two UEs.
      const ueKey = (m: ModuleInfo) => `ue:${m.programId ?? ''}:${m.studyYear ?? ''}:${m.semester ?? ''}:${m.unit}`;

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

      // (studentId, moduleId) → grades. Rattrapage counts like any other grade here. A grade's own
      // subject decides its module; the class's course only stands in for a grade without one.
      const buckets = new Map<string, Array<{ value: number; coefficient: number }>>();
      const anyCourse = new Set(moduleByCourse.keys());
      for (const cls of classes) {
        const classModule = moduleByCourse.get(String(cls.course_id ?? '')) ?? null;
        const gradesRes = await ctx.request('grades', 'getByClass', 1, { classId: cls.id });
        if (!gradesRes.ok) continue;
        for (const g of (((gradesRes.payload as { grades?: Array<{ student_id: string; course_id?: string | null; value: number; coefficient: number }> }).grades) ?? [])) {
          const moduleId = g.course_id && anyCourse.has(String(g.course_id)) ? moduleByCourse.get(String(g.course_id)) ?? null : classModule;
          if (!moduleId) continue;
          const key = `${g.student_id}::${moduleId}`;
          if (!buckets.has(key)) buckets.set(key, []);
          buckets.get(key)!.push({ value: g.value, coefficient: g.coefficient });
        }
      }

      // (studentId, UE or module) → its modules' averages and coefficients.
      const owed = new Map<string, { studentId: string; id: string; name: string | null; unit: string | null; parts: Array<{ v: number; w: number }> }>();
      for (const [key, grades] of buckets) {
        const avg = wavg(grades);
        if (avg === null) continue;
        const [studentId, moduleId] = key.split('::');
        const mod = moduleById.get(moduleId);
        const unit = mod?.unit ? mod.unit : null;
        const id = unit && mod ? ueKey(mod) : moduleId;
        const line = owed.get(`${studentId}::${id}`) ?? { studentId, id, name: unit ?? mod?.name ?? null, unit, parts: [] };
        // In a UE, coefficient ?? 1: a module with no coefficient still counts, once (as on the PV).
        const w = !unit || mod?.coefficient === null || mod?.coefficient === undefined ? 1 : mod.coefficient;
        if (w > 0) line.parts.push({ v: avg, w });
        owed.set(`${studentId}::${id}`, line);
      }

      const debts: ModuleDebt[] = [];
      for (const line of owed.values()) {
        const den = line.parts.reduce((a, p) => a + p.w, 0);
        if (den === 0) continue;
        const avg = line.parts.reduce((a, p) => a + p.v * p.w, 0) / den;
        if (avg >= 10) continue;
        debts.push({
          studentId: line.studentId,
          studentName: studentName.get(line.studentId) ?? null,
          moduleId: line.id,
          moduleName: line.name,
          unit: line.unit,
          average: Math.round(avg * 100) / 100,
        });
      }
      debts.sort((a, b) => a.average - b.average);
      return { debts };
    });
  },
};

export default deliberation;
