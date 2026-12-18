import { useEffect, useState, FormEvent } from 'react';
import { Loader2, MessageSquareWarning, X } from 'lucide-react';
import {
  apiListComplaints, apiUpdateComplaint, Complaint, ComplaintStatus, ComplaintRecipient,
} from '../api';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { useToast } from '../toast';
import { Overlay } from '../components/ui/Modal';

/**
 * Staff review of student complaints (Réclamations). Lived as a tab of
 * Pédagogiques until feedback #59 moved it into Communication. Admin and
 * Manager only — the teacher review page was removed (feedback #445) and
 * this route stays behind the same staff gate the tab had.
 */
export function ComplaintsPage() {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <MessageSquareWarning size={22} className="text-brand-600 dark:text-brand-300" />
          {t('Complaints')}
        </h1>
      </div>
      <ComplaintsList />
    </div>
  );
}

/** Feedback #474: who a complaint is addressed to, as the office is named at school. */
const RECIPIENT_LABELS: Record<ComplaintRecipient, TranslationKey> = {
  administration: msg('Administration / Student affairs'),
  pedagogique: msg('Academic affairs office'),
};
/** Complaint types (ComplaintType) and statuses (ComplaintStatus); an unknown value shows as stored. */
const COMPLAINT_TYPE_LABEL: Record<string, TranslationKey> = {
  course: msg('Course'),
  teacher: msg('Teacher'),
  facility: msg('Facilities'),
  other: msg('Other'),
};
const COMPLAINT_STATUS_LABEL: Record<string, TranslationKey> = {
  open: msg('Open'),
  in_progress: msg('In progress'),
  resolved: msg('Resolved'),
};

/** Rows per page — this table had no cap at all (feedback: "infinite scrolling"), unlike every other list on the old page. */
const COMPLAINTS_PAGE_SIZE = 20;

function ComplaintsList() {
  const { t } = useI18n();
  const [status, setStatus] = useState<ComplaintStatus | ''>('open');
  const [recipient, setRecipient] = useState<ComplaintRecipient | ''>('');
  const [complaints, setComplaints] = useState<Complaint[] | null>(null);
  const [responding, setResponding] = useState<Complaint | null>(null);
  const [page, setPage] = useState(1);

  async function reload() {
    try { setComplaints(await apiListComplaints({ status: status || undefined, recipient: recipient || undefined })); } catch { setComplaints([]); }
  }
  useEffect(() => { reload(); }, [status, recipient]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPage(1); }, [status, recipient]);

  const total = complaints?.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / COMPLAINTS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = (complaints ?? []).slice((safePage - 1) * COMPLAINTS_PAGE_SIZE, safePage * COMPLAINTS_PAGE_SIZE);
  const rangeStart = total === 0 ? 0 : (safePage - 1) * COMPLAINTS_PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * COMPLAINTS_PAGE_SIZE, total);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <select className="field w-auto" value={status} onChange={(e) => setStatus(e.target.value as ComplaintStatus | '')}>
          <option value="">{t('All statuses')}</option>
          <option value="open">{t('Open')}</option>
          <option value="in_progress">{t('In progress')}</option>
          <option value="resolved">{t('Resolved')}</option>
        </select>
        <select className="field w-auto" value={recipient} onChange={(e) => setRecipient(e.target.value as ComplaintRecipient | '')} aria-label={t('Recipient')}>
          <option value="">{t('All recipients')}</option>
          <option value="administration">{t(RECIPIENT_LABELS.administration)}</option>
          <option value="pedagogique">{t(RECIPIENT_LABELS.pedagogique)}</option>
        </select>
      </div>
      <div className="card overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">{t('Student')}</th>
                <th className="px-4 py-3 font-medium">{t('Type')}</th>
                <th className="px-4 py-3 font-medium">{t('Subject')}</th>
                <th className="px-4 py-3 font-medium">{t('Recipient')}</th>
                <th className="px-4 py-3 font-medium">{t('Status')}</th>
                <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {complaints === null ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></td></tr>
              ) : total === 0 ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-surface-400">{t('No complaints.')}</td></tr>
              ) : pageRows.map((c) => (
                <tr key={c.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-3 font-medium">{c.studentName ?? c.studentId}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{COMPLAINT_TYPE_LABEL[c.type] ? t(COMPLAINT_TYPE_LABEL[c.type]) : c.type}</td>
                  <td className="max-w-xs truncate px-4 py-3 text-surface-600 dark:text-surface-300">{c.subject}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{t(RECIPIENT_LABELS[c.recipient] ?? RECIPIENT_LABELS.pedagogique)}</td>
                  <td className="px-4 py-3"><span className="rounded-md bg-surface-100 px-2 py-0.5 text-xs font-medium dark:bg-surface-800">{COMPLAINT_STATUS_LABEL[c.status] ? t(COMPLAINT_STATUS_LABEL[c.status]) : c.status.replace('_', ' ')}</span></td>
                  <td className="px-4 py-3 text-right"><button onClick={() => setResponding(c)} className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10">{t('Respond')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {total > COMPLAINTS_PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-100 px-4 py-2.5 text-sm dark:border-surface-800">
            <span className="text-surface-500">{t('{start}–{end} of {total}', { start: rangeStart, end: rangeEnd, total })}</span>
            <div className="flex items-center gap-2">
              <button
                className="rounded-lg border border-surface-200 px-3 py-1 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((pg) => Math.max(1, pg - 1))}
                disabled={safePage <= 1}
              >
                {t('Previous')}
              </button>
              <span className="text-surface-500">{t('Page {page} of {pages}', { page: safePage, pages: totalPages })}</span>
              <button
                className="rounded-lg border border-surface-200 px-3 py-1 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((pg) => Math.min(totalPages, pg + 1))}
                disabled={safePage >= totalPages}
              >
                {t('Next')}
              </button>
            </div>
          </div>
        )}
      </div>
      {responding && <RespondComplaintModal complaint={responding} onClose={() => setResponding(null)} onSaved={async () => { setResponding(null); await reload(); }} />}
    </div>
  );
}

function RespondComplaintModal({ complaint, onClose, onSaved }: { complaint: Complaint; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [response, setResponse] = useState(complaint.response ?? '');
  const [status, setStatus] = useState<ComplaintStatus>(complaint.status === 'open' ? 'in_progress' : complaint.status);
  const [recipient, setRecipient] = useState<ComplaintRecipient>(complaint.recipient ?? 'pedagogique');
  const [saving, setSaving] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiUpdateComplaint(complaint.id, { status, response: response || undefined, ...(recipient !== complaint.recipient ? { recipient } : {}) });
      toast(t('Saved'), 'success');
      onSaved();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{complaint.subject}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <p className="rounded-lg bg-surface-50 p-3 text-sm text-surface-600 dark:bg-surface-800/50 dark:text-surface-300">{complaint.message}</p>
        <div>
          <label className="mb-1.5 block text-sm font-medium">{t('Recipient')}</label>
          <select className="field w-full" value={recipient} onChange={(e) => setRecipient(e.target.value as ComplaintRecipient)}>
            <option value="administration">{t(RECIPIENT_LABELS.administration)}</option>
            <option value="pedagogique">{t(RECIPIENT_LABELS.pedagogique)}</option>
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium">{t('Status')}</label>
          <select className="field w-full" value={status} onChange={(e) => setStatus(e.target.value as ComplaintStatus)}>
            <option value="open">{t('Open')}</option>
            <option value="in_progress">{t('In progress')}</option>
            <option value="resolved">{t('Resolved')}</option>
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium">{t('Response')}</label>
          <textarea className="field w-full" rows={4} value={response} onChange={(e) => setResponse(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Save')}</button>
        </div>
      </form>
    </Overlay>
  );
}
