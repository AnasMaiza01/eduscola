import { useEffect, useMemo, useState, FormEvent } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, GraduationCap, Loader2, Pencil, Save, X, BookOpen, BookMarked, Clock, CalendarDays,
} from 'lucide-react';
import {
  apiGetTeacher,
  apiUpdateTeacher,
  apiListClasses,
  apiListCourses, apiListModules, Module,
  apiTimetableBy,
  apiTeacherHoursSummary,
  apiListTeacherSessions,
  TeacherDetail,
  ClassItem,
  Course,
  TimetableSlot,
  TeacherSession,
} from '../api';
import { useSubscription } from '../subscription';
import { useI18n } from '../i18n';
import { EntityPicker, PickerOption } from '../components/EntityPicker';
import { useAcademicYear } from '../academic-year';
import { toDateInput, FieldDef } from '../components/RecordDetail';

/**
 * The full record for one teacher, organised into tabs: the record itself
 * (Informations), their weekly timetable (Emploi du temps), the courses they
 * teach (Matières) and their clocked hours (Heures).
 *
 * Reached by clicking a row on the Teachers page. Authorisation is the gateway's
 * `assertTeacher` on GET /teachers/:id, which means Admin/Manager see anyone and
 * a Teacher sees only themselves — so this page doubles as a teacher's own
 * profile without a second route, and the Emploi du temps/Matières/Heures tabs
 * are exactly the backend support a future teacher portal needs.
 *
 * `name` is deliberately not editable here: the plugin recomposes it from
 * first_name + last_name on save, so exposing it would let the two drift apart
 * (the list renders `name`).
 */

type Tab = 'info' | 'timetable' | 'courses' | 'hours';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'info', label: 'Informations' },
  { id: 'timetable', label: 'Emploi du temps' },
  { id: 'courses', label: 'Matières' },
  { id: 'hours', label: 'Heures' },
];

const TEACHER_TYPES = ['permanent', 'vacataire', 'contractuel'];
const TEACHER_TITLES = ['M.', 'Mme', 'Dr.', 'Prof.'];

function BackLink() {
  const navigate = useNavigate();
  return (
    <button
      onClick={() => navigate('/dashboard/pedagogiques?tab=teachers')}
      className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-500 hover:text-surface-800 dark:hover:text-surface-200"
    >
      <ArrowLeft size={15} /> Back to teachers
    </button>
  );
}

export function TeacherDetailPage() {
  const { id = '' } = useParams();
  const { canWrite } = useSubscription();
  const mayWrite = canWrite('teachers');
  const { academicYearId } = useAcademicYear();

  const [tab, setTab] = useState<Tab>('info');
  const [teacher, setTeacher] = useState<TeacherDetail | null>(null);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // Tab payloads — null until the tab is first opened (then kept, so switching
  // back does not refetch).
  const [timetable, setTimetable] = useState<{ slots: TimetableSlot[]; days: string[] } | null>(null);
  const [courses, setCourses] = useState<Course[] | null>(null);
  // Every course/subject regardless of year — feeds the Subject multi-select while editing.
  const [allCourses, setAllCourses] = useState<Course[] | null>(null);
  // The programmes' study plans (every module belongs to one) — the main
  // source of "subjects known from programmes" (feedback #428).
  const [allModules, setAllModules] = useState<Module[] | null>(null);
  const [hours, setHours] = useState<{ summary: { totalHours: number; sessionCount: number } | null; sessions: TeacherSession[] | null }>({ summary: null, sessions: null });

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    apiGetTeacher(id)
      .then((t) => { if (live) setTeacher(t); })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    apiListClasses().then((c) => live && setClasses(c)).catch(() => undefined);
    return () => { live = false; };
  }, [id]);

  // Load the active tab's payload once (and the courses tab re-loads when the
  // selected academic year changes).
  useEffect(() => {
    if (tab === 'timetable' && !timetable) {
      apiTimetableBy('teacher', id)
        .then((g) => setTimetable({ slots: g.slots, days: g.days }))
        .catch(() => setTimetable({ slots: [], days: [] }));
    } else if (tab === 'courses') {
      apiListCourses({ academicYearId })
        .then(setCourses)
        .catch(() => setCourses([]));
    } else if (tab === 'hours' && hours.summary === null && hours.sessions === null) {
      apiTeacherHoursSummary(id)
        .then((s) => setHours((p) => ({ ...p, summary: s })))
        .catch(() => undefined);
      apiListTeacherSessions({ teacherId: id })
        .then((s) => setHours((p) => ({ ...p, sessions: s })))
        .catch(() => setHours((p) => ({ ...p, sessions: [] })));
    }
  }, [tab, id, academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  const optionsFor = (key: string): Array<{ value: string; label: string }> => {
    if (key === 'title') return TEACHER_TITLES.map((t) => ({ value: t, label: t }));
    if (key === 'type') return TEACHER_TYPES.map((t) => ({ value: t, label: t }));
    return [];
  };

  const SECTIONS: Array<{ title: string; fields: FieldDef[] }> = [
    {
      title: 'Identity',
      fields: [
        { key: 'title', label: 'Title', kind: 'select', options: optionsFor('title') },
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
        { key: 'type', label: 'Contract type', kind: 'select', options: optionsFor('type') },
      ],
    },
  ];

  /** A record value as the form's string representation. */
  function toFormValue(f: FieldDef, v: unknown): string {
    if (f.kind === 'date') return toDateInput(v);
    if (f.kind === 'bool') return v === true ? 'true' : v === false ? 'false' : '';
    return v == null ? '' : String(v);
  }

  /** The form's string back to the value the API expects. */
  function fromFormValue(f: FieldDef, s: string): unknown {
    if (f.kind === 'bool') return s === '' ? null : s === 'true';
    if (f.kind === 'number') return s === '' ? null : Number(s);
    return s;
  }

  /** Field access by key (TeacherDetail has no index signature). */
  const getVal = (t: TeacherDetail, key: string): unknown => (t as unknown as Record<string, unknown>)[key];

  /**
   * Subjects known from the programmes, each with the programme(s) it is taught
   * in as a hint (feedback #428). Two sources: the modules of every study plan
   * (each belongs to a programme — this is what makes the list non-empty on a
   * tenant whose courses carry no programme link) and courses linked to a
   * programme or module. Same name in several programmes = one entry.
   */
  const subjectOptions = useMemo(() => {
    const byName = new Map<string, Set<string>>();
    const add = (name: string | null | undefined, programme: string | null | undefined) => {
      const n = (name ?? '').trim();
      if (!n) return;
      const set = byName.get(n) ?? new Set<string>();
      if (programme) set.add(programme);
      byName.set(n, set);
    };
    for (const m of allModules ?? []) add(m.name, m.programName);
    for (const c of allCourses ?? []) if (c.program_id || c.module_id) add(c.name, c.program_name ?? c.module_name);
    return [...byName.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'fr'))
      .map(([name, progs]) => ({ id: name, label: name, hint: [...progs].slice(0, 2).join(' · ') + (progs.size > 2 ? ` +${progs.size - 2}` : '') || null }));
  }, [allCourses, allModules]);

  function startEdit() {
    if (!teacher) return;
    if (!allCourses) apiListCourses().then(setAllCourses).catch(() => setAllCourses([]));
    if (!allModules) apiListModules().then(setAllModules).catch(() => setAllModules([]));
    const next: Record<string, string> = {};
    for (const s of SECTIONS) for (const f of s.fields) next[f.key] = toFormValue(f, getVal(teacher, f.key));
    setForm(next);
    setError(null);
    setEditing(true);
  }

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (!teacher) return;
    setSaving(true);
    setError(null);
    try {
      const changed: Record<string, unknown> = {};
      for (const s of SECTIONS) {
        for (const f of s.fields) {
          const before = toFormValue(f, getVal(teacher, f.key));
          const after = form[f.key] ?? '';
          if (after !== before) changed[f.key] = fromFormValue(f, after);
        }
      }
      if (Object.keys(changed).length > 0) {
        setTeacher(await apiUpdateTeacher(teacher.id, changed));
      }
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  /** What a stored value looks like in read mode ('' means "no value → hide"). */
  function display(f: FieldDef, t: TeacherDetail): string {
    const v = getVal(t, f.key);
    if (v == null || v === '') return '';
    if (f.kind === 'bool') return v ? 'Yes' : 'No';
    if (f.kind === 'date') return toDateInput(v);
    if (f.kind === 'select') return optionsFor(f.key).find((o) => o.value === String(v))?.label ?? `#${v}`;
    return String(v);
  }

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
        <BackLink />
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      </div>
    );
  }
  if (!teacher) return null;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <BackLink />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
            <GraduationCap size={18} />
          </span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{teacher.name}</h1>
            <p className="mt-0.5 text-sm text-surface-500">
              {teacher.email} · <span className="text-surface-400">#{teacher.id}</span>
              {teacher.is_active === false && (
                <span className="ml-2 rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                  Inactive
                </span>
              )}
            </p>
          </div>
        </div>
        {mayWrite && !editing && (
          <button className="btn-primary" onClick={startEdit}>
            <Pencil size={15} className="mr-1.5" /> Edit teacher
          </button>
        )}
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      {!editing && (
        <div className="flex gap-1 border-b border-surface-200 dark:border-surface-800">
          {TABS.map((t) => (
            <button
              key={t.id}
              className={
                'rounded-t-lg border-b-2 px-4 py-2.5 text-sm font-semibold transition ' +
                (tab === t.id
                  ? 'border-brand-600 text-brand-700 dark:text-brand-300'
                  : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200')
              }
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {editing ? (
        <form onSubmit={onSave} className="space-y-6">
          {SECTIONS.map((section) => (
            <div key={section.title} className="card space-y-4">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{section.title}</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                {section.fields.map((f) => (
                  <div key={f.key}>
                    <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{f.label}</label>
                    {f.key === 'subject' ? (
                      <SubjectMultiSelect
                        value={form[f.key] ?? ''}
                        options={subjectOptions}
                        onChange={(v) => setForm((p) => ({ ...p, [f.key]: v }))}
                      />
                    ) : (
                      <FieldInput def={f} value={form[f.key] ?? ''} onChange={(v) => setForm((p) => ({ ...p, [f.key]: v }))} />
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
          <div className="sticky bottom-0 flex gap-2 border-t border-surface-200 bg-surface-50/95 py-3 backdrop-blur dark:border-surface-800 dark:bg-surface-900/95">
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Save size={15} className="mr-1.5" />}
              {saving ? 'Saving…' : 'Save changes'}
            </button>
            <button
              type="button"
              className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
              onClick={() => { setEditing(false); setError(null); }}
              disabled={saving}
            >
              <X size={15} className="mr-1.5 inline" /> Cancel
            </button>
          </div>
        </form>
      ) : tab === 'info' ? (
        <div className="space-y-6">
          {SECTIONS.map((section) => {
            const filled = section.fields.filter((f) => display(f, teacher) !== '');
            if (filled.length === 0) return null; // an all-empty section is noise
            return (
              <div key={section.title} className="card space-y-4">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{section.title}</h2>
                <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                  {filled.map((f) => (
                    <div key={f.key}>
                      <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{f.label}</dt>
                      <dd className="mt-0.5 break-words text-sm text-surface-800 dark:text-surface-200">{display(f, teacher)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}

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
        </div>
      ) : tab === 'timetable' ? (
        <TimetableTab timetable={timetable} teacherName={teacher.name} />
      ) : tab === 'courses' ? (
        <CoursesTab teacherId={teacher.id} teacherName={teacher.name} courses={courses} />
      ) : (
        <HoursTab teacherId={teacher.id} teacherName={teacher.name} hours={hours} />
      )}
    </div>
  );
}

/** Weekly grid (days × time) built from the scheduling plugin's teacher slots. */
function TimetableTab({
  timetable,
  teacherName,
}: {
  timetable: { slots: TimetableSlot[]; days: string[] } | null;
  teacherName: string;
}) {
  if (!timetable) {
    return (
      <div className="card flex items-center justify-center gap-2 py-12 text-surface-500">
        <Loader2 size={18} className="animate-spin" /> Loading timetable…
      </div>
    );
  }
  const byDay = (d: number) => timetable.slots
    .filter((s) => s.dayOfWeek === d)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));

  return (
    <div className="space-y-4">
      <div className="card flex items-center gap-2 px-4 py-3 text-sm text-surface-500">
        <CalendarDays size={15} className="text-surface-400" />
        {teacherName}'s weekly timetable. Built from the classes this teacher is assigned to.
      </div>
      {timetable.slots.length === 0 ? (
        <div className="card py-10 text-center text-sm text-surface-500">
          No timetable slots yet. Add classes and schedule them in the Timetable builder.
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {timetable.days.map((day, i) => {
            const slots = byDay(i);
            return (
              <div key={day} className="card p-3">
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-surface-500">{day}</h3>
                {slots.length === 0 ? (
                  <p className="text-xs text-surface-400">—</p>
                ) : (
                  <ul className="space-y-1.5">
                    {slots.map((s) => (
                      <li key={s.id} className="rounded-lg bg-surface-50 px-2 py-1.5 text-xs dark:bg-surface-800/60">
                        <span className="font-mono font-medium text-brand-700 dark:text-brand-300">
                          {s.startTime}–{s.endTime}
                        </span>
                        <div className="mt-0.5 font-medium">{s.courseName ?? s.className ?? `#${s.classId}`}</div>
                        <div className="text-surface-500">
                          {s.className ? `${s.className} · ` : ''}{s.roomName ?? 'no room'}
                          {s.weekParity !== 'all' ? ` · ${s.weekParity}` : ''}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** The courses this teacher is assigned to (year-scoped), linking to each detail page. */
function CoursesTab({
  teacherId,
  teacherName,
  courses,
}: {
  teacherId: string;
  teacherName: string;
  courses: Course[] | null;
}) {
  const navigate = useNavigate();
  if (!courses) {
    return (
      <div className="card flex items-center justify-center gap-2 py-12 text-surface-500">
        <Loader2 size={18} className="animate-spin" /> Loading courses…
      </div>
    );
  }
  const mine = courses.filter((c) => (c.teachers ?? []).some((t) => String(t.id) === String(teacherId)));
  return (
    <div className="card space-y-3">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">
        Courses taught by {teacherName}
      </h2>
      {mine.length === 0 ? (
        <p className="text-sm text-surface-500">
          No courses are assigned to this teacher. Assign one from a course's page.
        </p>
      ) : (
        <ul className="divide-y divide-surface-100 dark:divide-surface-800">
          {mine.map((c) => (
            <li key={c.id}>
              <button
                className="flex w-full items-center justify-between gap-3 py-2.5 text-left hover:bg-surface-50 dark:hover:bg-surface-800/40"
                onClick={() => navigate(`/dashboard/courses/${c.id}`)}
              >
                <span className="flex items-center gap-2 text-sm font-medium">
                  <BookMarked size={14} className="text-surface-400" /> {c.name}
                </span>
                <span className="text-xs text-surface-500">
                  {c.code} · {c.credits} credit(s){c.program_id ? '' : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Clocked hours + recent teaching sessions (from the teacher-sessions plugin). */
function HoursTab({
  teacherId,
  teacherName,
  hours,
}: {
  teacherId: string;
  teacherName: string;
  hours: { summary: { totalHours: number; sessionCount: number } | null; sessions: TeacherSession[] | null };
}) {
  if (!hours.summary || !hours.sessions) {
    return (
      <div className="card flex items-center justify-center gap-2 py-12 text-surface-500">
        <Loader2 size={18} className="animate-spin" /> Loading hours…
      </div>
    );
  }
  const statusStyle = (s: TeacherSession['status']): string => {
    switch (s) {
      case 'completed': return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300';
      case 'in-progress': return 'bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300';
      case 'cancelled': return 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300';
      default: return 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300';
    }
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="card flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
            <Clock size={18} />
          </span>
          <div>
            <div className="text-2xl font-bold">{hours.summary.totalHours.toFixed(2)}</div>
            <div className="text-xs text-surface-500">Clocked hours</div>
          </div>
        </div>
        <div className="card flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
            <BookOpen size={18} />
          </span>
          <div>
            <div className="text-2xl font-bold">{hours.summary.sessionCount}</div>
            <div className="text-xs text-surface-500">Completed sessions</div>
          </div>
        </div>
      </div>

      <div className="card space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">
          Recent sessions — {teacherName}
        </h2>
        {hours.sessions.length === 0 ? (
          <p className="text-sm text-surface-500">No teaching sessions recorded yet.</p>
        ) : (
          <ul className="divide-y divide-surface-100 dark:divide-surface-800">
            {hours.sessions.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-2.5">
                <div>
                  <div className="text-sm font-medium">
                    {s.date}
                    {s.className ? ` · ${s.className}` : ''}
                  </div>
                  <div className="text-xs text-surface-500">
                    {s.plannedStart && s.plannedEnd ? `${s.plannedStart}–${s.plannedEnd}` : 'No planned time'}
                    {s.actualHours != null ? ` · ${s.actualHours} h` : ''}
                  </div>
                </div>
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${statusStyle(s.status)}`}>
                  {s.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** `subject` is stored as one text column: the chosen subjects joined by this. */
const SUBJECT_SEP = '; ';
const splitSubjects = (s: string): string[] => s.split(';').map((x) => x.trim()).filter(Boolean);

/**
 * Multi-select over the subjects known from the programmes: chosen subjects as
 * removable chips + a SEARCHABLE "add one" picker (~300 subjects — a plain
 * `<select>` of that length is unusable). A stored value that is not in the
 * list (legacy free text) stays as a chip so saving never drops it.
 */
function SubjectMultiSelect({
  value,
  options,
  onChange,
}: {
  value: string;
  options: PickerOption[];
  onChange: (v: string) => void;
}) {
  const { t } = useI18n();
  const chosen = splitSubjects(value);
  const remaining = options.filter((o) => !chosen.includes(o.id));
  const commit = (list: string[]) => onChange(list.join(SUBJECT_SEP));
  return (
    <div className="space-y-2">
      {chosen.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {chosen.map((s) => (
            <span
              key={s}
              className="inline-flex items-center gap-1 rounded-full bg-brand-100 px-2.5 py-1 text-xs font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300"
            >
              {s}
              <button
                type="button"
                aria-label={`Remove ${s}`}
                className="hover:text-red-600"
                onClick={() => commit(chosen.filter((c) => c !== s))}
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      <EntityPicker
        label={t('Add a subject')}
        options={remaining}
        value=""
        onChange={(id) => id && commit([...chosen, id])}
        placeholder={t('Search a subject or a programme…')}
        emptyText={options.length === 0 ? t('No subject in the study plans yet') : t('No matching subject')}
        allowClear={false}
      />
    </div>
  );
}

function FieldInput({ def, value, onChange }: { def: FieldDef; value: string; onChange: (v: string) => void }) {
  if (def.kind === 'bool') {
    return (
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
    );
  }
  if (def.kind === 'select') {
    const known = (def.options ?? []).some((o) => o.value === value);
    return (
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">None</option>
        {!known && value !== '' && <option value={value}>#{value} (unknown)</option>}
        {(def.options ?? []).map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    );
  }
  return (
    <input
      className="field"
      type={def.kind === 'date' ? 'date' : def.kind === 'number' ? 'number' : def.kind === 'email' ? 'email' : def.kind === 'tel' ? 'tel' : 'text'}
      step={def.kind === 'number' ? 'any' : undefined}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
