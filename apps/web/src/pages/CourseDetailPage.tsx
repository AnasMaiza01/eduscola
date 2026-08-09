import { useEffect, useState, FormEvent } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeft, BookMarked, Download, Loader2, Paperclip, Save, Trash2, Upload, User, Pencil } from 'lucide-react';
import {
  apiGetCourse,
  apiUpdateCourse,
  apiDeleteCourse,
  apiListTeachers,
  apiListAcademicYears,
  apiListCourseMaterials,
  apiUploadCourseMaterial,
  apiOpenMaterialFile,
  apiDeleteCourseMaterial,
  Course,
  CourseMaterial,
  Teacher,
  AcademicYear,
} from '../api';
import { useSubscription } from '../subscription';
import { CourseModal, CourseDeleteConfirm } from '../components/CourseModal';

const MAX_MATERIAL_BYTES = 5 * 1024 * 1024;

/**
 * One course: the full record (module + program + type + hours + coefficient),
 * the teacher-assignment surface, and edit/delete.
 *
 * The teacher-assignment card is the Phase-2 in-place assignment surface (no
 * need to reopen the whole course form); the header "Edit course" opens the
 * shared CourseModal for every other field. Scope: GET /courses/:id is checked
 * with `assertCourse`, so a Teacher reaches only the courses they teach and a
 * Student/Parent only the ones they are enrolled in; mutating controls are
 * gated on `canWrite('courses')`.
 */
export function CourseDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { canWrite } = useSubscription();
  const mayWrite = canWrite('courses');
  // Uploading material is a TEACHER action (a Student/Parent may read the
  // course's documents, but never write to them). `mayUpload` mirrors the
  // gateway's ScopeService `assertMayWrite`.
  const mayUpload = canWrite('course-materials');

  const [course, setCourse] = useState<Course | null>(null);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Course materials (teacher-uploaded files, feature `course-materials`).
  const [materials, setMaterials] = useState<CourseMaterial[]>([]);
  const [materialsLoading, setMaterialsLoading] = useState(true);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  // Assignment form (only relevant when mayWrite).
  const [assignedId, setAssignedId] = useState('');
  const [saving, setSaving] = useState(false);

  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const reload = () => {
    setLoading(true);
    setError(null);
    apiGetCourse(id)
      .then((c) => {
        setCourse(c);
        setAssignedId(c.teacher_id ?? '');
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    apiGetCourse(id)
      .then((c) => { if (live) { setCourse(c); setAssignedId(c.teacher_id ?? ''); } })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    // Reference data is best-effort: names render as raw ids when it fails.
    apiListTeachers().then((t) => live && setTeachers(t)).catch(() => undefined);
    apiListAcademicYears().then((y) => live && setYears(y)).catch(() => undefined);
    apiListCourseMaterials(id)
      .then((r) => live && setMaterials(r.materials))
      .catch(() => undefined)
      .finally(() => live && setMaterialsLoading(false));
    return () => { live = false; };
  }, [id]);

  async function onAssign(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const updated = await apiUpdateCourse(id, { teacherId: assignedId || null });
      setCourse(updated);
      setAssignedId(updated.teacher_id ?? '');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function onUpload(e: FormEvent) {
    e.preventDefault();
    if (!uploadFile) return;
    if (uploadFile.size > MAX_MATERIAL_BYTES) {
      setError('File exceeds the 5 MB limit.');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(uploadFile);
      });
      const { material } = await apiUploadCourseMaterial({
        courseId: id,
        title: uploadTitle.trim() || uploadFile.name,
        description: undefined,
        originalName: uploadFile.name,
        mimeType: uploadFile.type || undefined,
        data,
      });
      setMaterials((prev) => [...prev, material]);
      setUploadTitle('');
      setUploadFile(null);
      const input = document.getElementById('material-file') as HTMLInputElement | null;
      if (input) input.value = '';
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function onDeleteMaterial(materialId: string) {
    setError(null);
    try {
      await apiDeleteCourseMaterial(materialId);
      setMaterials((prev) => prev.filter((m) => m.id !== materialId));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function formatBytes(n: number): string {
    if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    if (n >= 1024) return `${Math.round(n / 1024)} KB`;
    return `${n} B`;
  }

  async function onDelete() {
    if (!course) return;
    setError(null);
    try {
      await apiDeleteCourse(course.id);
      navigate('/dashboard/courses');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>;
  }
  if (error && !course) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <button onClick={() => navigate('/dashboard/courses')} className="text-sm font-medium text-surface-500 hover:text-surface-800">← Back to courses</button>
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      </div>
    );
  }
  if (!course) return null;

  const year = years.find((y) => String(y.id) === String(course.academic_year_id));

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <button
        onClick={() => navigate('/dashboard/courses')}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-500 hover:text-surface-800 dark:hover:text-surface-200"
      >
        <ArrowLeft size={15} /> Back to courses
      </button>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
            <BookMarked size={18} />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight">{course.name}</h1>
              <span className="rounded bg-surface-100 px-1.5 py-0.5 font-mono text-xs text-surface-500 dark:bg-surface-800 dark:text-surface-300">
                {course.code}
              </span>
              {course.type && (
                <span className="rounded bg-brand-50 px-1.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                  {course.type}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-sm text-surface-500">
              {course.credits} credit(s) · <span className="text-surface-400">#{course.id}</span>
            </p>
          </div>
        </div>
        {mayWrite && (
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-primary" onClick={() => setEditing(true)}>
              <Pencil size={15} className="mr-1.5" /> Edit course
            </button>
            <button
              className="inline-flex items-center rounded-lg border border-red-200 px-3 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:hover:bg-red-500/10"
              onClick={() => setConfirmingDelete(true)}
            >
              <Trash2 size={15} className="mr-1.5" /> Delete
            </button>
          </div>
        )}
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      <div className="card space-y-4">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">Assigned teacher</h2>
        {course.teacher_name ? (
          <div className="flex items-center justify-between gap-3">
            <Link
              to={`/dashboard/teachers/${course.teacher_id}`}
              className="inline-flex items-center gap-2 text-sm font-medium text-brand-700 hover:underline dark:text-brand-300"
            >
              <User size={14} className="text-surface-400" /> {course.teacher_name}
            </Link>
            {!mayWrite && <span className="text-xs text-surface-400">#{course.teacher_id}</span>}
          </div>
        ) : (
          <p className="text-sm text-surface-500">This course has no assigned teacher.</p>
        )}

        {mayWrite && (
          <form onSubmit={onAssign} className="flex flex-wrap items-end gap-2 border-t border-surface-100 pt-4 dark:border-surface-800">
            <div className="min-w-0 flex-1">
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Assign a teacher</label>
              <select className="field" value={assignedId} onChange={(e) => setAssignedId(e.target.value)}>
                <option value="">Unassigned</option>
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="btn-primary"
              disabled={saving || assignedId === (course.teacher_id ?? '')}
            >
              {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Save size={15} className="mr-1.5" />}
              {saving ? 'Saving…' : 'Save'}
            </button>
          </form>
        )}
      </div>

      <div className="card space-y-4">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">Course materials</h2>
        {materialsLoading ? (
          <div className="flex items-center justify-center gap-2 py-6 text-sm text-surface-400"><Loader2 size={16} className="animate-spin" /> Loading…</div>
        ) : materials.length === 0 ? (
          <p className="text-sm text-surface-500">No materials uploaded for this course yet.</p>
        ) : (
          <ul className="divide-y divide-surface-100 dark:divide-surface-800">
            {materials.map((m) => (
              <li key={m.id} className="flex items-center gap-3 py-2.5">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface-100 text-surface-500 dark:bg-surface-800">
                  <Paperclip size={16} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-surface-700 dark:text-surface-300">{m.title}</span>
                  <span className="block text-xs text-surface-400">
                    {m.originalName} · {formatBytes(m.sizeBytes)}
                    {m.uploadedBy ? ` · ${m.uploadedBy}` : ''}
                  </span>
                </span>
                <button
                  onClick={() => apiOpenMaterialFile(m.id, m.originalName).catch((e) => setError((e as Error).message))}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800"
                  title="Download"
                >
                  <Download size={15} /> Download
                </button>
                {mayUpload && (
                  <button
                    onClick={() => onDeleteMaterial(m.id)}
                    className="inline-flex items-center rounded-lg px-2 py-1.5 text-surface-400 hover:text-red-600"
                    title="Delete material"
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        {mayUpload && (
          <form onSubmit={onUpload} className="flex flex-wrap items-end gap-2 border-t border-surface-100 pt-4 dark:border-surface-800">
            <div className="min-w-0 flex-1">
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Upload a file</label>
              <input
                className="field"
                type="text"
                placeholder="Title (defaults to the file name)"
                value={uploadTitle}
                onChange={(e) => setUploadTitle(e.target.value)}
              />
            </div>
            <div className="min-w-0 flex-1">
              <input
                id="material-file"
                className="field"
                type="file"
                onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
              />
            </div>
            <button type="submit" className="btn-primary" disabled={uploading || !uploadFile}>
              {uploading ? <Loader2 size={15} className="mr-1.5 animate-spin" /> : <Upload size={15} className="mr-1.5" />}
              {uploading ? 'Uploading…' : 'Upload'}
            </button>
          </form>
        )}
      </div>

      <div className="card space-y-4">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">Details</h2>
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">Description</dt>
            <dd className="mt-0.5 break-words text-sm text-surface-800 dark:text-surface-200">{course.description ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">Type</dt>
            <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">
              {course.type ? <span className="rounded bg-brand-50 px-1.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{course.type}</span> : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">Hours / week</dt>
            <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">
              {course.hours_per_week != null ? `${course.hours_per_week} h` : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">Coefficient</dt>
            <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">{course.coefficient ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">Program</dt>
            <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">
              {course.program_name ? (
                <Link to={`/dashboard/programs/${course.program_id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                  {course.program_name}
                </Link>
              ) : course.program_id ? `#${course.program_id}` : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">Module</dt>
            <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">
              {course.module_name ? (
                <Link to={`/dashboard/modules/${course.module_id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                  {course.module_name}
                </Link>
              ) : course.module_id ? `#${course.module_id}` : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">Academic year</dt>
            <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">
              {year ? year.name : course.academic_year_id ? `#${course.academic_year_id}` : '—'}
            </dd>
          </div>
        </dl>
      </div>

      {editing && (
        <CourseModal
          course={course}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            await reload();
          }}
        />
      )}

      {confirmingDelete && course && (
        <CourseDeleteConfirm course={course} onCancel={() => setConfirmingDelete(false)} onConfirm={onDelete} />
      )}
    </div>
  );
}
