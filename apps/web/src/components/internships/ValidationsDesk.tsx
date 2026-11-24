import { useNavigate } from 'react-router-dom';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpenCheck, CheckCircle2, ClipboardCheck, Eye, FileText, Gavel, Mic, Users, XCircle } from 'lucide-react';
import {
  apiDecideSupervision,
  apiInternshipSettings,
  apiListInternshipDocuments,
  apiListSupervisionRequests,
  apiOpenInternshipDocumentLink,
  apiReviewInternshipDocument,
  apiSupervisionCapacity,
  apiValidationsQueue,
  SupervisionRequest,
  TeacherCapacity,
  ValidationsQueue,
} from '../../api';
import { useToast } from '../../toast';
import { useI18n } from '../../i18n';
import { LoadingState } from '../ui/States';
import { documentKindText, explainInternshipError } from './labels';
import { ReasonModal } from './PfePanel';
import { useStagesAccess } from './stages-access';
import { btn, Card, CounterCard, Initials, Pill } from './stages-ui';
import { spacePath } from './spaces';

/**
 * Administration · Validations (design "Validations en attente"): everything
 * waiting for a staff decision, oldest first — documents to check, supervision
 * proposals (the quota is re-checked server-side at validation), follow-up
 * defense requests and PVs whose every grade is in. Each button calls the same
 * route as the file sheet; the sheet stays one click away for anything richer
 * (scheduling with a jury, the PV lock).
 */
export function ValidationsDesk({ onEditQuotas }: { onEditQuotas?: () => void }) {
  const { t, formatDateTime } = useI18n();
  const toast = useToast();
  const { has } = useStagesAccess();
  const mayReviewDocs = has('stages.documents.validate');
  const mayDecideSupervision = has('stages.encadrement.validate');
  const [queue, setQueue] = useState<ValidationsQueue | null>(null);
  const [requests, setRequests] = useState<SupervisionRequest[]>([]);
  const [teachers, setTeachers] = useState<Map<string, TeacherCapacity>>(new Map());
  const [defaultQuota, setDefaultQuota] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Decisions run per row (QA T4: one slow decision greyed every button and swallowed clicks).
  const [busy, setBusy] = useState<Set<string>>(new Set());
  // A decided row stays where it is with its outcome until the next refresh, so the next row's
  // button never slides under the cursor (QA T4) and a rejected row never looks pending (QA T3).
  const [decided, setDecided] = useState<Map<string, 'validated' | 'rejected'>>(new Map());
  // The file opens as a page of its own; Back returns here.
  const navigate = useNavigate();
  const setOpen = (id: string) => navigate(spacePath('validations', 'queue', id));
  const [ask, setAsk] = useState<null | { key: string; title: string; run: (reason: string) => Promise<unknown> }>(null);
  const [allDocs, setAllDocs] = useState(false);
  const refs = { docs: useRef<HTMLDivElement>(null), sup: useRef<HTMLDivElement>(null), mid: useRef<HTMLDivElement>(null), pv: useRef<HTMLDivElement>(null), rep: useRef<HTMLDivElement>(null) };

  const load = useCallback(async () => {
    try {
      const [q, reqs, caps, settings] = await Promise.all([
        apiValidationsQueue(),
        apiListSupervisionRequests({ status: 'pending' }).catch(() => [] as SupervisionRequest[]),
        apiSupervisionCapacity().catch(() => [] as TeacherCapacity[]),
        apiInternshipSettings().catch(() => null),
      ]);
      setQueue(q);
      setRequests(reqs.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
      setTeachers(new Map(caps.map((c) => [String(c.teacherId), c])));
      setDefaultQuota(settings?.defaultTeacherQuota ?? null);
      setError(null);
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
    }
  }, [t]);
  useEffect(() => { void load(); }, [load]);

  const act = async (key: string, fn: () => Promise<unknown>, ok: string, outcome?: 'validated' | 'rejected') => {
    setBusy((b) => new Set(b).add(key));
    try {
      await fn();
      toast(ok, 'success');
      if (outcome) setDecided((m) => new Map(m).set(key, outcome));
      else await load();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setBusy((b) => { const n = new Set(b); n.delete(key); return n; });
    }
  };
  const refresh = async () => { setDecided(new Map()); await load(); };
  /** The queue carries the document id only: fetch the file's list to open the right version through a signed link. */
  const openDoc = async (internshipId: string, documentId: string) => {
    try {
      const doc = (await apiListInternshipDocuments(internshipId)).find((d) => d.id === documentId);
      if (doc) await apiOpenInternshipDocumentLink(doc);
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    }
  };

  if (!queue) return error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <LoadingState />;
  const open = (key: string) => !decided.has(key);
  const pendingDocs = queue.documents.filter((d) => open(`d-${d.documentId}`));
  const pendingRequests = requests.filter((r) => open(`s-${r.id}`));
  const reports = queue.reportsFiled ?? [];
  const resubmitted = pendingDocs.filter((d) => d.resubmitted).length;
  const fromTeachers = requests.filter((r) => r.initiator === 'teacher').length;
  const docs = allDocs ? queue.documents : queue.documents.slice(0, 8);
  const exceptions = [...teachers.values()].filter((c) => c.overridden).length;
  const jump = (r: React.RefObject<HTMLDivElement>) => r.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className="stages-ui flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-[22px] font-bold tracking-[-0.5px]">{t('Pending validations')}</h2>
        <p className="text-[15px] text-surface-600 dark:text-surface-400">{t('Everything waiting for a decision from you, oldest first.')}</p>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3.5">
        <CounterCard icon={<FileText size={17} aria-hidden />} label={t('Documents to check')} value={pendingDocs.length}
          detail={resubmitted ? t('including {n} filed again after a rejection', { n: resubmitted }) : undefined} onClick={() => jump(refs.docs)} />
        <CounterCard icon={<Users size={17} aria-hidden />} label={t('Supervision proposals')} value={pendingRequests.length}
          detail={fromTeachers ? t('{n} from teachers', { n: fromTeachers }) : undefined} onClick={() => jump(refs.sup)} />
        <CounterCard icon={<Mic size={17} aria-hidden />} label={t('Follow-up defenses to schedule')} value={queue.midTermRequests.length}
          detail={queue.midTermRequests.length ? t('conditions met') : undefined} onClick={() => jump(refs.mid)} />
        <CounterCard icon={<Gavel size={17} aria-hidden />} label={t('PVs to validate')} value={queue.pvsReady.length}
          detail={queue.pvsReady.length ? t('every grade entered') : undefined} onClick={() => jump(refs.pv)} />
        <CounterCard icon={<BookOpenCheck size={17} aria-hidden />} label={t('Final reports filed')} value={reports.length}
          detail={reports.length ? t('final defense to schedule') : undefined} onClick={() => jump(refs.rep)} />
      </div>
      {decided.size > 0 && (
        <p className="-mt-2 text-sm text-surface-600 dark:text-surface-400">
          {t('{n} decision(s) recorded.', { n: decided.size })}{' '}
          <button type="button" className="font-semibold text-brand-700 hover:underline dark:text-brand-300" onClick={() => void refresh()}>{t('Refresh the list')}</button>
        </p>
      )}

      <div ref={refs.docs} className="scroll-mt-4">
        <Card title={t('Documents to check')} description={t('A rejection needs a reason, which is e-mailed to the student.')}
          aside={queue.documents.length > 8 ? <button type="button" className={btn('ghost', true)} onClick={() => setAllDocs(!allDocs)}>{allDocs ? t('Show less') : t('Show all ({n})', { n: queue.documents.length })}</button> : undefined}>
          {queue.documents.length === 0 ? <Empty text={t('No document waiting for review.')} /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[14px]">
                <thead>
                  <tr className="text-[13px] text-surface-600 dark:text-surface-400">
                    <th className="py-2 pr-3 font-medium">{t('Student')}</th>
                    <th className="py-2 pr-3 font-medium">{t('Document')}</th>
                    <th className="py-2 pr-3 font-medium">{t('Internship')}</th>
                    <th className="py-2 pr-3 font-medium">{t('Filed')}</th>
                    <th className="py-2 text-right font-medium">{t('Decision')}</th>
                  </tr>
                </thead>
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.documentId} className="border-t border-surface-200 dark:border-surface-800">
                      <td className="py-3 pr-3">
                        <button type="button" className="flex items-center gap-2.5 text-left font-semibold hover:underline" onClick={() => setOpen(d.internshipId)}>
                          <Initials name={d.studentName} size={32} />{d.studentName ?? '—'}
                        </button>
                      </td>
                      <td className="py-3 pr-3"><span className="flex flex-wrap items-center gap-2">{documentKindText(t, d.kind)}
                        {d.resubmitted && <Pill tone="warning" icon={false}>{t('Filed again')}</Pill>}
                        {d.replacedStatus === 'validated' && <Pill tone="warning" icon={false}>{t('Replaces a validated version')}</Pill>}
                      </span></td>
                      <td className="py-3 pr-3">{d.typeLabel ? <Pill tone="accent" icon={false}>{d.typeLabel}</Pill> : '—'}</td>
                      <td className="whitespace-nowrap py-3 pr-3 text-[13.5px] text-surface-600 dark:text-surface-400">{formatDateTime(d.createdAt)}</td>
                      <td className="py-3">
                        <span className="flex justify-end gap-2">
                          <button type="button" className={btn('secondary', true, 'w-10 px-0')} aria-label={t('Open {name}', { name: documentKindText(t, d.kind) })} onClick={() => void openDoc(d.internshipId, d.documentId)}><Eye size={16} aria-hidden /></button>
                          {decided.has(`d-${d.documentId}`) ? <Outcome value={decided.get(`d-${d.documentId}`)!} /> : mayReviewDocs && (
                            <>
                              <button type="button" className={btn('danger', true)} disabled={busy.has(`d-${d.documentId}`)}
                                onClick={() => setAsk({ key: `d-${d.documentId}`, title: t('Why is this document rejected?'), run: (r) => apiReviewInternshipDocument(d.internshipId, d.documentId, 'rejected', r) })}>{t('Reject')}</button>
                              <button type="button" className={btn('primary', true)} disabled={busy.has(`d-${d.documentId}`)} aria-busy={busy.has(`d-${d.documentId}`)}
                                onClick={() => void act(`d-${d.documentId}`, () => apiReviewInternshipDocument(d.internshipId, d.documentId, 'validated'), t('Document validated'), 'validated')}>{busy.has(`d-${d.documentId}`) ? t('Saving…') : t('Validate')}</button>
                            </>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <div className="flex flex-wrap items-start gap-5">
        <div ref={refs.sup} className="flex min-w-0 flex-[3_1_480px] scroll-mt-4 flex-col gap-5">
          <Card title={t('Supervision proposals')} description={t('The quota is checked again at validation.')} className="gap-1.5">
            {requests.length === 0 ? <Empty text={t('No request waiting')} /> : (
              <div>
                {requests.map((r, n) => {
                  const cap = teachers.get(String(r.teacherId));
                  const full = cap ? cap.remaining <= 0 : false;
                  return (
                    <div key={r.id} className={`flex flex-wrap items-center gap-3 py-3.5 ${n ? 'border-t border-surface-200 dark:border-surface-800' : ''}`}>
                      <Initials name={r.studentName} />
                      <div className="flex min-w-[12rem] flex-1 flex-col gap-0.5">
                        <span className="text-[14.5px] font-semibold">{r.studentName ?? '—'} → {r.teacherName ?? '—'}</span>
                        <span className="text-[13.5px] text-surface-600 dark:text-surface-400">{r.initiator === 'student' ? t('Proposed by the student') : r.initiator === 'staff' ? t('Proposed by the administration') : t('Proposed by the teacher')}</span>
                      </div>
                      {cap && cap.quota !== undefined && (full
                        ? <Pill tone="danger">{t('Quota reached · {n} / {max}', { n: cap.active ?? 0, max: cap.quota })}</Pill>
                        : <Pill tone="neutral" icon={false}>{t('Quota · {n} / {max}', { n: cap.active ?? 0, max: cap.quota })}</Pill>)}
                      {decided.has(`s-${r.id}`) ? <Outcome value={decided.get(`s-${r.id}`)!} /> : mayDecideSupervision && (
                        <span className="flex gap-2">
                          <button type="button" className={btn('danger', true)} disabled={busy.has(`s-${r.id}`)}
                            onClick={() => setAsk({ key: `s-${r.id}`, title: t('Why is this supervision refused?'), run: (reason) => apiDecideSupervision(r.id, 'rejected', reason) })}>{t('Reject')}</button>
                          <button type="button" className={btn('primary', true)} disabled={busy.has(`s-${r.id}`) || full}
                            onClick={() => void act(`s-${r.id}`, () => apiDecideSupervision(r.id, 'validated'), t('Supervision validated'), 'validated')}>{busy.has(`s-${r.id}`) ? t('Saving…') : t('Validate')}</button>
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
          <div ref={refs.mid} className="scroll-mt-4">
            <Card title={t('Follow-up defenses to schedule')} description={t('Accept with a date, a place and a jury, or refuse with a reason, from the file.')} className="gap-1.5">
              {queue.midTermRequests.length === 0 ? <Empty text={t('No request waiting')} /> : (
                <div>
                  {queue.midTermRequests.map((m, n) => (
                    <div key={m.defenseId} className={`flex flex-wrap items-center gap-3 py-3.5 ${n ? 'border-t border-surface-200 dark:border-surface-800' : ''}`}>
                      <Initials name={m.studentName} />
                      <div className="flex min-w-[12rem] flex-1 flex-col gap-0.5">
                        <span className="text-[14.5px] font-semibold">{m.studentName ?? '—'}</span>
                        <span className="text-[13.5px] text-surface-600 dark:text-surface-400">{m.company} · {t('Requested on {date}', { date: formatDateTime(m.createdAt) })}</span>
                      </div>
                      <button type="button" className={btn('primary', true)} onClick={() => setOpen(m.internshipId)}>{t('Open the file')}</button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
          <div ref={refs.rep} className="scroll-mt-4">
            <Card title={t('Final reports filed')} description={t('The student filed the final report: schedule the final defense from the file.')} className="gap-1.5">
              {reports.length === 0 ? <Empty text={t('No report waiting')} /> : (
                <div>
                  {reports.map((r, n) => (
                    <div key={r.internshipId} className={`flex flex-wrap items-center gap-3 py-3.5 ${n ? 'border-t border-surface-200 dark:border-surface-800' : ''}`}>
                      <Initials name={r.studentName} />
                      <div className="flex min-w-[12rem] flex-1 flex-col gap-0.5">
                        <span className="text-[14.5px] font-semibold">{r.studentName ?? '—'}</span>
                        <span className="text-[13.5px] text-surface-600 dark:text-surface-400">{[r.filename, r.uploadedAt ? t('Filed on {date}', { date: formatDateTime(r.uploadedAt) }) : null].filter(Boolean).join(' · ')}</span>
                      </div>
                      <button type="button" className={btn('primary', true)} onClick={() => setOpen(r.internshipId)}>{t('Open the file')}</button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
          <div ref={refs.pv} className="scroll-mt-4">
            <Card title={t('PVs to validate')} description={t('Every jury member has submitted their grade.')} className="gap-1.5">
              {queue.pvsReady.length === 0 ? <Empty text={t('No PV waiting')} /> : (
                <div>
                  {queue.pvsReady.map((p, n) => (
                    <div key={p.internshipId} className={`flex flex-wrap items-center gap-3 py-3.5 ${n ? 'border-t border-surface-200 dark:border-surface-800' : ''}`}>
                      <Initials name={p.studentName} />
                      <div className="flex min-w-[12rem] flex-1 flex-col gap-0.5">
                        <span className="text-[14.5px] font-semibold">{p.studentName ?? '—'}</span>
                        <span className="text-[13.5px] text-surface-600 dark:text-surface-400">{t('{n} grades entered', { n: p.members })}{p.submittedAt ? ` · ${formatDateTime(p.submittedAt)}` : ''}</span>
                      </div>
                      <button type="button" className={btn('primary', true)} onClick={() => setOpen(p.internshipId)}>{t('Open the file')}</button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
        <div className="flex min-w-0 flex-[2_1_300px] flex-col gap-5">
          <Card title={t('Supervision quota')} aside={onEditQuotas ? <button type="button" className={btn('secondary', true)} onClick={onEditQuotas}>{t('Edit')}</button> : undefined}>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl bg-surface-50 px-3.5 py-3 dark:bg-surface-800/60">
                <span className="block text-[13px] text-surface-600 dark:text-surface-400">{t('Default quota')}</span>
                <span className="text-lg font-bold">{defaultQuota === null ? '—' : t('{n} students per teacher', { n: defaultQuota })}</span>
              </div>
              <div className="rounded-xl bg-surface-50 px-3.5 py-3 dark:bg-surface-800/60">
                <span className="block text-[13px] text-surface-600 dark:text-surface-400">{t('Exceptions')}</span>
                <span className="text-lg font-bold">{t('{n} teachers', { n: exceptions })}</span>
              </div>
            </div>
          </Card>
          <div className="flex items-start gap-3 rounded-2xl bg-brand-500/5 p-5 dark:bg-brand-500/10">
            <ClipboardCheck size={18} className="mt-0.5 flex-none text-brand-700 dark:text-brand-300" aria-hidden />
            <p className="text-[14px] leading-snug">{t('Scheduling a defense, setting a jury and locking a PV are done from the internship file, where every condition is shown.')}</p>
          </div>
        </div>
      </div>

      {ask && <ReasonModal title={ask.title} onClose={() => setAsk(null)} onSubmit={(r) => { const a = ask; setAsk(null); void act(a.key, () => a.run(r), t('Saved'), 'rejected'); }} />}
    </div>
  );
}

/** A decision just recorded on this row (kept in place until the list is refreshed). */
function Outcome({ value }: { value: 'validated' | 'rejected' }) {
  const { t } = useI18n();
  return value === 'validated'
    ? <span className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-700 dark:text-emerald-400"><CheckCircle2 size={15} aria-hidden />{t('Validated')}</span>
    : <span className="inline-flex items-center gap-1 text-sm font-semibold text-red-700 dark:text-red-400"><XCircle size={15} aria-hidden />{t('Rejected')}</span>;
}

function Empty({ text }: { text: string }) {
  return <p className="py-2 text-sm text-surface-600 dark:text-surface-400">{text}</p>;
}
