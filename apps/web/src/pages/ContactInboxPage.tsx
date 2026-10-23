import { useEffect, useState, FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { modalHost } from '../components/ui/Modal';
import { Inbox, Loader2, Trash2, X, Mail, Phone, Reply, CheckCheck } from 'lucide-react';
import { apiListInquiries, apiUpdateInquiry, apiDeleteInquiry, ContactInquiry, ContactStatus } from '../api';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { formatDateTime } from '../i18n/runtime';

/**
 * Admin Contact inbox (/dashboard/contact, Admin-only + @Feature('contact')).
 * Lists submissions from the public contact form; triage by status and reply.
 */
const STATUS_META: Record<ContactStatus, { label: TranslationKey; cls: string }> = {
  new: { label: msg('inquiry::New'), cls: 'bg-brand-100 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300' },
  read: { label: msg('inquiry::Read'), cls: 'bg-surface-100 text-surface-500 dark:bg-surface-800' },
  replied: { label: msg('inquiry::Replied'), cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' },
};
const FILTERS: (ContactStatus | 'all')[] = ['all', 'new', 'read', 'replied'];

/** In the interface language; the components calling it re-render on a language switch (useI18n). */
function formatDate(iso: string): string {
  return formatDateTime(iso);
}

export function ContactInboxPage() {
  const { t } = useI18n();
  const [inquiries, setInquiries] = useState<ContactInquiry[]>([]);
  const [filter, setFilter] = useState<ContactStatus | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<ContactInquiry | null>(null);
  const [deleting, setDeleting] = useState<ContactInquiry | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setInquiries(await apiListInquiries(filter === 'all' ? undefined : filter));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    reload();
  }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  async function openInquiry(inq: ContactInquiry) {
    setOpen(inq);
    // Mark 'new' as 'read' on open.
    if (inq.status === 'new') {
      try {
        const updated = await apiUpdateInquiry(inq.id, { status: 'read' });
        setOpen(updated);
        setInquiries((list) => list.map((i) => (i.id === updated.id ? updated : i)));
      } catch {
        /* non-fatal */
      }
    }
  }

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteInquiry(deleting.id);
      if (open?.id === deleting.id) setOpen(null);
      setDeleting(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Contact Inbox')}</h1>
        <p className="mt-1 text-surface-500">{t('Messages submitted from your public contact form.')}</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={'rounded-full px-3 py-1.5 text-sm font-medium capitalize transition ' + (filter === f ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300')}
          >
            {f === 'all' ? t('inquiry::All') : t(STATUS_META[f].label)}
          </button>
        ))}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : inquiries.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Inbox size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{filter === 'all' ? t('No messages yet.') : t('No messages marked “{status}” yet.', { status: t(STATUS_META[filter].label) })}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('sender::From')}</th>
                  <th className="px-4 py-3 font-medium">{t('message::Subject')}</th>
                  <th className="px-4 py-3 font-medium">{t('Received')}</th>
                  <th className="px-4 py-3 font-medium">{t('Status')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {inquiries.map((i) => (
                  <tr key={i.id} className="cursor-pointer border-b border-surface-100 last:border-0 hover:bg-surface-50 dark:border-surface-800/60 dark:hover:bg-surface-800/40" onClick={() => openInquiry(i)}>
                    <td className="px-4 py-3">
                      <div className="font-medium">{i.name}</div>
                      <div className="text-xs text-surface-400">{i.email}</div>
                    </td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{i.subject || <span className="text-surface-400">—</span>}</td>
                    <td className="px-4 py-3 text-surface-500">{formatDate(i.createdAt)}</td>
                    <td className="px-4 py-3"><span className={'rounded-full px-2 py-0.5 text-xs font-medium ' + STATUS_META[i.status].cls}>{STATUS_META[i.status] ? t(STATUS_META[i.status].label) : i.status}</span></td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                        <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" title={t('Delete')} onClick={() => setDeleting(i)}>
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {open && (
        <InquiryDrawer
          inquiry={open}
          onClose={() => setOpen(null)}
          onSaved={(updated) => {
            setOpen(updated);
            setInquiries((list) => list.map((i) => (i.id === updated.id ? updated : i)));
          }}
        />
      )}
      {deleting && <ConfirmDelete inquiry={deleting} onCancel={() => setDeleting(null)} onConfirm={onDeleteConfirmed} />}
    </div>
  );
}

function InquiryDrawer({ inquiry, onClose, onSaved }: { inquiry: ContactInquiry; onClose: () => void; onSaved: (i: ContactInquiry) => void }) {
  const { t } = useI18n();
  const [reply, setReply] = useState(inquiry.reply ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  async function onReply(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const updated = await apiUpdateInquiry(inquiry.id, { status: 'replied', reply: reply.trim() || null });
      onSaved(updated);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="flex h-full w-full max-w-md flex-col overflow-auto bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-start justify-between">
          <div>
            <span className={'rounded-full px-2 py-0.5 text-xs font-medium ' + STATUS_META[inquiry.status].cls}>{STATUS_META[inquiry.status] ? t(STATUS_META[inquiry.status].label) : inquiry.status}</span>
            <h2 className="mt-2 text-xl font-bold tracking-tight">{inquiry.subject || t('message::No subject')}</h2>
          </div>
          <button onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>

        <div className="mt-4 space-y-1.5 border-b border-surface-200 pb-4 text-sm dark:border-surface-800">
          <div className="font-medium">{inquiry.name}</div>
          <a href={`mailto:${inquiry.email}`} className="inline-flex items-center gap-1.5 text-surface-500 hover:text-brand-600"><Mail size={14} /> {inquiry.email}</a>
          {inquiry.phone && <div className="inline-flex items-center gap-1.5 text-surface-500"><Phone size={14} /> {inquiry.phone}</div>}
          <div className="text-xs text-surface-400">{t('Received {date}', { date: formatDate(inquiry.createdAt) })}</div>
        </div>

        <div className="mt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-surface-400">{t('Message')}</h3>
          <p className="mt-2 whitespace-pre-line text-sm text-surface-700 dark:text-surface-200">{inquiry.message}</p>
        </div>

        <form onSubmit={onReply} className="mt-6 border-t border-surface-200 pt-4 dark:border-surface-800">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Reply size={15} /> {t('Reply notes')}</h3>
          <p className="mt-1 text-xs text-surface-400">{t('Record your response and mark this message as replied.')}</p>
          <textarea className="field mt-3 min-h-[100px]" value={reply} onChange={(e) => setReply(e.target.value)} placeholder={t('Your reply / internal note…')} />
          {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
          <button type="submit" className="btn-primary mt-3 w-full justify-center" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <CheckCheck size={16} className="mr-1.5" />}
            {saving ? t('Saving…') : t('Mark as replied')}
          </button>
        </form>
      </div>
    </div>,
    modalHost(),
  );
}

function ConfirmDelete({ inquiry, onCancel, onConfirm }: { inquiry: ContactInquiry; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const { t, rich } = useI18n();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  return createPortal(
    <div className="fixed inset-0 z-[60] grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">{t('Delete message?')}</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          {rich('This permanently removes the message from <b>{name}</b>. This cannot be undone.', { b: (c) => <span className="font-medium">{c}</span>, name: inquiry.name })}
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onCancel} disabled={busy}>{t('Cancel')}</button>
          <button className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60" onClick={async () => { setBusy(true); await onConfirm(); }} disabled={busy}>
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Trash2 size={16} className="mr-1.5" />} {t('Delete')}
          </button>
        </div>
      </div>
    </div>,
    modalHost(),
  );
}
