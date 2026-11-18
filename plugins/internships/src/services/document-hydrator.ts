import type { PluginExecutionContext } from '@eduscola/contracts';

export interface HydratedConventionData {
  studentName: string;
  companyName: string;
  startDate: string;
  endDate: string;
  compensation: string;
  academicSupervisor: string;
}

function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatMoney(v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  return Number.isFinite(n) ? n.toString() : String(v);
}

async function getStudentName(ctx: PluginExecutionContext, studentId: string): Promise<string> {
  const res = await ctx.request('students', 'getBasics', 1, { ids: [studentId] });
  if (!res.ok) return studentId;
  const students = (res.payload as { students?: Array<{ id: string; name?: string }> }).students ?? [];
  const found = students.find((s) => String(s.id) === String(studentId));
  return found?.name?.trim() || studentId;
}

async function getTeacherName(ctx: PluginExecutionContext, teacherId: string | null): Promise<string> {
  if (!teacherId) return '';
  const res = await ctx.request('teachers', 'getById', 1, { id: teacherId });
  if (!res.ok) return teacherId;
  const teacher = (res.payload as { teacher?: { name?: string } }).teacher;
  return teacher?.name?.trim() || teacherId;
}

/**
 * Resolve convention hydration data by fetching cross-plugin student and teacher
 * details. Company and supervisor info come from the internship row.
 */
export async function resolveConventionData(
  ctx: PluginExecutionContext,
  internship: {
    student_id: string;
    supervisor_teacher_id: string | null;
    company: string;
    start_date: string;
    end_date: string;
    compensation: number | string | null;
  },
): Promise<HydratedConventionData> {
  const [studentName, academicSupervisor] = await Promise.all([
    getStudentName(ctx, internship.student_id),
    getTeacherName(ctx, internship.supervisor_teacher_id),
  ]);
  return {
    studentName,
    companyName: internship.company,
    startDate: internship.start_date,
    endDate: internship.end_date,
    compensation: formatMoney(internship.compensation),
    academicSupervisor,
  };
}

/** Replace `{placeholders}` (legacy `{{placeholders}}` too) in an arbitrary template string. */
export function hydrateTemplate(template: string, data: HydratedConventionData): string {
  const map: Record<string, string> = {
    student_name: data.studentName,
    company_name: data.companyName,
    start_date: data.startDate,
    end_date: data.endDate,
    compensation: data.compensation,
    academic_supervisor: data.academicSupervisor,
  };
  return template.replace(
    /\{\{?\s*(student_name|company_name|start_date|end_date|compensation|academic_supervisor)\s*\}\}?/g,
    (_m, key: string) => esc(map[key] ?? ''),
  );
}

/** Build a simple hydrated HTML convention document. */
export function buildConventionHtml(data: HydratedConventionData): string {
  const body = `<h1>Convention de stage</h1>
<p><strong>Étudiant :</strong> {student_name}</p>
<p><strong>Entreprise :</strong> {company_name}</p>
<p><strong>Date de début :</strong> {start_date}</p>
<p><strong>Date de fin :</strong> {end_date}</p>
<p><strong>Gratification :</strong> {compensation}</p>
<p><strong>Encadrant académique :</strong> {academic_supervisor}</p>`;
  return hydrateTemplate(body, data);
}
