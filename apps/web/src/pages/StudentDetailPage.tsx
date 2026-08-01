import { useEffect, useMemo, useState, FormEvent } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2, Pencil, Save, X, User, Trash2, AlertTriangle } from 'lucide-react';
import {
  apiGetStudent, apiUpdateStudent, apiDeleteStudent, apiListPrograms, apiListCohorts,
  StudentDetail, Program, Cohort,
} from '../api';
import { useSubscription } from '../subscription';

/**
 * The full record for one student — every column the students table holds.
 *
 * Reached by clicking a row on the Students page. The route is Admin/Manager
 * only (see StaffOnly in App.tsx) and so is GET /students/:id, because this
 * screen shows identity documents, home address, parent contacts and fees.
 *
 * Read mode renders only the fields that HAVE a value, so an imported record
 * with 40 populated columns and a hand-created one with three both look
 * deliberate. Edit mode shows the whole form, since you cannot fill in a field
 * that is hidden for being empty.
 */

type Kind = 'text' | 'date' | 'number' | 'bool' | 'program' | 'cohort' | 'email';
interface FieldDef {
  key: keyof StudentDetail;
  label: string;
  kind?: Kind;
}
interface Section {
  title: string;
  fields: FieldDef[];
}

/**
 * Field layout. `name` is intentionally absent: it is derived from
 * first_name + last_name by the plugin on save, so editing it here would let
 * the two drift apart.
 */
const SECTIONS: Section[] = [
  {
    title: 'Identity',
    fields: [
      { key: 'first_name', label: 'First name' },
      { key: 'last_name', label: 'Last name' },
      { key: 'gender', label: 'Gender' },
      { key: 'nationality', label: 'Nationality' },
      { key: 'date_of_birth', label: 'Date of birth', kind: 'date' },
      { key: 'place_of_birth', label: 'Place of birth' },
      { key: 'cin', label: 'CIN' },
      { key: 'passport', label: 'Passport' },
    ],
  },
  {
    title: 'Contact',
    fields: [
      { key: 'email', label: 'Email', kind: 'email' },
      { key: 'email_pro', label: 'Professional email', kind: 'email' },
      { key: 'phone1', label: 'Phone' },
      { key: 'phone2', label: 'Phone (alternate)' },
      { key: 'address', label: 'Address' },
    ],
  },
  {
    title: 'Enrolment',
    fields: [
      { key: 'program_id', label: 'Program', kind: 'program' },
      { key: 'class_id', label: 'Class', kind: 'cohort' },
      { key: 'year', label: 'Academic year' },
      { key: 'academic_year_id', label: 'Academic year ID' },
      { key: 'arrival_date', label: 'Arrival date', kind: 'date' },
      { key: 'pre_registration_date', label: 'Pre-registration date', kind: 'date' },
      { key: 'is_definitive', label: 'Definitive', kind: 'bool' },
      { key: 'is_complete', label: 'File complete', kind: 'bool' },
      { key: 'is_scholarship', label: 'Scholarship', kind: 'bool' },
      { key: 'is_redoublant', label: 'Repeating year', kind: 'bool' },
      { key: 'has_professional_activity', label: 'Professional activity', kind: 'bool' },
      { key: 'is_cancelled', label: 'Cancelled', kind: 'bool' },
    ],
  },
  {
    title: 'Family',
    fields: [
      { key: 'father_name', label: "Father's name" },
      { key: 'mother_name', label: "Mother's name" },
      { key: 'parent_phone', label: 'Parent phone' },
      { key: 'parent_email', label: 'Parent email', kind: 'email' },
    ],
  },
  {
    title: 'Prior education',
    fields: [
      { key: 'bac_type', label: 'Baccalaureate type' },
      { key: 'bac_year', label: 'Baccalaureate year', kind: 'number' },
      { key: 'bac_mention', label: 'Mention' },
      { key: 'previous_school', label: 'Previous school' },
      { key: 'previous_program', label: 'Previous program' },
      { key: 'previous_level', label: 'Previous level' },
    ],
  },
  {
    title: 'Fees',
    fields: [
      { key: 'total_due', label: 'Total due', kind: 'number' },
      { key: 'total_paid', label: 'Total paid', kind: 'number' },
    ],
  },
];

/** `date` inputs need YYYY-MM-DD; Postgres dates arrive as full ISO timestamps. */
const toDateInput = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 10) : '');

const money = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? `${n.toFixed(2)} DT` : String(v ?? '');
};

export function StudentDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { canWrite } = useSubscription();
  const mayWrite = canWrite('students');

  const [student, setStudent] = useState<StudentDetail | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [cohorts, setCohorts] = useState<Cohort[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    apiGetStudent(id)
      .then((s) => { if (live) setStudent(s); })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    // Reference data is best-effort: without it the page still renders, just
    // with raw ids instead of names.
    apiListPrograms().then((p) => live && setPrograms(p)).catch(() => undefined);
    apiListCohorts().then((c) => live && setCohorts(c)).catch(() => undefined);
    return () => { live = false; };
  }, [id]);

  const programName = useMemo(() => {
    const m = new Map(programs.map((p) => [String(p.id), `${p.code} — ${p.name}`]));
    return (pid: unknown) => (pid == null ? '' : m.get(String(pid)) ?? `#${pid}`);
  }, [programs]);

  const cohortName = useMemo(() => {
    const m = new Map(cohorts.map((c) => [String(c.id), c.name]));
    return (cid: unknown) => (cid == null ? '' : m.get(String(cid)) ?? `#${cid}`);
  }, [cohorts]);

  async function onDelete() {
    if (!student) return;
    setDeleting(true);
    setError(null);
    try {
      await apiDeleteStudent(student.id);
      navigate('/dashboard/students');
    } catch (e) {
      setError((e as Error).message);
      setDeleting(false);
    }
  }

  function startEdit() {
    if (!student) return;
    const next: Record<string, string> = {};
    for (const section of SECTIONS) {
      for (const f of section.fields) {
        const v = student[f.key];
        next[f.key as string] =
          f.kind === 'date' ? toDateInput(v)
          : f.kind === 'bool' ? (v === true ? 'true' : v === false ? 'false' : '')
          : v == null ? '' : String(v);
      }
    }
    setForm(next);
    setEditing(true);
  }

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (!student) return;
    setSaving(true);
    setError(null);
    try {
      // Send only what actually changed — a PATCH of 40 unchanged fields would
      // stamp updated_at and overwrite anything edited elsewhere meanwhile.
      const changed: Record<string, unknown> = {};
      for (const section of SECTIONS) {
        for (const f of section.fields) {
          const key = f.key as string;
          const before =
            f.kind === 'date' ? toDateInput(student[f.key])
            : f.kind === 'bool' ? (student[f.key] === true ? 'true' : student[f.key] === false ? 'false' : '')
            : student[f.key] == null ? '' : String(student[f.key]);
          const after = form[key] ?? '';
          if (after === before) continue;
          changed[key] =
            f.kind === 'bool' ? (after === '' ? null : after === 'true')
            : f.kind === 'number' ? (after === '' ? null : Number(after))
            : after;
        }
      }
      if (Object.keys(changed).length === 0) {
        setEditing(false);
        return;
      }
      setStudent(await apiUpdateStudent(student.id, changed));
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function display(f: FieldDef, s: StudentDetail): string {
    const v = s[f.key];
    if (v == null || v === '') return '';
    if (f.kind === 'bool') return v ? 'Yes' : 'No';
    if (f.kind === 'date') return toDateInput(v);
    if (f.kind === 'program') return programName(v);
    if (f.kind === 'cohort') return cohortName(v);
    if (f.key === 'total_due' || f.key === 'total_paid') return money(v);
    return String(v);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-surface-500">
        <Loader2 size={18} className="animate-spin" /> Loading…
      </div>
    );
  }

  if (error && !student) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <BackLink />
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      </div>
    );
  }
  if (!student) return null;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <BackLink />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
            <User size={18} />
          </span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{student.name}</h1>
            <p className="mt-0.5 text-sm text-surface-500">
              {student.email} · <span className="text-surface-400">#{student.id}</span>
            </p>
          </div>
        </div>
        {mayWrite && !editing && (
          <button className="btn-primary" onClick={startEdit}>
            <Pencil size={15} className="mr-1.5" /> Edit student
          </button>
        )}
        {mayWrite && !editing && (
          <button
            className="inline-flex items-center rounded-lg border border-red-200 px-3 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:hover:bg-red-500/10"
            onClick={() => setConfirmingDelete(true)}
            title="Permanently delete this student"
          >
            <Trash2 size={15} className="mr-1.5" /> Delete
          </button>
        )}
      </div>

      {confirmingDelete && (
        <div
          className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/40 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmingDelete(false);
          }}
        >
          <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <AlertTriangle size={18} className="text-red-500" /> Delete student?
            </h2>
            <p className="text-sm text-surface-600 dark:text-surface-300">
              This permanently removes <span className="font-medium">{student.name}</span>
              {student.email ? <> ({student.email})</> : null} and every record linked to them. This cannot be undone.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
                onClick={() => setConfirmingDelete(false)}
                disabled={deleting}
              >
                Cancel
              </button>
              <button
                className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                onClick={onDelete}
                disabled={deleting}
              >
                {deleting ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Trash2 size={16} className="mr-1.5" />}
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      {editing ? (
        <form onSubmit={onSave} className="space-y-6">
          {SECTIONS.map((section) => (
            <div key={section.title} className="card space-y-4">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{section.title}</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                {section.fields.map((f) => (
                  <div key={String(f.key)}>
                    <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
                      {f.label}
                    </label>
                    <FieldInput
                      def={f}
                      value={form[f.key as string] ?? ''}
                      programs={programs}
                      cohorts={cohorts}
                      onChange={(v) => setForm((p) => ({ ...p, [f.key as string]: v }))}
                    />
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
      ) : (
        <div className="space-y-6">
          {SECTIONS.map((section) => {
            const filled = section.fields.filter((f) => display(f, student) !== '');
            if (filled.length === 0) return null; // an all-empty section is noise
            return (
              <div key={section.title} className="card space-y-4">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{section.title}</h2>
                <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                  {filled.map((f) => (
                    <div key={String(f.key)}>
                      <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{f.label}</dt>
                      <dd className="mt-0.5 break-words text-sm text-surface-800 dark:text-surface-200">
                        {display(f, student)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}
          {SECTIONS.every((s) => s.fields.every((f) => display(f, student) === '')) && (
            <div className="card py-10 text-center text-sm text-surface-500">
              This student record has no details beyond a name and email.
              {mayWrite && ' Use “Edit student” to fill it in.'}
            </div>
          )}
        </div>
      )}
    </div>
  );

  function BackLink() {
    return (
      <button
        onClick={() => navigate('/dashboard/students')}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-500 hover:text-surface-800 dark:hover:text-surface-200"
      >
        <ArrowLeft size={15} /> Back to students
      </button>
    );
  }
}

function FieldInput({
  def, value, programs, cohorts, onChange,
}: {
  def: FieldDef;
  value: string;
  programs: Program[];
  cohorts: Cohort[];
  onChange: (v: string) => void;
}) {
  if (def.kind === 'bool') {
    return (
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
    );
  }
  if (def.kind === 'program') {
    return (
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">None</option>
        {programs.map((p) => (
          <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
        ))}
      </select>
    );
  }
  if (def.kind === 'cohort') {
    // A record may point at a cohort missing from the list (soft-deleted and
    // filtered, or reference data that failed to load). Keep it selectable so
    // saving an unrelated field can't silently clear the class.
    const known = cohorts.some((c) => String(c.id) === value);
    return (
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">None</option>
        {!known && value !== '' && <option value={value}>#{value} (unknown)</option>}
        {cohorts.map((c) => (
          <option key={c.id} value={c.id}>{c.name}{c.deleted_at ? ' (archived)' : ''}</option>
        ))}
      </select>
    );
  }
  return (
    <input
      className="field"
      type={def.kind === 'date' ? 'date' : def.kind === 'number' ? 'number' : def.kind === 'email' ? 'email' : 'text'}
      step={def.kind === 'number' ? 'any' : undefined}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
