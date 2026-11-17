import { useCallback, useEffect, useMemo, useState } from 'react';
import { Briefcase, Gavel, Search } from 'lucide-react';
import {
  apiInternshipOverview,
  apiJuryInternships,
  apiListInternships,
  apiListSupervisionRequests,
  apiRequestSupervision,
  apiSupervisionCapacity,
  apiUnassignedInternships,
  Internship,
  InternshipOverview,
  SupervisionRequest,
  TeacherCapacity,
  UnassignedInternship,
} from '../../api';
import { useToast } from '../../toast';
import { EmptyState, LoadingState } from '../ui/States';
import { Pager, usePaged } from '../ui/Pager';
import type { BadgeTone } from '../ui/Badge';
import { useI18n } from '../../i18n';
import { InternshipDetail } from './InternshipDetail';
import { STATUS_TONE, TERMINAL, explainInternshipError, statusText } from './labels';
import { studentLabel } from './Modals';
import { JuryPvView } from './JuryPv';
import { btn, Card, Initials, Meter, PageHeading, Pill, type PillTone, StagesFrame } from './stages-ui';

/**
 * A teacher's supervision space (design "Enseignant · Mes encadrements"): their
 * quota, what is waiting for them, the students they supervise, the juries they
 * sit on, and the students still without a supervisor. The server only ever
 * returns — and only ever lets them act on — the files they are related to.
 */

type View = 'active' | 'toDo' | 'all';
const PILL_OF: Record<BadgeTone, PillTone> = { success: 'success', warning: 'warning', danger: 'danger', info: 'accent', neutral: 'neutral', accent: 'accent' };

export function SupervisorHome() {
  const { t, formatDate } = useI18n();
  const [rows, setRows] = useState<Internship[] | null>(null);
  const [overviews, setOverviews] = useState<Record<string, InternshipOverview>>({});
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [view, setView] = useState<View>('active');
  const [open, setOpen] = useState<string | null>(null);
  const [openJury, setOpenJury] = useState<string | null>(null);
  const [juryFile, setJuryFile] = useState<string | null>(null);
  const [juries, setJuries] = useState<Internship[]>([]);
  const [unassigned, setUnassigned] = useState<UnassignedInternship[]>([]);
  const [capacity, setCapacity] = useState<TeacherCapacity | null>(null);
  const [myRequests, setMyRequests] = useState<SupervisionRequest[]>([]);
  const [proposing, setProposing] = useState<string | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const list = await apiListInternships();
      setRows(list);
      const live = list.filter((r) => !TERMINAL.includes(r.status)).slice(0, 40);
      const entries = await Promise.all(live.map((r) => apiInternshipOverview(r.id).then((o) => [r.id, o] as const).catch(() => null)));
      setOverviews(Object.fromEntries(entries.filter(Boolean) as Array<readonly [string, InternshipOverview]>));
      // PFE workflow: dossiers whose jury I sit on, students still looking for a supervisor, my own quota.
      setJuries((await apiJuryInternships().catch(() => [])).filter((j) => !list.some((r) => r.id === j.id)));
      setUnassigned(await apiUnassignedInternships().catch(() => []));
      setCapacity((await apiSupervisionCapacity().catch(() => []))[0] ?? null);
      setMyRequests(await apiListSupervisionRequests({ status: 'pending' }).catch(() => []));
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

  if (openJury) {
    return (
      <>
        <JuryPvView internshipId={openJury} onBack={() => { setOpenJury(null); void load(); }} onOpenFile={() => setJuryFile(openJury)} />
        {juryFile && <InternshipDetail internshipId={juryFile} viewer="jury" onClose={() => setJuryFile(null)} onChanged={() => undefined} />}
      </>
    );
  }
  if (rows === null) return <StagesFrame>{error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <LoadingState />}</StagesFrame>;

  const waiting = rows.filter((r) => toReview(r.id) > 0 || toEvaluate(r));
  const pendingMine = myRequests.filter((r) => r.status === 'pending').length;

  const propose = async (u: UnassignedInternship) => {
    setProposing(u.internshipId);
    try {
      await apiRequestSupervision(u.internshipId);
      toast(t('Request sent to the administration'), 'success');
      await load();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setProposing(null);
    }
  };

  return (
    <StagesFrame>
      <PageHeading eyebrow={t('Teacher space')} title={t('My supervisions')}
        lede={t('Follow your students, answer what is waiting for you and offer new supervisions within your quota.')} />

      {capacity && capacity.quota !== undefined && (
        <Card>
          <div className="flex flex-wrap items-center gap-6">
            <div className="flex flex-[1_1_260px] flex-col gap-1.5">
              <span className="text-[14.5px] text-surface-600 dark:text-surface-400">{t('My supervision quota')}</span>
              <span className="text-[34px] font-bold tracking-[-1px] tabular-nums">{capacity.active ?? 0} <span className="text-lg font-medium text-surface-600 dark:text-surface-400">{t('of {n} places', { n: capacity.quota })}</span></span>
              <Meter value={capacity.active ?? 0} max={capacity.quota} label={t('My supervision quota')} tone="accent" thick />
              <span className="text-[13.5px] text-surface-600 dark:text-surface-400">
                {t('{n} supervisions validated · {m} awaiting the administration', { n: capacity.active ?? 0, m: pendingMine })} · {capacity.overridden ? t('quota set for you by the administration') : t('the school’s default quota')}
              </span>
            </div>
            <div className={`flex flex-col gap-1 rounded-[14px] px-5 py-4 ${capacity.remaining > 0 ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300'}`}>
              <span className="text-[30px] font-bold tabular-nums">{capacity.remaining}</span>
              <span className="text-sm font-semibold">{t('places left')}</span>
            </div>
          </div>
        </Card>
      )}

      <Card title={t('Waiting for you')} description={t('Your students need your review to move forward.')}
        aside={waiting.length > 0 ? <Pill tone="warning">{t('{n} waiting', { n: waiting.length })}</Pill> : undefined} className="gap-1.5">
        {waiting.length === 0 ? <p className="py-2 text-sm text-surface-600 dark:text-surface-400">{t('Nothing is waiting for you.')}</p> : (
          <div>
            {waiting.slice(0, 8).map((r, n) => (
              <div key={r.id} className={`flex flex-wrap items-center gap-3 py-3.5 ${n ? 'border-t border-surface-200 dark:border-surface-800' : ''}`}>
                <Initials name={r.studentName} />
                <div className="flex min-w-[12rem] flex-1 flex-col gap-0.5">
                  <span className="text-[14.5px] font-semibold">{studentLabel(r)} · {toEvaluate(r) ? t('Evaluation to give') : t('{count} to review', { count: toReview(r.id) })}</span>
                  <span className="text-[13.5px] text-surface-600 dark:text-surface-400">{r.company} · {r.subject}</span>
                </div>
                <button type="button" className={btn('primary', true)} onClick={() => setOpen(r.id)}>{t('Open')}</button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title={t('My students')} aside={
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative">
            <span className="sr-only">{t('Search')}</span>
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search a student or company…')} className="h-10 w-56 rounded-xl border border-surface-200 bg-surface-50 pl-9 pr-3 text-sm outline-none focus:border-brand-500 dark:border-surface-700 dark:bg-surface-800" />
          </label>
          <div role="tablist" aria-label={t('Views')} className="flex rounded-xl border border-surface-200 p-1 dark:border-surface-700">
            {([['active', t('Current')], ['toDo', t('Waiting for me')], ['all', t('All')]] as const).map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={view === key} onClick={() => setView(key)}
                className={`h-8 rounded-lg px-3 text-[13px] font-semibold ${view === key ? 'bg-surface-900 text-white dark:bg-surface-50 dark:text-surface-900' : 'text-surface-600 dark:text-surface-300'}`}>{label}</button>
            ))}
          </div>
        </div>
      }>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        {filtered.length === 0 ? (
          <EmptyState icon={<Briefcase size={26} />} title={rows.length === 0 ? t('No student is assigned to you yet') : t('Nothing matches')} description={rows.length === 0 ? t('The internship office assigns supervisors. You will see your students here.') : undefined} />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[14px]">
                <thead>
                  <tr className="text-[13px] text-surface-600 dark:text-surface-400">
                    <th className="py-2 pr-3 font-medium">{t('Student')}</th>
                    <th className="py-2 pr-3 font-medium">{t('Type')}</th>
                    <th className="py-2 pr-3 font-medium">{t('Company')}</th>
                    <th className="py-2 pr-3 font-medium">{t('Period')}</th>
                    <th className="py-2 pr-3 font-medium">{t('Status')}</th>
                    <th className="py-2 font-medium">{t('Waiting')}</th>
                  </tr>
                </thead>
                <tbody>
                  {paged.rows.map((r) => {
                    const review = toReview(r.id);
                    return (
                      <tr key={r.id} className="cursor-pointer border-t border-surface-200 transition hover:bg-surface-50 dark:border-surface-800 dark:hover:bg-surface-800/40" onClick={() => setOpen(r.id)}>
                        <td className="py-3 pr-3">
                          <span className="flex items-center gap-2.5">
                            <Initials name={r.studentName} size={32} />
                            <span className="flex flex-col">
                              <button type="button" className="text-left font-semibold hover:underline" onClick={(e) => { e.stopPropagation(); setOpen(r.id); }}>{studentLabel(r)}</button>
                              {r.speciality && <span className="text-[12.5px] text-surface-600 dark:text-surface-400">{r.speciality}</span>}
                            </span>
                          </span>
                        </td>
                        <td className="py-3 pr-3">{r.typeLabel ? <Pill tone="accent" icon={false}>{r.typeLabel}</Pill> : '—'}</td>
                        <td className="py-3 pr-3"><span className="font-medium">{r.company}</span><span className="block max-w-[16rem] truncate text-[12.5px] text-surface-600 dark:text-surface-400">{r.subject}</span></td>
                        <td className="whitespace-nowrap py-3 pr-3 text-[13px]">{formatDate(r.startDate)} → {formatDate(r.endDate)}</td>
                        <td className="py-3 pr-3"><Pill tone={PILL_OF[STATUS_TONE[r.status]]} icon={false}>{statusText(t, r.status)}</Pill></td>
                        <td className="py-3">
                          <span className="flex flex-wrap gap-1">
                            {review > 0 && <Pill tone="warning">{t('{count} to review', { count: review })}</Pill>}
                            {toEvaluate(r) && <Pill tone="warning">{t('To evaluate')}</Pill>}
                            {review === 0 && !toEvaluate(r) && <span className="text-surface-400">—</span>}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pager paged={paged} />
          </>
        )}
      </Card>

      {juries.length > 0 && (
        <Card title={t('My juries')} description={t('Defenses where you sit on the jury.')} className="gap-1.5">
          <div>
            {juries.map((j, n) => (
              <div key={j.id} className={`flex flex-wrap items-center gap-3 py-3.5 ${n ? 'border-t border-surface-200 dark:border-surface-800' : ''}`}>
                <span className="flex h-10 w-10 flex-none items-center justify-center rounded-[10px] bg-surface-50 text-surface-600 dark:bg-surface-800 dark:text-surface-300"><Gavel size={18} aria-hidden /></span>
                <div className="flex min-w-[12rem] flex-1 flex-col gap-0.5">
                  <span className="text-[14.5px] font-semibold">{studentLabel(j)}</span>
                  <span className="text-[13.5px] text-surface-600 dark:text-surface-400">{j.subject}{j.defenseDate ? ` · ${formatDate(j.defenseDate.slice(0, 10))}` : ''}</span>
                </div>
                <button type="button" className={btn('primary', true)} onClick={() => setOpenJury(j.id)}>{t('Open the PV')}</button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {unassigned.length > 0 && (
        <Card title={t('Students without a supervisor')} description={t('Your proposal goes to the administration for validation.')} className="gap-1.5">
          <div>
            {unassigned.map((u, n) => (
              <div key={u.internshipId} className={`flex flex-wrap items-center gap-3 py-3.5 ${n ? 'border-t border-surface-200 dark:border-surface-800' : ''}`}>
                <Initials name={u.studentName} />
                <div className="flex min-w-[12rem] flex-1 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2 text-[14.5px] font-semibold">{u.studentName ?? '—'}{u.typeLabel && <Pill tone="accent" icon={false}>{u.typeLabel}</Pill>}</span>
                  <span className="text-[13.5px] text-surface-600 dark:text-surface-400">{[u.speciality, u.company, u.subject].filter(Boolean).join(' · ')}</span>
                </div>
                {u.requestedByMe
                  ? <Pill tone="warning">{t('Requested — awaiting validation')}</Pill>
                  : <button type="button" className={btn('secondary', true)} disabled={proposing === u.internshipId || (capacity?.remaining ?? 1) <= 0} onClick={() => void propose(u)}>{t('Offer to supervise')}</button>}
              </div>
            ))}
          </div>
        </Card>
      )}

      {open && <InternshipDetail internshipId={open} viewer="supervisor" onClose={() => setOpen(null)} onChanged={() => void load()} />}
    </StagesFrame>
  );
}
