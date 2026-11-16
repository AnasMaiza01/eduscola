import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, Briefcase, Search } from 'lucide-react';
import {
  apiInternshipOverview,
  apiJuryInternships,
  apiListInternships,
  apiRequestSupervision,
  apiUnassignedInternships,
  Internship,
  InternshipOverview,
  UnassignedInternship,
} from '../../api';
import { useToast } from '../../toast';
import { Badge } from '../ui/Badge';
import { EmptyState, LoadingState } from '../ui/States';
import { Pager, usePaged } from '../ui/Pager';
import { useI18n } from '../../i18n';
import { InternshipDetail } from './InternshipDetail';
import { STATUS_TONE, TERMINAL, explainInternshipError, statusText } from './labels';
import { studentLabel } from './Modals';

/**
 * A teacher's supervision desk: the students they are assigned to, how each
 * internship is going, and what is waiting for them (logbook entries to review,
 * evaluations to give). The detail sheet carries the logbook review, the
 * supervision notes and the evaluation; the server only ever returns — and only
 * ever lets them act on — the stages they are assigned to.
 */

type View = 'active' | 'toDo' | 'all';

export function SupervisorHome() {
  const { t, formatDate } = useI18n();
  const [rows, setRows] = useState<Internship[] | null>(null);
  const [overviews, setOverviews] = useState<Record<string, InternshipOverview>>({});
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [view, setView] = useState<View>('active');
  const [open, setOpen] = useState<string | null>(null);
  const [openJury, setOpenJury] = useState<string | null>(null);
  const [juries, setJuries] = useState<Internship[]>([]);
  const [unassigned, setUnassigned] = useState<UnassignedInternship[]>([]);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const list = await apiListInternships();
      setRows(list);
      const live = list.filter((r) => !TERMINAL.includes(r.status)).slice(0, 40);
      const entries = await Promise.all(live.map((r) => apiInternshipOverview(r.id).then((o) => [r.id, o] as const).catch(() => null)));
      setOverviews(Object.fromEntries(entries.filter(Boolean) as Array<readonly [string, InternshipOverview]>));
      // PFE workflow: dossiers whose jury I sit on, and students still looking for a supervisor.
      setJuries((await apiJuryInternships().catch(() => [])).filter((j) => !list.some((r) => r.id === j.id)));
      setUnassigned(await apiUnassignedInternships().catch(() => []));
      setError(null);
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
    }
  }, [t]);
  useEffect(() => { void load(); }, [load]);

  /** Entries the student has submitted and nobody has looked at yet. */
  const toReview = (id: string) => {
    const lb = overviews[id]?.logbook;
    return lb ? lb.pending - lb.needsRevision : 0;
  };
  const toEvaluate = (r: Internship) => r.status === 'completed' && r.evaluationGrade === null;

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (rows ?? [])
      .filter((r) => {
        if (view === 'active' && TERMINAL.includes(r.status)) return false;
        if (view === 'toDo' && !(toReview(r.id) > 0 || toEvaluate(r))) return false;
        return !needle || `${r.studentName ?? ''} ${r.company} ${r.subject}`.toLowerCase().includes(needle);
      })
      .sort((a, b) => b.startDate.localeCompare(a.startDate));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, overviews, q, view]);
  const paged = usePaged(filtered, 15);

  if (rows === null) return error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <LoadingState />;

  const waitingReviews = rows.reduce((n, r) => n + (toReview(r.id) > 0 ? 1 : 0), 0);
  const waitingEvals = rows.filter(toEvaluate).length;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Internship supervision')}</h1>
        <p className="text-sm text-surface-500">{t('The students you supervise, how their internships are going, and what is waiting for you.')}</p>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Stat label={t('Students supervised')} value={rows.length} />
        <Stat label={t('Logbooks to review')} value={waitingReviews} tone={waitingReviews > 0 ? 'warning' : undefined} />
        <Stat label={t('Evaluations to give')} value={waitingEvals} tone={waitingEvals > 0 ? 'warning' : undefined} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[14rem] flex-1">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search a student or company…')} aria-label={t('Search')} className="w-full rounded-lg border border-surface-200 bg-white py-1.5 pl-9 pr-2 text-sm dark:border-surface-700 dark:bg-surface-800" />
        </div>
        <div role="tablist" aria-label={t('Views')} className="flex gap-2">
          {([['active', t('Current')], ['toDo', t('Waiting for me')], ['all', t('All')]] as const).map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={view === key} onClick={() => setView(key)} className={'rounded-full px-3 py-1 text-xs font-semibold transition ' + (view === key ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300')}>{label}</button>
          ))}
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {filtered.length === 0 ? (
          <EmptyState icon={<Briefcase size={26} />} title={rows.length === 0 ? t('No student is assigned to you yet') : t('Nothing matches')} description={rows.length === 0 ? t('The internship office assigns supervisors. You will see your students here.') : undefined} />
        ) : (
          <>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="px-4 py-3">{t('Student')}</th>
                  <th className="px-4 py-3">{t('Company / Subject')}</th>
                  <th className="px-4 py-3">{t('Period')}</th>
                  <th className="px-4 py-3">{t('Status')}</th>
                  <th className="px-4 py-3">{t('Waiting')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {paged.rows.map((r) => {
                  const review = toReview(r.id);
                  return (
                    <tr key={r.id} className="cursor-pointer hover:bg-surface-50 dark:hover:bg-surface-800/40" onClick={() => setOpen(r.id)}>
                      <td className="px-4 py-3 font-medium"><button type="button" className="text-left hover:underline" onClick={(e) => { e.stopPropagation(); setOpen(r.id); }}>{studentLabel(r)}</button></td>
                      <td className="px-4 py-3"><p className="font-medium">{r.company}</p><p className="text-xs text-surface-500">{r.subject}</p></td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs">{formatDate(r.startDate)} → {formatDate(r.endDate)}</td>
                      <td className="px-4 py-3"><Badge tone={STATUS_TONE[r.status]}>{statusText(t, r.status)}</Badge></td>
                      <td className="px-4 py-3">
                        <span className="flex flex-wrap gap-1">
                          {review > 0 && <Badge tone="warning"><BookOpen size={11} /> {t('{count} to review', { count: review })}</Badge>}
                          {toEvaluate(r) && <Badge tone="warning">{t('To evaluate')}</Badge>}
                          {review === 0 && !toEvaluate(r) && <span className="text-surface-400">—</span>}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager paged={paged} />
          </>
        )}
      </div>

      {juries.length > 0 && (
        <section aria-label={t('Juries')} className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
          <h2 className="mb-2 text-sm font-semibold">{t('Juries')}</h2>
          <ul className="divide-y divide-surface-100 text-sm dark:divide-surface-800">
            {juries.map((j) => (
              <li key={j.id} className="flex items-center gap-3 py-2">
                <span className="flex-1"><span className="font-medium">{studentLabel(j)}</span> · {j.subject}</span>
                <button type="button" className="text-xs font-semibold text-brand-600 hover:underline" onClick={() => setOpenJury(j.id)}>{t('Open the PV')}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {unassigned.length > 0 && (
        <section aria-label={t('Students looking for a supervisor')} className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
          <h2 className="mb-2 text-sm font-semibold">{t('Students looking for a supervisor')}</h2>
          <ul className="divide-y divide-surface-100 text-sm dark:divide-surface-800">
            {unassigned.map((u) => (
              <li key={u.internshipId} className="flex flex-wrap items-center gap-3 py-2">
                <span className="flex-1">
                  <span className="font-medium">{u.studentName ?? '—'}</span>{u.speciality ? <span className="text-surface-500"> · {u.speciality}</span> : null}
                  <span className="block text-xs text-surface-500">{u.company} — {u.subject} · {formatDate(u.startDate)} → {formatDate(u.endDate)}</span>
                </span>
                {u.requestedByMe
                  ? <Badge tone="warning">{t('Requested — awaiting validation')}</Badge>
                  : (
                    <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => {
                      apiRequestSupervision(u.internshipId)
                        .then(() => { toast(t('Request sent to the administration'), 'success'); void load(); })
                        .catch((e) => toast(explainInternshipError(t, (e as Error).message), 'error'));
                    }}>{t('Supervise this student')}</button>
                  )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {open && <InternshipDetail internshipId={open} viewer="supervisor" onClose={() => setOpen(null)} onChanged={() => void load()} />}
      {openJury && <InternshipDetail internshipId={openJury} viewer="jury" onClose={() => setOpenJury(null)} onChanged={() => void load()} />}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'warning' }) {
  return (
    <div className={'rounded-xl border p-4 ' + (tone === 'warning' ? 'border-amber-200 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10' : 'border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900')}>
      <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{label}</p>
      <p className="text-2xl font-bold tabular-nums">{value}</p>
    </div>
  );
}
