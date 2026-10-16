import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  apiAuthMe, apiGetClassStudents, apiGradesByClass, apiListClasses, apiListCourseTeachers, apiListTeachers,
  ClassItem, CourseTeacherAssignment, Grade, RosterStudent,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useAuth } from '../auth';
import { useToast } from '../toast';
import { useClassSubjects } from '../hooks/useClassSubjects';
import { EntityPicker } from './EntityPicker';

/**
 * "Saisie des notes", reset: pick a class, pick one of its subjects, and read the students' marks
 * in a table — one row per student, one column per kind of mark, every mark of that subject listed
 * in its cell. Read-only for now; what happens next on this page is decided step by step.
 *
 * Subjects come from the class (the filière's plan for its year plus the subjects it has a teacher
 * for). A teacher is offered only the subjects they teach in that class.
 */

const COLUMNS: Array<{ key: string; label: string; categories: string[] }> = [
  { key: 'cc', label: 'CC', categories: ['cc', 'project'] },
  { key: 'ds', label: 'DS', categories: ['ds'] },
  { key: 'tp', label: 'TP', categories: ['tp'] },
  { key: 'exam', label: 'Examen', categories: ['exam'] },
  { key: 'rattrapage', label: 'Rattrapage', categories: ['rattrapage'] },
];

export function StudentMarksTable() {
  const toast = useToast();
  const { user } = useAuth();
  const { academicYearId } = useAcademicYear();
  const isTeacher = user?.role === 'Teacher';
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [myTeacherId, setMyTeacherId] = useState<string | null>(null);
  const [classId, setClassId] = useState('');
  const [courseId, setCourseId] = useState('');
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [assignments, setAssignments] = useState<CourseTeacherAssignment[]>([]);
  const [loading, setLoading] = useState(false);

  // GET /classes is already scoped to a teacher's own classes (ScopeService).
  useEffect(() => {
    (async () => {
      try {
        const [cls, me, teachers] = await Promise.all([
          apiListClasses(academicYearId),
          isTeacher ? apiAuthMe() : Promise.resolve(null),
          isTeacher ? apiListTeachers({ academicYearId }) : Promise.resolve([]),
        ]);
        setClasses(cls);
        setMyTeacherId(me ? teachers.find((t) => t.email === me.email)?.id ?? null : null);
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    })();
  }, [academicYearId, isTeacher]); // eslint-disable-line react-hooks/exhaustive-deps

  const klass = useMemo(() => classes.find((c) => String(c.id) === classId) ?? null, [classes, classId]);
  const classSubjects = useClassSubjects(klass);
  const classOptions = useMemo(() => classes.map((c) => ({ id: String(c.id), label: c.name, hint: c.course_name ?? null })), [classes]);

  useEffect(() => {
    setCourseId('');
    setRoster([]);
    setGrades([]);
    setAssignments([]);
    if (!classId) return;
    let live = true;
    setLoading(true);
    Promise.all([
      apiGetClassStudents(classId),
      apiGradesByClass(classId, academicYearId),
      apiListCourseTeachers(classId).catch(() => [] as CourseTeacherAssignment[]),
    ])
      .then(([r, g, a]) => { if (live) { setRoster(r); setGrades(g); setAssignments(a); } })
      .catch((e) => { if (live) toast((e as Error).message, 'error'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [classId, academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  // A teacher: only the subjects named after them in this class (every subject when none is).
  const subjects = useMemo(() => {
    const all = classSubjects ?? [];
    if (!isTeacher || !myTeacherId) return all;
    const mine = new Set(assignments.filter((a) => String(a.teacherId) === String(myTeacherId)).map((a) => String(a.courseId)));
    return mine.size ? all.filter((s) => mine.has(s.id)) : all;
  }, [classSubjects, assignments, isTeacher, myTeacherId]);
  useEffect(() => { if (subjects.length === 1) setCourseId(subjects[0].id); }, [subjects]);

  const bySubject = useMemo(() => {
    const map = new Map<string, Grade[]>();
    for (const g of grades) {
      if (String(g.course_id ?? '') !== courseId) continue;
      map.set(String(g.student_id), [...(map.get(String(g.student_id)) ?? []), g]);
    }
    for (const list of map.values()) list.sort((a, b) => a.date.localeCompare(b.date) || Number(a.id) - Number(b.id));
    return map;
  }, [grades, courseId]);

  const subjectName = subjects.find((s) => s.id === courseId)?.name;
  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-3">
        <div className="w-80">
          <EntityPicker
            label="Classe"
            options={classOptions}
            value={classId}
            onChange={setClassId}
            placeholder="Rechercher une classe…"
            emptyText="Aucune classe"
          />
        </div>
        <label className="text-xs text-surface-500">
          <span className="mb-1 block">Matière</span>
          <select className="field h-9 w-80" value={courseId} disabled={!classId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">
              {!classId ? "Choisissez d'abord une classe" : classSubjects === null ? 'Chargement…' : subjects.length === 0 ? 'Aucune matière pour cette classe' : 'Choisir une matière…'}
            </option>
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      </div>

      {loading ? (
        <div className="card flex items-center justify-center gap-2 py-10 text-surface-500"><Loader2 size={18} className="animate-spin" /> Chargement…</div>
      ) : classId && courseId ? (
        roster.length === 0 ? (
          <p className="card py-8 text-center text-sm text-surface-500">Aucun étudiant dans cette classe.</p>
        ) : (
          <div className="card p-0 overflow-hidden">
            <div className="border-b border-surface-200 px-4 py-3 dark:border-surface-800">
              <p className="font-semibold">{subjectName}</p>
              <p className="text-xs text-surface-500">{klass?.name} · {roster.length} étudiant{roster.length > 1 ? 's' : ''}</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                    <th className="px-4 py-2">Étudiant</th>
                    {COLUMNS.map((c) => <th key={c.key} className="px-3 py-2">{c.label}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                  {roster.map((r) => {
                    const marks = bySubject.get(String(r.id)) ?? [];
                    return (
                      <tr key={r.id}>
                        <td className="px-4 py-2 font-medium">{r.name ?? `#${r.id}`}</td>
                        {COLUMNS.map((c) => {
                          const cell = marks.filter((g) => c.categories.includes(g.category));
                          return (
                            <td key={c.key} className="px-3 py-2 tabular-nums">
                              {cell.length === 0 ? <span className="text-surface-300">—</span> : (
                                <span className="flex flex-wrap gap-x-2">
                                  {cell.map((g) => <span key={g.id} title={`${g.date}${g.coefficient !== 1 ? ` · coef. ${g.coefficient}` : ''}`}>{g.value}</span>)}
                                </span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : (
        <p className="card py-8 text-center text-sm text-surface-500">
          {!classId ? 'Veuillez sélectionner une classe et une matière pour afficher les notes.' : 'Veuillez sélectionner une matière pour afficher les notes.'}
        </p>
      )}
    </div>
  );
}
