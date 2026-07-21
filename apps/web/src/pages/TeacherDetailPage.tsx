import { useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { GraduationCap, Loader2, BookOpen } from 'lucide-react';
import {
  apiGetTeacher, apiUpdateTeacher, apiListPrograms, apiListClasses,
  TeacherDetail, Program, ClassItem,
} from '../api';
import { useSubscription } from '../subscription';
import { RecordDetail, DetailSection } from '../components/RecordDetail';

/**
 * The full record for one teacher — every column the teachers table holds.
 *
 * Reached by clicking a row on the Teachers page. Authorisation is the gateway's
 * `assertTeacher` on GET /teachers/:id, which means Admin/Manager see anyone and
 * a Teacher sees only themselves — so this page doubles as a teacher's own
 * profile without a second route.
 *
 * `name` is deliberately not editable here: the plugin recomposes it from
 * first_name + last_name on save, so exposing it would let the two drift apart
 * (the list renders `name`).
 */
export function TeacherDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { canWrite } = useSubscription();
  const mayWrite = canWrite('teachers');

  const [teacher, setTeacher] = useState<TeacherDetail | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    apiGetTeacher(id)
      .then((t) => { if (live) setTeacher(t); })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    // Reference data is best-effort: without it the page still renders, just
    // with a raw program id instead of its name.
    apiListPrograms().then((p) => live && setPrograms(p)).catch(() => undefined);
    apiListClasses().then((c) => live && setClasses(c)).catch(() => undefined);
    return () => { live = false; };
  }, [id]);

  const sections: DetailSection[] = useMemo(() => [
    {
      title: 'Identity',
      fields: [
        { key: 'title', label: 'Title' },
        { key: 'first_name', label: 'First name' },
        { key: 'last_name', label: 'Last name' },
        { key: 'is_active', label: 'Active', kind: 'bool' },
      ],
    },
    {
      title: 'Contact',
      fields: [
        { key: 'email', label: 'Email', kind: 'email' },
        { key: 'email_pro', label: 'Professional email', kind: 'email' },
        { key: 'phone', label: 'Phone', kind: 'tel' },
      ],
    },
    {
      title: 'Teaching',
      fields: [
        { key: 'subject', label: 'Subject' },
        { key: 'specialization', label: 'Specialisation' },
        { key: 'qualification', label: 'Qualification' },
        { key: 'type', label: 'Contract type' },
        {
          key: 'program_id',
          label: 'Program',
          kind: 'select',
          options: programs.map((p) => ({ value: String(p.id), label: `${p.code} — ${p.name}` })),
        },
      ],
    },
  ], [programs]);

  /** The classes this teacher is assigned to — context the record itself lacks. */
  const taught = useMemo(
    () => (teacher ? classes.filter((c) => String(c.teacher_id) === String(teacher.id)) : []),
    [classes, teacher],
  );

  if (loading) {
    return <div className="flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>;
  }
  if (error && !teacher) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <button onClick={() => navigate('/dashboard/teachers')} className="text-sm font-medium text-surface-500 hover:text-surface-800">← Back to teachers</button>
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      </div>
    );
  }
  if (!teacher) return null;

  return (
    <RecordDetail
      record={teacher as unknown as Record<string, unknown>}
      sections={sections}
      mayWrite={mayWrite}
      editLabel="Edit teacher"
      backTo="/dashboard/teachers"
      backLabel="Back to teachers"
      icon={<GraduationCap size={18} />}
      title={teacher.name}
      subtitle={<>{teacher.email} · <span className="text-surface-400">#{teacher.id}</span></>}
      emptyMessage="This teacher record has no details beyond a name and email."
      onSave={async (changed) => { setTeacher(await apiUpdateTeacher(teacher.id, changed)); }}
    >
      <div className="card space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">Classes taught</h2>
        {taught.length === 0 ? (
          <p className="text-sm text-surface-500">No classes are assigned to this teacher.</p>
        ) : (
          <ul className="divide-y divide-surface-100 dark:divide-surface-800">
            {taught.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 py-2.5">
                <span className="flex items-center gap-2 text-sm font-medium">
                  <BookOpen size={14} className="text-surface-400" /> {c.name}
                </span>
                <span className="text-xs text-surface-500">
                  {c.course_name ?? '—'}{c.room ? ` · ${c.room}` : ''} · {c.student_count} student(s)
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </RecordDetail>
  );
}
