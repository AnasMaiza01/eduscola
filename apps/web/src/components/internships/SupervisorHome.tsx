import { useNavigate } from 'react-router-dom';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Briefcase, Inbox, Search, Send, UserPlus } from 'lucide-react';
import {
  apiInternshipOverview,
  apiListInternships,
  apiMySupervisionRequests,
  apiRequestSupervision,
  apiSupervisionCapacity,
  apiUnassignedInternships,
  apiWithdrawSupervision,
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
import { STATUS_TONE, TERMINAL, explainInternshipError, statusText } from './labels';
import { studentLabel } from './Modals';
import { INITIATOR, REQ_STATUS } from './PfePanel';
import { spacePath, SpaceMenu, type SpaceScreenProps } from './spaces';
import { btn, Card, Initials, Meter, PageHeading, Pill, type PillTone, StagesFrame } from './stages-ui';

/**
 * The academic supervisor's space (design "Enseignant · Mes encadrements"), with
 * its own screens: overview (quota + what is waiting), my students, the
 * supervision requests (read-only: the proposals naming the teacher and the ones
 * they filed — only the administration assigns a supervisor) and the students
 * still without a supervisor. Juries are a separate space. The server
 * only ever returns — and only ever lets them act on — the files they supervise.
 */

type View = 'active' | 'toDo' | 'all';
const PILL_OF: Record<BadgeTone, PillTone> = { success: 'success', warning: 'warning', danger: 'danger', info: 'accent', neutral: 'neutral', accent: 'accent' };
const REQ_TONE: Record<SupervisionRequest['status'], PillTone> = { pending: 'warning', validated: 'success', rejected: 'danger', withdrawn: 'neutral', replaced: 'neutral' };
/** Pending first, then the most recent. */
const byPendingThenRecent = (a: SupervisionRequest, b: SupervisionRequest) =>
  Number(b.status === 'pending') - Number(a.status === 'pending') || b.createdAt.localeCompare(a.createdAt);

export function SupervisorHome({ section, menu }: SpaceScreenProps) {
  const { t, formatDate } = useI18n();
  const [rows, setRows] = useState<Internship[] | null>(null);
  const [overviews, setOverviews] = useState<Record<string, InternshipOverview>>({});
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [view, setView] = useState<View>('active');
  // The file opens as a page of its own; Back returns here.
  const navigate = useNavigate();
  const setOpen = (id: string) => navigate(spacePath('supervision', section, id));
  const [unassigned, setUnassigned] = useState<UnassignedInternship[]>([]);
  const [capacity, setCapacity] = useState<TeacherCapacity | null>(null);
  const [myRequests, setMyRequests] = useState<SupervisionRequest[]>([]);
  const [proposing, setProposing] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState<string | null>(null);
  const toast = useToast();
  const offersUnassigned = menu.some((e) => e.id === 'unassigned');

  const load = useCallback(async () => {
    try {
      const list = await apiListInternships();
      setRows(list);
      const live = list.filter((r) => !TERMINAL.includes(r.status)).slice(0, 40);
      const entries = await Promise.all(live.map((r) => apiInternshipOverview(r.id).then((o) => [r.id, o] as const).catch(() => null)));
      setOverviews(Object.fromEntries(entries.filter(Boolean) as Array<readonly [string, InternshipOverview]>));
      // PFE workflow: students still looking for a supervisor (if this space offers them), my own quota.
      setUnassigned(offersUnassigned ? await apiUnassignedInternships().catch(() => []) : []);
      setCapacity((await apiSupervisionCapacity().catch(() => []))[0] ?? null);
      // Every status: the teacher follows what became of each proposal (the administration decides).
      setMyRequests(await apiMySupervisionRequests().catch(() => [] as SupervisionRequest[]));
      setError(null);
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
    }
  }, [t, offersUnassigned]);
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
  // Students still without a supervisor: searchable, paged (feedback #622 — a school
  // has thousands of students, the list cannot be a scroll).
  const [uq, setUq] = useState('');
  const unassignedFiltered = useMemo(() => {
    const needle = uq.trim().toLowerCase();
    return needle ? unassigned.filter((u) => `${u.studentName ?? ''} ${u.speciality ?? ''} ${u.company} ${u.subject} ${u.typeLabel ?? ''}`.toLowerCase().includes(needle)) : unassigned;
  }, [unassigned, uq]);
  const unassignedPaged = usePaged(unassignedFiltered, 15);

  const nav = <SpaceMenu space="supervision" menu={menu} current={section} />;
  if (rows === null) return <StagesFrame>{nav}{error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <LoadingState />}</StagesFrame>;

  const waiting = rows.filter((r) => toReview(r.id) > 0 || toEvaluate(r));
  // Proposals naming this teacher (from a student or the administration) vs the ones the teacher filed.
  const proposedToMe = myRequests.filter((r) => r.initiator !== 'teacher' && r.status !== 'replaced').sort(byPendingThenRecent);
  const requestedByMe = myRequests.filter((r) => r.initiator === 'teacher' && r.status !== 'replaced').sort(byPendingThenRecent);
  const pendingMine = myRequests.filter((r) => r.status === 'pending').length;

  const withdraw = async (r: SupervisionRequest) => {
    setWithdrawing(r.id);
    try {
      await apiWithdrawSupervision(r.id);
      toast(t('Request withdrawn'), 'success');
      await load();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setWithdrawing(null);
    }
  };

  const requestRow = (r: SupervisionRequest, n: number, withdrawable: boolean) => (
    <div key={r.id} className={`flex flex-wrap items-center gap-3 py-3.5 ${n ? 'border-t border-surface-200 dark:border-surface-800' : ''}`}>
      <Initials name={r.studentName} />
      <div className="flex min-w-[12rem] flex-1 flex-col gap-0.5">
        <span className="text-[14.5px] font-semibold">{r.studentName ?? '—'}</span>
        <span className="text-[13.5px] text-surface-600 dark:text-surface-400">
          {t('Proposed on {date}', { date: formatDate(r.createdAt.slice(0, 10)) })} · {t(INITIATOR[r.initiator])}
        </span>
        {r.status === 'rejected' && r.reason && <span className="text-[13px] text-surface-600 dark:text-surface-400">{t('Reason: {reason}', { reason: r.reason })}</span>}
      </div>
      <span className="flex flex-wrap items-center gap-2">
        <Pill tone={REQ_TONE[r.status]}>{r.status === 'pending' ? t('Awaiting the administration') : t(REQ_STATUS[r.status])}</Pill>
        {withdrawable && r.status === 'pending' && (
          <button type="button" className={btn('secondary', true)} disabled={withdrawing === r.id} onClick={() => void withdraw(r)}>{t('Withdraw')}</button>
        )}
        {r.status === 'validated' && <button type="button" className={btn('secondary', true)} onClick={() => setOpen(r.internshipId)}>{t('action::Open')}</button>}
      </span>
    </div>
  );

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
      {nav}
      <PageHeading eyebrow={t('Teacher space')} title={t('My supervisions')}
        lede={t('Follow your students, answer what is waiting for you and offer new supervisions within your quota.')} />

      {section === 'overview' && capacity && capacity.quota !== undefined && (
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

      {section === 'overview' && pendingMine > 0 && (
        <Card title={t('Track my requests')} description={t('The administration assigns supervisors: it validates or refuses each proposal.')}
          aside={<Pill tone="warning">{t('{n} waiting', { n: pendingMine })}</Pill>}>
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex-1 text-[14px] text-surface-600 dark:text-surface-400">
              {t('{n} proposed to you · {m} requested by you', {
                n: proposedToMe.filter((r) => r.status === 'pending').length,
                m: requestedByMe.filter((r) => r.status === 'pending').length,
              })}
            </span>
            <button type="button" className={btn('secondary', true)} onClick={() => navigate(spacePath('supervision', 'requests'))}>{t('See the requests')}</button>
          </div>
        </Card>
      )}

      {section === 'requests' && (
        <>
          <Card title={t('Students proposed to you')} description={t('A student or the administration proposed you as academic supervisor. The administration decides the assignment.')}
            aside={<Pill tone="accent" icon={false}>{proposedToMe.length}</Pill>} className="gap-1.5">
            {proposedToMe.length === 0
              ? <EmptyState icon={<Inbox size={26} />} title={t('Nobody proposed you yet')} />
              : <div>{proposedToMe.map((r, n) => requestRow(r, n, false))}</div>}
          </Card>
          <Card title={t('Students you asked to supervise')} description={t('Your requests go to the administration, which assigns the supervisor. You can withdraw a request while it is pending.')}
            aside={<Pill tone="accent" icon={false}>{requestedByMe.length}</Pill>} className="gap-1.5">
            {requestedByMe.length === 0
              ? <EmptyState icon={<Send size={26} />} title={t('You have not asked to supervise anyone yet')} />
              : <div>{requestedByMe.map((r, n) => requestRow(r, n, true))}</div>}
          </Card>
        </>
      )}

      {section === 'overview' && <Card title={t('Waiting for you')} description={t('Your students need your review to move forward.')}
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
                <button type="button" className={btn('primary', true)} onClick={() => setOpen(r.id)}>{t('action::Open')}</button>
              </div>
            ))}
          </div>
        )}
      </Card>}

      {section === 'students' && <Card title={t('Students I supervise')} aside={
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
      </Card>}

      {section === 'unassigned' && (
        <Card title={t('Students without a supervisor')} description={t('Choose the students you want to supervise. Your proposal goes to the administration for validation; follow it in « Track my requests ».')}
          aside={unassigned.length > 0 ? (
            <label className="relative">
              <span className="sr-only">{t('Search')}</span>
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" aria-hidden />
              <input type="search" value={uq} onChange={(e) => setUq(e.target.value)} placeholder={t('Search a student, speciality or company…')} className="h-10 w-64 rounded-xl border border-surface-200 bg-surface-50 pl-9 pr-3 text-sm outline-none focus:border-brand-500 dark:border-surface-700 dark:bg-surface-800" />
            </label>
          ) : undefined} className="gap-1.5">
          {unassigned.length === 0
            ? <EmptyState icon={<UserPlus size={26} />} title={t('Every student has a supervisor')} description={t('A student appears here once their internship is submitted and has no academic supervisor yet.')} />
            : unassignedFiltered.length === 0 ? <EmptyState icon={<Search size={26} />} title={t('Nothing matches')} /> : <>
            <div>
            {unassignedPaged.rows.map((u, n) => (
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
            <Pager paged={unassignedPaged} />
          </>}
        </Card>
      )}

    </StagesFrame>
  );
}
