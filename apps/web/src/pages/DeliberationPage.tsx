import { useEffect, useState } from 'react';
import { ArrowRight, Gavel, Loader2, Printer, RotateCcw, Save, ShieldCheck } from 'lucide-react';
import {
  apiComputeDeliberation,
  apiOpenDocumentPdf,
  apiListClasses,
  apiListDeliberations,
  apiModuleDebts,
  apiSaveDeliberation,
  apiSetPvStatus,
  ClassItem,
  Deliberation,
  DeliberationData,
  DeliberationPdfKind,
  ModuleDebt,
  PV_STATUSES,
  PvStatus,
} from '../api';
import { EmptyState } from '../components/ui/States';

const STATUS_LABEL: Record<PvStatus, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  reviewed: 'Reviewed',
  validated: 'Validated',
  published: 'Published',
};
const STATUS_CLS: Record<PvStatus, string> = {
  draft: 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300',
  submitted: 'bg-blue-100 text-blue-700 dark:bg-blue-500/10 dark:text-blue-300',
  reviewed: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  validated: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  published: 'bg-violet-100 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300',
};

/**
 * Jury deliberation (/dashboard/deliberation, Admin-only) — pick a class,
 * compute per-student results (category averages × the program grade formula,
 * rattrapage replacing the exam component when better), then save the PV
 * snapshot and validate it. The Module debts tab lists students with a
 * per-module average below 10.
 */

const DECISION_CLS: Record<string, string> = {
  admis: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  rattrapage: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  ajourne: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300',
};
const DECISION_LABEL: Record<string, string> = { admis: 'Admis(e)', rattrapage: 'Rattrapage', ajourne: 'Ajourné(e)' };

export function DeliberationPage() {
  const [tab, setTab] = useState<'deliberation' | 'debts'>('deliberation');
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Deliberation</h1>
        <p className="text-sm text-surface-500">Jury results per class — averages, decisions, mentions and PV validation.</p>
      </div>
      <div className="flex gap-2">
        {(['deliberation', 'debts'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={
              'rounded-full px-4 py-1.5 text-sm font-semibold transition ' +
              (tab === t ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300')
            }
          >
            {t === 'deliberation' ? 'Jury deliberation' : 'Module debts'}
          </button>
        ))}
      </div>
      {tab === 'deliberation' ? <JuryTab /> : <DebtsTab />}
    </div>
  );
}

function JuryTab() {
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [selected, setSelected] = useState('');
  const [data, setData] = useState<DeliberationData | null>(null);
  const [saved, setSaved] = useState<Deliberation[]>([]);
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState<DeliberationPdfKind | 'class-grade-sheet' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiListClasses().then(setClasses).catch(() => undefined);
  }, []);

  /**
   * Open a jury printable. Errors are surfaced in the page's error line rather
   * than thrown away: the émargement legitimately refuses when the exam has no
   * seating plan yet, and "nothing happened" would leave the user stuck.
   */
  async function printDoc(kind: DeliberationPdfKind | 'class-grade-sheet') {
    if (!selected) return;
    setPrinting(kind);
    setError(null);
    try {
      await apiOpenDocumentPdf(kind, { classId: selected });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPrinting(null);
    }
  }

  async function loadSaved(classId: string) {
    try {
      setSaved(await apiListDeliberations(classId));
    } catch {
      setSaved([]);
    }
  }

  async function compute() {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      setData(await apiComputeDeliberation(selected));
      await loadSaved(selected);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      await apiSaveDeliberation(selected);
      await loadSaved(selected);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function transition(d: Deliberation, next: PvStatus) {
    if (next === 'published' && !window.confirm('Publish this PV? Published results are the official, final record.')) return;
    if (next === 'draft' && !window.confirm('Reset this PV to draft? Use this to correct a mistake before re-submitting it.')) return;
    try {
      await apiSetPvStatus(d.id, next);
      await loadSaved(selected);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={selected}
          onChange={(e) => { setSelected(e.target.value); setData(null); if (e.target.value) loadSaved(e.target.value); }}
          className="rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800"
        >
          <option value="">Select a class…</option>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}{c.course_name ? ` · ${c.course_name}` : ''}</option>)}
        </select>
        <button onClick={compute} disabled={!selected || busy} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Gavel size={14} />} Compute
        </button>
        {data && (
          <button onClick={save} disabled={busy} className="flex items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-4 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-100 disabled:opacity-50 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300">
            <Save size={14} /> Save PV snapshot
          </button>
        )}
      </div>

      {/* Printables — the physical jury documents. Shown as soon as a class is
          picked (they render server-side from a fresh computation, so they do
          not depend on Compute having been pressed), but only for a class:
          every one of them is class-scoped. */}
      {selected && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-surface-200 bg-surface-50 p-3 dark:border-surface-800 dark:bg-surface-900/50">
          <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-surface-400">Documents à imprimer</span>
          {([
            { kind: 'class-grade-sheet', label: 'Print Grade Sheet' },
            { kind: 'deliberation-pv', label: 'Print PV' },
            { kind: 'deliberation-emargement', label: 'Print Émargement' },
            { kind: 'deliberation-laureat', label: 'Print Lauréat' },
            { kind: 'deliberation-rattrapage', label: 'Print Rattrapage' },
          ] as const).map((b) => (
            <button
              key={b.kind}
              onClick={() => printDoc(b.kind)}
              disabled={printing !== null}
              className="flex items-center gap-1.5 rounded-lg border border-surface-200 bg-white px-3 py-1.5 text-sm font-medium text-surface-700 hover:bg-surface-100 disabled:opacity-50 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-200 dark:hover:bg-surface-700"
            >
              {printing === b.kind ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />} {b.label}
            </button>
          ))}
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[
              { label: 'Students', value: data.summary.total },
              { label: 'Admis', value: data.summary.admis },
              { label: 'Rattrapage', value: data.summary.rattrapage },
              { label: 'Ajournés', value: data.summary.ajourne },
              { label: 'Class average', value: data.summary.classAverage !== null ? `${data.summary.classAverage}/20` : '—' },
            ].map((c) => (
              <div key={c.label} className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
                <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{c.label}</p>
                <p className="text-2xl font-bold">{c.value}</p>
              </div>
            ))}
          </div>

          {/* An empty jury run used to render an 8-column header with nothing
              under it, which reads as a broken page rather than "this class has
              no gradeable students yet". */}
          {data.results.length === 0 ? (
            <div className="card p-0">
              <EmptyState
                icon={<Gavel size={26} />}
                title="No results for this class"
                description="No student in this class has enough grades recorded for the jury to compute an average."
              />
            </div>
          ) : (
          <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="px-4 py-3">Student</th>
                  <th className="px-4 py-3">Formula</th>
                  <th className="px-4 py-3">CC</th>
                  <th className="px-4 py-3">Exam</th>
                  <th className="px-4 py-3">Rattrapage</th>
                  <th className="px-4 py-3">Final</th>
                  <th className="px-4 py-3">Decision</th>
                  <th className="px-4 py-3">Mention</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {data.results.map((r) => (
                  <tr key={r.studentId}>
                    <td className="px-4 py-3 font-medium">{r.studentName ?? r.studentId}</td>
                    <td className="px-4 py-3 text-xs text-surface-400">{r.gradeFormula}</td>
                    <td className="px-4 py-3">{r.ccAverage ?? '—'}</td>
                    <td className="px-4 py-3">{r.examAverage ?? '—'}</td>
                    <td className="px-4 py-3">{r.rattrapageAverage ?? '—'}</td>
                    <td className="px-4 py-3 font-bold">{r.finalAverage !== null ? `${r.finalAverage}/20` : '—'}</td>
                    <td className="px-4 py-3">
                      {r.decision ? (
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${DECISION_CLS[r.decision]}`}>{DECISION_LABEL[r.decision]}</span>
                      ) : (
                        <span className="text-xs text-surface-400">no grades</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">{r.mention ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </>
      )}

      {saved.length > 0 && (
        <div className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
          <p className="mb-2 text-sm font-semibold">Saved PVs for this class</p>
          <ul className="divide-y divide-surface-100 text-sm dark:divide-surface-800">
            {saved.map((d) => {
              const status = d.status ?? (d.pvValidated ? 'validated' : 'draft');
              const idx = PV_STATUSES.indexOf(status);
              const next = idx >= 0 && idx < PV_STATUSES.length - 1 ? PV_STATUSES[idx + 1] : null;
              return (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    PV #{d.id} — {new Date(d.createdAt).toLocaleString()} · class average{' '}
                    {d.data.summary.classAverage !== null ? `${d.data.summary.classAverage}/20` : '—'}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLS[status]}`}>
                      {status === 'published' && <ShieldCheck size={12} className="mr-1 inline" />}
                      {STATUS_LABEL[status]}
                    </span>
                    {status !== 'draft' && (
                      <button
                        onClick={() => transition(d, 'draft')}
                        title="Reset to draft"
                        className="grid h-7 w-7 place-items-center rounded-lg text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"
                      >
                        <RotateCcw size={13} />
                      </button>
                    )}
                    {next && (
                      <button
                        onClick={() => transition(d, next)}
                        className="flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-700"
                      >
                        {STATUS_LABEL[next]} <ArrowRight size={12} />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

function DebtsTab() {
  const [debts, setDebts] = useState<ModuleDebt[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiModuleDebts().then(setDebts).catch((e) => { setError((e as Error).message); setDebts([]); });
  }, []);
  return (
    <div className="flex flex-col gap-3">
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {debts === null ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : debts.length === 0 ? (
          <div className="grid h-32 place-items-center text-sm text-surface-400">No module debts — every computed module average is ≥ 10.</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-3">Student</th>
                <th className="px-4 py-3">Module</th>
                <th className="px-4 py-3">Average</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {debts.map((d, i) => (
                <tr key={i}>
                  <td className="px-4 py-3 font-medium">{d.studentName ?? d.studentId}</td>
                  <td className="px-4 py-3">{d.moduleName ?? d.moduleId}</td>
                  <td className="px-4 py-3 font-bold text-red-600">{d.average}/20</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
