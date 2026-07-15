import { useEffect, useState, FormEvent } from 'react';
import { Award, Briefcase, CheckCircle2, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  apiCreateInternship,
  apiDeleteInternship,
  apiEvaluateInternship,
  apiInternshipStats,
  apiListInternships,
  apiListStudents,
  apiListTeachers,
  apiSubmitInternshipReport,
  apiUpdateInternship,
  Internship,
  InternshipInput,
  InternshipStats,
  InternshipStatus,
  Student,
  Teacher,
} from '../api';

/**
 * Internships administration (/dashboard/internships) — track student
 * internships/stages: company, subject, supervising teacher, period, status,
 * report submission and final evaluation (grade /20 + validation).
 */

const STATUSES: InternshipStatus[] = ['planned', 'in-progress', 'completed', 'cancelled'];
const STATUS_CLS: Record<InternshipStatus, string> = {
  planned: 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300',
  'in-progress': 'bg-brand-100 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300',
  completed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  cancelled: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300',
};

export function InternshipsPage() {
  const [internships, setInternships] = useState<Internship[]>([]);
  const [stats, setStats] = useState<InternshipStats | null>(null);
  const [filter, setFilter] = useState<InternshipStatus | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Internship | null>(null);
  const [creating, setCreating] = useState(false);
  const [evaluating, setEvaluating] = useState<Internship | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const [list, s] = await Promise.all([apiListInternships(filter === 'all' ? undefined : filter), apiInternshipStats()]);
      setInternships(list);
      setStats(s);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    reload();
  }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  async function onDelete(i: Internship) {
    if (!window.confirm(`Delete the internship of ${i.studentName ?? i.studentId} at ${i.company}?`)) return;
    try {
      await apiDeleteInternship(i.id);
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function onSubmitReport(i: Internship) {
    try {
      await apiSubmitInternshipReport(i.id);
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Internships</h1>
          <p className="text-sm text-surface-500">Student internships — companies, supervisors, reports and evaluations.</p>
        </div>
        <button
          onClick={() => setCreating(true)}
          className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
        >
          <Plus size={16} /> New internship
        </button>
      </div>

      {stats && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[
            { label: 'Total', value: stats.total },
            { label: 'Planned', value: stats.byStatus.planned },
            { label: 'In progress', value: stats.byStatus.inProgress },
            { label: 'Completed', value: stats.byStatus.completed },
            { label: 'Validated', value: stats.validated },
          ].map((c) => (
            <div key={c.label} className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
              <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{c.label}</p>
              <p className="text-2xl font-bold">{c.value}</p>
            </div>
          ))}
        </div>
      )}

      <div className="flex gap-2">
        {(['all', ...STATUSES] as const).map((s) => (
          <button
            key={s}
            onClick={() => setFilter(s)}
            className={
              'rounded-full px-3 py-1 text-xs font-semibold transition ' +
              (filter === s
                ? 'bg-brand-600 text-white'
                : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300')
            }
          >
            {s === 'all' ? 'All' : s}
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {loading ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : internships.length === 0 ? (
          <div className="grid h-32 place-items-center text-sm text-surface-400">
            <span className="flex items-center gap-2"><Briefcase size={16} /> No internships yet</span>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-3">Student</th>
                <th className="px-4 py-3">Company / Subject</th>
                <th className="px-4 py-3">Supervisor</th>
                <th className="px-4 py-3">Period</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Report</th>
                <th className="px-4 py-3">Evaluation</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {internships.map((i) => (
                <tr key={i.id}>
                  <td className="px-4 py-3 font-medium">{i.studentName ?? i.studentId}</td>
                  <td className="px-4 py-3">
                    <p className="font-medium">{i.company}</p>
                    <p className="text-xs text-surface-500">{i.subject}</p>
                  </td>
                  <td className="px-4 py-3">{i.supervisorTeacherName ?? <span className="text-surface-400">—</span>}</td>
                  <td className="px-4 py-3 text-xs">{i.startDate} → {i.endDate}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLS[i.status]}`}>{i.status}</span>
                  </td>
                  <td className="px-4 py-3">
                    {i.reportSubmitted ? (
                      <span className="flex items-center gap-1 text-xs font-medium text-emerald-600"><CheckCircle2 size={13} /> Submitted</span>
                    ) : (
                      <button onClick={() => onSubmitReport(i)} className="text-xs font-medium text-brand-600 hover:underline">Mark submitted</button>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {i.evaluationGrade !== null ? (
                      <span className="text-xs font-semibold">
                        {i.evaluationGrade}/20 {i.validated && <span className="text-emerald-600">✓</span>}
                      </span>
                    ) : (
                      <button onClick={() => setEvaluating(i)} className="flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline">
                        <Award size={12} /> Evaluate
                      </button>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <button onClick={() => setEditing(i)} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"><Pencil size={14} /></button>
                      <button onClick={() => onDelete(i)} className="rounded-lg p-1.5 text-surface-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"><Trash2 size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {(creating || editing) && (
        <InternshipModal
          internship={editing}
          onClose={() => { setCreating(false); setEditing(null); }}
          onSaved={() => { setCreating(false); setEditing(null); reload(); }}
        />
      )}
      {evaluating && (
        <EvaluateModal
          internship={evaluating}
          onClose={() => setEvaluating(null)}
          onSaved={() => { setEvaluating(null); reload(); }}
        />
      )}
    </div>
  );
}

function InternshipModal({ internship, onClose, onSaved }: { internship: Internship | null; onClose: () => void; onSaved: () => void }) {
  const [students, setStudents] = useState<Student[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [form, setForm] = useState<InternshipInput>({
    studentId: internship?.studentId ?? '',
    supervisorTeacherId: internship?.supervisorTeacherId ?? undefined,
    company: internship?.company ?? '',
    subject: internship?.subject ?? '',
    description: internship?.description ?? undefined,
    startDate: internship?.startDate ?? '',
    endDate: internship?.endDate ?? '',
    compensation: internship?.compensation ?? undefined,
    status: internship?.status ?? 'planned',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiListStudents().then(setStudents).catch(() => undefined);
    apiListTeachers().then(setTeachers).catch(() => undefined);
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (internship) {
        const { studentId: _ignored, ...patch } = form;
        await apiUpdateInternship(internship.id, { ...patch, supervisorTeacherId: form.supervisorTeacherId ?? null });
      } else {
        await apiCreateInternship(form);
      }
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  const input = 'mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800';

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onClose}>
      <form onSubmit={onSubmit} onClick={(e) => e.stopPropagation()} className="flex max-h-[90vh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{internship ? 'Edit internship' : 'New internship'}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"><X size={18} /></button>
        </div>

        {!internship && (
          <label className="text-sm font-medium">
            Student
            <select value={form.studentId} onChange={(e) => setForm({ ...form, studentId: e.target.value })} required className={input}>
              <option value="">Select a student…</option>
              {students.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        )}

        <label className="text-sm font-medium">
          Supervising teacher (optional)
          <select
            value={form.supervisorTeacherId ?? ''}
            onChange={(e) => setForm({ ...form, supervisorTeacherId: e.target.value || undefined })}
            className={input}
          >
            <option value="">None</option>
            {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm font-medium">
            Company
            <input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} required className={input} />
          </label>
          <label className="text-sm font-medium">
            Subject
            <input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} required className={input} />
          </label>
        </div>

        <label className="text-sm font-medium">
          Description
          <textarea value={form.description ?? ''} onChange={(e) => setForm({ ...form, description: e.target.value || undefined })} rows={2} className={input} />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm font-medium">
            Start date
            <input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} required className={input} />
          </label>
          <label className="text-sm font-medium">
            End date
            <input type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} required className={input} />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm font-medium">
            Compensation (optional)
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.compensation ?? ''}
              onChange={(e) => setForm({ ...form, compensation: e.target.value === '' ? undefined : Number(e.target.value) })}
              className={input}
            />
          </label>
          <label className="text-sm font-medium">
            Status
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as InternshipStatus })} className={input}>
              {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">Cancel</button>
          <button type="submit" disabled={saving} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            {saving && <Loader2 size={14} className="animate-spin" />} Save
          </button>
        </div>
      </form>
    </div>
  );
}

function EvaluateModal({ internship, onClose, onSaved }: { internship: Internship; onClose: () => void; onSaved: () => void }) {
  const [grade, setGrade] = useState('');
  const [validated, setValidated] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiEvaluateInternship(internship.id, Number(grade), validated);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onClose}>
      <form onSubmit={onSubmit} onClick={(e) => e.stopPropagation()} className="flex w-full max-w-sm flex-col gap-3 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-bold">Evaluate internship</h2>
        <p className="text-sm text-surface-500">{internship.studentName ?? internship.studentId} — {internship.company}</p>
        <label className="text-sm font-medium">
          Grade (/20)
          <input
            type="number"
            min={0}
            max={20}
            step="0.25"
            value={grade}
            onChange={(e) => setGrade(e.target.value)}
            required
            className="mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800"
          />
        </label>
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={validated} onChange={(e) => setValidated(e.target.checked)} className="rounded" />
          Internship validated
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">Cancel</button>
          <button type="submit" disabled={saving} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            {saving && <Loader2 size={14} className="animate-spin" />} Save evaluation
          </button>
        </div>
      </form>
    </div>
  );
}
